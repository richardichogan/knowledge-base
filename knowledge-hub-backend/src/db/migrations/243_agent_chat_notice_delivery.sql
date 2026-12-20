ALTER TABLE agent_jobs ADD COLUMN IF NOT EXISTS chat_notice_status TEXT
  CHECK (chat_notice_status IN ('pending', 'delivered', 'conversation-unavailable'));

CREATE INDEX IF NOT EXISTS agent_jobs_pending_chat_notice_idx
  ON agent_jobs (worker_pool, finished_at, id)
  WHERE chat_notice_status = 'pending' AND status IN ('done', 'failed');
