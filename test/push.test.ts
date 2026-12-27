import { env } from 'cloudflare:test';
import { beforeAll, beforeEach, expect, test } from 'vitest';
import { b64, encrypt, unb64, vapidHeader } from '../src/worker/push';
import { runDue } from '../src/worker/reminders';
import { fakeFetch } from './fake';
import { ist, NOW } from './helpers';

const UA_PUBLIC = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const UA_PRIVATE = 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94';
const AUTH = 'BTBZMqHH6r4Tts7J_aSIgg';
const AS_PUBLIC = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const AS_PRIVATE = 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw';

const jwk = (pub: string, d: string): JsonWebKey => {
  const p = unb64(pub);
  return { kty: 'EC', crv: 'P-256', x: b64(p.slice(1, 33)), y: b64(p.slice(33)), d };
};

test('encryption reproduces the RFC 8291 example', async () => {
  const privateKey = (await crypto.subtle.importKey('jwk', jwk(AS_PUBLIC, AS_PRIVATE), { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKey;
  const body = await encrypt(new TextEncoder().encode('When I grow up, I want to be a watermelon'), { p256dh: UA_PUBLIC, auth: AUTH }, { privateKey, publicRaw: unb64(AS_PUBLIC), salt: unb64('DGv6ra1nlYgDCS1FRnbzlw') });
  expect(b64(body)).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('the VAPID token is signed by our key for the push service', async () => {
  const header = await vapidHeader('https://push.example.net/abc', { publicKey: AS_PUBLIC, privateKey: AS_PRIVATE, subject: 'https://example.com' }, NOW);
  const [, token, key] = /^vapid t=(.+), k=(.+)$/.exec(header)!;
  expect(key).toBe(AS_PUBLIC);
  const [h, p, s] = token!.split('.');
  const claims = JSON.parse(new TextDecoder().decode(unb64(p!)));
  expect(claims).toMatchObject({ aud: 'https://push.example.net', sub: 'https://example.com' });
  expect(claims.exp - NOW / 1000).toBeLessThanOrEqual(86_400);
  const pub = await crypto.subtle.importKey('raw', unb64(AS_PUBLIC), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, unb64(s!), new TextEncoder().encode(`${h}.${p}`))).toBe(true);
});

/** What the phone would see. */
async function open(body: Uint8Array): Promise<string> {
  const salt = body.slice(0, 16);
  const asPublic = body.slice(21, 86);
  const priv = await crypto.subtle.importKey('jwk', jwk(UA_PUBLIC, UA_PRIVATE), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const pub = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: pub } as never, priv, 256);
  const enc = new TextEncoder();
  const hkdf = async (ikm: ArrayBuffer | Uint8Array, s: Uint8Array, info: Uint8Array, n: number) =>
    new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  const ikm = await hkdf(secret, unb64(AUTH), new Uint8Array([...enc.encode('WebPush: info\0'), ...unb64(UA_PUBLIC), ...asPublic]), 32);
  const key = await crypto.subtle.importKey('raw', await hkdf(ikm, salt, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: await hkdf(ikm, salt, enc.encode('Content-Encoding: nonce\0'), 12) }, key, body.slice(86)));
  return new TextDecoder().decode(plain.slice(0, plain.lastIndexOf(2)));
}

const DAY = 86_400_000;
let testEnv: Env;
beforeAll(() => { testEnv = { ...env, VAPID_PUBLIC_KEY: AS_PUBLIC, VAPID_PRIVATE_KEY: AS_PRIVATE } as Env; });
beforeEach(async () => { await env.DB.exec('DELETE FROM spaces'); });

async function seed(o: { spokeAt?: number; rhythm?: number; endpoints?: string[]; reminders?: number } = {}) {
  const run = (sql: string, ...v: unknown[]) => env.DB.prepare(sql).bind(...v).run();
  await run("INSERT INTO spaces VALUES ('s', 'h', 'Asia/Kolkata', 0)");
  await run("INSERT INTO people (id, space_id, name, lang, rhythm_days, last_spoke_at, created_at) VALUES ('p', 's', 'Maa', 'en', ?, ?, 0)", o.rhythm ?? 7, o.spokeAt ?? NOW);
  for (const e of o.endpoints ?? ['https://push.example.net/1']) await run('INSERT INTO push_subs VALUES (?, ?, ?, ?)', e, 's', UA_PUBLIC, AUTH);
  for (let i = 0; i < (o.reminders ?? 0); i++) await run("INSERT INTO reminders (id, space_id, person_id, kind, line, lang, due_at) VALUES (?, 's', 'p', 'item', 'Ask about the knee operation', 'en', ?)", `r${i}`, NOW - i);
}
const status = async (id = 'r0') => (await env.DB.prepare('SELECT status FROM reminders WHERE id = ?').bind(id).first<{ status: string }>())!.status;
const ok = () => fakeFetch(() => new Response(null, { status: 201 }));

test('two runs at once send a reminder once', async () => {
  await seed({ reminders: 1 });
  const f = ok();
  await Promise.all([runDue(testEnv, NOW, f.fetch), runDue(testEnv, NOW, f.fetch)]);
  expect(f.sent).toHaveLength(1);
  expect(await status()).toBe('sent');
});

test('the lock screen shows who, never what', async () => {
  await seed({ reminders: 1 });
  const f = ok();
  await runDue(testEnv, NOW, f.fetch);
  const text = await open(f.sent[0]!.body as Uint8Array);
  expect(text).toContain('Maa');
  expect(text).not.toMatch(/knee|operation/);
  expect(JSON.parse(text).url).toBe('/reminder/r0?play=1');
});

test('a reminder that is not due stays put', async () => {
  await seed({ reminders: 1 });
  const f = ok();
  await runDue(testEnv, NOW - 60_000, f.fetch);
  expect(f.sent).toHaveLength(0);
});

test('at most 20 go out per run', async () => {
  await seed({ reminders: 25 });
  const f = ok();
  await runDue(testEnv, NOW, f.fetch);
  expect(f.sent).toHaveLength(20);
  await runDue(testEnv, NOW, f.fetch);
  expect(f.sent).toHaveLength(25);
});

test('an expired device is forgotten and the other still gets it', async () => {
  await seed({ reminders: 1, endpoints: ['https://push.example.net/old', 'https://push.example.net/new'] });
  const f = fakeFetch((r) => new Response(null, { status: r.url.endsWith('old') ? 410 : 201 }));
  await runDue(testEnv, NOW, f.fetch);
  expect(await status()).toBe('sent');
  const subs = await env.DB.prepare('SELECT endpoint FROM push_subs').all();
  expect(subs.results).toEqual([{ endpoint: 'https://push.example.net/new' }]);
});

test('a failed send is tried 3 times, then left in the app', async () => {
  await seed({ reminders: 1 });
  const f = fakeFetch(() => new Response(null, { status: 500 }));
  for (let i = 0; i < 5; i++) await runDue(testEnv, NOW + i * 60_000, f.fetch);
  expect(f.sent).toHaveLength(3);
  expect(await status()).toBe('failed');
});

test('a reminder stuck in sending is picked up again', async () => {
  await seed({ reminders: 1 });
  await env.DB.prepare("UPDATE reminders SET status = 'sending', attempts = 1, claimed_at = ?").bind(NOW).run();
  const f = ok();
  await runDue(testEnv, NOW + 60_000, f.fetch);
  expect(f.sent).toHaveLength(0);
  await runDue(testEnv, NOW + 6 * 60_000, f.fetch);
  expect(f.sent).toHaveLength(1);
});

test('someone gone quiet gets one nudge a week', async () => {
  await seed({ spokeAt: NOW - 8 * DAY });
  const f = ok();
  await runDue(testEnv, NOW, f.fetch);
  await runDue(testEnv, NOW + 60_000, f.fetch);
  await runDue(testEnv, NOW + 6 * DAY, f.fetch);
  expect(f.sent).toHaveLength(1);
  await runDue(testEnv, NOW + 7 * DAY + 60_000, f.fetch);
  expect(f.sent).toHaveLength(2);
});

test.each([
  ['at night', { spokeAt: NOW - 30 * DAY }, ist('2026-12-26T22:00')],
  ['before noon', { spokeAt: NOW - 30 * DAY }, ist('2026-12-26T11:59')],
  ['when spoken to recently', { spokeAt: NOW - 6 * DAY }, NOW],
  ['when nudges are off', { spokeAt: NOW - 90 * DAY, rhythm: 0 }, NOW],
])('no nudge %s', async (_n, o, now) => {
  await seed(o);
  const f = ok();
  await runDue(testEnv, now, f.fetch);
  expect(f.sent).toHaveLength(0);
});
