-- Imported application demo manifest (docs/athena-demo-package.md). Written once when a demo package is imported
-- as a new Script note and never updated afterwards; NULL for every other note.
ALTER TABLE notes ADD COLUMN IF NOT EXISTS demo_manifest JSONB;
