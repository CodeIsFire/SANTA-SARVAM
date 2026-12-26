import { getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';

export interface Deps {
  now: () => number;
  fetch: typeof fetch;
}

export interface Space {
  id: string;
  tz: string;
}

export type AppEnv = { Bindings: Env; Variables: { space: Space; deps: Deps } };

export const COOKIE = 'gkb';

const toBase64Url = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

async function hash(token: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))));
}

export function validTimezone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

async function find(db: D1Database, token: string | undefined): Promise<Space | null> {
  if (!token) return null;
  return db.prepare('SELECT id, tz FROM spaces WHERE token_hash = ?').bind(await hash(token)).first<Space>();
}

export const requireSpace = createMiddleware<AppEnv>(async (c, next) => {
  const space = await find(c.env.DB, getCookie(c, COOKIE));
  if (!space) return c.json({ error: 'no_space' }, 401);
  c.set('space', space);
  await next();
});

/** Returns the caller's space, making one if needed, and keeps its timezone current. */
export const openSpace = createMiddleware<AppEnv>(async (c) => {
  const { tz } = await c.req.json<{ tz?: unknown }>().catch(() => ({ tz: undefined }));
  if (!validTimezone(tz)) return c.json({ error: 'bad_timezone' }, 400);
  let token = getCookie(c, COOKIE);
  const existing = await find(c.env.DB, token);
  if (existing) {
    if (existing.tz !== tz) await c.env.DB.prepare('UPDATE spaces SET tz = ? WHERE id = ?').bind(tz, existing.id).run();
  } else {
    token = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    await c.env.DB.prepare('INSERT INTO spaces (id, token_hash, tz, created_at) VALUES (?, ?, ?, ?)')
      .bind(crypto.randomUUID(), await hash(token), tz, c.var.deps.now())
      .run();
  }
  setCookie(c, COOKIE, token!, { httpOnly: true, secure: true, sameSite: 'Lax', path: '/', maxAge: 34_560_000 });
  return c.json({ ok: true });
});
