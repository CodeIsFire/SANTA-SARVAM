import { type Context, Hono } from 'hono';
import type { Lang, Tone } from '../../shared/types';
import { getPerson, notFound, sarvamFor } from '../http';
import { speak } from '../sarvam/speak';
import { tomorrowEvening } from '../schedule';
import type { AppEnv } from '../space';

/** Registers text that may be spoken and returns the address of its audio. */
export async function audioUrl(c: Context<AppEnv>, key: string, text: string, lang: Lang, tone: Tone): Promise<string> {
  await c.env.DB.prepare('INSERT OR IGNORE INTO audio_cache (key, space_id, text, lang, tone) VALUES (?, ?, ?, ?, ?)').bind(key, c.var.space.id, text, lang, tone).run();
  return `/api/audio/${key}`;
}

/** Built in, so a long brief stays within the processing time of a free Worker. */
const fromBase64 = (s: string) => (Uint8Array as unknown as { fromBase64(s: string): Uint8Array<ArrayBuffer> }).fromBase64(s);

export const audio = new Hono<AppEnv>().get('/:key', async (c) => {
  const where = [c.req.param('key'), c.var.space.id];
  const row = await c.env.DB.prepare('SELECT text, lang, tone, bytes FROM audio_cache WHERE key = ? AND space_id = ?').bind(...where).first<{ text: string; lang: Lang; tone: Tone; bytes: string | number[] | null }>();
  if (!row) throw notFound();
  let saved = row.bytes;
  if (!saved) {
    saved = await speak(await sarvamFor(c), row.text, row.lang, row.tone);
    await c.env.DB.prepare('UPDATE audio_cache SET bytes = ? WHERE key = ? AND space_id = ?').bind(saved, ...where).run();
  }
  // Audio saved before 2026-12-27 is a list of bytes.
  const bytes = typeof saved === 'string' ? fromBase64(saved) : new Uint8Array(saved);
  const headers = { 'content-type': 'audio/mpeg', 'cache-control': 'private, max-age=86400', 'accept-ranges': 'bytes' };
  // Safari plays audio only from a server that answers range requests.
  const range = /^bytes=(\d+)-(\d*)$/.exec(c.req.header('range') ?? '');
  if (!range) return c.body(bytes, 200, headers);
  const size = bytes.length;
  const from = Number(range[1]);
  const to = Math.min(range[2] ? Number(range[2]) : size - 1, size - 1);
  if (from > to) return c.body(null, 416, { 'content-range': `bytes */${size}` });
  return c.body(bytes.slice(from, to + 1), 206, { ...headers, 'content-range': `bytes ${from}-${to}/${size}` });
});

interface Reminder { id: string; person_id: string; item_id: string | null; kind: string; line: string; lang: Lang; tone: Tone; due_at: number; item: string | null }

async function getReminder(c: Context<AppEnv>, id: string): Promise<Reminder> {
  const r = await c.env.DB.prepare('SELECT r.*, i.text AS item FROM reminders r LEFT JOIN items i ON i.id = r.item_id WHERE r.id = ? AND r.space_id = ?').bind(id, c.var.space.id).first<Reminder>();
  if (!r) throw notFound();
  return r;
}

export const reminders = new Hono<AppEnv>()
  .get('/:id', async (c) => {
    const r = await getReminder(c, c.req.param('id'));
    const person = await getPerson(c, r.person_id);
    return c.json({
      id: r.id, kind: r.kind, line: r.line, item: r.item, dueAt: r.due_at,
      person: { id: person.id, name: person.name, phone: person.phone },
      audioUrl: await audioUrl(c, `r-${r.id}`, r.line, r.lang, r.tone),
    });
  })
  .post('/:id/done', async (c) => {
    const r = await getReminder(c, c.req.param('id'));
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE reminders SET status = 'done' WHERE id = ?").bind(r.id),
      c.env.DB.prepare('UPDATE items SET done = 1 WHERE id = ?').bind(r.item_id),
    ]);
    return c.json({ ok: true });
  })
  .post('/:id/snooze', async (c) => {
    const r = await getReminder(c, c.req.param('id'));
    const dueAt = tomorrowEvening(c.var.deps.now(), c.var.space.tz);
    await c.env.DB.prepare("UPDATE reminders SET status = 'scheduled', attempts = 0, due_at = ? WHERE id = ?").bind(dueAt, r.id).run();
    return c.json({ dueAt });
  });
