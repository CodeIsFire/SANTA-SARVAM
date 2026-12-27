import { Hono } from 'hono';
import { type Lang, type Tone, TONES } from '../../shared/types';
import { getPerson, sarvamFor } from '../http';
import { b64 } from '../push';
import { writeBrief } from '../sarvam/brief';
import { localDate } from '../schedule';
import type { AppEnv } from '../space';
import { audioUrl } from './reminders';

const nothingYet = (name: string, lang: Lang) =>
  lang === 'hi'
    ? `${name} के बारे में अभी कोई note नहीं है। बस हाल-चाल पूछ लीजिए।`
    : `There are no notes about ${name} yet. Just ask how things are.`;

async function digest(value: unknown): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return b64(new Uint8Array(hash)).slice(0, 24);
}

/** What to know before calling someone, written only from their saved notes. */
export const brief = new Hono<AppEnv>().post('/:id/brief', async (c) => {
  const p = await getPerson(c, c.req.param('id'));
  const { tz } = c.var.space;
  const db = c.env.DB;
  const [itemRows, noteRows] = await db.batch([
    db.prepare('SELECT text, event_date, event_time, tone, done, created_at FROM items WHERE person_id = ? ORDER BY done, created_at DESC LIMIT 12').bind(p.id),
    db.prepare('SELECT summary, ask_next, created_at, EXISTS (SELECT 1 FROM items WHERE note_id = notes.id) AS has_items FROM notes WHERE person_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 3').bind(p.id),
  ]);
  const items = itemRows!.results as { text: string; event_date: string | null; event_time: string | null; tone: Tone; done: number; created_at: number }[];
  const notes = noteRows!.results as { summary: string; ask_next: string; created_at: number; has_items: number }[];
  const said = (t: number) => `said on ${localDate(t, tz)}`;
  const sources = [
    ...items.map((i) => ({ text: i.text, at: i.created_at, eventDate: i.event_date, eventTime: i.event_time, done: !!i.done })),
    // A summary repeats its note's items, so it only helps when there were none.
    ...notes.filter((n) => n.summary && !n.has_items).map((n) => ({ text: n.summary, at: n.created_at, eventDate: null, eventTime: null, done: false })),
  ];
  if (!sources.length) {
    const text = nothingYet(p.name, p.lang);
    return c.json({ text, sources, audioUrl: await audioUrl(c, `b-${await digest(text)}`, text, p.lang, 'warm') });
  }

  const tone = TONES.find((t) => items.some((i) => !i.done && i.tone === t)) ?? 'warm';
  const input = {
    person: p.name,
    lang: p.lang,
    today: localDate(c.var.deps.now(), tz),
    facts: sources.map((s) => `${s.text} (${said(s.at)}${s.eventDate ? `, happens on ${s.eventDate}${s.eventTime ? ` at ${s.eventTime}` : ''}` : ''}${s.done ? ', already asked about' : ''})`),
    ask: JSON.parse(notes[0]?.ask_next ?? '[]') as string[],
  };
  // The key covers everything the brief is made from, so any change makes a new one.
  const key = `b-${await digest([p.id, tone, input])}`;
  const cached = await db.prepare('SELECT text FROM audio_cache WHERE key = ? AND space_id = ?').bind(key, c.var.space.id).first<{ text: string }>();
  const text = cached?.text ?? (await writeBrief(await sarvamFor(c), input)).slice(0, 1000);
  return c.json({ text, sources, audioUrl: await audioUrl(c, key, text, p.lang, tone) });
});
