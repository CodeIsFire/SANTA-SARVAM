-- One optional Google Calendar per space. refresh_token is encrypted.
-- dirty counts changes not yet in the calendar, so a change made during a sync is not missed.
CREATE TABLE google_accounts (
  space_id TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
  refresh_token TEXT NOT NULL,
  origin TEXT NOT NULL,
  calendar_id TEXT,
  lost INTEGER NOT NULL DEFAULT 0,
  dirty INTEGER NOT NULL DEFAULT 1,
  busy_until INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER NOT NULL DEFAULT 0
);

-- What the calendar holds now. No link to reminders: a deleted reminder must still be removed from the calendar.
CREATE TABLE calendar_events (
  reminder_id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  due_at INTEGER NOT NULL
);
CREATE INDEX calendar_events_space ON calendar_events(space_id);
