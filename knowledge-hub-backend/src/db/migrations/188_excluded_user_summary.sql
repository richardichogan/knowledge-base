ALTER TABLE ai_chat_sessions ADD COLUMN IF NOT EXISTS excluded_user_summary TEXT;
ALTER TABLE ai_chat_sessions ADD COLUMN IF NOT EXISTS excluded_user_summary_through_id BIGINT NOT NULL DEFAULT 0;
ALTER TABLE ai_chat_sessions ADD COLUMN IF NOT EXISTS excluded_notice_through_id BIGINT NOT NULL DEFAULT 0;
