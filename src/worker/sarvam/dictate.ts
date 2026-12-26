import type { Lang } from '../../shared/types';
import { sarvam, type SarvamConfig } from './client';

export interface Dictation {
  text: string;
  /** True when Dictate returned the raw transcript instead of cleaned text */
  degraded: boolean;
}

function form(file: Blob, lang: Lang, names: string[]): FormData {
  const f = new FormData();
  f.set('file', file, 'note');
  f.set('language_code', lang === 'hi' ? 'hi-IN' : 'en-IN');
  if (lang === 'hi') f.set('mode', 'codemix');
  // An empty vocabulary is rejected, so leave it out.
  if (names.length) f.set('vocabulary', JSON.stringify(names.map((word) => ({ word }))));
  return f;
}

const clean = (r: { text: string; degraded: string | null }): Dictation => ({ text: r.text.trim(), degraded: r.degraded != null });

/** For audio of 30 seconds or less. */
export async function dictateClip(cfg: SarvamConfig, file: Blob, lang: Lang, names: string[]): Promise<Dictation> {
  return clean(await (await sarvam(cfg, 'POST', '/v2/dictate', form(file, lang, names))).json());
}

export async function createJob(cfg: SarvamConfig, file: Blob, lang: Lang, names: string[]): Promise<string> {
  const res = await sarvam(cfg, 'POST', '/v2/dictate/jobs', form(file, lang, names));
  return (await res.json<{ job_id: string }>()).job_id;
}

export type JobResult = { state: 'pending' } | { state: 'failed' } | ({ state: 'done' } & Dictation);

/** Reads a job, and deletes it from Sarvam once it has ended. */
export async function readJob(cfg: SarvamConfig, id: string): Promise<JobResult> {
  const path = `/v2/dictate/jobs/${encodeURIComponent(id)}`;
  const job = await (await sarvam(cfg, 'GET', path)).json<{ job_state: string; result?: { text: string; degraded: string | null } }>();
  if (job.job_state !== 'Completed' && job.job_state !== 'Failed') return { state: 'pending' };
  // Sarvam removes results after 7 days anyway, so a failed delete must not lose the note.
  await sarvam(cfg, 'DELETE', path).catch(() => {});
  if (job.job_state === 'Failed' || !job.result) return { state: 'failed' };
  return { state: 'done', ...clean(job.result) };
}
