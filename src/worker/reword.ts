import type { Lang } from '../shared/types';
import { useQuota } from './limits';
import type { SarvamConfig } from './sarvam/client';
import { reword } from './sarvam/reword';
import { localDate, taskAt } from './schedule';
import type { Space } from './space';

/** After a new note, brings the lines of this person's upcoming reminders up to date. On any problem the old lines stay. */
export async function rewordUpcoming(db: D1Database, cfg: SarvamConfig, space: Space, person: { id: string; name: string }, lang: Lang, now: number): Promise<void> {
  const [upcoming, items] = await db.batch([
    db.prepare(
      `SELECT r.id, r.line, r.due_at, i.text, i.event_date, i.event_time FROM reminders r JOIN items i ON i.id = r.item_id
       WHERE r.person_id = ? AND r.space_id = ? AND r.status = 'scheduled' AND r.line_edited = 0 AND r.lang = ? AND r.due_at > ? ORDER BY r.due_at LIMIT 10`,
    ).bind(person.id, space.id, lang, now),
    db.prepare('SELECT text, event_date, event_time, created_at FROM items WHERE person_id = ? AND done = 0 ORDER BY created_at DESC, rowid DESC LIMIT 12').bind(person.id),
  ]);
  const reminders = upcoming!.results as { id: string; line: string; due_at: number; text: string; event_date: string | null; event_time: string | null }[];
  if (!reminders.length || !(await useQuota(db, space.id, now))) return;
  const open = items!.results as { text: string; event_date: string | null; event_time: string | null; created_at: number }[];
  const facts = open.map(
    (i) => `${i.text} (said on ${localDate(i.created_at, space.tz)}${i.event_date ? `, happens on ${i.event_date}${i.event_time ? ` at ${i.event_time}` : ''}` : ''})`,
  );
  const lines = await reword(cfg, {
    person: person.name, lang, facts,
    reminders: reminders.map((r) => ({
      id: r.id, about: r.text,
      task: taskAt(r.due_at, r.event_date, r.event_time, space.tz),
    })),
  });
  const changed = reminders.filter((r) => lines.has(r.id) && lines.get(r.id) !== r.line);
  if (!changed.length) return;
  await db.batch(
    changed.flatMap((r) => [
      // Audio first, while the line still tells whether this reminder may change.
      db.prepare("DELETE FROM audio_cache WHERE space_id = ? AND key = ? AND EXISTS (SELECT 1 FROM reminders WHERE id = ? AND status = 'scheduled')").bind(space.id, `r-${r.id}`, r.id),
      db.prepare("UPDATE reminders SET line = ? WHERE id = ? AND status = 'scheduled' AND line_edited = 0").bind(lines.get(r.id)!, r.id),
    ]),
  );
}
