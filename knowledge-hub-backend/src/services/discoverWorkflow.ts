import type { Pool } from 'pg';

// An article with a live LinkedIn or Bluesky post stays in Published; it may only move to Blog to plan a follow-up post.
export const POSTED_ARTICLE_SQL = `(metadata->'linkedinPost'->>'status' = 'posted' OR metadata->'blueskyPost'->>'status' = 'posted')`;

export const workflowStateSql = (param: string): string =>
  `CASE WHEN ${param} NOT IN ('published', 'blog') AND ${POSTED_ARTICLE_SQL} THEN 'published' ELSE ${param} END`;

export type WorkflowState = 'to-review' | 'saved' | 'blog' | 'archived' | 'published' | 'shelved';

export const VALID_STATES: WorkflowState[] = ['to-review', 'saved', 'blog', 'archived', 'published', 'shelved'];

// Thumbs up/down teaches source ranking (learnedSourceSql); a down-vote also archives
// a To review article. vote=null clears it. Dismiss/Archive change state only and never teach ranking.
export async function setDiscoverFeedback(db: Pool, id: string | undefined, vote: 'up' | 'down' | null): Promise<{ workflowState: WorkflowState } | undefined> {
  const result = await db.query(
    `UPDATE content_items SET
       metadata = CASE WHEN $1::text IS NULL THEN metadata - 'feedbackVote'
         ELSE metadata || jsonb_build_object('feedbackVote', $1::text) END,
       workflow_state = CASE WHEN $1::text = 'down' AND workflow_state IN ('to-review','shelved') THEN 'archived' ELSE workflow_state END
     WHERE id = $2 AND source = 'discovered-article' RETURNING workflow_state`,
    [vote, id],
  );
  const row = result.rows[0] as { workflow_state: WorkflowState } | undefined;
  return row === undefined ? undefined : { workflowState: row.workflow_state };
}

/** Returns the stored state, or null when the article does not exist. */
export async function setDiscoverWorkflowState(db: Pool, id: string | undefined, state: WorkflowState): Promise<string | null> {
  // Restoring to To Review restarts the shelving clock; shelving by hand is recorded too.
  const stamp = state === 'to-review'
    ? `, metadata = metadata || jsonb_build_object('restoredAt', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))`
    : state === 'shelved'
      ? `, metadata = metadata || jsonb_build_object('shelvedAt', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))`
      : '';
  const result = await db.query(
    `UPDATE content_items SET workflow_state = ${workflowStateSql('$1::text')}${stamp} WHERE id = $2 AND source = 'discovered-article' RETURNING workflow_state`,
    [state, id],
  );
  if (result.rowCount === 0) return null;
  return (result.rows[0] as { workflow_state: string }).workflow_state;
}

/** Returns false when the article does not exist. */
export async function setDiscoverPublishedUrl(db: Pool, id: string | undefined, publishedUrl: string | null): Promise<boolean> {
  const result = await db.query(
    `UPDATE content_items
     SET metadata = metadata || jsonb_build_object('publishedUrl', $1::text)
     WHERE id = $2 AND source = 'discovered-article'
     RETURNING id`,
    [publishedUrl ?? null, id],
  );
  return result.rowCount !== 0;
}
