export const publishingAvailabilitySchema = `
  CREATE TABLE publishing_sources(item_id UUID, topic_id UUID);
  CREATE TABLE publishing_drafts(topic_id UUID, destination TEXT, approval TEXT);
  CREATE TABLE publishing_deliveries(topic_id UUID, identity TEXT, destination TEXT, status TEXT);
  CREATE TABLE agent_jobs(id UUID, subject_id TEXT, specialist TEXT);
  CREATE TABLE ai_workflow_runs(job_id UUID, outcome TEXT);
`;
