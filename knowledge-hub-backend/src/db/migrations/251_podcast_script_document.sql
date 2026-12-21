ALTER TABLE podcast_episodes
  ADD COLUMN IF NOT EXISTS script_document_initialized BOOLEAN NOT NULL DEFAULT FALSE;

CREATE OR REPLACE FUNCTION bump_podcast_script_revision() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.content IS DISTINCT FROM OLD.content OR NEW.status IS DISTINCT FROM OLD.status THEN
    UPDATE podcast_episodes SET revision=revision+1, updated_at=NOW()
      WHERE script_note_id=NEW.id AND script_document_initialized;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS podcast_script_document_revision ON notes;
CREATE TRIGGER podcast_script_document_revision AFTER UPDATE OF content, status ON notes
  FOR EACH ROW EXECUTE FUNCTION bump_podcast_script_revision();
