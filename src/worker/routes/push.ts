import { Hono } from 'hono';
import { badRequest, type Body, readBody } from '../http';
import { unb64 } from '../push';
import type { AppEnv } from '../space';

/** Real browser push services only, so the Worker cannot be pointed at other sites. */
const SERVICES = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /\.push\.apple\.com$/];

function isPushAddress(v: unknown): v is string {
  if (typeof v !== 'string' || v.length > 1000 || !URL.canParse(v)) return false;
  const url = new URL(v);
  return url.protocol === 'https:' && !url.port && SERVICES.some((s) => s.test(url.hostname));
}

function isKey(v: unknown, bytes: number): v is string {
  try {
    return typeof v === 'string' && unb64(v).length === bytes;
  } catch {
    return false;
  }
}

export const push = new Hono<AppEnv>()
  .get('/key', (c) => c.json({ key: c.env.VAPID_PUBLIC_KEY }))
  .post('/subscribe', async (c) => {
    const { endpoint, keys } = (await readBody(c)) as { endpoint: unknown; keys?: Body };
    if (!isPushAddress(endpoint) || !isKey(keys?.p256dh, 65) || !isKey(keys?.auth, 16)) throw badRequest('subscription');
    await c.env.DB.prepare('INSERT OR REPLACE INTO push_subs (endpoint, space_id, p256dh, auth) VALUES (?, ?, ?, ?)')
      .bind(endpoint, c.var.space.id, keys!.p256dh, keys!.auth)
      .run();
    return c.json({ ok: true });
  });
