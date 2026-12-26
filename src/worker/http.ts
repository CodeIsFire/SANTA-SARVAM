import type { Context } from 'hono';
import { useQuota } from './limits';
import type { SarvamConfig } from './sarvam/client';
import type { AppEnv } from './space';

/** An expected failure. `code` is what the app turns into words. */
export class ApiError extends Error {
  constructor(readonly status: 400 | 404 | 409 | 422 | 429, readonly code: string) {
    super(code);
  }
}

export const badRequest = (field: string) => new ApiError(400, `bad_${field}`);
export const notFound = () => new ApiError(404, 'not_found');

export type Body = Record<string, unknown>;

export async function readBody(c: Context<AppEnv>): Promise<Body> {
  const body = await c.req.json().catch(() => null);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw badRequest('body');
  return body as Body;
}

export function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw badRequest(field);
  return value.trim();
}

export function oneOf<T extends string>(value: unknown, field: string, allowed: readonly T[]): T {
  if (!allowed.includes(value as T)) throw badRequest(field);
  return value as T;
}

export function int(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw badRequest(field);
  return value;
}

export const LANGS = ['hi', 'en'] as const;

/** Counts `calls` against the daily caps, then returns what is needed to call Sarvam. */
export async function sarvamFor(c: Context<AppEnv>, calls = 1): Promise<SarvamConfig> {
  for (let i = 0; i < calls; i++) {
    if (!(await useQuota(c.env.DB, c.var.space.id, c.var.deps.now()))) throw new ApiError(429, 'limit');
  }
  return { key: c.env.SARVAM_API_KEY, fetch: c.var.deps.fetch };
}

export interface Person { id: string; name: string; relation: string; phone: string; lang: 'hi' | 'en'; rhythm_days: number; last_spoke_at: number | null }

export async function getPerson(c: Context<AppEnv>, id: unknown): Promise<Person> {
  const person = await c.env.DB.prepare('SELECT * FROM people WHERE id = ? AND space_id = ?').bind(String(id), c.var.space.id).first<Person>();
  if (!person) throw notFound();
  return person;
}
