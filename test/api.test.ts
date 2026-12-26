import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, test } from 'vitest';
import type { Draft } from '../src/shared/types';
import { chat, fakeFetch } from './fake';
import { client, ist, NOW } from './helpers';

beforeEach(async () => { await env.DB.exec('DELETE FROM spaces; DELETE FROM usage;'); });

const draft = (over: Partial<Draft['items'][0]> = {}): Draft => ({
  summary: 'Knee pain is back.',
  items: [{ text: 'Doctor visit', eventDate: '2026-12-31', remind: 'after', reminderLine: 'Ask Maa about the doctor.', followup: 'yes', urgency: 2, tone: 'warm', remindAt: ist('2026-12-31T19:00'), ...over }],
  askNext: ['How is the knee?'],
});

/** Answers as every Sarvam product would. */
const sarvamFake = (over: { prism?: () => Response; dictate?: object } = {}) =>
  fakeFetch((r) => {
    if (r.url.endsWith('/v2/dictate')) return Response.json({ text: 'Doctor on Thursday', degraded: null, ...over.dictate });
    if (r.url.includes('/v2/dictate/jobs')) {
      if (r.method === 'POST') return Response.json({ job_id: 'job1' });
      return r.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ job_state: 'Completed', result: { text: 'Long', degraded: null } });
    }
    if (r.url.endsWith('/v2/systemone')) return over.prism?.() ?? Response.json({ answers: { follow_0: { noul: 0.9 }, urgency_0: { score: 2 }, tone_0: { choice: 'gentle', confidence: 0.9, probabilities: { gentle: 0.95 } } } });
    if (r.url.endsWith('/text-to-speech')) return Response.json({ audios: [btoa('sound')] });
    const body = r.body as { response_format?: object };
    return body.response_format
      ? chat({ summary: 'Doctor soon', items: [{ text: 'Doctor visit', event_date: '2026-12-31', day_words: 'Thursday', remind: 'after', reminder_line: 'Ask Maa.' }], ask_next: [] })
      : chat('Maa has a doctor visit on Thursday.');
  });

async function withMaa(opts: Parameters<typeof client>[0] = {}) {
  const c = client(opts);
  await c.open();
  const { id } = await (await c.call('POST', '/api/people', { name: ' Maa ', lang: 'en', rhythmDays: 7 })).json<{ id: string }>();
  const save = (d: unknown = draft(), id2: string = crypto.randomUUID()) =>
    c.call('POST', '/api/notes', { id: id2, personId: id, lang: 'en', text: 'Doctor on Thursday', draft: d });
  const home = async () => (await c.call('GET', '/api/home')).json<{ people: Record<string, unknown>[]; due: { id: string; name: string; line: string }[] }>();
  const person = async () => (await c.call('GET', `/api/people/${id}`)).json<{ lastSpokeAt: number; items: { id: string; text: string }[]; notes: unknown[]; upcoming: { id: string; dueAt: number }[] }>();
  return { ...c, id, save, home, person };
}

const recording = (personId: string, seconds: number, file = new Blob(['x'], { type: 'audio/webm' })) => {
  const f = new FormData();
  f.set('file', file, 'note.webm');
  f.set('personId', personId);
  f.set('lang', 'hi');
  f.set('seconds', String(seconds));
  return f;
};

describe('people', () => {
  test('are added, changed and removed', async () => {
    const c = await withMaa();
    expect((await c.home()).people).toMatchObject([{ name: 'Maa', rhythmDays: 7, lastSpokeAt: null }]);
    expect((await c.call('PATCH', `/api/people/${c.id}`, { name: 'Amma', lang: 'hi', rhythmDays: 3, phone: '+91 98765 43210' })).status).toBe(200);
    expect((await c.home()).people).toMatchObject([{ name: 'Amma', rhythmDays: 3, lang: 'hi' }]);
    await c.call('DELETE', `/api/people/${c.id}`);
    expect((await c.home()).people).toEqual([]);
  });

  test.each([{ name: ' ' }, { name: 'x'.repeat(41) }, { name: 'A', rhythmDays: -1 }, { name: 'A', lang: 'fr' }, { name: 'A', phone: 'javascript:alert(1)' }])('refuses %j', async (body) => {
    const c = client();
    await c.open();
    expect((await c.call('POST', '/api/people', { lang: 'en', rhythmDays: 7, ...body })).status).toBe(400);
  });

  test('"we spoke" resets the clock and clears a nudge', async () => {
    const c = await withMaa();
    await env.DB.prepare("INSERT INTO reminders (id, space_id, person_id, kind, line, lang, due_at, status) SELECT 'n', space_id, id, 'nudge', 'call?', 'en', 1, 'sent' FROM people").run();
    expect((await c.home()).due).toHaveLength(1);
    await c.call('POST', `/api/people/${c.id}/spoke`);
    const home = await c.home();
    expect(home.due).toEqual([]);
    expect(home.people[0]!.lastSpokeAt).toBe(NOW);
  });
});

describe('turning speech into a draft', () => {
  test('a short recording comes straight back as text', async () => {
    const c = await withMaa({ fetch: sarvamFake().fetch });
    expect(await (await c.call('POST', '/api/notes/transcribe', recording(c.id, 20))).json()).toEqual({ text: 'Doctor on Thursday', degraded: false });
  });

  test('a longer one becomes a job only its own space can read', async () => {
    const f = sarvamFake();
    const c = await withMaa({ fetch: f.fetch });
    expect(await (await c.call('POST', '/api/notes/transcribe', recording(c.id, 60))).json()).toEqual({ jobId: 'job1' });
    const other = await withMaa({ fetch: f.fetch });
    expect((await other.call('GET', '/api/notes/jobs/job1')).status).toBe(404);
    expect(await (await c.call('GET', '/api/notes/jobs/job1')).json()).toEqual({ text: 'Long', degraded: false });
  });

  test('silence is reported, not interpreted', async () => {
    const c = await withMaa({ fetch: sarvamFake({ dictate: { text: ' ' } }).fetch });
    const res = await c.call('POST', '/api/notes/transcribe', recording(c.id, 5));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'nothing_heard' });
  });

  test('over 2 minutes or over 5 MB is refused before calling Sarvam', async () => {
    const c = await withMaa();
    expect((await c.call('POST', '/api/notes/transcribe', recording(c.id, 125))).status).toBe(400);
    expect((await c.call('POST', '/api/notes/transcribe', recording(c.id, 20, new Blob([new Uint8Array(5_000_001)])))).status).toBe(400);
  });

  test('a note becomes items with a decision and a time', async () => {
    const c = await withMaa({ fetch: sarvamFake().fetch });
    const d = await (await c.call('POST', '/api/notes/understand', { personId: c.id, lang: 'en', text: 'Doctor on Thursday' })).json<Draft>();
    expect(d.items).toEqual([{ text: 'Doctor visit', eventDate: '2026-12-31', remind: 'after', reminderLine: 'Ask Maa.', followup: 'yes', urgency: 2, tone: 'gentle', remindAt: ist('2026-12-31T19:00') }]);
  });

  test('if Prism fails, the user is asked instead of losing the note', async () => {
    const c = await withMaa({ fetch: sarvamFake({ prism: () => new Response('', { status: 500 }) }).fetch });
    const d = await (await c.call('POST', '/api/notes/understand', { personId: c.id, lang: 'en', text: 'x' })).json<Draft>();
    expect(d.items[0]!.followup).toBe('ask');
  });

  test('past the daily limit nothing is sent to Sarvam', async () => {
    const c = await withMaa();
    await env.DB.prepare("INSERT INTO usage SELECT '2026-12-26', id, 60 FROM spaces").run();
    const res = await c.call('POST', '/api/notes/understand', { personId: c.id, lang: 'en', text: 'x' });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'limit' });
  });

  test('running out of credits is named', async () => {
    const c = await withMaa({ fetch: fakeFetch(() => new Response('', { status: 402 })).fetch });
    const res = await c.call('POST', '/api/notes/understand', { personId: c.id, lang: 'en', text: 'x' });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'credits' });
  });
});

describe('saving', () => {
  test('stores the note, sets the reminder and the last call', async () => {
    const c = await withMaa();
    expect((await c.save()).status).toBe(200);
    expect(await c.person()).toMatchObject({ lastSpokeAt: NOW, items: [{ text: 'Doctor visit' }], upcoming: [{ dueAt: ist('2026-12-31T19:00') }] });
  });

  test('a double tap saves once', async () => {
    const c = await withMaa();
    const id = crypto.randomUUID();
    const both = await Promise.all([c.save(draft(), id), c.save(draft(), id)]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    const p = await c.person();
    expect(p.notes).toHaveLength(1);
    expect(p.upcoming).toHaveLength(1);
  });

  test.each(['no', 'ask'] as const)('followup %s sets no reminder', async (followup) => {
    const c = await withMaa();
    await c.save(draft({ followup }));
    const p = await c.person();
    expect(p.items).toHaveLength(1);
    expect(p.upcoming).toHaveLength(0);
  });

  test('a time that slipped into the past while reviewing is due now', async () => {
    const c = await withMaa();
    await c.save(draft({ remindAt: NOW - 300_000 }));
    expect((await c.home()).due).toMatchObject([{ name: 'Maa', line: 'Ask Maa about the doctor.' }]);
  });

  test.each([{ remindAt: 'soon' }, { remindAt: NOW + 500 * 86_400_000 }, { eventDate: '2026-02-31' }, { text: '' }, { urgency: 9 }, { tone: 'angry' }])('refuses %j', async (over) => {
    const c = await withMaa();
    expect((await c.save(draft(over as never))).status).toBe(400);
  });
});

describe('reminders', () => {
  async function due(opts: Parameters<typeof client>[0] = {}) {
    const c = await withMaa(opts);
    await c.save(draft({ remindAt: NOW }));
    return { ...c, rid: (await c.home()).due[0]!.id };
  }

  test('done finishes the reminder and its item', async () => {
    const c = await due();
    await c.call('POST', `/api/reminders/${c.rid}/done`);
    expect((await c.home()).due).toEqual([]);
    expect((await c.person()).items).toEqual([]);
  });

  test('tomorrow moves it to 7 pm tomorrow', async () => {
    const c = await due();
    await c.call('POST', `/api/reminders/${c.rid}/snooze`);
    expect((await c.person()).upcoming).toMatchObject([{ id: c.rid, dueAt: ist('2026-12-27T19:00') }]);
  });

  test('its audio is made once, then reused', async () => {
    const f = sarvamFake();
    const c = await due({ fetch: f.fetch });
    const { audioUrl } = await (await c.call('GET', `/api/reminders/${c.rid}`)).json<{ audioUrl: string }>();
    for (let i = 0; i < 2; i++) {
      const res = await c.call('GET', audioUrl);
      expect(res.headers.get('content-type')).toBe('audio/mpeg');
      expect(new TextDecoder().decode(await res.arrayBuffer())).toBe('sound');
    }
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]!.body).toMatchObject({ text: 'Ask Maa about the doctor.' });
    // As text, because D1 turns bytes into a list of numbers, which is slow for a long brief.
    expect((await env.DB.prepare('SELECT typeof(bytes) t FROM audio_cache').first<{ t: string }>())!.t).toBe('text');
  });

  test('audio saved as bytes by an earlier version still plays', async () => {
    const c = await due();
    const { audioUrl } = await (await c.call('GET', `/api/reminders/${c.rid}`)).json<{ audioUrl: string }>();
    await env.DB.prepare('UPDATE audio_cache SET bytes = ?').bind(new TextEncoder().encode('old')).run();
    expect(await (await c.call('GET', audioUrl)).text()).toBe('old');
  });
});

test.each([
  ['bytes=0-1', 206, 'so', 'bytes 0-1/5'],
  ['bytes=2-', 206, 'und', 'bytes 2-4/5'],
  ['bytes=0-99', 206, 'sound', 'bytes 0-4/5'],
  ['bytes=9-', 416, '', 'bytes */5'],
])('iPhones can ask for part of the audio: %s', async (range, status, body, contentRange) => {
  const c = await withMaa({ fetch: sarvamFake().fetch });
  await c.save(draft({ remindAt: NOW }));
  const { audioUrl } = await (await c.call('GET', `/api/reminders/${(await c.home()).due[0]!.id}`)).json<{ audioUrl: string }>();
  const res = await c.call('GET', audioUrl, undefined, { range });
  expect(res.status).toBe(status);
  expect(res.headers.get('content-range')).toBe(contentRange);
  expect(new TextDecoder().decode(await res.arrayBuffer())).toBe(body);
});

describe('the voice fits the news', () => {
  const spoken = (f: ReturnType<typeof sarvamFake>) => JSON.stringify(f.sent.filter((s) => s.url.endsWith('/text-to-speech')).map(({ body }) => ({ ...(body as object), text: '' })));
  const reminder = async (tone?: string) => {
    const f = sarvamFake();
    const c = await withMaa({ fetch: f.fetch });
    expect((await c.save(draft({ remindAt: NOW, tone } as never))).status).toBe(200);
    const { audioUrl } = await (await c.call('GET', `/api/reminders/${(await c.home()).due[0]!.id}`)).json<{ audioUrl: string }>();
    await c.call('GET', audioUrl);
    return spoken(f);
  };

  test('a reminder is read in the tone it was saved with', async () => {
    expect(await reminder('gentle')).not.toBe(await reminder('cheerful'));
  });

  test('a draft from before tones existed is read warmly', async () => {
    expect(await reminder(undefined)).toBe(await reminder('warm'));
  });

  const briefVoice = async (...tones: string[]) => {
    const f = sarvamFake();
    const c = await withMaa({ fetch: f.fetch });
    for (const tone of tones) await c.save(draft({ tone } as never));
    const { audioUrl } = await (await c.call('POST', `/api/people/${c.id}/brief`)).json<{ audioUrl: string }>();
    await c.call('GET', audioUrl);
    return spoken(f);
  };

  test('one worry makes the whole brief gentle', async () => {
    expect(await briefVoice('cheerful', 'gentle', 'encouraging')).toBe(await briefVoice('gentle'));
    expect(await briefVoice('cheerful', 'encouraging')).toBe(await briefVoice('encouraging'));
    expect(await briefVoice('warm', 'cheerful')).toBe(await briefVoice('cheerful'));
  });
});

describe('adding contacts', () => {
  const add = async (c: { call: ReturnType<typeof client>['call'] }, ...list: unknown[]) => c.call('POST', '/api/people/import', { people: list });

  test('several at once, ready to use', async () => {
    const c = await withMaa();
    const res = await add(c, { name: 'Riya', phone: '+91 98765 43210' }, { name: 'Kabir', phone: '' });
    expect(await res.json()).toEqual({ added: [expect.any(String), expect.any(String)], skipped: [] });
    expect((await c.home()).people).toMatchObject([{ name: 'Maa' }, { name: 'Riya', lang: 'hi', rhythmDays: 7 }, { name: 'Kabir' }]);
  });

  test('a number already in the circle is skipped, however it is written', async () => {
    const c = await withMaa();
    await add(c, { name: 'Riya', phone: '+91 98765 43210' });
    const res = await add(c, { name: 'Riya Didi', phone: '098765-43210' }, { name: 'Papa', phone: '99999 00000' }, { name: 'Papa 2', phone: '+919999900000' });
    expect(await res.json()).toEqual({ added: [expect.any(String)], skipped: ['Riya Didi', 'Papa 2'] });
    expect((await c.home()).people).toHaveLength(3);
  });

  test('the same number in two circles is fine', async () => {
    for (const c of [await withMaa(), await withMaa()]) expect((await (await add(c, { name: 'Riya', phone: '9876543210' })).json<{ added: string[] }>()).added).toHaveLength(1);
  });

  test('past 50 people nobody is added', async () => {
    const c = await withMaa();
    const res = await add(c, ...Array.from({ length: 50 }, (_, i) => ({ name: `P${i}`, phone: '' })));
    expect(res.status).toBe(409);
    expect((await c.home()).people).toHaveLength(1);
  });

  test.each([[[]], [[{ name: '' }]], [[{ name: 'A', phone: 'javascript:1' }]], ['Riya'], [[null]]])('refuses %j', async (people) => {
    const c = await withMaa();
    expect((await c.call('POST', '/api/people/import', { people })).status).toBe(400);
  });
});

describe('before you call', () => {
  const brief = async (c: Awaited<ReturnType<typeof withMaa>>) =>
    (await c.call('POST', `/api/people/${c.id}/brief`)).json<{ text: string; sources: { text: string }[]; audioUrl: string }>();

  test('uses only this person, and is reused until something changes', async () => {
    const f = sarvamFake();
    const c = await withMaa({ fetch: f.fetch });
    await c.save();
    const { id: riya } = await (await c.call('POST', '/api/people', { name: 'Riya', lang: 'en', rhythmDays: 7 })).json<{ id: string }>();
    await c.call('POST', '/api/notes', { id: crypto.randomUUID(), personId: riya, lang: 'en', text: 't', draft: { summary: 'Secret exam', items: [], askNext: ['Exam?'] } });
    const first = await brief(c);
    expect(first.text).toBe('Maa has a doctor visit on Thursday.');
    expect(first.sources.map((s) => s.text)).toContain('Doctor visit');
    expect(JSON.stringify(f.sent[0]!.body)).toContain('Doctor visit');
    expect(JSON.stringify(f.sent[0]!.body)).not.toMatch(/Riya|exam/i);
    await brief(c);
    expect(f.sent).toHaveLength(1);
    await c.save(draft({ text: 'New phone' }));
    await brief(c);
    expect(f.sent).toHaveLength(2);
    expect((await (await c.call("GET", first.audioUrl)).arrayBuffer()).byteLength).toBe(5);
  });

  test('a summary is used only when its note had no items', async () => {
    const f = sarvamFake();
    const c = await withMaa({ fetch: f.fetch });
    await c.save();
    await c.save({ summary: 'She sounded cheerful.', items: [], askNext: [] });
    expect((await brief(c)).sources.map((s) => s.text)).toEqual(['Doctor visit', 'She sounded cheerful.']);
  });

  test('with no notes there is nothing to make up', async () => {
    const c = await withMaa();
    expect(await brief(c)).toMatchObject({ sources: [], text: expect.stringContaining('Maa') });
  });
});

test("one space cannot touch another's data", async () => {
  const f = sarvamFake();
  const a = await withMaa({ fetch: f.fetch });
  await a.save(draft({ remindAt: NOW }));
  const rid = (await a.home()).due[0]!.id;
  const itemId = (await a.person()).items[0]!.id;
  const { audioUrl } = await (await a.call('GET', `/api/reminders/${rid}`)).json<{ audioUrl: string }>();
  const b = await withMaa({ fetch: f.fetch });
  const tries: [string, string, unknown?][] = [
    ['GET', `/api/people/${a.id}`], ['PATCH', `/api/people/${a.id}`, { name: 'X', lang: 'en', rhythmDays: 1 }], ['DELETE', `/api/people/${a.id}`],
    ['POST', `/api/people/${a.id}/spoke`], ['POST', `/api/people/${a.id}/brief`], ['POST', `/api/items/${itemId}/done`],
    ['GET', `/api/reminders/${rid}`], ['POST', `/api/reminders/${rid}/done`], ['POST', `/api/reminders/${rid}/snooze`], ['GET', audioUrl],
    ['POST', '/api/notes', { id: crypto.randomUUID(), personId: a.id, lang: 'en', text: 't', draft: draft() }],
    ['POST', '/api/notes/understand', { personId: a.id, lang: 'en', text: 't' }],
    ['POST', '/api/notes/transcribe', recording(a.id, 5)],
  ];
  for (const [method, path, body] of tries) expect([path, (await b.call(method, path, body)).status]).toEqual([path, 404]);
  expect((await a.home()).due).toHaveLength(1);
  expect((await a.person()).items).toHaveLength(1);
  expect(f.sent).toHaveLength(0);
});

describe('push devices', () => {
  const keys = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };

  test('a browser push address is kept', async () => {
    const c = await withMaa();
    expect((await c.call('POST', '/api/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys })).status).toBe(200);
    expect(await (await c.call('GET', '/api/push/key')).json()).toEqual({ key: 'test-public' });
  });

  test.each(['https://evil.example/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.example/x', 'nope'])('refuses %s', async (endpoint) => {
    const c = await withMaa();
    expect((await c.call('POST', '/api/push/subscribe', { endpoint, keys })).status).toBe(400);
  });
});

test('the sample circle fills an empty space once and has something to hear', async () => {
  const c = client();
  await c.open();
  await c.call('POST', '/api/sample');
  await c.call('POST', '/api/sample');
  const home = await (await c.call('GET', '/api/home')).json<{ people: unknown[]; due: unknown[] }>();
  expect(home.people).toHaveLength(3);
  expect(home.due).toHaveLength(1);
});

test('"delete everything" leaves nothing behind', async () => {
  const c = await withMaa({ fetch: sarvamFake().fetch });
  await c.save();
  await c.call('POST', `/api/people/${c.id}/brief`);
  await c.call('DELETE', '/api/space');
  for (const t of ['spaces', 'people', 'notes', 'items', 'reminders', 'push_subs', 'audio_cache', 'jobs'])
    expect([t, (await env.DB.prepare(`SELECT count(*) n FROM ${t}`).first<{ n: number }>())!.n]).toEqual([t, 0]);
  expect((await c.call('GET', '/api/home')).status).toBe(401);
});
