import { createApp } from './app';

const app = createApp({ now: () => Date.now(), fetch: (input, init) => fetch(input, init) });

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
