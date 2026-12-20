ALTER TABLE agent_jobs ADD COLUMN IF NOT EXISTS loop_retry_pause JSONB;
