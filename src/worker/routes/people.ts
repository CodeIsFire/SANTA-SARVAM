import { Hono } from 'hono';
import { ApiError, badRequest, type Body, getPerson, int, LANGS, oneOf, readBody, text } from '../http';
import type { AppEnv } from '../space';

const MAX_PEOPLE = 50;

function fields(b: Body) {
  const phone = b.phone ?? '';
  if (typeof phone !== 'string' || !/^\+?[\d\s()-]{0,20}$/.test(phone)) throw badRequest('phone');
  const relation = b.relation ?? '';
  if (typeof relation !== 'string' || relation.length > 40) throw badRequest('relation');
  return [text(b.name, 'name', 40), relation.trim(), phone.trim(), oneOf(b.lang, 'lang', LANGS), int(b.rhythmDays, 'rhythm', 0, 365)] as const;
}

export const people = new Hono<AppEnv>()
  .post('/', async (c) => {
    const values = fields(await readBody(c));
    const id = crypto.randomUUID();
    const added = await c.env.DB.prepare(
      `INSERT INTO people (id, space_id, name, relation, phone, lang, rhythm_days, created_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 WHERE (SELECT count(*) FROM people WHERE space_id = ?2) < ${MAX_PEOPLE}`,
    ).bind(id, c.var.space.id, ...values, c.var.deps.now()).run();
    if (!added.meta.changes) throw new ApiError(409, 'too_many_people');
    return c.json({ id });
  })
  .get('/:id', async (c) => {
    const p = await getPerson(c, c.req.param('id'));
    const [items, notes, upcoming] = await c.env.DB.batch([
      c.env.DB.prepare('SELECT id, text, event_date AS eventDate FROM items WHERE person_id = ? AND done = 0 ORDER BY event_date IS NULL, event_date, created_at DESC LIMIT 50').bind(p.id),
      c.env.DB.prepare('SELECT id, text, summary, ask_next AS askNext, created_at AS createdAt FROM notes WHERE person_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 30').bind(p.id),
      c.env.DB.prepare("SELECT id, line, due_at AS dueAt FROM reminders WHERE person_id = ? AND status = 'scheduled' AND due_at > ? ORDER BY due_at LIMIT 20").bind(p.id, c.var.deps.now()),
    ]);
    const list = notes!.results as { askNext: string }[];
    return c.json({
      id: p.id, name: p.name, relation: p.relation, phone: p.phone, lang: p.lang, rhythmDays: p.rhythm_days, lastSpokeAt: p.last_spoke_at,
      items: items!.results,
      askNext: list[0] ? JSON.parse(list[0].askNext) : [],
      notes: list.map(({ askNext: _, ...n }) => n),
      upcoming: upcoming!.results,
    });
  })
  .patch('/:id', async (c) => {
    const p = await getPerson(c, c.req.param('id'));
    const values = fields(await readBody(c));
    await c.env.DB.prepare('UPDATE people SET name = ?, relation = ?, phone = ?, lang = ?, rhythm_days = ? WHERE id = ?').bind(...values, p.id).run();
    return c.json({ ok: true });
  })
  .delete('/:id', async (c) => {
    const p = await getPerson(c, c.req.param('id'));
    // Cached speech is not tied to a person, so clear the whole space's cache.
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM people WHERE id = ?').bind(p.id),
      c.env.DB.prepare('DELETE FROM audio_cache WHERE space_id = ?').bind(c.var.space.id),
    ]);
    return c.json({ ok: true });
  })
  .post('/:id/spoke', async (c) => {
    const p = await getPerson(c, c.req.param('id'));
    await c.env.DB.batch(spoke(c.env.DB, p.id, c.var.deps.now()));
    return c.json({ ok: true });
  });

/** Records a conversation and clears any "it has been a while" nudge. */
export const spoke = (db: D1Database, personId: string, now: number) => [
  db.prepare('UPDATE people SET last_spoke_at = ? WHERE id = ?').bind(now, personId),
  db.prepare("UPDATE reminders SET status = 'done' WHERE person_id = ? AND kind = 'nudge'").bind(personId),
];
