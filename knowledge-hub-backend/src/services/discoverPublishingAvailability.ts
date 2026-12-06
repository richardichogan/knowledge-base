import type { Pool } from 'pg';
import { NotFoundError } from '../types/errors.js';

export type DiscoverDestination = 'blog' | 'linkedin' | 'bluesky';
const destinations: DiscoverDestination[] = ['blog', 'linkedin', 'bluesky'];

/** The alias must refer to a content_items row. Approval is the scheduling commitment. */
export function unavailableDestinationSql(alias: string, destination: DiscoverDestination): string {
  const metadata = destination === 'blog'
    ? `(${alias}.metadata->'blogPost'->>'status' = 'posted' OR NULLIF(${alias}.metadata->>'publishedUrl', '') IS NOT NULL)`
    : `${alias}.metadata->'${destination}Post'->>'status' IN ('posted', 'posting', 'unconfirmed')`;
  return `(COALESCE(${metadata}, FALSE)
    OR EXISTS (SELECT 1 FROM publishing_deliveries delivery
      WHERE delivery.destination = '${destination}' AND delivery.status IN ('sent', 'sending', 'unconfirmed')
        AND (delivery.identity = 'discover:' || ${alias}.id::text OR delivery.topic_id IN
          (SELECT source.topic_id FROM publishing_sources source WHERE source.item_id = ${alias}.id)))
    OR EXISTS (SELECT 1 FROM publishing_sources source JOIN publishing_drafts draft ON draft.topic_id = source.topic_id
      WHERE source.item_id = ${alias}.id AND draft.destination = '${destination}' AND draft.approval = 'approved')
    ${destination === 'blog' ? `OR EXISTS (SELECT 1 FROM agent_jobs job JOIN ai_workflow_runs run ON run.job_id = job.id
      WHERE job.subject_id = 'discover:' || ${alias}.id::text AND job.specialist = 'blog-writer'
        AND run.outcome = 'published')` : ''})`;
}

export function availableDestinationsSql(alias: string): string {
  return `array_remove(ARRAY[${destinations.map(destination =>
    `CASE WHEN NOT ${unavailableDestinationSql(alias, destination)} THEN '${destination}'::text END`).join(',')}], NULL)`;
}

export async function discoverPublishingAvailability(db: Pool, id: string): Promise<DiscoverDestination[]> {
  const result = await db.query<{ available: DiscoverDestination[] }>(
    `SELECT ${availableDestinationsSql('ci')} AS available FROM content_items ci
      WHERE ci.id = $1 AND ci.source IN ('discovered-article', 'email')`, [id]);
  if (!result.rows[0]) throw new NotFoundError('Discover article');
  return result.rows[0].available;
}
