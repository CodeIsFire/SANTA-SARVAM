import { Hono } from 'hono';
import { deleteCookie } from 'hono/cookie';
import { ApiError } from './http';
import { disconnect } from './google';
import { brief } from './routes/brief';
import { google, googleFor, keepCalendar } from './routes/google';
import { notes } from './routes/notes';
import { people } from './routes/people';
import { push } from './routes/push';
import { audio, reminders } from './routes/reminders';
import { addSample } from './sample';
import { SarvamError } from './sarvam/client';
import { type AppEnv, COOKIE, type Deps, openSpace, requireSpace } from './space';

export function createApp(deps: Deps) {
  const app = new Hono<AppEnv>().basePath('/api');

  app.onError((e, c) => {
    if (e instanceof ApiError) return c.json({ error: e.code }, e.status);
    if (e instanceof SarvamError) {
      // Status only: never log what someone said.
      console.error('sarvam', e.code, e.status);
      return c.json({ error: e.code }, e.code === 'credits' || e.code === 'busy' ? 503 : 502);
    }
    console.error(e);
    return c.json({ error: 'failed' }, 500);
  });
  app.notFound((c) => c.json({ error: 'not_found' }, 404));

  app.use(async (c, next) => {
    c.set('deps', deps);
    await next();
    if (!c.res.headers.has('cache-control')) c.header('cache-control', 'no-store');
  });
  app.post('/space', openSpace);
  app.use(requireSpace);
  for (const path of ['/notes', '/people/*', '/reminders/*', '/items/*', '/sample']) app.use(path, keepCalendar);

  app.get('/home', async (c) => {
    const db = c.env.DB;
    const [circle, due] = await db.batch([
      db.prepare(
        `SELECT p.id, p.name, p.lang, p.rhythm_days AS rhythmDays, p.last_spoke_at AS lastSpokeAt, p.created_at AS createdAt,
           (SELECT text FROM items i WHERE i.person_id = p.id AND i.done = 0 ORDER BY event_date IS NULL, event_date, created_at DESC LIMIT 1) AS next
         FROM people p WHERE p.space_id = ? ORDER BY p.created_at, p.rowid`,
      ).bind(c.var.space.id),
      db.prepare(
        `SELECT r.id, r.person_id AS personId, p.name, r.kind, r.line, r.lang, r.due_at AS dueAt FROM reminders r JOIN people p ON p.id = r.person_id
         WHERE r.space_id = ? AND r.status != 'done' AND r.due_at <= ? ORDER BY r.due_at DESC LIMIT 20`,
      ).bind(c.var.space.id, c.var.deps.now()),
    ]);
    return c.json({ people: circle!.results, due: due!.results });
  });

  app.route('/people', people);
  app.route('/people', brief);
  app.route('/notes', notes);
  app.route('/reminders', reminders);
  app.route('/audio', audio);
  app.route('/push', push);
  app.route('/google', google);

  app.post('/items/:id/done', async (c) => {
    const id = c.req.param('id');
    const done = await c.env.DB.prepare('UPDATE items SET done = 1 WHERE id = ? AND space_id = ?').bind(id, c.var.space.id).run();
    if (!done.meta.changes) throw new ApiError(404, 'not_found');
    await c.env.DB.prepare("UPDATE reminders SET status = 'done' WHERE item_id = ?").bind(id).run();
    return c.json({ ok: true });
  });

  app.post('/sample', async (c) => {
    await addSample(c.env.DB, c.var.space, deps.now());
    return c.json({ ok: true });
  });

  app.delete('/space', async (c) => {
    const g = googleFor(c);
    // A problem at Google must not keep someone's notes from being deleted.
    if (g) await disconnect(g, c.var.space.id).catch(() => console.error('google', 'not disconnected'));
    // Everything else belongs to the space and is deleted with it.
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM spaces WHERE id = ?').bind(c.var.space.id),
      c.env.DB.prepare('DELETE FROM usage WHERE space_id = ?').bind(c.var.space.id),
    ]);
    deleteCookie(c, COOKIE, { path: '/', secure: true });
    return c.json({ ok: true });
  });

  return app;
}
