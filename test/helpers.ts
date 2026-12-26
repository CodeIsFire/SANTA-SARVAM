import { env } from 'cloudflare:test';
import { createApp } from '../src/worker/app';

/** 2026-12-26 18:00 IST */
export const NOW = Date.UTC(2026, 11, 26, 12, 30);
export const ist = (s: string) => Date.parse(`${s}:00+05:30`);

export function client(opts: { now?: () => number; fetch?: typeof fetch } = {}) {
  const app = createApp({
    now: opts.now ?? (() => NOW),
    fetch: opts.fetch ?? (async () => { throw new Error('unexpected outbound request'); }),
  });
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
    const form = body instanceof FormData;
    const res = await app.request(path, {
      method,
      headers: { ...extra, ...(cookie && { cookie }), ...(body && !form ? { 'content-type': 'application/json' } : {}) },
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    }, env);
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0]!;
    return res;
  };
  return { call, open: () => call('POST', '/api/space', { tz: 'Asia/Kolkata' }), cookie: () => cookie };
}
