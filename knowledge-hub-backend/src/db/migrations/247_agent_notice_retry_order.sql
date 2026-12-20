ALTER TABLE agent_jobs ADD COLUMN IF NOT EXISTS chat_notice_attempted_at TIMESTAMPTZ;
