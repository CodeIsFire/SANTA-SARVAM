import type { Lang } from '../shared/types';
import { googleKeys, retryCalendars } from './google';
import { pushSender, type Subscription } from './push';
import { canNudge } from './schedule';

const DAY = 86_400_000;
const PER_RUN = 20;
const MAX_ATTEMPTS = 3;
const STUCK_AFTER = 5 * 60_000;
/** Newest devices per space, so a full run stays under the 50 requests a free Worker may make. */
const DEVICES = 2;

const nudgeLine = (name: string, lang: Lang) =>
  lang === 'hi' ? `${name} से बात किए काफ़ी दिन हो गए। आज एक call कर लें?` : `It has been a while since you spoke to ${name}. Call today?`;

/** Lock-screen text. It names the person but never says what the note is about. */
function notice(r: { id: string; kind: string; name: string; lang: Lang }) {
  const body =
    r.kind === 'nudge'
      ? r.lang === 'hi' ? 'काफ़ी दिन हो गए। एक call हो जाए?' : 'It has been a while. Time for a call?'
      : r.lang === 'hi' ? 'कुछ पूछना था। सुनने के लिए tap करें।' : 'Something to ask. Tap to hear it.';
  return { title: r.name, body, url: `/reminder/${r.id}?play=1`, tag: r.id };
}

/** Turns "it has been too long" into a reminder that is due now. */
async function addNudges(db: D1Database, now: number): Promise<void> {
  const quietFor = `COALESCE(p.last_spoke_at, p.created_at) + p.rhythm_days * ${DAY} <= ?1`;
  const notNudged = `(p.last_nudge_at IS NULL OR p.last_nudge_at + ${7 * DAY} <= ?1)`;
  const { results } = await db
    .prepare(
      `SELECT p.id, p.name, p.lang, p.space_id, s.tz FROM people p JOIN spaces s ON s.id = p.space_id
       WHERE p.rhythm_days > 0 AND ${quietFor} AND ${notNudged} LIMIT 200`,
    )
    .bind(now)
    .all<{ id: string; name: string; lang: Lang; space_id: string; tz: string }>();
  const ready = results.filter((p) => canNudge(now, p.tz)).slice(0, PER_RUN);
  if (!ready.length) return;
  // Only the run that wins this update adds the reminder.
  const won = await db
    .prepare(`UPDATE people AS p SET last_nudge_at = ?1 WHERE id IN (SELECT value FROM json_each(?2)) AND ${notNudged} RETURNING id`)
    .bind(now, JSON.stringify(ready.map((p) => p.id)))
    .all<{ id: string }>();
  const ids = new Set(won.results.map((r) => r.id));
  const inserts = ready.filter((p) => ids.has(p.id)).map((p) =>
    db
      .prepare("INSERT INTO reminders (id, space_id, person_id, kind, line, lang, due_at) VALUES (?, ?, ?, 'nudge', ?, ?, ?)")
      .bind(crypto.randomUUID(), p.space_id, p.id, nudgeLine(p.name, p.lang), p.lang, now),
  );
  if (inserts.length) await db.batch(inserts);
}

/** Runs every minute: adds nudges, then sends whatever is due, each reminder once. */
export async function runDue(env: Env, now: number, fetcher: typeof fetch): Promise<void> {
  const db = env.DB;
  await addNudges(db, now);
  await db.prepare("UPDATE reminders SET status = 'scheduled' WHERE status = 'sending' AND claimed_at < ?").bind(now - STUCK_AFTER).run();
  const { results: due } = await db
    .prepare(
      `UPDATE reminders SET status = 'sending', claimed_at = ?1, attempts = attempts + 1
       WHERE id IN (SELECT id FROM reminders WHERE status = 'scheduled' AND due_at <= ?1 ORDER BY due_at LIMIT ${PER_RUN})
         AND status = 'scheduled'
       RETURNING id, space_id, person_id, kind, lang, attempts`,
    )
    .bind(now)
    .all<{ id: string; space_id: string; person_id: string; kind: string; lang: Lang; attempts: number }>();
  if (!due.length) {
    // Only in a quiet minute, because sending already uses most of the time a free Worker gets.
    const keys = googleKeys(env);
    if (keys) await retryCalendars({ db, keys, fetch: fetcher, now });
    return;
  }

  const json = (values: string[]) => JSON.stringify([...new Set(values)]);
  const [people, subs] = await Promise.all([
    db.prepare('SELECT id, name FROM people WHERE id IN (SELECT value FROM json_each(?))').bind(json(due.map((r) => r.person_id))).all<{ id: string; name: string }>(),
    db.prepare('SELECT space_id, endpoint, p256dh, auth FROM push_subs WHERE space_id IN (SELECT value FROM json_each(?)) ORDER BY rowid DESC')
      .bind(json(due.map((r) => r.space_id)))
      .all<Subscription & { space_id: string }>(),
  ]);
  const names = new Map(people.results.map((p) => [p.id, p.name]));
  const send = pushSender({ publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT }, now, fetcher);

  const byStatus: Record<'sent' | 'scheduled' | 'failed', string[]> = { sent: [], scheduled: [], failed: [] };
  const gone: string[] = [];
  await Promise.all(
    due.map(async (r) => {
      const devices = subs.results.filter((s) => s.space_id === r.space_id).slice(0, DEVICES);
      const payload = notice({ ...r, name: names.get(r.person_id) ?? '' });
      const results = await Promise.all(devices.map((d) => send(d, payload)));
      devices.forEach((d, i) => results[i] === 'gone' && gone.push(d.endpoint));
      // With no working device the reminder still shows in the app, so it counts as sent.
      const delivered = results.includes('ok') || !results.includes('failed');
      byStatus[delivered ? 'sent' : r.attempts >= MAX_ATTEMPTS ? 'failed' : 'scheduled'].push(r.id);
    }),
  );
  const updates = Object.entries(byStatus)
    .filter(([, ids]) => ids.length)
    .map(([status, ids]) =>
      // 'sending' check: do not overwrite a reminder the user finished meanwhile.
      db.prepare("UPDATE reminders SET status = ? WHERE status = 'sending' AND id IN (SELECT value FROM json_each(?))").bind(status, JSON.stringify(ids)),
    );
  if (gone.length) updates.push(db.prepare('DELETE FROM push_subs WHERE endpoint IN (SELECT value FROM json_each(?))').bind(json(gone)));
  await db.batch(updates);
}
