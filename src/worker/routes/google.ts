import { type Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import { calendarChanged, CALENDAR_SCOPE, disconnect, type Google, googleKeys, GoogleError, seal, syncCalendar, tokenRequest } from '../google';
import { ApiError, notFound } from '../http';
import { b64 } from '../push';
import type { AppEnv } from '../space';

const COOKIE = 'gkb_google';
const COOKIE_PATH = '/api/google';

export function googleFor(c: Context<AppEnv>): Google | null {
  const keys = googleKeys(c.env);
  return keys && { db: c.env.DB, keys, fetch: c.var.deps.fetch, now: c.var.deps.now() };
}

/** After any change, brings the calendar up to date in the background, so nobody waits for Google. */
export const keepCalendar = createMiddleware<AppEnv>(async (c, next) => {
  await next();
  if (c.req.method === 'GET' || !c.res.ok) return;
  const google = googleFor(c);
  if (google && (await calendarChanged(google.db, c.var.space.id))) c.executionCtx.waitUntil(syncCalendar(google, c.var.space.id));
});

const random = () => b64(crypto.getRandomValues(new Uint8Array(32)));
const callback = (c: Context<AppEnv>) => `${new URL(c.req.url).origin}/api/google/callback`;

export const google = new Hono<AppEnv>()
  .get('/', async (c) => {
    const keys = googleKeys(c.env);
    if (!keys) return c.json({ available: false, calendar: 'off' });
    const row = await c.env.DB.prepare('SELECT lost FROM google_accounts WHERE space_id = ?').bind(c.var.space.id).first<{ lost: number }>();
    return c.json({ available: true, calendar: !row ? 'off' : row.lost ? 'lost' : 'on', clientId: keys.id });
  })
  .get('/connect', async (c) => {
    const keys = googleKeys(c.env);
    if (!keys) throw notFound();
    const state = random();
    const verifier = random();
    setCookie(c, COOKIE, `${state}.${verifier}`, { httpOnly: true, secure: true, sameSite: 'Lax', path: COOKIE_PATH, maxAge: 600 });
    const challenge = b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
    const query = new URLSearchParams({
      client_id: keys.id, redirect_uri: callback(c), response_type: 'code', scope: CALENDAR_SCOPE, state,
      code_challenge: challenge, code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent',
    });
    return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${query}`);
  })
  .get('/callback', async (c) => {
    const g = googleFor(c);
    if (!g) throw notFound();
    const [state, verifier] = (getCookie(c, COOKIE) ?? '').split('.');
    deleteCookie(c, COOKIE, { path: COOKIE_PATH, secure: true });
    const back = (result: string) => c.redirect(`/settings?google=${result}`);
    if (c.req.query('error')) return back('cancelled');
    const code = c.req.query('code');
    // Only the browser that started this sign-in may finish it.
    if (!code || !state || !verifier || c.req.query('state') !== state) return back('failed');
    try {
      const token = await tokenRequest(g, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: callback(c) });
      if (!token.scope?.split(' ').includes(CALENDAR_SCOPE)) return back('cancelled');
      if (!token.refresh_token) return back('failed');
      await g.db.prepare(
        `INSERT INTO google_accounts (space_id, refresh_token, origin) VALUES (?1, ?2, ?3)
         ON CONFLICT (space_id) DO UPDATE SET refresh_token = ?2, origin = ?3, lost = 0, dirty = dirty + 1, retry_at = 0`,
      ).bind(c.var.space.id, await seal(token.refresh_token, c.var.space.id, g.keys.tokenKey), new URL(c.req.url).origin).run();
    } catch (e) {
      console.error('google sign-in', e instanceof GoogleError ? e.status : 'failed');
      return back('failed');
    }
    c.executionCtx.waitUntil(syncCalendar(g, c.var.space.id));
    return back('on');
  })
  .delete('/', async (c) => {
    const g = googleFor(c);
    if (!g) throw notFound();
    try {
      await disconnect(g, c.var.space.id);
    } catch (e) {
      console.error('google', e instanceof GoogleError ? e.status : 'failed');
      throw new ApiError(503, 'google');
    }
    return c.json({ ok: true });
  });
