-- Migration 195: chief-of-staff additions.
--   people.keep_in_touch_days  key contacts and their cadence (replaces the three names fixed in goals/meetingPrep.ts)
--   person_agenda_items        "To raise" items per person
--   meeting_outcomes           links a Think Meeting note to the calendar entry it debriefs

ALTER TABLE people ADD COLUMN IF NOT EXISTS keep_in_touch_days INTEGER
  CHECK (keep_in_touch_days IS NULL OR keep_in_touch_days BETWEEN 1 AND 365);

-- Carry over the previously fixed keep-in-touch contacts at their existing ten working days.
UPDATE people SET keep_in_touch_days = 10
 WHERE keep_in_touch_days IS NULL AND lower(name) IN ('miha kralj', 'chad thomas', 'josh sommer');
INSERT INTO people (id, name, keep_in_touch_days, source)
SELECT gen_random_uuid(), v.name, 10, 'Keep in touch'
  FROM (VALUES ('Miha Kralj'), ('Chad Thomas'), ('Josh Sommer')) AS v(name)
 WHERE NOT EXISTS (SELECT 1 FROM people p WHERE lower(p.name) = lower(v.name));
-- Their reconnect tasks were filed under Imagine; keep that by recording the workstream the old code assumed.
INSERT INTO person_project_roles (person_id, project_id)
SELECT p.id, 'imagine' FROM people p
 WHERE lower(p.name) IN ('miha kralj', 'chad thomas', 'josh sommer')
   AND EXISTS (SELECT 1 FROM projects WHERE id = 'imagine')
   AND NOT EXISTS (SELECT 1 FROM person_project_roles r WHERE r.person_id = p.id)
ON CONFLICT DO NOTHING;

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
