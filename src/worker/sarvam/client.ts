export interface SarvamConfig {
  key: string;
  fetch: typeof fetch;
}

export type SarvamCode = 'credits' | 'busy' | 'auth' | 'bad_output' | 'failed';

export class SarvamError extends Error {
  constructor(readonly code: SarvamCode, readonly status = 0) {
    super(`Sarvam: ${code} (${status})`);
  }
}

const BASE = 'https://api.sarvam.ai';

/** One request, retried once when Sarvam is over its limit or overloaded. */
export async function sarvam(cfg: SarvamConfig, method: string, path: string, body?: FormData | object): Promise<Response> {
  const headers: Record<string, string> = { 'api-subscription-key': cfg.key };
  const form = body instanceof FormData;
  if (body && !form) headers['content-type'] = 'application/json';
  for (let attempt = 1; ; attempt++) {
    const res = await cfg.fetch(BASE + path, { method, headers, body: form ? body : body && JSON.stringify(body) });
    if (res.ok) return res;
    await res.body?.cancel();
    if (res.status === 402) throw new SarvamError('credits', 402);
    if (res.status === 401 || res.status === 403) throw new SarvamError('auth', res.status);
    if (res.status !== 429 && res.status !== 503) throw new SarvamError('failed', res.status);
    if (attempt === 2) throw new SarvamError('busy', res.status);
    const wait = Number(res.headers.get('retry-after') ?? 1);
    await new Promise((r) => setTimeout(r, Math.min(Number.isFinite(wait) ? wait : 1, 5) * 1000));
  }
}

interface Message { role: 'system' | 'user'; content: string }

/** Sarvam 105B. Returns the reply text, or throws if it was cut off twice: now and then it gets stuck printing blanks. */
export async function chat(cfg: SarvamConfig, messages: Message[], schema?: { name: string; schema: object }): Promise<string> {
  const body = {
    model: 'sarvam-105b',
    messages,
    temperature: 0.2,
    // Measured on 2026-12-26: with a strict schema the model never reasons, and any other setting made it
    // repeat items. In plain text it reasoned for 8 to 11 s and hit the token limit.
    reasoning_effort: 'none',
    max_tokens: 2000,
    ...(schema && { response_format: { type: 'json_schema', json_schema: { ...schema, strict: true } } }),
  };
  return (await ask(cfg, body)) ?? (await ask(cfg, body)) ?? Promise.reject(new SarvamError('bad_output', 200));
}

async function ask(cfg: SarvamConfig, body: object): Promise<string | null> {
  const res = await sarvam(cfg, 'POST', '/v2/chat/completions', body);
  const data = await res.json<{ choices?: { finish_reason?: string; message?: { content?: string | null } }[] }>();
  const choice = data.choices?.[0];
  const text = choice?.message?.content?.trim();
  return !text || choice?.finish_reason === 'length' ? null : text;
}
