import { Hono } from 'hono';
import { type AppEnv, type Deps, openSpace, requireSpace } from './space';

export function createApp(deps: Deps) {
  const app = new Hono<AppEnv>().basePath('/api');
  app.use(async (c, next) => {
    c.set('deps', deps);
    await next();
  });
  app.post('/space', openSpace);
  app.use(requireSpace);
  app.get('/home', (c) => c.json({ people: [], due: [] }));
  return app;
}
