-- HH:MM in the space's timezone, when the note said one
ALTER TABLE items ADD COLUMN event_time TEXT;
-- A line the user wrote is never reworded
ALTER TABLE reminders ADD COLUMN line_edited INTEGER NOT NULL DEFAULT 0;
