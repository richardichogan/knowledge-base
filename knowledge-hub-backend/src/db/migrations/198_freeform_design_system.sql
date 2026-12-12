-- The one Freeform look shared by every script. Ariadne invents it on the first Freeform design and every later
-- script reuses it until the owner asks for a new look. Guidelines are written as the owner approves results.
CREATE TABLE IF NOT EXISTS freeform_design_system (
  id          TEXT PRIMARY KEY CHECK (id = 'global'),
  system      JSONB,
  guidelines  TEXT NOT NULL DEFAULT '',
  revision    INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO freeform_design_system (id) VALUES ('global') ON CONFLICT (id) DO NOTHING;
