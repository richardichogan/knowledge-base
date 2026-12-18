import type { Pool } from 'pg';
import { DISCOVERY_SOURCE_FIELDS, toSource, type DiscoverySource } from '../integrations/discovery/feedSync.js';

const FEED_FIELDS = DISCOVERY_SOURCE_FIELDS;

export async function listDiscoverFeeds(db: Pool): Promise<DiscoverySource[]> {
  const { rows } = await db.query(`SELECT ${FEED_FIELDS} FROM discovery_sources ORDER BY group_name, title`);
  return rows.map((r) => toSource(r as Parameters<typeof toSource>[0]));
}

/** Null fields are left unchanged. Returns undefined when the source does not exist. */
export async function updateDiscoverFeed(
  db: Pool, id: string | undefined, change: { isActive: boolean | null; title: string | null; groupName: string | null },
): Promise<DiscoverySource | undefined> {
  const { rows } = await db.query(
    `UPDATE discovery_sources
        SET is_active = COALESCE($2, is_active), title = COALESCE($3, title), group_name = COALESCE($4, group_name),
            last_error = CASE WHEN $2 = true THEN NULL ELSE last_error END
      WHERE id::text = $1 RETURNING ${FEED_FIELDS}`,
    [id, change.isActive, change.title, change.groupName],
  );
  if (rows.length === 0) return undefined;
  return toSource(rows[0] as Parameters<typeof toSource>[0]);
}

export async function deleteDiscoverFeed(db: Pool, id: string | undefined): Promise<void> {
  await db.query(`DELETE FROM discovery_sources WHERE id::text = $1`, [id]);
}
