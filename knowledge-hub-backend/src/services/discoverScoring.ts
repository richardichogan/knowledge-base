import type { Pool } from 'pg';
import { scoreUnscored } from '../integrations/cms/discoveredArticlesSync.js';

export interface DiscoverScoreStatus {
  unscored: number;
  total: number;
  unscoredSample: Array<{ id: string; title: string; url: string | null; relevance_score: number | null }>;
}

/** Count of unscored articles and a sample of their titles/URLs for diagnosis. */
export async function discoverScoreStatus(db: Pool): Promise<DiscoverScoreStatus> {
  const [countResult, samplesResult] = await Promise.all([
    db.query<{ unscored: string; total: string }>(
      `SELECT
         COUNT(*) FILTER (WHERE relevance_explanation IS NULL) AS unscored,
         COUNT(*) AS total
       FROM content_items WHERE source = 'discovered-article'`,
    ),
    db.query<{ id: string; title: string; url: string | null; relevance_score: number | null }>(
      `SELECT id, title, url, relevance_score
       FROM content_items
       WHERE source = 'discovered-article' AND relevance_explanation IS NULL
       ORDER BY indexed_at DESC
       LIMIT 20`,
    ),
  ]);
  return {
    unscored: parseInt(countResult.rows[0]?.unscored ?? '0', 10),
    total: parseInt(countResult.rows[0]?.total ?? '0', 10),
    unscoredSample: samplesResult.rows,
  };
}

/** Scores the next batch (up to 10) of unscored articles now. */
export async function scoreDiscoverBatch(db: Pool): Promise<{ scored: number; remainingUnscored: number }> {
  const before = await db.query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM content_items WHERE source = 'discovered-article' AND relevance_explanation IS NULL`,
  );
  await scoreUnscored(db);
  const after = await db.query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM content_items WHERE source = 'discovered-article' AND relevance_explanation IS NULL`,
  );
  const scored = parseInt(before.rows[0]?.count ?? '0', 10) - parseInt(after.rows[0]?.count ?? '0', 10);
  return { scored, remainingUnscored: parseInt(after.rows[0]?.count ?? '0', 10) };
}
