export interface Sent { url: string; method: string; headers: Headers; body: unknown }

/** A fetch that records requests and answers from `reply`. */
export function fakeFetch(reply: (r: Sent, n: number) => Response | Promise<Response>) {
  const sent: Sent[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body;
    const r = { url: String(input), method: init?.method ?? 'GET', headers: new Headers(init?.headers), body };
    sent.push(r);
    return reply(r, sent.length);
  }) as typeof fetch;
  return { fetch: f, sent };
}

export const chat = (content: unknown, finish = 'stop') =>
  Response.json({ choices: [{ finish_reason: finish, message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }] });
