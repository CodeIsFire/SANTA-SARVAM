import { b64, unb64 } from './push';

/** Lets the app make calendars and use only those. It cannot see any other event. */
export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
const CALENDARS = 'https://www.googleapis.com/calendar/v3/calendars';
const EVENT_LENGTH = 15 * 60_000;
const LEASE = 60_000;
const RETRY = 5 * 60_000;
/** Each may take two requests, and a free Worker may make 50 in all. */
const CHANGES_PER_SYNC = 18;

export interface GoogleKeys { id: string; secret: string; tokenKey: string }
export interface Google { db: D1Database; keys: GoogleKeys; fetch: typeof fetch; now: number }

/** The Google keys are optional: without them the app simply does not offer a calendar. */
export function googleKeys(env: object): GoogleKeys | null {
  const e = env as { GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string; TOKEN_KEY?: string };
  return e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET && e.TOKEN_KEY ? { id: e.GOOGLE_CLIENT_ID, secret: e.GOOGLE_CLIENT_SECRET, tokenKey: e.TOKEN_KEY } : null;
}

export class GoogleError extends Error {
  constructor(readonly status: number, readonly revoked = false) {
    super(`Google: ${status}`);
  }
}

const aes = (key: string) => crypto.subtle.importKey('raw', Uint8Array.from(atob(key), (c) => c.charCodeAt(0)), 'AES-GCM', false, ['encrypt', 'decrypt']);
const bytes = (s: string) => new TextEncoder().encode(s);

/** Encrypts for one space: the result cannot be read if moved to another. */
export async function seal(text: string, spaceId: string, key: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bytes(spaceId) }, await aes(key), bytes(text));
  return `${b64(iv)}.${b64(new Uint8Array(sealed))}`;
}

async function unseal(sealed: string, spaceId: string, key: string): Promise<string> {
  const [iv, data] = sealed.split('.');
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv!), additionalData: bytes(spaceId) }, await aes(key), unb64(data!)));
}

export async function tokenRequest(g: Pick<Google, 'keys' | 'fetch'>, params: Record<string, string>) {
  const body = new URLSearchParams({ client_id: g.keys.id, client_secret: g.keys.secret, ...params });
  const res = await g.fetch('https://oauth2.googleapis.com/token', { method: 'POST', body });
  const data = await res.json<{ access_token?: string; refresh_token?: string; scope?: string; error?: string }>().catch(() => null);
  if (!res.ok || !data?.access_token) throw new GoogleError(res.status, data?.error === 'invalid_grant');
  return { ...data, access_token: data.access_token };
}

interface Account { space_id: string; refresh_token: string; origin: string; calendar_id: string | null; dirty: number }

/** Signs in and returns a function that calls the Calendar API. It answers with the status, and throws on trouble. */
async function signIn(g: Google, a: Account) {
  const refresh = await unseal(a.refresh_token, a.space_id, g.keys.tokenKey);
  const { access_token } = await tokenRequest(g, { grant_type: 'refresh_token', refresh_token: refresh });
  const call = async (method: string, path: string, body?: object) => {
    const res = await g.fetch(CALENDARS + path, {
      method,
      headers: { authorization: `Bearer ${access_token}`, ...(body && { 'content-type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
    if (!res.ok && ![404, 409, 410].includes(res.status)) {
      await res.body?.cancel();
      throw new GoogleError(res.status);
    }
    return res;
  };
  return { call, refresh };
}

/** Notes that something changed. True if this space has a calendar to update. */
export async function calendarChanged(db: D1Database, spaceId: string): Promise<boolean> {
  const { meta } = await db.prepare('UPDATE google_accounts SET dirty = dirty + 1 WHERE space_id = ? AND lost = 0').bind(spaceId).run();
  return meta.changes > 0;
}

/** Makes the calendar match the reminders. Never throws: whatever is left is retried by `retryCalendars`. */
export async function syncCalendar(g: Google, spaceId: string): Promise<void> {
  // One sync at a time per space, so an older one cannot overwrite a newer one.
  const claim = () =>
    g.db.prepare('UPDATE google_accounts SET busy_until = ?1 WHERE space_id = ?2 AND lost = 0 AND dirty > 0 AND busy_until <= ?3 RETURNING *')
      .bind(g.now + LEASE, spaceId, g.now).first<Account>();
  try {
    for (let round = 0; round < 3; round++) {
      const account = await claim();
      if (!account) return;
      const complete = await update(g, account);
      const { meta } = await g.db.prepare('UPDATE google_accounts SET busy_until = 0, retry_at = 0, dirty = CASE WHEN dirty = ?1 AND ?2 THEN 0 ELSE dirty END WHERE space_id = ?3 AND dirty = ?1')
        .bind(account.dirty, complete ? 1 : 0, spaceId).run();
      if (meta.changes) return;
      // Something changed meanwhile, so go again.
      await g.db.prepare('UPDATE google_accounts SET busy_until = 0 WHERE space_id = ?').bind(spaceId).run();
    }
  } catch (e) {
    const revoked = e instanceof GoogleError && e.revoked;
    console.error('google', e instanceof GoogleError ? e.status : 'failed');
    await g.db.prepare('UPDATE google_accounts SET busy_until = 0, retry_at = ?, lost = ? WHERE space_id = ?').bind(g.now + RETRY, revoked ? 1 : 0, spaceId).run();
  }
}

/** Applies the differences. False if there were more than fit in one go. */
async function update(g: Google, a: Account): Promise<boolean> {
  const { db, now } = g;
  const [wantedRows, haveRows, subs] = await db.batch([
    db.prepare("SELECT r.id, p.name, r.due_at FROM reminders r JOIN people p ON p.id = r.person_id WHERE r.space_id = ? AND r.kind = 'item' AND r.status = 'scheduled' AND r.due_at > ? ORDER BY r.due_at").bind(a.space_id, now),
    db.prepare('SELECT reminder_id AS id, name, due_at FROM calendar_events WHERE space_id = ?').bind(a.space_id),
    db.prepare('SELECT 1 FROM push_subs WHERE space_id = ? LIMIT 1').bind(a.space_id),
  ]);
  type Row = { id: string; name: string; due_at: number };
  const wanted = wantedRows!.results as Row[];
  const have = new Map((haveRows!.results as Row[]).map((e) => [e.id, e]));
  const keep = new Set(wanted.map((r) => r.id));
  const puts = wanted.filter((r) => have.get(r.id)?.due_at !== r.due_at || have.get(r.id)?.name !== r.name);
  const gone = [...have.values()].filter((e) => !keep.has(e.id));
  // An event whose time has passed is history and stays in the calendar.
  const removals = gone.filter((e) => e.due_at > now);
  const done: D1PreparedStatement[] = gone.filter((e) => e.due_at <= now).map((e) => db.prepare('DELETE FROM calendar_events WHERE reminder_id = ?').bind(e.id));
  let left = CHANGES_PER_SYNC;
  try {
    if (!puts.length && !removals.length && a.calendar_id) return true;
    const { call } = await signIn(g, a);
    let calendar = a.calendar_id;
    const makeCalendar = async () => {
      const made = await (await call('POST', '', { summary: 'Ghar Ki Baat', description: 'Reminders to call the people you love.' })).json<{ id?: string }>();
      if (!made.id) throw new GoogleError(200);
      calendar = made.id;
      await db.batch([
        db.prepare('UPDATE google_accounts SET calendar_id = ? WHERE space_id = ?').bind(calendar, a.space_id),
        db.prepare('DELETE FROM calendar_events WHERE space_id = ?').bind(a.space_id),
      ]);
    };
    if (!calendar) await makeCalendar();
    const events = () => `/${encodeURIComponent(calendar!)}/events`;

    for (const e of removals) {
      if (left-- <= 0) return false;
      await (await call('DELETE', `${events()}/${eventId(e.id)}`)).body?.cancel();
      done.push(db.prepare('DELETE FROM calendar_events WHERE reminder_id = ?').bind(e.id));
    }
    for (const r of puts) {
      if (left-- <= 0) return false;
      const event = {
        id: eventId(r.id),
        status: 'confirmed',
        summary: `Call ${r.name}`,
        description: `Hear what to ask: ${a.origin}/reminder/${r.id}?play=1`,
        start: { dateTime: new Date(r.due_at).toISOString() },
        end: { dateTime: new Date(r.due_at + EVENT_LENGTH).toISOString() },
        visibility: 'private',
        transparency: 'transparent',
        // The app's own notification is enough, when it is on.
        reminders: { useDefault: false, overrides: subs!.results.length ? [] : [{ method: 'popup', minutes: 0 }] },
      };
      const put = async () => {
        const res = await call('PUT', `${events()}/${event.id}`, event);
        await res.body?.cancel();
        return res.ok;
      };
      const post = async () => {
        const res = await call('POST', events(), event);
        await res.body?.cancel();
        return res.status;
      };
      if (!(have.has(r.id) && (await put()))) {
        const status = await post();
        // Already there: an earlier reply was lost.
        if (status === 409 && !(await put())) throw new GoogleError(409);
        if (status === 404) {
          // The user deleted the calendar in Google. Start a new one and fill it from the top.
          await makeCalendar();
          done.length = 0;
          return update(g, { ...a, calendar_id: calendar });
        }
      }
      done.push(db.prepare('INSERT OR REPLACE INTO calendar_events (reminder_id, space_id, name, due_at) VALUES (?, ?, ?, ?)').bind(r.id, a.space_id, r.name, r.due_at));
    }
    return true;
  } finally {
    if (done.length) await db.batch(done);
  }
}

/** Google allows a-v and 0-9, which a UUID without dashes fits. The same reminder always gets the same event. */
const eventId = (reminderId: string) => reminderId.replaceAll('-', '');

/** Picks up one space whose last sync did not finish. */
export async function retryCalendars(g: Google): Promise<void> {
  const next = await g.db.prepare('SELECT space_id FROM google_accounts WHERE dirty > 0 AND lost = 0 AND retry_at <= ?1 AND busy_until <= ?1 LIMIT 1').bind(g.now).first<{ space_id: string }>();
  if (next) await syncCalendar(g, next.space_id);
}

/** Deletes the app's calendar and gives up access. Throws if Google cannot be reached. */
export async function disconnect(g: Google, spaceId: string): Promise<void> {
  const account = await g.db.prepare('SELECT * FROM google_accounts WHERE space_id = ?').bind(spaceId).first<Account & { lost: number }>();
  if (!account) return;
  try {
    const { call, refresh } = await signIn(g, account);
    if (account.calendar_id) await (await call('DELETE', `/${encodeURIComponent(account.calendar_id)}`)).body?.cancel();
    const res = await g.fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: refresh }) });
    await res.body?.cancel();
  } catch (e) {
    // If access is already gone there is nothing left to give up.
    if (!(e instanceof GoogleError && e.revoked)) throw e;
  }
  await g.db.batch([
    g.db.prepare('DELETE FROM google_accounts WHERE space_id = ?').bind(spaceId),
    g.db.prepare('DELETE FROM calendar_events WHERE space_id = ?').bind(spaceId),
  ]);
}
