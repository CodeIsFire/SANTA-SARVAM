import type { Draft, Lang } from '../shared/types';

export interface PersonRow { id: string; name: string; lang: Lang; rhythmDays: number; lastSpokeAt: number | null; createdAt: number; next: string | null }
export interface Due { id: string; personId: string; name: string; kind: 'item' | 'nudge'; line: string; lang: Lang; dueAt: number }
export interface Home { people: PersonRow[]; due: Due[] }
export interface PersonDetail {
  id: string; name: string; phone: string; lang: Lang; rhythmDays: number; lastSpokeAt: number | null;
  items: { id: string; text: string; eventDate: string | null }[];
  askNext: string[];
  notes: { id: string; text: string; summary: string; createdAt: number }[];
  upcoming: { id: string; line: string; dueAt: number }[];
}
export interface ReminderDetail { id: string; kind: 'item' | 'nudge'; line: string; item: string | null; dueAt: number; person: { id: string; name: string; phone: string }; audioUrl: string }
export interface Brief { text: string; sources: { text: string; at: number; eventDate: string | null; done: boolean }[]; audioUrl: string }
export interface PersonInput { name: string; phone: string; lang: Lang; rhythmDays: number }

export interface GoogleState { available: boolean; calendar: 'off' | 'on' | 'lost'; clientId?: string }

export class Failure extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

const WORDS: Record<string, string> = {
  offline: 'No connection. Check your internet and try again.',
  nothing_heard: 'No words came through. Hold the phone closer and try again.',
  limit: "Today's limit for this app is used up. You can still type and read notes, and it resets at 5:30 am IST.",
  credits: 'The app has run out of Sarvam credits, so it cannot listen or speak right now.',
  busy: 'Sarvam is busy. Wait a few seconds and try again.',
  bad_audio: 'That recording cannot be used. Keep it under 2 minutes and try again.',
  bad_phone: 'Check the phone number. Use digits, spaces and + only.',
  too_many_people: 'Your circle holds 50 people. Choose fewer, or remove someone first.',
  google: 'Google did not answer, so nothing was changed. Try again in a minute.',
  google_contacts: 'Google Contacts did not open. Allow pop-ups for this site and try again, or type a name instead.',
  not_found: 'This is no longer here. It may have been deleted.',
};
export const explain = (e: unknown): string => WORDS[e instanceof Failure ? e.code : ''] ?? 'That did not work. Try again.';

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  const form = body instanceof FormData;
  try {
    return await fetch(`/api${path}`, {
      method,
      headers: body && !form ? { 'content-type': 'application/json' } : undefined,
      body: form ? body : body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Failure('offline');
  }
}

let opening: Promise<void> | null = null;

/** Makes or refreshes this browser's private space. */
export function openSpace(): Promise<void> {
  opening ??= send('POST', '/space', { tz: Intl.DateTimeFormat().resolvedOptions().timeZone })
    .then(async (res) => {
      await res.text();
      if (!res.ok) throw new Failure('failed');
    })
    .finally(() => { opening = null; });
  return opening;
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res = await send(method, path, body);
  if (res.status === 401) {
    await openSpace();
    res = await send(method, path, body);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Failure((data as { error?: string }).error ?? 'failed');
  return data as T;
}

type Heard = { text: string; degraded: boolean };

export const api = {
  home: () => call<Home>('GET', '/home'),
  sample: () => call('POST', '/sample'),
  deleteSpace: () => call('DELETE', '/space'),
  person: (id: string) => call<PersonDetail>('GET', `/people/${id}`),
  addPeople: (people: { name: string; phone: string }[]) => call<{ added: string[]; skipped: string[] }>('POST', '/people/import', { people }),
  savePerson: (id: string, p: PersonInput) => call('PATCH', `/people/${id}`, p),
  deletePerson: (id: string) => call('DELETE', `/people/${id}`),
  spoke: (id: string) => call('POST', `/people/${id}/spoke`),
  brief: (id: string) => call<Brief>('POST', `/people/${id}/brief`),
  itemDone: (id: string) => call('POST', `/items/${id}/done`),
  understand: (personId: string, lang: Lang, text: string) => call<Draft>('POST', '/notes/understand', { personId, lang, text }),
  saveNote: (n: { id: string; personId: string; lang: Lang; text: string; draft: Draft }) => call('POST', '/notes', n),
  reminder: (id: string) => call<ReminderDetail>('GET', `/reminders/${id}`),
  reminderDone: (id: string) => call('POST', `/reminders/${id}/done`),
  snooze: (id: string) => call<{ dueAt: number }>('POST', `/reminders/${id}/snooze`),
  google: () => call<GoogleState>('GET', '/google'),
  disconnectGoogle: () => call('DELETE', '/google'),
  pushKey: () => call<{ key: string }>('GET', '/push/key'),
  subscribe: (s: PushSubscriptionJSON) => call('POST', '/push/subscribe', s),

  async transcribe(personId: string, lang: Lang, audio: Blob, seconds: number): Promise<Heard> {
    const form = new FormData();
    form.set('file', audio, 'note');
    form.set('personId', personId);
    form.set('lang', lang);
    form.set('seconds', seconds.toFixed(1));
    const first = await call<Heard | { jobId: string }>('POST', '/notes/transcribe', form);
    if (!('jobId' in first)) return first;
    for (let i = 0; i < 36; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      const job = await call<Heard | { pending: true }>('GET', `/notes/jobs/${first.jobId}`);
      if (!('pending' in job)) return job;
    }
    throw new Failure('busy');
  },
};
