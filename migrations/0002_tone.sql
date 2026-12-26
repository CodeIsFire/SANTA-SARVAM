-- How Bulbul should sound: gentle, encouraging, cheerful or warm
ALTER TABLE items ADD COLUMN tone TEXT NOT NULL DEFAULT 'warm';
ALTER TABLE reminders ADD COLUMN tone TEXT NOT NULL DEFAULT 'warm';
ALTER TABLE audio_cache ADD COLUMN tone TEXT NOT NULL DEFAULT 'warm';
