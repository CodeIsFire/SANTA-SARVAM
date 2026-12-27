import { env as base } from 'cloudflare:test';
import { beforeEach, describe, expect, test } from 'vitest';
import { runDue } from '../src/worker/reminders';
import { fakeFetch } from './fake';
import { client, ist, NOW } from './helpers';

const env = { ...base, GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'shh', TOKEN_KEY: btoa('k'.repeat(32)) };
const SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
beforeEach(async () => { await base.DB.exec('DELETE FROM spaces; DELETE FROM usage;'); });

/** A small Google: signs in, and keeps calendars and events. */
function google() {
  const g = { down: false, revoked: false, scope: SCOPE, calendars: new Map<string, Map<string, any>>(), made: 0 };
  const f = fakeFetch((r) => {
    if (g.down) return new Response('', { status: 503 });
    if (r.url === 'https://oauth2.googleapis.com/token') {
      const form = r.body as URLSearchParams;
      if (form.get('grant_type') === 'authorization_code') return Response.json({ access_token: 'at', refresh_token: 'secret-refresh', scope: g.scope });
      return g.revoked ? Response.json({ error: 'invalid_grant' }, { status: 400 }) : Response.json({ access_token: 'at' });
    }
    if (r.url.startsWith('https://oauth2.googleapis.com/revoke')) return new Response('');
    const path = r.url.replace('https://www.googleapis.com/calendar/v3/calendars', '').split('/').filter(Boolean);
    if (!path.length) { const id = `cal${++g.made}`; g.calendars.set(id, new Map()); return Response.json({ id }); }
    const events = g.calendars.get(path[0]!);
    if (!events) return new Response('', { status: 404 });
    if (path.length === 1) { g.calendars.delete(path[0]!); return new Response(null, { status: 204 }); }
    if (r.method === 'POST') {
      const e = r.body as { id: string };
      if (events.has(e.id)) return new Response('', { status: 409 });
      events.set(e.id, e);
      return Response.json(e);
    }
    if (!events.has(path[2]!)) return new Response('', { status: 404 });
    if (r.method === 'DELETE') { events.delete(path[2]!); return new Response(null, { status: 204 }); }
    events.set(path[2]!, r.body);
    return Response.json(r.body);
  });
  // Saving a note also asks Sarvam to reword reminders. Only what goes to Google is recorded here.
  const fetcher = ((url: string, init?: RequestInit) =>
    new URL(url).host === 'api.sarvam.ai' ? Promise.resolve(new Response('', { status: 500 })) : f.fetch(url, init)) as typeof fetch;
  return { sent: f.sent, fetch: fetcher, g, events: () => [...g.calendars.values()].flatMap((c) => [...c.values()]) };
}

async function setup(over: { env?: object } = {}) {
  const goog = google();
  const time = { now: NOW };
  const c = client({ fetch: goog.fetch, env, now: () => time.now, ...over });
  await c.open();
  const { id } = await (await c.call('POST', '/api/people', { name: 'Maa', lang: 'en', rhythmDays: 7 })).json<{ id: string }>();
  const save = (at = ist('2026-12-31T19:00')) => c.call('POST', '/api/notes', {
    id: crypto.randomUUID(), personId: id, lang: 'en', text: 'Biopsy on Thursday',
    draft: { summary: 'Biopsy', askNext: [], items: [{ text: 'Biopsy', eventDate: null, remind: 'after', reminderLine: 'Ask about the biopsy.', followup: 'yes', urgency: 2, tone: 'gentle', remindAt: at }] },
  });
  const connect = async () => {
    const to = new URL((await c.call('GET', '/api/google/connect')).headers.get('location')!);
    return { to, back: await c.call('GET', `/api/google/callback?code=abc&state=${to.searchParams.get('state')}`) };
  };
  const status = async () => (await (await c.call('GET', '/api/google')).json<{ calendar: string }>()).calendar;
  const person = async () => (await c.call('GET', `/api/people/${id}`)).json<{ upcoming: { id: string }[]; items: { id: string }[] }>();
  const cron = () => runDue(env as unknown as Env, time.now, goog.fetch);
  return { ...c, ...goog, time, id, save, connect, status, person, cron };
}

describe('connecting Google Calendar', () => {
  test('asks only for a calendar of its own', async () => {
    const c = await setup();
    const { to, back } = await c.connect();
    expect(to.origin + to.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(to.searchParams)).toMatchObject({ client_id: 'cid', scope: SCOPE, access_type: 'offline', code_challenge_method: 'S256', redirect_uri: 'http://localhost/api/google/callback' });
    expect(back.headers.get('location')).toBe('/settings?google=on');
    expect(await c.status()).toBe('on');
  });

  test('the sign-in is stored unreadable', async () => {
    const c = await setup();
    await c.connect();
    const row = await base.DB.prepare('SELECT * FROM google_accounts').first();
    expect(row).toBeTruthy();
    expect(JSON.stringify(row)).not.toContain('secret-refresh');
  });

  test.each(['wrong', ''])('a reply with state "%s" is refused', async (state) => {
    const c = await setup();
    await c.call('GET', '/api/google/connect');
    expect((await c.call('GET', `/api/google/callback?code=abc&state=${state}`)).headers.get('location')).toBe('/settings?google=failed');
    expect(await c.status()).toBe('off');
    expect(c.sent).toHaveLength(0);
  });

  test('a reply nobody asked for is refused', async () => {
    const c = await setup();
    expect((await c.call('GET', '/api/google/callback?code=abc&state=')).headers.get('location')).toBe('/settings?google=failed');
    expect(c.sent).toHaveLength(0);
  });

  test('saying no, or leaving the calendar box unticked, connects nothing', async () => {
    const c = await setup();
    await c.call('GET', '/api/google/connect');
    expect((await c.call('GET', '/api/google/callback?error=access_denied')).headers.get('location')).toBe('/settings?google=cancelled');
    c.g.scope = '';
    expect((await c.connect()).back.headers.get('location')).toBe('/settings?google=cancelled');
    expect(await c.status()).toBe('off');
  });

  test('without Google keys it is not offered', async () => {
    const c = await setup({ env: base });
    expect(await (await c.call('GET', '/api/google')).json()).toEqual({ available: false, calendar: 'off' });
    expect((await c.call('GET', '/api/google/connect')).status).toBe(404);
  });
});

describe('keeping the calendar in step', () => {
  test('reminders made before and after connecting both appear, by name only', async () => {
    const c = await setup();
    await c.save();
    await c.connect();
    await c.save(ist('2027-01-02T19:00'));
    expect(c.events()).toHaveLength(2);
    expect(c.events()[0]).toMatchObject({ summary: 'Call Maa', visibility: 'private', start: { dateTime: '2026-12-31T13:30:00.000Z' }, end: { dateTime: '2026-12-31T13:45:00.000Z' } });
    expect(c.events()[0].description).toContain(`http://localhost/reminder/${(await c.person()).upcoming[0]!.id}`);
    expect(JSON.stringify(c.sent.map((s) => s.body instanceof URLSearchParams ? String(s.body) : s.body))).not.toMatch(/biopsy/i);
  });

  test('nothing changed means nothing sent', async () => {
    const c = await setup();
    await c.connect();
    await c.save();
    await c.call('POST', `/api/people/${c.id}/spoke`);
    const calls = c.sent.filter((s) => s.url.includes('/events')).length;
    await c.call('POST', `/api/people/${c.id}/spoke`);
    expect(c.sent.filter((s) => s.url.includes('/events'))).toHaveLength(calls);
    const all = c.sent.length;
    await c.cron();
    expect(c.sent).toHaveLength(all);
  });

  test('snoozing moves it, a new name renames it', async () => {
    const c = await setup();
    await c.connect();
    await c.save();
    await c.call('POST', `/api/reminders/${(await c.person()).upcoming[0]!.id}/snooze`);
    expect(c.events()).toMatchObject([{ start: { dateTime: '2026-12-27T06:30:00.000Z' } }]);
    await c.call('PATCH', `/api/people/${c.id}`, { name: 'Amma', lang: 'en', rhythmDays: 7 });
    expect(c.events()).toMatchObject([{ summary: 'Call Amma' }]);
  });

  test.each(['reminder', 'item', 'person'])('finishing or deleting the %s early removes it', async (what) => {
    const c = await setup();
    await c.connect();
    await c.save();
    const p = await c.person();
    if (what === 'reminder') await c.call('POST', `/api/reminders/${p.upcoming[0]!.id}/done`);
    if (what === 'item') await c.call('POST', `/api/items/${p.items[0]!.id}/done`);
    if (what === 'person') await c.call('DELETE', `/api/people/${c.id}`);
    expect(c.events()).toEqual([]);
  });

  test('one that has passed stays as history', async () => {
    const c = await setup();
    await c.connect();
    await c.save();
    const { id } = (await c.person()).upcoming[0]!;
    c.time.now = ist('2026-12-31T19:01');
    await c.cron();
    await c.call('POST', `/api/reminders/${id}/done`);
    expect(c.events()).toHaveLength(1);
  });

  test('if Google is down the note is still saved, and the calendar catches up', async () => {
    const c = await setup();
    await c.connect();
    c.g.down = true;
    expect((await c.save()).status).toBe(200);
    c.g.down = false;
    c.time.now += 10 * 60_000;
    await c.cron();
    expect(c.events()).toHaveLength(1);
  });

  test('a lost reply does not create a second event', async () => {
    const c = await setup();
    await c.connect();
    await c.save();
    await base.DB.exec('DELETE FROM calendar_events');
    await c.call('POST', `/api/people/${c.id}/spoke`);
    expect(c.events()).toHaveLength(1);
  });

  test('if the user deletes the calendar in Google, a new one is made', async () => {
    const c = await setup();
    await c.connect();
    await c.save();
    c.g.calendars.clear();
    await c.save(ist('2027-01-02T19:00'));
    expect(c.g.calendars.size).toBe(1);
    expect(c.events()).toHaveLength(2);
  });

  test('access removed at Google is shown, not retried forever', async () => {
    const c = await setup();
    await c.connect();
    c.g.revoked = true;
    expect((await c.save()).status).toBe(200);
    expect(await c.status()).toBe('lost');
    const calls = c.sent.length;
    c.time.now += 3_600_000;
    await c.cron();
    expect(c.sent).toHaveLength(calls);
    c.g.revoked = false;
    await c.connect();
    expect(await c.status()).toBe('on');
    expect(c.events()).toHaveLength(1);
  });

  test("one space's reminders never reach another's calendar", async () => {
    const a = await setup();
    await a.connect();
    const b = await setup();
    await b.save();
    expect(await b.status()).toBe('off');
    expect(a.events()).toEqual([]);
    expect(b.sent).toHaveLength(0);
  });
});

describe('disconnecting', () => {
  test('removes the calendar and gives up access', async () => {
    const c = await setup();
    await c.connect();
    await c.save();
    expect((await c.call('DELETE', '/api/google')).status).toBe(200);
    expect(c.g.calendars.size).toBe(0);
    expect(c.sent.some((s) => s.url.includes('/revoke'))).toBe(true);
    expect(await c.status()).toBe('off');
    expect((await c.person()).upcoming).toHaveLength(1);
  });

  test('if Google is down it stays connected so you can try again', async () => {
    const c = await setup();
    await c.connect();
    c.g.down = true;
    expect((await c.call('DELETE', '/api/google')).status).toBe(503);
    expect(await c.status()).toBe('on');
  });

  test.each([false, true])('"delete everything" always works (Google down: %s)', async (down) => {
    const c = await setup();
    await c.connect();
    await c.save();
    c.g.down = down;
    expect((await c.call('DELETE', '/api/space')).status).toBe(200);
    expect(c.g.calendars.size).toBe(down ? 1 : 0);
    for (const t of ['spaces', 'google_accounts', 'calendar_events']) expect((await base.DB.prepare(`SELECT count(*) n FROM ${t}`).first<{ n: number }>())!.n).toBe(0);
  });
});
