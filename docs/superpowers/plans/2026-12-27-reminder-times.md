# Reminder times and wording: implementation plan (Part 1)

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Run inline in this session.

**Goal:** Reminders use the clock times people say, default to 12 pm, and are reworded from the newest notes.

**Architecture:** 105B copies the words for a time out of the note; our own code turns those words into a time, so the model can neither invent nor miscount one. `remindAt` holds every timing rule. After a save, one 105B call in the background rewrites that person's upcoming lines.

**Tech stack:** as in the repo; no new packages.

**Spec:** `docs/superpowers/specs/2026-12-27-dial-popup-design.md`, Part 1

## Global constraints

- Quiet hours 21:00 to 09:00 for times the app chooses, not for a time the user asked for.
- An hour without am/pm means 08:00 to 19:59.
- Saving never waits for rewording and never fails because of it. Hand-edited lines are never reworded.
- Never log note text. Note text goes to the model only as data in the user message.

## Review focus (each has a test in the task named)

1. "in 2 hours" must not become 2 o'clock (Task 1).
2. A number that is not a time, such as "class 5", gives no time (Task 1).
3. An event at 7 am tomorrow, noted at 10 pm: the good-luck reminder must not come after it (Task 2).
4. "Remind me at 5" said at 6 pm means tomorrow (Task 3).
5. A reminder marked done or edited while the rewording runs is left alone (Task 4).

### Task 1: words to a time
`src/worker/clock.ts`: `timeFrom(words: string): string | null` ("HH:MM"), `delayFrom(words: string): number | null` (ms). Part of the day alone: morning 10:00, afternoon 14:00, evening 18:00, night 20:00. Tests: `test/clock.test.ts`.

### Task 2: timing rules
`src/worker/schedule.ts`: `NOON`, `atTime(date, 'HH:MM', tz)`, `tomorrowNoon`, `remindAt` with `eventTime`, `canNudge(now, tz)` (12:00 to 20:59). Also the snooze button and its label, `format.ts`, `sample.ts`, `addNudges`. Tests: `schedule`, `push`, `api`.

### Task 3: read times from the note
`understand` returns `eventTime` and `askedAt` (epoch ms or null). `askedAt` wins over every rule and makes the follow-up a yes. `migrations/0004_times.sql`: `items.event_time TEXT`, `reminders.line_edited INTEGER NOT NULL DEFAULT 0`. The review screen shows and edits the time; the brief is told it. Tests: `sarvam`, `api`.

### Task 4: rewording after a save
`src/worker/sarvam/reword.ts`: `reword(cfg, { person, lang, now, facts, reminders: { id, line, about, heard }[] }): Promise<Map<string, string>>`; `src/worker/reword.ts`: `rewordUpcoming(db, cfg, space, person, lang, now)`, run with `waitUntil`. Updates only `scheduled` and unedited lines and deletes the cached audio `r-<id>`. Tests: `api`.

### Task 5: real models, deploy
Timed notes in `scripts/try-notes.mjs`; migrate, deploy, check live, commit, push.
