CREATE TABLE IF NOT EXISTS deal_stage_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id         UUID NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  project_id      TEXT NOT NULL,
  event_type      TEXT NOT NULL CHECK (event_type IN ('baseline', 'stage', 'proposal-sent', 'outcome')),
  from_stage      TEXT CHECK (from_stage IN ('Qualify', 'Shape', 'Propose', 'Negotiate', 'Won', 'Lost')),
  to_stage        TEXT CHECK (to_stage IN ('Qualify', 'Shape', 'Propose', 'Negotiate', 'Won', 'Lost')),
  stage_since_at  TIMESTAMPTZ,
  proposal_date   DATE,
  proposal_kind   TEXT CHECK (proposal_kind IN ('new', 'revision')),
  evidence_type   TEXT CHECK (evidence_type IN ('draft', 'note', 'word')),
  evidence        TEXT,
  outcome_date    DATE,
  outcome_reason  TEXT,
  lesson          TEXT,
  value_text      TEXT,
  actor           TEXT NOT NULL CHECK (actor IN ('richard', 'athena', 'system')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  undone_at       TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_deal_stage_events_note_time ON deal_stage_events (note_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_deal_stage_events_project_time ON deal_stage_events (project_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_deal_stage_events_baseline ON deal_stage_events (note_id) WHERE event_type = 'baseline';
ALTER TABLE deal_desk_updates ADD COLUMN IF NOT EXISTS stage_event_id UUID REFERENCES deal_stage_events(id) ON DELETE SET NULL;

INSERT INTO deal_stage_events(note_id, project_id, event_type, to_stage, stage_since_at, actor, evidence)
SELECT note.note_id::uuid, note.project_id, 'baseline', stage.stage, NULL, 'system', 'Existing stage; date unknown'
  FROM sync_state s
 CROSS JOIN LATERAL jsonb_each_text(coalesce(s.last_cursor::jsonb->'notes', '{}'::jsonb)) AS note(project_id, note_id)
  JOIN LATERAL jsonb_each_text(coalesce(s.last_cursor::jsonb->'stages', '{}'::jsonb)) AS stage(note_id, stage)
    ON stage.note_id = note.note_id
 WHERE s.source = 'deal-desk'
   AND stage.stage IN ('Qualify', 'Shape', 'Propose', 'Negotiate', 'Won', 'Lost')
ON CONFLICT (note_id) WHERE event_type = 'baseline' DO NOTHING;
