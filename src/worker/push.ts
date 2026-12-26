// Web Push with WebCrypto only: RFC 8291 (encryption) and RFC 8292 (VAPID).

export interface Subscription { endpoint: string; p256dh: string; auth: string }
export interface Vapid { publicKey: string; privateKey: string; subject: string }

const utf8 = new TextEncoder();
const P256 = { name: 'ECDH', namedCurve: 'P-256' };

export const b64 = (b: Uint8Array): string =>
  btoa(String.fromCharCode(...b)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
export const unb64 = (s: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

function concat(...arrays: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of arrays) {
    out.set(a, at);
    at += a.length;
  }
  return out;
}

async function hkdf(ikm: BufferSource, salt: BufferSource, info: BufferSource, bytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

export interface SenderKeys { privateKey: CryptoKey; publicRaw: Uint8Array; salt: Uint8Array<ArrayBuffer> }

async function freshKeys(): Promise<SenderKeys> {
  const pair = (await crypto.subtle.generateKey(P256, true, ['deriveBits'])) as CryptoKeyPair;
  return {
    privateKey: pair.privateKey,
    publicRaw: new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer),
    salt: crypto.getRandomValues(new Uint8Array(16)),
  };
}

export async function encrypt(plain: Uint8Array, sub: Pick<Subscription, 'p256dh' | 'auth'>, sender?: SenderKeys): Promise<Uint8Array<ArrayBuffer>> {
  const { privateKey, publicRaw, salt } = sender ?? (await freshKeys());
  const theirs = unb64(sub.p256dh);
  const theirKey = await crypto.subtle.importKey('raw', theirs, P256, false, []);
  // The Workers types call this field `$public`; the runtime uses the standard `public`.
  const agreed = { name: 'ECDH', public: theirKey } as unknown as SubtleCryptoDeriveKeyAlgorithm;
  const secret = await crypto.subtle.deriveBits(agreed, privateKey, 256);
  const ikm = await hkdf(secret, unb64(sub.auth), concat(utf8.encode('WebPush: info\0'), theirs, publicRaw), 32);
  const [key, iv] = await Promise.all([
    hkdf(ikm, salt, utf8.encode('Content-Encoding: aes128gcm\0'), 16),
    hkdf(ikm, salt, utf8.encode('Content-Encoding: nonce\0'), 12),
  ]);
  const aes = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  // 0x02 marks the last record.
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, concat(plain, new Uint8Array([2])));
  const recordSize = new Uint8Array([0, 0, 16, 0]); // 4096
  return concat(salt, recordSize, new Uint8Array([publicRaw.length]), publicRaw, new Uint8Array(sealed));
}

export async function vapidHeader(endpoint: string, vapid: Vapid, now: number): Promise<string> {
  const pub = unb64(vapid.publicKey);
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x: b64(pub.slice(1, 33)), y: b64(pub.slice(33)), d: vapid.privateKey },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const part = (o: object) => b64(utf8.encode(JSON.stringify(o)));
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: vapid.subject };
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part(claims)}`;
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8.encode(unsigned));
  return `vapid t=${unsigned}.${b64(new Uint8Array(signature))}, k=${vapid.publicKey}`;
}

export type PushResult = 'ok' | 'gone' | 'failed';

/** Returns a sender that signs once per push service, to save CPU time. */
export function pushSender(vapid: Vapid, now: number, fetcher: typeof fetch) {
  const headers = new Map<string, Promise<string>>();
  return async (sub: Subscription, payload: object): Promise<PushResult> => {
    try {
      const { origin } = new URL(sub.endpoint);
      if (!headers.has(origin)) headers.set(origin, vapidHeader(sub.endpoint, vapid, now));
      const res = await fetcher(sub.endpoint, {
        method: 'POST',
        headers: {
          authorization: await headers.get(origin)!,
          'content-encoding': 'aes128gcm',
          'content-type': 'application/octet-stream',
          ttl: '86400',
          urgency: 'high',
        },
        body: await encrypt(utf8.encode(JSON.stringify(payload)), sub),
      });
      await res.body?.cancel();
      if (res.ok) return 'ok';
      return res.status === 404 || res.status === 410 ? 'gone' : 'failed';
    } catch {
      return 'failed';
    }
  };
}
