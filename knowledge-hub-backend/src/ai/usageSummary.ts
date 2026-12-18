import type { Pool } from 'pg';

/** Production model calls and tokens over the last `days` days, by feature, slot and deployment, heaviest first. */
export async function usageByFeature(db: Pool, days: number): Promise<Record<string, unknown>[]> {
  const { rows } = await db.query<Record<string, unknown>>(
    `SELECT feature, slot, deployment,
                COUNT(*)::int AS calls,
                COUNT(*) FILTER (WHERE NOT ok)::int AS failures,
                SUM(prompt_tokens)::bigint AS prompt_tokens,
                SUM(cached_tokens)::bigint AS cached_tokens,
                SUM(completion_tokens)::bigint AS completion_tokens,
                SUM(reasoning_tokens)::bigint AS reasoning_tokens,
                ROUND(AVG(prompt_tokens))::int AS avg_prompt,
                ROUND(AVG(duration_ms))::int AS avg_ms
           FROM ai_usage_log
          WHERE at > now() - ($1::int * interval '1 day') AND environment = 'prod'
          GROUP BY feature, slot, deployment
          ORDER BY SUM(prompt_tokens + completion_tokens) DESC`,
    [days],
  );
  return rows;
}
