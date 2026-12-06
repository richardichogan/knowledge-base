CREATE INDEX IF NOT EXISTS publishing_deliveries_topic_destination_active
  ON publishing_deliveries (topic_id, destination)
  WHERE status IN ('sent', 'sending', 'unconfirmed');

CREATE INDEX IF NOT EXISTS agent_jobs_blog_source
  ON agent_jobs (subject_id, id)
  WHERE specialist = 'blog-writer';
