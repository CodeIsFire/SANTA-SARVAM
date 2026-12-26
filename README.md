# Ghar Ki Baat (घर की बात)

**Speak a note after a call. Hear what to ask before the next one.**

**Try it: https://ghar-ki-baat.santashomeforsarvam.workers.dev** (no sign-up; choose "Try it with a sample family")

You talk to Maa. She mentions her knee, a doctor on Thursday, and new tomato plants. A week later you call again and remember none of it.

Ghar Ki Baat closes that gap. After a call, you speak for a few seconds. It remembers what mattered, reminds you aloud when it is time, and briefs you before you call again.

Built for the Sarvam Year-End Hackathon 2026, "Call Family More".

## How it works

![Architecture: you speak to the web app, Dictate writes it down, Sarvam 105B extracts and suggests, Prism decides on follow-up and urgency, the database stores it, the scheduler finds what is due, and Bulbul speaks it](docs/architecture.png)

| Sarvam product | What it does here | Code |
|---|---|---|
| **Dictate** | Turns a messy Hinglish or English note into clean text, spelling your family's names correctly. Clips up to 28 seconds, jobs up to 2 minutes. | [`dictate.ts`](src/worker/sarvam/dictate.ts) |
| **Sarvam 105B** (`sarvam-105b`) | Picks out what to remember, resolves "Thursday" to a date, suggests questions, and writes the brief before a call. | [`understand.ts`](src/worker/sarvam/understand.ts), [`brief.ts`](src/worker/sarvam/brief.ts) |
| **Sarvam Prism** (`sarvam-prism`) | Gives a probability that each item needs a follow-up, how urgent it is, and how it should sound. | [`decide.ts`](src/worker/sarvam/decide.ts) |
| **Bulbul v4 Pro** (`bulbul:v4-pro`), with v4 Flash as a fallback | Speaks reminders and briefs, in a tone that fits the news. | [`speak.ts`](src/worker/sarvam/speak.ts) |

Prism's probabilities are used directly. At 0.7 or more, a reminder is suggested. At 0.3 or less, it is not. In between, the app asks you.

**The voice fits the news.** Prism also picks a tone for each item: gentle for illness or loss, encouraging before an exam, cheerful for good news, warm for the rest. Each tone is a different style of the same Bulbul speaker, performed with v4 Pro's emotion tags. If there is a real chance the news is bad, it is never read cheerfully, and you can change the tone before saving.

**The phone cord** under each name shows how long it has been. It is tightly coiled when you have just spoken, and pulled flat when your usual gap has passed.

## Choices that matter

- **You check everything before it is saved.** Dates that are impossible or already past are dropped, not guessed.
- **The lock screen shows only a name.** Notes can be about health, so their content stays inside the app.
- **It does not nag.** Quiet nudges come at most once a week per person, and suggested times avoid 9 pm to 9 am.
- **It never listens to calls.** It hears only the note you choose to speak, and does not keep the recording.
- **Your contacts stay yours.** You add people from your phone's contact picker (Chrome on Android) or Google Contacts. Only the ones you tick reach the server.
- **Google Calendar is optional.** The app asks for a calendar of its own and cannot see your other events. An event says "Call Maa", never why.
- **No account.** Each browser gets a private space. "Delete everything" in Settings removes it all.

Notes and recordings are sent to Sarvam AI for processing. The [privacy page](public/privacy.html) has the details.

## Run it

You need a [Sarvam API key](https://indus.sarvam.ai/key-management). The project brings its own recent version of Node, so 22 or later is enough on your machine.

```bash
npm ci
npm run vapid        # creates .dev.vars, then add your SARVAM_API_KEY to it
npm run db:local
npm run dev          # http://localhost:8787
```

| Command | What it does |
|---|---|
| `npm test` | Tests the Worker, including the RFC 8291 push encryption example |
| `npm run check` | Checks types |
| `npm run try-notes` | Sends invented notes through the real models and compares results (uses credits) |

## Deploy

One Cloudflare Worker serves the app and API, stores data in D1, and checks for due reminders every minute.

```bash
npx wrangler login
npx wrangler d1 create ghar-ki-baat     # put the id in wrangler.jsonc
npm run db:remote
npm run build
npx wrangler deploy --secrets-file .dev.vars   # first time; later: npm run deploy
```

### Google Calendar and Contacts (optional)

Without these keys, both are hidden. In a [Google Cloud](https://console.cloud.google.com) project:

1. Enable the Google Calendar API and the People API.
2. Set up the consent screen for external users and publish it. While it is in testing, sign-ins expire after 7 days.
3. Create an OAuth client of type "Web application". Add your app's address as a JavaScript origin, and the same address followed by `/api/google/callback` as a redirect URI.
4. Put `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and a `TOKEN_KEY` (`openssl rand -base64 32`) in `.dev.vars`, then deploy with `--secrets-file .dev.vars`.

## Limits

- 60 AI calls per space and 1,500 overall each day, to protect the credits behind the public link.
- On iPhone, notifications work only after adding the app to the home screen.
- A browser may block sound until you touch the page, so a reminder can need a second tap.
- Until Google reviews the app, connecting shows an "unverified app" warning and is limited to 100 people. Changes made in Google Calendar do not come back to the app.
- Clearing browser data loses access to your circle.
