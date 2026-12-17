/**
 * services/nodeService.ts
 * Maintains the nodes table — an index over all content types for the graph layer.
 *
 * Exported functions:
 *   upsertNode()    — insert or update a single node
 *   deleteNode()    — remove a node (cascades edges automatically)
 *   syncAllNodes()  — full sweep upsert from all eight content tables
 */
import type { Pool, PoolClient } from 'pg';
import { canonicalContentSql } from '../db/contentVisibility.js';

/** Supported content ref types — must match edge_type constants in edgeService.ts */
export const REF_TYPES = [
  'discover_item', 'cfp_item', 'spark', 'note',
  'document', 'task', 'commit', 'pull_request',
  'blog_post', 'podcast_episode', 'canvas', 'issue', 'github_item',
] as const;

export type RefType = typeof REF_TYPES[number];

/** A graph node mirroring a content item. */
export interface GraphNode {
  id: string;
  refId: string;
  refType: RefType;
  title: string;
  tags: string[];
  updatedAt: string;
}

interface NodeSyncRecord {
  refId: string;
  refType: RefType;
  title: string;
  tags: string[];
}

const NODE_SYNC_BATCH_SIZE = 500;

export async function syncNodeBatch(db: Pick<Pool, 'query'>, records: NodeSyncRecord[]): Promise<void> {
  if (records.length === 0) return;
  await db.query(
    `INSERT INTO nodes (ref_id, ref_type, title, tags)
     SELECT r."refId", r."refType", r.title, r.tags
     FROM jsonb_to_recordset($1::jsonb) AS r("refId" text, "refType" text, title text, tags text[])
     WHERE true
     ON CONFLICT (ref_id, ref_type) DO UPDATE
       SET title = EXCLUDED.title, tags = EXCLUDED.tags, updated_at = now()
       WHERE nodes.title IS DISTINCT FROM EXCLUDED.title OR nodes.tags IS DISTINCT FROM EXCLUDED.tags`,
    [JSON.stringify(records)],
  );
}

async function syncNodes(db: Pool, records: NodeSyncRecord[]): Promise<void> {
  for (let i = 0; i < records.length; i += NODE_SYNC_BATCH_SIZE) {
    await syncNodeBatch(db, records.slice(i, i + NODE_SYNC_BATCH_SIZE));
  }
}

/**
 * Upserts a single node keyed on (ref_id, ref_type).
 * Returns the node's UUID.
 */
export async function upsertNode(
  db: Pool | PoolClient,
  refId: string,
  refType: RefType,
  title: string,
  tags: string[],
): Promise<string> {
  // Preserve candidate freshness on unchanged graph sweeps. Connection
  // assessments separately fingerprint source content to catch body-only edits.
  const row = await db.query<{ id: string }>(
    `INSERT INTO nodes (ref_id, ref_type, title, tags)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (ref_id, ref_type) DO UPDATE
       SET title = EXCLUDED.title,
           tags = EXCLUDED.tags,
           updated_at = CASE
             WHEN nodes.title IS DISTINCT FROM EXCLUDED.title
               OR nodes.tags IS DISTINCT FROM EXCLUDED.tags
             THEN now()
             ELSE nodes.updated_at
           END
     RETURNING id`,
    [refId, refType, title, tags],
  );
  return row.rows[0]!.id;
}

/** Deletes a node and its edges (edges cascade automatically). */
export async function deleteNode(db: Pool, refId: string, refType: RefType): Promise<void> {
  await db.query('DELETE FROM nodes WHERE ref_id = $1 AND ref_type = $2', [refId, refType]);
}

/**
 * Full-sweep sync: upserts nodes for all content tables.
 * Safe to run repeatedly — uses ON CONFLICT DO UPDATE.
 */
export async function syncAllNodes(db: Pool): Promise<void> {
  await Promise.all([
    syncDiscoverItems(db),
    syncCfpItems(db),
    syncSparks(db),
    syncNotes(db),
    syncDocuments(db),
    syncTasks(db),
    syncCommits(db),
    syncGitHubItems(db),
  ]);
}

async function syncDiscoverItems(db: Pool): Promise<void> {
  const rows = await db.query<{ id: string; title: string }>(
    `SELECT id::text, COALESCE(title, url, 'Untitled') AS title
     FROM content_items WHERE source = 'discovered-article'`,
  );
  await syncNodes(db, rows.rows.map(r => ({ refId: r.id, refType: 'discover_item', title: r.title, tags: [] })));
}

async function syncCfpItems(db: Pool): Promise<void> {
  const rows = await db.query<{ id: string; conference_name: string }>(
    `SELECT id::text, COALESCE(conference_name, 'Untitled CFP') AS conference_name FROM cfp_items`,
  );
  await syncNodes(db, rows.rows.map(r => ({ refId: r.id, refType: 'cfp_item', title: r.conference_name, tags: [] })));
}

async function syncSparks(db: Pool): Promise<void> {
  const MAX_TITLE_LEN = 80;
  const TRUNCATE_AT = 77;
  const rows = await db.query<{ id: string; body: string; tags: string[] }>(
    `SELECT id::text, body, tags FROM sparks`,
  );
  await syncNodes(db, rows.rows.map(r => {
    const title = r.body.length > MAX_TITLE_LEN ? r.body.slice(0, TRUNCATE_AT) + '…' : r.body;
    return { refId: r.id, refType: 'spark', title, tags: r.tags };
  }));
}

async function syncNotes(db: Pool): Promise<void> {
  const rows = await db.query<{ id: string; content: string }>(
    `SELECT id::text, content FROM notes`,
  );
  await syncNodes(db, rows.rows.map(r => {
    let title = 'Untitled Note';
    try { const p = JSON.parse(r.content) as { title?: string }; title = p.title ?? title; } catch { /* ignore */ }
    return { refId: r.id, refType: 'note', title, tags: [] };
  }));
}

async function syncDocuments(db: Pool): Promise<void> {
  // Every Library document: repo docs, the content-store repo and uploaded
  // files (previously only 'github-doc', so uploads never joined the graph).
  const rows = await db.query<{ id: string; title: string }>(
    `SELECT id::text, COALESCE(title, 'Untitled Document') AS title
     FROM content_items WHERE source IN ('github-doc', 'github-content-store', 'user-upload', 'onedrive-document')
     AND ${canonicalContentSql()}`,
  );
  await syncNodes(db, rows.rows.map(r => ({ refId: r.id, refType: 'document', title: r.title, tags: [] })));
}

async function syncTasks(db: Pool): Promise<void> {
  const rows = await db.query<{ id: string; title: string }>(
    `SELECT id::text, COALESCE(title, 'Untitled Task') AS title FROM tasks`,
  );
  await syncNodes(db, rows.rows.map(r => ({ refId: r.id, refType: 'task', title: r.title, tags: [] })));
}

async function syncCommits(db: Pool): Promise<void> {
  const rows = await db.query<{ id: string; title: string }>(
    `SELECT id::text, COALESCE(title, source_id, 'Commit') AS title
     FROM content_items WHERE source IN ('github-commit', 'gitlab-commit')`,
  );
  await syncNodes(db, rows.rows.map(r => ({ refId: r.id, refType: 'commit', title: r.title, tags: [] })));
}

async function syncGitHubItems(db: Pool): Promise<void> {
  const rows = await db.query<{ id: string; title: string; ref_type: RefType; tags: string[] }>(
    `SELECT id::text, COALESCE(title, source_id, 'GitHub item') AS title, tags,
            CASE WHEN source IN ('github-pr', 'gitlab-mr') THEN 'pull_request'
                 WHEN source IN ('github-issue', 'gitlab-issue') THEN 'issue'
                 ELSE 'github_item' END AS ref_type
     FROM content_items
     WHERE source IN ('github-pr', 'gitlab-mr', 'github-issue', 'gitlab-issue',
                      'github-action', 'github-release', 'github-deployment', 'github-pr-review')`,
  );
  await syncNodes(db, rows.rows.map(r => ({ refId: r.id, refType: r.ref_type, title: r.title, tags: r.tags ?? [] })));
}
