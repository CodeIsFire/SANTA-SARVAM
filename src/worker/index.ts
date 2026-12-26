import { createApp } from './app';
import { runDue } from './reminders';

const fetcher: typeof fetch = (input, init) => fetch(input, init);
const app = createApp({ now: () => Date.now(), fetch: fetcher });

export default {
  fetch: app.fetch,
  scheduled: (_event, env) => runDue(env, Date.now(), fetcher),
} satisfies ExportedHandler<Env>;
