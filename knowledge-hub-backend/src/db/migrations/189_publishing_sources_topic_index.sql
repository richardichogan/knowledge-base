CREATE INDEX IF NOT EXISTS publishing_sources_topic_discovered
  ON publishing_sources (topic_id, discovered_at DESC);
