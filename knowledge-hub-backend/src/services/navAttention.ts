/**
 * services/navAttention.ts — counts behind the header tab badges.
 */
import type { Pool } from 'pg';
import { MIN_THEME_SIZE } from '../jobs/clusteringJob.js';

export interface NavAttentionCounts { think: number; discover: number; plan: number; build: number; jobs: number }

const count = (rows: { count: string }[]): number => parseInt(rows[0]?.count ?? '0', 10);

/**
 * `since` is the client's last Discover visit (articles to review that arrived after it are counted;
 * none when null); `today` is the work day open tasks are overdue against.
 */
export async function countNavAttention(db: Pick<Pool, 'query'>, since: string | null, today: string): Promise<NavAttentionCounts> {
  const [think, discover, plan, build, jobs] = await Promise.all([
    db.query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM spark_clusters
        WHERE spark_count >= $1 AND surfaced = false AND status IN ('active', 'developed')`, [MIN_THEME_SIZE]),
    since
      ? db.query<{ count: string }>(
        `SELECT COUNT(*) AS count FROM content_items
          WHERE source = 'discovered-article' AND workflow_state = 'to-review' AND indexed_at > $1`, [since])
      : Promise.resolve({ rows: [{ count: '0' }] }),
    db.query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM tasks
        WHERE archived = false AND status IN ('backlog', 'in-progress') AND due_date < $1::date`, [today]),
    db.query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM build_tasks WHERE status IN ('awaiting_approval', 'blocked', 'failed')`),
    db.query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM managed_job_runs WHERE status IN ('awaiting-approval','failed','partial','unconfirmed')`),
  ]);
  return { think: count(think.rows), discover: count(discover.rows), plan: count(plan.rows), build: count(build.rows), jobs: count(jobs.rows) };
}
