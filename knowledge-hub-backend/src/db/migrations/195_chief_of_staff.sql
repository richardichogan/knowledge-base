-- Migration 195: chief-of-staff additions.
--   people.keep_in_touch_days  key contacts and their cadence (replaces names previously fixed in goals/meetingPrep.ts)
--   person_agenda_items        "To raise" items per person
--   meeting_outcomes           links a Think Meeting note to the calendar entry it debriefs

ALTER TABLE people ADD COLUMN IF NOT EXISTS keep_in_touch_days INTEGER
  CHECK (keep_in_touch_days IS NULL OR keep_in_touch_days BETWEEN 1 AND 365);

-- The original installation carried over its own keep-in-touch contacts here; that personal data has been removed.

CREATE TABLE IF NOT EXISTS person_agenda_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id UUID NOT NULL REFERENCES people(id) ON DELETE CASCADE,
  text TEXT NOT NULL CHECK (length(trim(text)) BETWEEN 1 AND 500),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'raised')),
  created_by TEXT NOT NULL DEFAULT 'richard' CHECK (created_by IN ('richard', 'athena')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  raised_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS person_agenda_items_person ON person_agenda_items(person_id, status);

-- event_id is a calendar content_items id. No foreign key: the Daily Insights import can replace a day's
-- calendar rows, and the recorded outcome must survive that.
CREATE TABLE IF NOT EXISTS meeting_outcomes (
  event_id UUID PRIMARY KEY,
  note_id UUID NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  title_key TEXT NOT NULL,
  meeting_title TEXT NOT NULL,
  meeting_start TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS meeting_outcomes_title ON meeting_outcomes(title_key, meeting_start DESC);
