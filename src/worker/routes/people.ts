import { type Context, Hono } from 'hono';
import { phoneKey } from '../../shared/phone';
import { ApiError, badRequest, type Body, getPerson, int, LANGS, oneOf, readBody, text } from '../http';
import type { AppEnv } from '../space';

const MAX_PEOPLE = 50;

function fields(b: Body) {
  const phone = b.phone ?? '';
  if (typeof phone !== 'string' || !/^\+?[\d\s()-]{0,20}$/.test(phone)) throw badRequest('phone');
  return [text(b.name, 'name', 40), phone.trim(), oneOf(b.lang, 'lang', LANGS), int(b.rhythmDays, 'rhythm', 0, 365)] as const;
}

type Fields = ReturnType<typeof fields>;

/** Adds everyone, or nobody if the circle would grow past its limit. */
async function add(c: Context<AppEnv>, list: Fields[]): Promise<string[]> {
  const rows = list.map(([name, phone, lang, rhythm]) => ({ id: crypto.randomUUID(), name, phone, lang, rhythm }));
  const added = await c.env.DB.prepare(
    `INSERT INTO people (id, space_id, name, phone, lang, rhythm_days, created_at)
     SELECT value ->> 'id', ?1, value ->> 'name', value ->> 'phone', value ->> 'lang', value ->> 'rhythm', ?2 FROM json_each(?3)
     WHERE (SELECT count(*) FROM people WHERE space_id = ?1) + ${rows.length} <= ${MAX_PEOPLE}`,
  ).bind(c.var.space.id, c.var.deps.now(), JSON.stringify(rows)).run();
  if (!added.meta.changes) throw new ApiError(409, 'too_many_people');
  return rows.map((r) => r.id);
}

export const people = new Hono<AppEnv>()
  .post('/', async (c) => {
    const [id] = await add(c, [fields(await readBody(c))]);
    return c.json({ id });
  })
  .post('/import', async (c) => {
    const { people: list } = await readBody(c);
    if (!Array.isArray(list) || !list.length || list.length > MAX_PEOPLE) throw badRequest('people');
    const { results } = await c.env.DB.prepare('SELECT phone FROM people WHERE space_id = ?').bind(c.var.space.id).all<{ phone: string }>();
    const known = new Set(results.map((p) => phoneKey(p.phone)));
    const fresh: Fields[] = [];
    const skipped: string[] = [];
    for (const p of list) {
      if (typeof p !== 'object' || p === null) throw badRequest('people');
      const values = fields({ name: p.name, phone: p.phone, lang: 'hi', rhythmDays: 7 });
      const key = phoneKey(values[1]);
      if (key && known.has(key)) skipped.push(values[0]);
      else fresh.push(values);
      known.add(key);
    }
    return c.json({ added: fresh.length ? await add(c, fresh) : [], skipped });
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
      id: p.id, name: p.name, phone: p.phone, lang: p.lang, rhythmDays: p.rhythm_days, lastSpokeAt: p.last_spoke_at,
      items: items!.results,
      askNext: list[0] ? JSON.parse(list[0].askNext) : [],
      notes: list.map(({ askNext: _, ...n }) => n),
      upcoming: upcoming!.results,
    });
  })
  .patch('/:id', async (c) => {
    const p = await getPerson(c, c.req.param('id'));
    const values = fields(await readBody(c));
    await c.env.DB.prepare('UPDATE people SET name = ?, phone = ?, lang = ?, rhythm_days = ? WHERE id = ?').bind(...values, p.id).run();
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
