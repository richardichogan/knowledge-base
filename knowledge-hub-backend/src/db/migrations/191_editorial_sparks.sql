-- Existing conversations stay ineligible, including when they receive new turns.
ALTER TABLE ai_chat_sessions ADD COLUMN IF NOT EXISTS editorial_sparks boolean NOT NULL DEFAULT false;
ALTER TABLE ai_chat_sessions ALTER COLUMN editorial_sparks SET DEFAULT true;

ALTER TABLE sparks ADD COLUMN IF NOT EXISTS editorial_message_id bigint REFERENCES ai_chat_messages(id) ON DELETE SET NULL;
ALTER TABLE sparks ADD COLUMN IF NOT EXISTS editorial_project_id text;
CREATE UNIQUE INDEX IF NOT EXISTS sparks_editorial_turn ON sparks(editorial_message_id) WHERE editorial_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS sparks_editorial_search ON sparks USING gin(to_tsvector('english',body)) WHERE editorial_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS spark_editorial_followups (
  spark_id uuid NOT NULL REFERENCES sparks(id) ON DELETE CASCADE,
  article_id uuid NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
  reply_id bigint NOT NULL REFERENCES ai_chat_messages(id) ON DELETE CASCADE,
  passage text NOT NULL,
  material_change text NOT NULL,
  PRIMARY KEY (spark_id, article_id),
  UNIQUE (spark_id, passage),
  UNIQUE (reply_id)
);
