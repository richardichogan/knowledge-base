CREATE TABLE IF NOT EXISTS podcast_prep_overrides (
  singleton_id SMALLINT PRIMARY KEY CHECK (singleton_id = 1),
  scheduled_date DATE NOT NULL,
  recording_date DATE NOT NULL,
  research_from DATE NOT NULL,
  research_through DATE NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (research_from <= research_through),
  CHECK (research_through <= recording_date)
);
