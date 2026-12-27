# Better reminder times, a popup before dialling, and notes from calls

Status: approved 27 December 2026. Part 1 built. Target phone: Samsung Galaxy S24. Submissions close 30 December 2026; no new features after the 29th.

## Why

People forget what mattered in the last call at the moment they need it: when they dial again. The user starts calls from the phone's own dialer, not from Ghar Ki Baat, so the notes must come to the dialer. They also don't want to write a note after every call.

**Asked for by the user**
- A reminder uses the whole note but says only what matters at the time it is heard.
- Accurate times, with 12 pm as the default. Reminders sync to Google Calendar (already live).
- An overlay on top of the phone app, before the call, that reads the notes out loud.
- Notes made from the call itself, without adding them by hand.
- No extra buttons. After a new call, the note resets and is replaced by what that call said.

**Not goals:** WhatsApp or other internet calls, iPhone, the Play Store, recording calls ourselves (Android does not let other apps do it).

**Must never happen:** a call is blocked or lost because of us; a call to someone outside the circle is touched; a recording is used without the user turning that on.

## Approaches considered for the popup

| Approach | Trade-off |
|---|---|
| Card while it rings, call goes through at once | Never delays a call, but the voice would still be reading when the other person answers. |
| **Pause, read, then dial by itself** (proposed) | Time to listen, no buttons. Delays the call by the length of the reading, only for people with notes. |
| Pause, read, wait for "Call now" | Ruled out by the user: no extra buttons. |
| Popup only when calling from Ghar Ki Baat | No Android app needed, but the user does not start calls there. |

Reading aloud decides it: the first approach would talk over the call.

## Part 1. Website: times and wording

**Times.** A new optional `eventTime` (HH:MM) is read from the note with the exact words that say it. It is kept only if those words are in the note, as dates are today.

| Situation | Reminder |
|---|---|
| The note says when to remind ("remind me at 5") | exactly then, even in quiet hours |
| Wish them well before a dated event | 12 pm the day before; if that has passed, 2 hours before a timed event but not before 9 am; otherwise now |
| Ask how it went, time known | 2 hours after the event starts |
| Ask how it went, time not known | 12 pm the **next** day, because 12 pm on the day could be before it happens |
| No date, soon / this week | 12 pm tomorrow / 12 pm in 4 days |
| Urgent, no date | in 2 hours, as now |
| "Tomorrow" button | 12 pm tomorrow |
| "It's been a while" nudge | from 12 pm, not 9 am |

Quiet hours (9 pm to 9 am) apply to every time the app chooses. An hour without am/pm or a word such as सुबह or शाम means 8 am to 7:59 pm. The review screen shows the resulting time and it stays editable. Reminders already saved keep their time.

**Wording.** When a note is saved, one Sarvam 105B request rewrites the lines of that person's upcoming reminders. It receives their open items and, for each reminder, whether every dated event will be over or still ahead when it is heard. Our code works that out, because the model compared dates wrongly. A line may mention only what matters then. This runs after saving, so saving never waits for it. If it fails, the old line stays. A line the user edited by hand is never rewritten. A changed line also clears its cached audio. Reminders are never cancelled automatically.

## Part 2. Android app: the popup

A small Kotlin app in `android/`, Android 10 or later, installed next to the website. It holds only the popup, connection and permissions; everything else stays on the website.

```
┌─ Before you call Maa ───────┐
│ 🔊 Reading…                 │
│ Ask how her knee is         │
│ Doctor's visit: today, 5 pm │
│ Calling when this ends      │
└─────────────────────────────┘
```

1. Android's `CallRedirectionService` reports the dialled number before the call is placed.
2. **Let through at once** when: the number is not in the circle, there are no notes, the phone is locked, Android says no screen may be shown (such as in a car), the popup for that number was shown in the last 10 minutes, or anything goes wrong. Emergency calls never reach the app.
3. Otherwise cancel that attempt, show the card and read it aloud. Android cancels a call after 5 seconds without an answer, so nothing here waits for the network.
4. When the reading ends, the app dials again on the same SIM and the card closes. No buttons. Tapping the card dials straight away; swiping it away means no call. The spoken text is kept to about 10 seconds. If the audio fails or the phone is silent, the card shows for 5 seconds and then dials.

**Voice:** the same Bulbul audio as the brief, downloaded beforehand. On silent or vibrate the card is text only, so notes are not read out in public.

**Data kept on the phone:** name, number, brief text and audio, only for people with a number and notes, at most the 20 with the newest notes. It refreshes when the app opens, after a popup, and about every 15 minutes with a connection. A brief is remade only when notes change or once a day, to stay within the daily AI limit. An older brief is shown with its date.

**Connecting:** website Settings → "Connect Android app" makes a one-use code that lasts 10 minutes. The app exchanges it for its own key; only a hash is stored on the server. Wrong attempts are limited. Settings can disconnect the phone, and "Delete everything" does too; the app then erases its copy.

**Permissions:** call redirection role, display over other apps, make calls. Each is explained before it is requested.

**First step is a test on the S24:** a tiny build that only proves the role can be granted, the card shows over Samsung's Phone app, and redialling works. I found nothing that confirms this for Samsung. If it fails, stop Part 2 and tell the user.

## Part 3. Notes from calls

Samsung's Phone app can record calls (Phone → Settings → Record calls). Guides say recordings are saved in `Recordings/Call`, which another app can read with the audio permission. File naming and access are to be checked on the S24.

1. Off by default. The user turns it on and picks the people it applies to. The screen says the other person is recorded too and should be told.
2. The Android app notices a new recording and matches it to a chosen person. No clear match: ask, never guess.
3. It is sent through our server to Sarvam for text, up to 30 minutes or 20 MB. Our server does not store the audio. Before building, check how long Sarvam keeps it and say so in the privacy page.
4. Speakers are separated if Sarvam's batch transcription does it reliably on Hinglish calls; otherwise the note does not claim who said what.
5. The normal understanding step makes the note and it is **saved by itself**. A notification, "Maa's note is updated", opens it for correcting or undoing. The follow-up question ("ask" from Prism) becomes no reminder rather than a question.
6. **Reset.** Saving a note from a call replaces what the popup says about that person. Their earlier open items are marked as asked about and the reminders for them are removed, except items dated today or later, which stay until their day has passed. Earlier notes stay in the person's history and Undo restores them.
7. **No reset without a new note.** If nobody answers, the call is not recorded, or it cannot be understood, the old note stays. A note spoken or typed on the website adds to the current one, as now.

## Order and stopping points

1. Part 1, deployed on its own.
2. Part 2, starting with the phone test.
3. Part 3, only if Part 2 works by the end of 28 December.

The website remains a complete entry at every point. The popup is shown in the demo video, since judges are unlikely to install an app file.

## Checks

- Part 1: every row of the time table, am/pm words in Hindi and English, clock changes, invented times rejected, hand-edited lines kept, failed rewrite keeps the old line; then the real models on `scripts/try-notes.mjs` with timed notes added.
- Part 2: unit tests for number matching and every "let through" case; on the S24: circle and non-circle numbers, silent mode, automatic dialling, tap, swipe away, redial, no internet, after a restart.
- Part 3: reset keeps future-dated items, Undo restores everything, an unanswered call changes nothing; invented test call only, never a real family call in the repo or demo without consent.

## Left to the builder

Screen styling (match the website), file layout, retry timing, and the exact prompt wording.
