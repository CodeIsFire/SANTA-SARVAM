import { Hono } from 'hono';
import { type Draft, type DraftItem, type Followup, TONES, type Urgency } from '../../shared/types';
import { ApiError, badRequest, type Body, getPerson, int, LANGS, notFound, oneOf, readBody, sarvamFor, text } from '../http';
import { SarvamError } from '../sarvam/client';
import { rewordUpcoming } from '../reword';
import { decide } from '../sarvam/decide';
import { createJob, type Dictation, dictateClip, readJob } from '../sarvam/dictate';
import { understand } from '../sarvam/understand';
import { isDate, isTime, remindAt } from '../schedule';
import type { AppEnv } from '../space';
import { spoke } from './people';

/** Dictate takes clips of up to 30 s. The margin allows for a slow stop of the recorder. */
const CLIP_SECONDS = 28;
const MAX_SECONDS = 121;
const MAX_BYTES = 5_000_000;
const MAX_NOTE = 4000;
const DAY = 86_400_000;

function heard(d: Dictation) {
  if (!d.text) throw new ApiError(422, 'nothing_heard');
  return { text: d.text.slice(0, MAX_NOTE), degraded: d.degraded };
}

function checkItem(v: unknown, now: number): DraftItem {
  if (typeof v !== 'object' || v === null) throw badRequest('item');
  const i = v as Body;
  if (i.eventDate !== null && !isDate(i.eventDate)) throw badRequest('date');
  if (i.eventTime != null && !isTime(i.eventTime)) throw badRequest('time');
  return {
    text: text(i.text, 'text', 300),
    eventDate: i.eventDate as string | null,
    eventTime: i.eventDate === null ? null : i.eventTime ?? null,
    remind: oneOf(i.remind, 'remind', ['before', 'after']),
    reminderLine: text(i.reminderLine, 'line', 500),
    lineEdited: i.lineEdited === true,
    followup: oneOf<Followup>(i.followup, 'followup', ['yes', 'no', 'ask']),
    urgency: int(i.urgency, 'urgency', 0, 3) as Urgency,
    // A draft kept in the browser since before tones existed has none.
    tone: i.tone === undefined ? 'warm' : oneOf(i.tone, 'tone', TONES),
    // Time passes while someone reviews, so a slightly old time means "now".
    remindAt: i.remindAt === null ? null : Math.max(now, int(i.remindAt, 'time', now - DAY, now + 400 * DAY)),
  };
}

export const notes = new Hono<AppEnv>()
  .post('/transcribe', async (c) => {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get('file');
    if (!form || !file || typeof file === 'string') throw badRequest('audio');
    const person = await getPerson(c, form.get('personId'));
    const lang = oneOf(form.get('lang'), 'lang', LANGS);
    const seconds = Number(form.get('seconds'));
    if (!(seconds > 0 && seconds <= MAX_SECONDS) || !file.size || file.size > MAX_BYTES) throw badRequest('audio');

    const circle = await c.env.DB.prepare('SELECT name FROM people WHERE space_id = ?').bind(c.var.space.id).all<{ name: string }>();
    const names = [...new Set([person.name, ...circle.results.map((p) => p.name)])];
    const cfg = await sarvamFor(c);
    if (seconds <= CLIP_SECONDS) return c.json(heard(await dictateClip(cfg, file, lang, names)));
    const jobId = await createJob(cfg, file, lang, names);
    await c.env.DB.prepare('INSERT INTO jobs VALUES (?, ?, ?)').bind(jobId, c.var.space.id, c.var.deps.now()).run();
    return c.json({ jobId });
  })
  .get('/jobs/:id', async (c) => {
    const id = c.req.param('id');
    const mine = await c.env.DB.prepare('SELECT 1 FROM jobs WHERE id = ? AND space_id = ?').bind(id, c.var.space.id).first();
    if (!mine) throw notFound();
    const job = await readJob({ key: c.env.SARVAM_API_KEY, fetch: c.var.deps.fetch }, id);
    if (job.state === 'pending') return c.json({ pending: true });
    await c.env.DB.prepare('DELETE FROM jobs WHERE id = ?').bind(id).run();
    if (job.state === 'failed') throw new SarvamError('failed');
    return c.json(heard(job));
  })
  .post('/understand', async (c) => {
    const body = await readBody(c);
    const person = await getPerson(c, body.personId);
    const lang = oneOf(body.lang, 'lang', LANGS);
    const note = text(body.text, 'text', MAX_NOTE);
    const { tz } = c.var.space;
    const now = c.var.deps.now();

    const cfg = await sarvamFor(c, 2);
    const found = await understand(cfg, { note, person: person.name, lang, now, tz });
    // If Prism is unavailable the user can still decide, so the note is not lost.
    const decisions = await decide(cfg, note, found.items.map((i) => i.text)).catch((e) => {
      if (e instanceof SarvamError && e.code === 'credits') throw e;
      return found.items.map(() => ({ followup: 'ask' as const, urgency: 1 as const, tone: 'warm' as const }));
    });
    const draft: Draft = {
      ...found,
      items: found.items.map((item, n) => {
        const { askedAt, ...rest } = item;
        const full = { ...rest, ...decisions[n]! };
        // What the user asked for wins over every rule.
        return askedAt === null ? { ...full, remindAt: remindAt(full, now, tz) } : { ...full, followup: 'yes', remindAt: askedAt };
      }),
    };
    return c.json(draft);
  })
  .post('/', async (c) => {
    const body = await readBody(c);
    const person = await getPerson(c, body.personId);
    const id = text(body.id, 'id', 36);
    const lang = oneOf(body.lang, 'lang', LANGS);
    const note = text(body.text, 'text', MAX_NOTE);
    const draft = body.draft as Body | undefined;
    if (!Array.isArray(draft?.items) || draft.items.length > 10 || !Array.isArray(draft.askNext) || draft.askNext.length > 5) throw badRequest('draft');
    const now = c.var.deps.now();
    const items = draft.items.map((i) => checkItem(i, now));
    const askNext = draft.askNext.map((q) => text(q, 'question', 300));
    const summary = typeof draft.summary === 'string' ? draft.summary.slice(0, 500) : '';

    const db = c.env.DB;
    const space = c.var.space.id;
    const saved = () => db.prepare('SELECT 1 FROM notes WHERE id = ? AND space_id = ?').bind(id, space).first();
    const statements = [
      db.prepare('INSERT INTO notes VALUES (?, ?, ?, ?, ?, ?, ?, ?)').bind(id, space, person.id, note, summary, lang, JSON.stringify(askNext), now),
      ...spoke(db, person.id, now),
    ];
    for (const item of items) {
      const itemId = crypto.randomUUID();
      statements.push(
        db.prepare('INSERT INTO items (id, space_id, person_id, note_id, text, event_date, event_time, urgency, tone, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(itemId, space, person.id, id, item.text, item.eventDate, item.eventTime, item.urgency, item.tone, now),
      );
      if (item.followup === 'yes' && item.remindAt !== null) {
        statements.push(
          db.prepare("INSERT INTO reminders (id, space_id, person_id, item_id, kind, line, line_edited, lang, tone, due_at) VALUES (?, ?, ?, ?, 'item', ?, ?, ?, ?, ?)")
            .bind(crypto.randomUUID(), space, person.id, itemId, item.reminderLine, item.lineEdited ? 1 : 0, lang, item.tone, item.remindAt),
        );
      }
    }
    try {
      await db.batch(statements);
    } catch (e) {
      // A second tap reuses the note id. The batch is all or nothing, so the first save stands.
      if (!(await saved())) throw e;
      return c.json({ ok: true });
    }
    // In the background: the note is already safe, and the old lines still work.
    c.executionCtx.waitUntil(
      rewordUpcoming(db, { key: c.env.SARVAM_API_KEY, fetch: c.var.deps.fetch }, c.var.space, person, lang, now)
        .catch((e) => console.error('reword', e instanceof SarvamError ? e.status : 'failed')),
    );
    return c.json({ ok: true });
  });
