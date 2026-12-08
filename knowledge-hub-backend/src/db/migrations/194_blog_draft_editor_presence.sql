CREATE TABLE IF NOT EXISTS blog_draft_editor_presence (
  job_id UUID NOT NULL REFERENCES agent_jobs(id) ON DELETE CASCADE,
  editor_id UUID NOT NULL,
  owner_id TEXT NOT NULL,
  lease_until TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (job_id, editor_id)
);

CREATE OR REPLACE FUNCTION workforce_blog_output_immutable() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('athena.blog_delete', true) = 'on'
    AND OLD.specialist = 'blog-writer'
    AND NEW.input ? 'blogDraftDeletedAt'
    AND NEW.input - 'blogDraftDeletedAt' = '{}'::jsonb THEN
    RETURN NEW;
  END IF;
  IF OLD.input ? 'workforceBlogOutput' AND EXISTS (
    SELECT 1 FROM jsonb_each(OLD.input->'workforceBlogOutput') AS accepted
      WHERE accepted.value IS DISTINCT FROM NEW.input->'workforceBlogOutput'->accepted.key
  ) THEN
    RAISE EXCEPTION 'Accepted workforce blog output revisions are immutable';
  END IF;
  RETURN NEW;
END;
$$;
