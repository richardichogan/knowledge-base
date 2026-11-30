CREATE TABLE IF NOT EXISTS builtin_routine_settings (
  id text PRIMARY KEY,
  enabled boolean NOT NULL,
  schedule jsonb NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS builtin_routine_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  routine_id text NOT NULL,
  actor text NOT NULL,
  settings jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT NOW()
);
