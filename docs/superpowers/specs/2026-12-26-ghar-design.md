# Ghar: remember what your people told you, and call them again

## Context

Entry for the Sarvam Year-End Hackathon (Dec 25–30, 2026), track "Call Family More": *build something that keeps people close to family and friends*.

People forget what they heard on a call, so the next call starts cold or never happens. Ghar turns a spoken note after a call into a reason to call again.

**The loop:** speak a note → Dictate cleans it → Sarvam 105B picks out what to remember and ask → Prism decides on follow-up and urgency → you confirm → a push arrives when due → Bulbul speaks it → you hear a brief before calling → repeat.

**Success:** the whole loop works on a real Android phone at a public link, and a judge can try it within a minute without signing up. Judges' review is 90% of the score; the leaderboard is 10%.

## Decisions

**You chose**
- For anyone with a circle: parents, siblings and old friends equally
- Push notification, then tap to hear
- Hindi/Hinglish and English
- One Cloudflare app
- Standout feature: the before-you-call brief
- A few hours daily

**Proposed by me, correct any of these**
- Quiet nudges when you haven't spoken to someone for longer than you'd like
- You review everything before it is saved
- No sign-up: a private space per browser, plus a sample circle
- Notes up to 2 minutes; audio is not stored by Ghar
- Lock-screen text stays vague ("Something to ask Maa"), because notes can be about health

**Approaches considered**
- **Cloudflare app (picked):** free, always on, one deploy, can check reminders every minute. Risk: 10 ms CPU per request on the free tier.
- **Next.js on Vercel:** free schedules run once a day, so it needs an outside trigger and a separate database.
- **Small Node server:** simplest code, but usually needs paid always-on hosting.

**Not building:** call recording, accounts or sharing between siblings, WhatsApp or phone-call delivery, contact import, "ask your memory", Sunday recap.

**Would make it a failure:** made-up facts about family, wrong dates saved silently, or nagging.

## What you see

```
HOME                          REVIEW (after speaking)
Ghar                          Maa · today
DUE TODAY                     "Knee pain is back, doctor on Thursday"
▶ Maa · ask about the knee    REMEMBER
YOUR CIRCLE                   ✓ Knee pain is back          [edit]
Maa     spoke 2 days ago      ✓ Doctor visit, Thu 31 Dec   [edit]
Riya    exam on Monday        ASK NEXT TIME
Kabir   quiet for 5 weeks     • How did the doctor visit go?
[ ● Just got off a call ]     REMIND ME  Thu 7 pm          [change]
                              [ Save ]
```

- **Person page:** "Before you call" play button, open questions, past notes, preferred rhythm, and "We spoke, nothing to note".
- **Look:** warm and quiet, text-first, large touch targets, readable Devanagari. Not a chat app or a dashboard. Use the `frontend-design` skill when building the screens.

## How it works

**1. Speak.** Pick the person, choose Hindi/Hinglish or English (remembered per person), then record.
- Up to 28 s: `POST /v2/dictate`. Longer: `POST /v2/dictate/jobs`, polled every 5 s, then the job is deleted.
- Send `language_code` as a form field: `hi-IN` with `mode=codemix`, or `en-IN`. Send circle names as `vocabulary`.
- If `degraded` is set, show the raw transcript and say so. Typing a note is always available.

**2. Understand.** `sarvam-105b` with a strict `json_schema` returns:
- `summary`
- `items[]`: text, event date or null, remind `before` or `after`
- `ask_next[]`: up to 3 questions
- `reminder_line`

The prompt includes a table of the next 14 days with weekdays so "Thursday" resolves correctly. Code rejects invalid or past dates. The prompt forbids adding anything not in the note.

**3. Decide.** One `sarvam-prism` call (`POST /v2/systemone`) with two questions per item:
- `noul`: does this need a follow-up? 0.7 or more = yes, 0.3 or less = no, in between = ask the user. These are starting values to tune on real notes.
- `score`: when you next talk / this week / in a day or two / today.

**4. Schedule** (plain code, in the user's timezone, never between 9 pm and 9 am)

| Case | Reminder |
|---|---|
| Dated, remind before | 7 pm the evening before |
| Dated, remind after | 7 pm on the day |
| Undated, today | In 2 hours |
| Undated, a day or two | Tomorrow, 7 pm |
| Undated, this week | In 4 days, 7 pm |
| When you next talk | No push; appears in the brief |

A time that has already passed moves to the next allowed slot. The user can change any time.

**5. Remind.** A scheduled job runs every minute, claims due reminders in the database so none sends twice, and sends at most 20 per run. Tapping opens the reminder and plays `bulbul:v4-flash` audio (MP3, made on first play, then cached).
- Android may block sound until the page is touched, so there is always a large Play button. "Tap to hear" may therefore take two taps.
- Actions: Done, Tomorrow, Call now (only if a phone number was added).

**6. Quiet nudge.** If the last conversation is older than the chosen rhythm, send one gentle nudge, at most once a week per person.

**7. Before-you-call brief.** `sarvam-105b` writes up to 60 words from that person's saved items only, and Bulbul speaks it. The source notes are shown underneath. With no notes, show a simple message and skip the model.

## Build

TypeScript throughout: a Cloudflare Worker (Hono) with D1, serving a React + Vite installable web app. Tests use Vitest.

```
wrangler.jsonc            Worker, D1, per-minute schedule, static files
migrations/0001_init.sql  spaces, people, notes, items, reminders, push_subs, audio_cache, usage
src/worker/index.ts       routes and scheduled handler
src/worker/sarvam/        dictate.ts, understand.ts, decide.ts, speak.ts
src/worker/schedule.ts    reminder timing rules (pure functions)
src/worker/push.ts        Web Push using built-in WebCrypto
src/app/                  Home, Record, Review, Person, Reminder
public/sw.js              push and notification tap
README.md, docs/superpowers/specs/2026-12-26-ghar-design.md
```

- **Sarvam calls:** plain HTTPS from the Worker. Sarvam recommends its SDK, but the Dictate version is a pre-release and adds weight under the CPU limit. Re-read each endpoint's reference page before coding it.
- **Privacy:** the space is a random token in an HttpOnly cookie, stored hashed, and every query is limited to that space. Include "Delete everything". State plainly in the app that notes are sent to Sarvam.
- **Protecting your credits:** the link is public, so cap AI calls per space and overall per day. The key is a Cloudflare secret, and `.dev.vars` is git-ignored.
- **Failures:** the transcript is kept if a later step fails, with a Retry button. A 402 shows "out of credits" and is not retried.

## Order of work

| Day | Goal |
|---|---|
| **Dec 26** | Repo and scaffold. Test the two risks first: push from a deployed Worker to your phone within the CPU limit, and a phone recording through Dictate. Commit. |
| **Dec 27** | Core loop up to saving: record, understand, decide, review, save. |
| **Dec 28** | Reminders, spoken playback, quiet nudges. **Core loop complete and live.** |
| **Dec 29** | Before-you-call brief, sample circle, visual polish, README, demo video. |
| **Dec 30** | Fixes and submission only. |

If push fails the free limit: try a notification with no content that fetches its text when it arrives, then consider Cloudflare's paid plan with your approval.
If time runs short, cut in this order: quiet nudges, notes over 28 s, cached audio.

**Needed from you**
1. Create a free Cloudflare account and sign in when `wrangler login` opens.
2. Create an empty **public** GitHub repo and share its URL. `gh` is not installed here, so pushing uses your normal git login.
3. Put your Sarvam key into `.dev.vars` yourself; don't paste it in chat.
4. Record 8–10 realistic notes with invented details, since the repo and demo are public.
5. Check Discord for the exact Dec 30 cutoff and submission form. Post updates and send leaderboard forms yourself.

**First steps after approval:** save this design into the repo, use `superpowers:writing-plans` for the task-by-task plan, then build test-first. I commit each day and push once the repo exists.

## Verification

- **Automated:** timing rules (weekday, past time, quiet hours, timezone), Prism thresholds at 0.3 and 0.7, invalid model output, no double sends, one space unable to read another's data, usage caps.
- **Real API check:** run the 8–10 notes through the live models. Compare names, dates and follow-up decisions with what you expect, then tune. No invented facts allowed.
- **On your Android phone, at the live link:** install → add Maa → speak a Hinglish note → review → save → set the reminder 2 minutes ahead → close the app → receive push → tap → hear it → play the brief.
- **Also check:** notification permission denied, microphone denied, network lost mid-note, a 90-second note, and a fresh browser using the sample circle.
- **Before submitting:** search the repo and its history for the API key, and follow the README from a clean clone.
