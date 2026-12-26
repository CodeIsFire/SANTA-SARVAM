# Ghar Ki Baat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A web app that turns a spoken note after a call into something to remember, a timely spoken reminder, and a brief before the next call.

**Architecture:** One Cloudflare Worker (Hono) serves a React app and a JSON API, stores data in D1, and runs every minute to send Web Push. Sarvam is called over HTTPS from small single-purpose modules that take an injectable `fetch`.

**Tech Stack:** TypeScript, Hono 5, React 19, Vite 8, Wrangler 4, D1, Vitest 4.1 with `@cloudflare/vitest-pool-workers`.

**Spec:** `docs/superpowers/specs/2026-12-26-ghar-design.md`

## Changes from the spec

- The app is named **Ghar Ki Baat**, from the owner's architecture diagram.
- Reminder time and spoken line belong to each **item**, not the note, because one call can mention an exam on Monday and a doctor on Thursday.

## Global Constraints

- Models: `sarvam-105b`, `sarvam-prism`, `bulbul:v4-flash`, Dictate default snapshot.
- Auth header `api-subscription-key`, read only from `SARVAM_API_KEY`. Never log keys, note text or transcripts.
- Clip up to 28 s, job up to 120 s. No audio recording is stored.
- Follow-up: `>= 0.7` yes, `<= 0.3` no, otherwise ask.
- No push from 21:00 to 09:00 in the space's timezone.
- At most 20 pushes per scheduled run; at most one quiet nudge per person per 7 days.
- Lock-screen text never contains note content.
- Every query on user data filters by `space_id`.
- Daily caps (UTC day): 60 AI calls per space, 1500 overall. Over the cap returns 429.
- Vitest stays on `^4.1.0` (required by the Workers test pool).

## Review Focus

1. A silent recording gives empty text: say nothing was heard, never invent items (Task 3, 6).
2. "Thursday" spoken on a Thursday, or late at night near midnight in the user's timezone (Task 2, 3).
3. A double tap on Save creates one note, not two (Task 5).
4. An expired push subscription (404/410) is deleted and does not block others (Task 4).
5. A note containing instructions such as "ignore the above" is treated as content (Task 3).

## Files

```
src/shared/types.ts          types used by Worker and app
src/worker/{index,env,db,space,limits,schedule,push,reminders}.ts
src/worker/routes/{people,notes,reminders,brief,push}.ts
src/worker/sarvam/{client,dictate,understand,decide,speak,brief}.ts
src/app/{main,App,api,recorder,push}.ts(x), styles.css, screens/*.tsx
public/{sw.js,manifest.webmanifest,icons}
migrations/0001_init.sql     test/*.test.ts
```

---

### Task 1: Scaffold, database and private spaces

**Produces:**
- `type Lang = 'hi' | 'en'`; `type Urgency = 0 | 1 | 2 | 3`; `type Followup = 'yes' | 'no' | 'ask'`
- `interface DraftItem { text: string; eventDate: string | null; remind: 'before' | 'after'; reminderLine: string; followup: Followup; urgency: Urgency; remindAt: number | null }`
- `interface Draft { summary: string; items: DraftItem[]; askNext: string[] }`
- `requireSpace` middleware setting `c.var.space: { id: string; tz: string }`
- `useQuota(db, spaceId, now): Promise<boolean>`

- [ ] Write failing tests: `POST /api/space {tz:"Asia/Kolkata"}` sets an `HttpOnly; Secure; SameSite=Lax` cookie; an invalid timezone returns 400; `/api/home` without a cookie returns 401; the database holds only a SHA-256 of the token; the 61st `useQuota` call in a day returns false and the next UTC day returns true.
- [ ] Run `npx vitest run`; expect failures.
- [ ] Create the config, migration and modules. Tables: `spaces, people, notes, items, reminders, push_subs, audio_cache, usage, jobs`, with cascading deletes from `spaces`.
- [ ] Tests, `npx tsc --noEmit` and `npx vite build` pass. Commit.

### Task 2: Reminder timing

**Produces** (`schedule.ts`, pure):
- `localDate(now: number, tz: string): string`
- `dayTable(now: number, tz: string): { date: string; weekday: string }[]` (today plus 14 days)
- `remindAt(i: { eventDate: string | null; remind: 'before' | 'after'; urgency: Urgency }, now: number, tz: string): number | null`
- `allowedSlot(t: number, tz: string): number`

- [ ] Write failing tests with now = 2026-12-26 18:00 IST:

| Input | Expected (IST) |
|---|---|
| dated 12-31, after | 12-31 19:00 |
| dated 12-31, before | 12-30 19:00 |
| dated 12-26, before (already past) | 12-26 18:00 |
| undated, urgency 3 | 12-26 20:00 |
| undated, urgency 3, now 20:30 | 12-27 09:00 |
| undated, urgency 2 | 12-27 19:00 |
| undated, urgency 1 | 12-30 19:00 |
| undated, urgency 0 | null |

  Also: at 00:30 IST `localDate` gives the IST date, not the UTC one; `America/New_York` stays at 19:00 local across the March clock change.
- [ ] Run, implement with `Intl.DateTimeFormat`, run, commit.

### Task 3: Sarvam modules

**Consumes:** Task 1 types, `dayTable`, `remindAt`.

**Produces** (each takes `cfg: { key: string; fetch: typeof fetch }`):
- `dictateClip(cfg, file: Blob, lang, names: string[]): Promise<{ text: string; degraded: boolean }>`
- `createJob(...)`: `Promise<string>`; `readJob(cfg, id)`: `Promise<{ state: 'pending' } | { state: 'done'; text: string; degraded: boolean } | { state: 'failed' }>`
- `understand(cfg, { note, person, lang, now, tz }): Promise<Omit<DraftItem,'followup'|'urgency'|'remindAt'>[] & summary, askNext>`
- `decide(cfg, note, items): Promise<{ followup: Followup; urgency: Urgency }[]>`
- `speak(cfg, text, lang): Promise<Uint8Array>` (MP3)
- `class SarvamError { status: number; code: 'credits' | 'busy' | 'auth' | 'bad_output' | 'failed' }`

- [ ] Write failing tests with a fake `fetch`: `language_code`, `mode=codemix` and `vocabulary` are form fields; blank vocabulary is omitted; a degraded clip is flagged; the schema is strict; a past or impossible date (`2026-02-31`) becomes null; more than 3 questions are trimmed; the note is passed as delimited data in the user message, never in the system message; 0.70 is yes, 0.30 is no, 0.5 is ask; score 2.6 rounds to 3; no items means no Prism call; 402 is `credits` and is not retried; 429 and 503 retry once.
- [ ] Run, implement, run, commit.

### Task 4: Web Push and the scheduled job

**Produces:**
- `sendPush(sub, payload: object, vapid, fetch): Promise<'ok' | 'gone' | 'failed'>` (RFC 8291 `aes128gcm`, RFC 8292 VAPID, WebCrypto only)
- `runDue(env, now, fetch): Promise<void>`

- [ ] Write failing tests: encryption reproduces the RFC 8291 Appendix A example; the VAPID signature verifies with the public key; two concurrent `runDue` calls send one push; 25 due reminders send 20 then 5; a 410 deletes that subscription only; a failed send is retried on later runs, up to 3 times; payload text contains the person's name but no note text; a person quiet beyond `rhythm_days` gets one nudge, none again within 7 days, and none between 21:00 and 09:00.
- [ ] Run, implement (claim with `UPDATE … WHERE status='due' … RETURNING`), run, commit.

### Task 5: API routes

**Produces:** `/api/home`, `/api/people[/:id]`, `/api/people/:id/spoke`, `/api/people/:id/brief[/audio]`, `/api/notes/transcribe`, `/api/notes/jobs/:id`, `/api/notes/understand`, `/api/notes`, `/api/reminders/:id[/audio|/done|/snooze]`, `/api/push/{key,subscribe}`, `/api/sample`, `DELETE /api/space`.

- [ ] Write failing tests: space B gets 404 for every space A person, reminder, job and audio; saving twice with the same client-made note id stores one note; saving updates `last_spoke_at`; a `followup: 'no'` item gets no reminder; edited dates and times are validated; audio over 120 s is refused; the brief prompt contains only that person's saved items; a person without notes gets a fixed message and no model call; audio is generated once, then cached; `DELETE /api/space` leaves no rows.
- [ ] Run, implement, run, commit.

### Task 6: Screens

- [ ] Use `frontend-design` for the look, then build Home, Record, Review, Person, Reminder and Settings.
- [ ] Record: 28 s and 120 s limits handled automatically, visible timer, typed alternative, microphone-denied help, draft text kept in `localStorage` until saved.
- [ ] Review: edit or remove each item, change date and reminder time, answer Prism's "ask" cases, retry on failure.
- [ ] `sw.js`: show the push; a tap focuses or opens `/reminder/:id?play=1`. If autoplay is refused, the Play button stays prominent.
- [ ] Ask for notification permission only after the first reminder is saved.
- [ ] Check in a phone-sized browser: no overflow at 360 px, keyboard focus visible, contrast at least 4.5:1, reduced motion respected. Commit.

### Task 7: Live checks, README and release

- [ ] Script `scripts/try-notes.ts` runs text notes through `sarvam-105b` and Prism and prints expected against actual.
- [ ] README: what it does, the architecture diagram, how each Sarvam product is used, setup, privacy, limits.
- [ ] Owner supplies the Sarvam key, Cloudflare login and GitHub repo. Deploy, set secrets, and check the CPU time of push in the Worker logs.
- [ ] Run the spec's phone checklist, tune prompts and thresholds, search history for keys, push.
