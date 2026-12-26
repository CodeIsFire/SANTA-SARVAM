import { env } from 'cloudflare:test';
import { expect, test } from 'vitest';
import { useQuota } from '../src/worker/limits';
import { client, NOW } from './helpers';

test('opening a space sets a private cookie and stores only its hash', async () => {
  const c = client();
  const res = await c.open();
  expect(res.status).toBe(200);
  const header = res.headers.get('set-cookie')!;
  expect(header).toMatch(/HttpOnly/i);
  expect(header).toMatch(/Secure/i);
  expect(header).toMatch(/SameSite=Lax/i);
  const token = c.cookie().split('=')[1]!;
  expect(token.length).toBeGreaterThanOrEqual(43);
  const rows = await env.DB.prepare('SELECT * FROM spaces').all();
  expect(JSON.stringify(rows.results)).not.toContain(token);
  expect((await c.call('GET', '/api/home')).status).toBe(200);
});

test('opening again keeps the same space', async () => {
  const c = client();
  await c.open();
  const before = c.cookie();
  await c.open();
  expect(c.cookie()).toBe(before);
});

test('an unknown timezone is refused', async () => {
  expect((await client().call('POST', '/api/space', { tz: 'Mars/Base' })).status).toBe(400);
});

test('requests without a valid cookie are refused', async () => {
  expect((await client().call('GET', '/api/home')).status).toBe(401);
});

test('a space gets 60 AI calls a day, then more the next UTC day', async () => {
  for (let i = 0; i < 60; i++) expect(await useQuota(env.DB, 'q1', NOW)).toBe(true);
  expect(await useQuota(env.DB, 'q1', NOW)).toBe(false);
  expect(await useQuota(env.DB, 'q2', NOW)).toBe(true);
  expect(await useQuota(env.DB, 'q1', NOW + 86_400_000)).toBe(true);
});

test('all spaces together stop at 1500 a day', async () => {
  const day = NOW + 5 * 86_400_000;
  await env.DB.prepare("INSERT INTO usage VALUES (?, '*', 1499)").bind(new Date(day).toISOString().slice(0, 10)).run();
  expect(await useQuota(env.DB, 'q3', day)).toBe(true);
  expect(await useQuota(env.DB, 'q3', day)).toBe(false);
});
