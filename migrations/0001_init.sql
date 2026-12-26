CREATE TABLE spaces (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  tz TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE people (
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  relation TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  lang TEXT NOT NULL DEFAULT 'hi',
  rhythm_days INTEGER NOT NULL DEFAULT 7,
  last_spoke_at INTEGER,
  last_nudge_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX people_space ON people(space_id);

CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  summary TEXT NOT NULL,
  lang TEXT NOT NULL,
  ask_next TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX notes_person ON notes(person_id, created_at);

CREATE TABLE items (
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  event_date TEXT,
  urgency INTEGER NOT NULL,
  done INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX items_person ON items(person_id, done);

-- status: scheduled -> sending -> sent -> done, or failed after 3 attempts
CREATE TABLE reminders (
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  person_id TEXT NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  item_id TEXT REFERENCES items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  line TEXT NOT NULL,
  lang TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled',
  attempts INTEGER NOT NULL DEFAULT 0,
  claimed_at INTEGER
);
CREATE INDEX reminders_due ON reminders(status, due_at);
CREATE INDEX reminders_space ON reminders(space_id, status);

CREATE TABLE push_subs (
  endpoint TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL
);
CREATE INDEX push_subs_space ON push_subs(space_id);

-- Text Bulbul may be asked to speak. bytes is filled on first play.
CREATE TABLE audio_cache (
  key TEXT NOT NULL,
  space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  lang TEXT NOT NULL,
  bytes BLOB,
  PRIMARY KEY (space_id, key)
);

-- Dictate jobs in progress, so only the space that made one can read it
CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);

-- space_id is '*' for the overall daily count
CREATE TABLE usage (
  day TEXT NOT NULL,
  space_id TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (day, space_id)
);
