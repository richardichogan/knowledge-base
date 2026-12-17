import type { Pool, QueryResult } from 'pg';
import type { ContentItem, ContentItemSummary } from '../types/index.js';
import { tagContent, taggingText } from '../services/taxonomyService.js';
import { canonicalContentSql } from './contentVisibility.js';

// ── Source weighting for RAG/knowledge-base search ──────────────────────────
//
// Plain ts_rank treats every source equally, but content_items is dominated
// numerically by low-value CI/CD noise (github-action ~2.9k rows,
// github-deployment ~660, gitlab-pipeline) versus a tiny slice of the user's
// own thinking (notes ~40, cms-blog/newsletter/podcast ~50 combined). Without
// weighting, that noise routinely outranks or drowns out notes/tasks/personal
// writing for any query that also happens to match commit/workflow text.
// This multiplier boosts personal-authorship content (notes, blog,
// newsletter, podcast notes), gives discovered-article (broader topics the
// user has been reading) a moderate boost so it still surfaces as a genuine
// connection when relevant, and suppresses pure operational noise so it only
// wins when nothing else matches at all.
const SOURCE_RANK_WEIGHT_SQL = `
  CASE source
    WHEN 'note' THEN 3.0
    WHEN 'user-upload' THEN 3.0
    WHEN 'cms-blog' THEN 2.5
    WHEN 'cms-newsletter' THEN 2.5
    WHEN 'cms-podcast-show-notes' THEN 2.5
    WHEN 'discovered-article' THEN 1.5
    WHEN 'github-action' THEN 0.25
    WHEN 'github-deployment' THEN 0.25
    WHEN 'gitlab-pipeline' THEN 0.25
    ELSE 1.0
  END
`;

// For long-lived resources (PRs, issues, MRs, pipelines, deployments) the
// sync layer stashes the source's own last-updated timestamp in
// metadata.updatedAt (see pullRequestsSync/issuesSync/mergeRequestsSync
// etc.), because `published_at` is fixed at creation time and never moves —
// a PR opened last week but pushed to again this morning would otherwise
// look stale to any "what's new/recent" query. Falling back to published_at
// keeps this correct for point-in-time events (commits, notes) that don't
// have a separate updatedAt.
const ACTIVITY_AT_SQL = `COALESCE(NULLIF(metadata->>'updatedAt', '')::timestamptz, published_at)`;

// ── Content items ─────────────────────────────────────────────────────────────

/**
 * Upserts a content item into the index.
 * For discovered-article: conflicts on url (stable across feed snapshots).
 * For all other sources: conflicts on (source, source_id).
 * Returns true if this was a newly inserted row, false if it already existed.
 */
export async function upsertContentItem(
  db: Pool,
  item: Omit<ContentItem, 'id' | 'indexedAt'>,
): Promise<{ isNew: boolean; id: string }> {
  // discovered-article rows are keyed by URL because the CMS assigns a new
  // source_id on every feed snapshot — the URL is the stable identifier.
  if (item.source === 'discovered-article' && item.url) {
    const sql = `
      INSERT INTO content_items
        (source, source_id, title, summary, body, published_at, url, project_context, metadata, tags)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      ON CONFLICT (url) WHERE source = 'discovered-article' AND url IS NOT NULL AND url != ''
      DO UPDATE SET
        source_id = EXCLUDED.source_id,
        title     = EXCLUDED.title,
        summary   = EXCLUDED.summary,
        body      = EXCLUDED.body,
        published_at = CASE WHEN EXCLUDED.metadata->>'publicationDateKnown' = 'true'
          THEN EXCLUDED.published_at ELSE content_items.published_at END,
        metadata  = content_items.metadata || EXCLUDED.metadata || jsonb_build_object(
          'discoveredAt', COALESCE(NULLIF(content_items.metadata->>'discoveredAt', ''), EXCLUDED.metadata->>'discoveredAt'),
          'publicationDateKnown', CASE
            WHEN content_items.metadata->>'publicationDateKnown' = 'true' OR EXCLUDED.metadata->>'publicationDateKnown' = 'true' THEN true
            WHEN content_items.metadata->>'publicationDateKnown' = 'false' OR EXCLUDED.metadata->>'publicationDateKnown' = 'false' THEN false
            ELSE NULL END),
        -- Unchanged feed snapshots must not look edited, or they are re-embedded every sweep.
        updated_at = CASE
          WHEN (content_items.title, content_items.summary, content_items.body)
               IS DISTINCT FROM (EXCLUDED.title, EXCLUDED.summary, EXCLUDED.body)
          THEN NOW() ELSE content_items.updated_at END
      RETURNING id, (xmax = 0) AS is_new
    `;
    const result = await db.query<{ id: string; is_new: boolean }>(sql, [
      item.source, item.sourceId, item.title, item.summary, item.body,
      item.publishedAt, item.url, item.projectContext,
      JSON.stringify(item.metadata), item.tags,
    ]);
    const row = result.rows[0];
    const isNew = row?.is_new ?? false;
    const id = row?.id ?? '';
    if (id && isNew) {
      void tagContent(db, taggingText(item), id, item.source, item.title, { projectContext: item.projectContext, url: item.url }).catch((err: unknown) => {
        console.error(`[queries] Auto-tag failed for ${item.source}:${item.sourceId}`, err instanceof Error ? err.message : err);
      });
    }
    return { isNew, id };
  }

  const result = await upsertBySourceId(db, item);
  if (result.id && result.isNew && item.source !== 'note') {
    void tagContent(db, taggingText(item), result.id, item.source, item.title, { projectContext: item.projectContext, url: item.url }).catch((err: unknown) => {
      console.error(`[queries] Auto-tag failed for ${item.source}:${item.sourceId}`, err instanceof Error ? err.message : err);
    });
  }
  return result;
}

/** Database write only. Note mirrors use the same statement under the source note's lock. */
export async function upsertBySourceId(
  db: Pick<Pool, 'query'>,
  item: Omit<ContentItem, 'id' | 'indexedAt'>,
): Promise<{ isNew: boolean; id: string }> {
  const sql = `
    INSERT INTO content_items
      (source, source_id, title, summary, body, published_at, url, project_context, metadata, tags)
    SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10
    WHERE $1 NOT IN ('github-doc', 'github-content-store') OR NOT EXISTS (
      SELECT 1 FROM note_github_publications p
      WHERE lower(p.repo) = lower(($9::jsonb)->>'repo') AND p.path = ($9::jsonb)->>'path'
    )
    ON CONFLICT (source, source_id) DO UPDATE SET
      title = EXCLUDED.title,
      summary = EXCLUDED.summary,
      body = EXCLUDED.body,
      published_at = EXCLUDED.published_at,
      url = EXCLUDED.url,
      project_context = EXCLUDED.project_context,
      tags = EXCLUDED.tags,
      foundry_indexed_at = CASE
        WHEN content_items.body IS DISTINCT FROM EXCLUDED.body
          OR content_items.project_context IS DISTINCT FROM EXCLUDED.project_context
          OR content_items.tags IS DISTINCT FROM EXCLUDED.tags
        THEN NULL
        ELSE content_items.foundry_indexed_at
      END,
      -- Merge metadata: preserve scoring fields (platform, sourceType, spark, etc.) that were calculated
      -- Only update the source-provided fields (status, newsWorthiness, sourceTitle, etc.)
      metadata = content_items.metadata || EXCLUDED.metadata,
      -- Only real content changes count as an update; re-syncing unchanged items
      -- otherwise re-queues them for embedding on every hourly sweep.
      updated_at = CASE
        WHEN (content_items.title, content_items.summary, content_items.body, content_items.published_at,
              content_items.url, content_items.project_context, content_items.tags)
             IS DISTINCT FROM (EXCLUDED.title, EXCLUDED.summary, EXCLUDED.body, EXCLUDED.published_at,
              EXCLUDED.url, EXCLUDED.project_context, EXCLUDED.tags)
        THEN NOW() ELSE content_items.updated_at END
    RETURNING id, (xmax = 0) AS is_new
  `;
  const result = await db.query<{ id: string; is_new: boolean }>(sql, [
    item.source,
    item.sourceId,
    item.title,
    item.summary,
    item.body,
    item.publishedAt,
    item.url ?? null,
    item.projectContext,
    JSON.stringify(item.metadata),
    item.tags,
  ]);
  if (result.rows.length === 0 && (item.source === 'github-doc' || item.source === 'github-content-store')) {
    return { isNew: false, id: '' };
  }
  
  // If no row returned, item already exists - get the existing ID
  if (result.rows.length === 0) {
    const existing = await db.query<{ id: string }>(
      `SELECT id FROM content_items WHERE source = $1 AND source_id = $2`,
      [item.source, item.sourceId]
    );
    return { isNew: false, id: existing.rows[0]?.id ?? '' };
  }
  
  const row = result.rows[0];
  if (!row) throw new Error('Content item was not saved.');
  return { isNew: row.is_new, id: row.id };
}

/** Returns paginated timeline items ordered by published_at DESC. */
export async function queryTimeline(
  db: Pool,
  options: {
    source?: string;
    projectContext?: string;
    page?: number;
    pageSize: number;
    before?: string; // ISO date cursor — fetch items published before this datetime
    since?: string; // Recent activity uses source update time, not original publication time
    rangeStart?: string;
    rangeEnd?: string;
    ascending?: boolean;
  },
): Promise<{ items: ContentItemSummary[]; total: number }> {
  const conditions: string[] = [canonicalContentSql('ci')];
  const params: unknown[] = [];
  let paramIndex = 1;

  if (options.source) {
    conditions.push(`ci.source = $${paramIndex++}`);
    params.push(options.source);
  }
  if (options.projectContext) {
    conditions.push(`ci.project_context = $${paramIndex++}`);
    params.push(options.projectContext);
  }
  if (options.before) {
    conditions.push(`ci.published_at < $${paramIndex++}`);
    params.push(options.before);
  }
  if (options.since) {
    conditions.push(`${ACTIVITY_AT_SQL} > $${paramIndex++}`, `${ACTIVITY_AT_SQL} <= NOW()`);
    params.push(options.since);
  }
  if (options.rangeStart !== undefined && options.rangeEnd !== undefined) {
    // To Do publication is creation time; Calendar needs the scheduled due time.
    const scheduledAt = `CASE WHEN ci.source = 'graph-todo'
      THEN NULLIF(ci.metadata->>'dueDateTime', '')::timestamptz ELSE ci.published_at END`;
    conditions.push(`${scheduledAt} >= $${paramIndex++}`, `${scheduledAt} < $${paramIndex++}`);
    params.push(options.rangeStart, options.rangeEnd);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  // When using cursor-based pagination, skip the expensive COUNT
  const total = options.before
    ? -1
    : parseInt(
        (await db.query<{ count: string }>(`SELECT COUNT(*) AS count FROM content_items ci ${where}`, params))
          .rows[0]?.count ?? '0',
        10,
      );

  // Legacy offset pagination (page param) or cursor pagination (before param)
  const offset = options.before ? 0 : ((options.page ?? 1) - 1) * options.pageSize;
  const dataParams = [...params, options.pageSize, offset];

  const dataResult: QueryResult<ContentItemRow> = await db.query(
    `SELECT ci.id, ci.source, ci.source_id, ci.title, ci.summary, ci.published_at, ci.indexed_at,
            ci.url, ci.project_context, ci.metadata, ci.tags,
            array_agg(cit.tag_id) FILTER (WHERE cit.tag_id IS NOT NULL) AS taxonomy_tag_ids
     FROM content_items ci
     LEFT JOIN content_item_tags cit ON cit.content_item_id = ci.id
     ${where}
     GROUP BY ci.id
     ORDER BY ${options.since ? ACTIVITY_AT_SQL : 'ci.published_at'} ${options.ascending ? 'ASC' : 'DESC'}, ci.id DESC
     LIMIT $${paramIndex++} OFFSET $${paramIndex}`,
    dataParams,
  );

  return { items: dataResult.rows.map(rowToSummary), total };
}

/** Full-text search using PostgreSQL tsvector. */
export async function searchContentItems(
  db: Pool,
  query: string,
  options: { source?: string; page: number; pageSize: number },
): Promise<{ items: ContentItemSummary[]; total: number }> {
  const conditions = [`search_vector @@ plainto_tsquery('english', $1)`, canonicalContentSql()];
  const params: unknown[] = [query];
  let paramIndex = 2;

  if (options.source) {
    conditions.push(`source = $${paramIndex++}`);
    params.push(options.source);
  }

  const where = `WHERE ${conditions.join(' AND ')}`;
  const offset = (options.page - 1) * options.pageSize;

  const countResult: QueryResult<{ count: string }> = await db.query(
    `SELECT COUNT(*) AS count FROM content_items ${where}`,
    params,
  );
  const total = parseInt(countResult.rows[0]?.count ?? '0', 10);

  const dataParams = [...params, options.pageSize, offset];
  const dataResult: QueryResult<ContentItemRow> = await db.query(
    `SELECT id, source, source_id, title, summary, published_at, indexed_at,
            url, project_context, metadata, tags,
            ts_rank(search_vector, plainto_tsquery('english', $1)) * ${SOURCE_RANK_WEIGHT_SQL} AS rank
     FROM content_items ${where}
     ORDER BY rank DESC, published_at DESC
     LIMIT $${paramIndex++} OFFSET $${paramIndex}`,
    dataParams,
  );

  return { items: dataResult.rows.map(rowToSummary), total };
}

/**
 * Top Library documents (project repo docs, content store, uploads) for a
 * query — any-term, ranked. Used to reserve a few automatic-context slots for
 * formal docs (PRDs, specs, ADRs), which otherwise lose out to notes, uploads
 * and long ICA documents in the general ranking.
 */
export async function getLibraryRagItems(
  db: Pool,
  query: string,
  limit: number,
  projectContext?: string,
): Promise<ContentItem[]> {
  const terms = [...new Set((query.toLowerCase().match(/[a-z0-9][a-z0-9]{2,}/g) ?? [])
    .filter((t) => !LIBRARY_RAG_STOPWORDS.has(t)))];
  if (terms.length === 0) return [];
  const params: unknown[] = [terms.join(' | '), limit];
  let projectWhere = '';
  if (projectContext !== undefined && projectContext.trim() !== '') {
    params.push(projectContext.trim());
    projectWhere = ` AND project_context = $3`;
  }
  const result: QueryResult<ContentItemRow & { body: string }> = await db.query(
    `SELECT id, source, source_id, title, summary, body, published_at, indexed_at,
            url, project_context, metadata, tags,
            ts_rank_cd(search_vector, to_tsquery('english', $1), 32) AS rank
       FROM content_items
      WHERE source IN ('github-doc', 'github-content-store', 'user-upload', 'onedrive-document')
        AND ${canonicalContentSql()}
        AND search_vector @@ to_tsquery('english', $1)${projectWhere}
      ORDER BY rank DESC, updated_at DESC
      LIMIT $2`,
    params,
  );
  return result.rows.map(rowToItem);
}

const LIBRARY_RAG_STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'was', 'with', 'that', 'this', 'from', 'have', 'has', 'you', 'your', 'what',
  'which', 'who', 'how', 'why', 'when', 'where', 'can', 'could', 'would', 'should', 'about', 'into', 'any',
  'there', 'their', 'them', 'they', 'our', 'out', 'not', 'but', 'all', 'also', 'its', 'did', 'does', 'tell',
  'give', 'show', 'please', 'anything', 'something', 'thing', 'things', 'does', 'doing', 'been', 'were',
]);

/**
 * Retrieves top-N relevant items for RAG context.
 *
 * `plainto_tsquery` ANDs every word together, so a multi-word query like
 * "project imagine" only matches rows containing *both* "project" and
 * "imagine" literally — which silently returns zero rows for the vast
 * majority of real content that just mentions "imagine" on its own. If the
 * AND query comes back empty, fall back to an OR-joined tsquery built from
 * the same words so any single matching term still surfaces results.
 */
export async function getRagItems(
  db: Pool,
  query: string,
  limit: number,
  projectContext?: string,
): Promise<ContentItem[]> {
  const projectFilter = projectContext !== undefined && projectContext.trim() !== '';
  const projectWhere = projectFilter ? ' AND project_context = $3' : '';
  const params = projectFilter ? [query, limit, projectContext] : [query, limit];
  const andResult: QueryResult<ContentItemRow & { body: string }> = await db.query(
    `SELECT id, source, source_id, title, summary, body, published_at, indexed_at,
            url, project_context, metadata, tags,
            ts_rank(search_vector, plainto_tsquery('english', $1)) * ${SOURCE_RANK_WEIGHT_SQL} AS rank
     FROM content_items
     WHERE search_vector @@ plainto_tsquery('english', $1)${projectWhere}
       AND ${canonicalContentSql()}
     ORDER BY rank DESC, ${ACTIVITY_AT_SQL} DESC
     LIMIT $2`,
    params,
  );
  if (andResult.rows.length > 0) return andResult.rows.map(rowToItem);

  // Fallback: OR the individual words together via to_tsquery so a phrase
  // like "project imagine" still matches rows that only contain "imagine".
  // Common stopwords are dropped first — without this, a query like
  // "are you sure" ORs on "you"/"are", which match almost every row in the
  // table and return effectively random content.
  const STOPWORDS = new Set([
    'a', 'an', 'the', 'is', 'are', 'am', 'was', 'were', 'be', 'been', 'being',
    'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'her', 'us', 'them',
    'my', 'your', 'his', 'its', 'our', 'their', 'this', 'that', 'these', 'those',
    'do', 'does', 'did', 'have', 'has', 'had', 'can', 'could', 'will', 'would',
    'should', 'may', 'might', 'must', 'to', 'of', 'in', 'on', 'at', 'for', 'with',
    'and', 'or', 'but', 'not', 'so', 'if', 'as', 'like', 'sure', 'ok', 'okay',
  ]);
  const orQuery = query
    .trim()
    .split(/\s+/)
    .filter((w) => w !== '')
    .map((w) => w.replace(/[^\w]/g, ''))
    .filter((w) => w !== '' && !STOPWORDS.has(w.toLowerCase()))
    .join(' | ');
  if (orQuery === '') return [];

  const orResult: QueryResult<ContentItemRow & { body: string }> = await db.query(
    `SELECT id, source, source_id, title, summary, body, published_at, indexed_at,
            url, project_context, metadata, tags,
            ts_rank(search_vector, to_tsquery('english', $1)) * ${SOURCE_RANK_WEIGHT_SQL} AS rank
     FROM content_items
     WHERE search_vector @@ to_tsquery('english', $1)${projectWhere}
       AND ${canonicalContentSql()}
     ORDER BY rank DESC, ${ACTIVITY_AT_SQL} DESC
     LIMIT $2`,
    projectFilter ? [orQuery, limit, projectContext] : [orQuery, limit],
  );
  return orResult.rows.map(rowToItem);
}

/**
 * Returns the most useful recent items for a project even when the user's
 * question is too generic for keyword search ("what can you tell me about
 * this project?"). This keeps explicit project context from degrading into a
 * global search that misses the document library.
 */
export async function getProjectContextItems(
  db: Pool,
  projectContext: string,
  limit: number,
): Promise<ContentItem[]> {
  const result: QueryResult<ContentItemRow & { body: string }> = await db.query(
    `SELECT id, source, source_id, title, summary, body, published_at, indexed_at,
            url, project_context, metadata, tags
       FROM content_items
      WHERE project_context = $1
        AND source IN (
          'user-upload',
          'ica-document',
          'note',
          'cms-blog',
          'cms-newsletter',
          'cms-podcast-show-notes',
          'discovered-article'
        )
      ORDER BY
        CASE source
          WHEN 'user-upload' THEN 1
          WHEN 'ica-document' THEN 2
          WHEN 'note' THEN 3
          WHEN 'cms-blog' THEN 4
          WHEN 'cms-newsletter' THEN 5
          WHEN 'cms-podcast-show-notes' THEN 6
          ELSE 7
        END,
        ${ACTIVITY_AT_SQL} DESC
      LIMIT $2`,
    [projectContext, limit],
  );
  return result.rows.map(rowToItem);
}

/**
 * Fetches full content_items rows (including body) for a specific set of
 * ids, in the given order — used by the Foundry IQ-backed RAG path, where
 * Azure AI Search returns ranked document keys and we hydrate them from
 * Postgres for the full text (needed for notes' embedded image analysis).
 * Rows for ids that no longer exist are silently skipped.
 */
export async function getContentItemsByIds(db: Pool, ids: string[]): Promise<ContentItem[]> {
  if (ids.length === 0) return [];
  const result: QueryResult<ContentItemRow & { body: string }> = await db.query(
    `SELECT id, source, source_id, title, summary, body, published_at, indexed_at,
            url, project_context, metadata, tags
     FROM content_items
     WHERE id = ANY($1::uuid[]) AND ${canonicalContentSql()}`,
    [ids],
  );
  const byId = new Map(result.rows.map((row) => [row.id, rowToItem(row)]));
  return ids.map((id) => byId.get(id)).filter((item): item is ContentItem => item !== undefined);
}

/**
 * Rows never pushed to Foundry IQ (foundry_indexed_at IS NULL), or pushed but
 * since edited (foundry_indexed_at < updated_at) — used by the periodic
 * Foundry IQ backfill job so every source type (commits, PRs, issues,
 * emails, calendar, GitLab items, etc.), not just documents/notes indexed
 * live on write, eventually becomes semantically queryable via
 * search_knowledge_base, not just full-text-searchable.
 */
export async function getContentItemsPendingFoundryIndex(db: Pool, limit: number): Promise<ContentItem[]> {
  const result: QueryResult<ContentItemRow & { body: string }> = await db.query(
    `SELECT id, source, source_id, title, summary, body, published_at, indexed_at,
            url, project_context, metadata, tags
     FROM content_items
     WHERE (foundry_indexed_at IS NULL OR foundry_indexed_at < updated_at)
       AND ${canonicalContentSql()}
     ORDER BY foundry_indexed_at ASC NULLS FIRST, updated_at ASC
     LIMIT $1`,
    [limit],
  );
  return result.rows.map(rowToItem);
}

/** Marks a content_items row as freshly pushed to Foundry IQ. */
export async function markContentItemFoundryIndexed(db: Pool, id: string): Promise<void> {
  await db.query(`UPDATE content_items SET foundry_indexed_at = NOW() WHERE id = $1`, [id]);
}

// ── Sync state ────────────────────────────────────────────────────────────────

export async function getSyncState(
  db: Pool,
  source: string,
): Promise<{ lastSyncAt: Date | null; lastCursor: string | null } | null> {
  const result = await db.query<{ last_sync_at: Date | null; last_cursor: string | null }>(
    `SELECT last_sync_at, last_cursor FROM sync_state WHERE source = $1`,
    [source],
  );
  const row = result.rows[0];
  if (row === undefined) return null;
  return { lastSyncAt: row.last_sync_at, lastCursor: row.last_cursor };
}

export async function upsertSyncState(
  db: Pool,
  source: string,
  updates: { lastSyncAt?: Date; lastCursor?: string; itemCount?: number; lastError?: string | null },
): Promise<void> {
  await db.query(
    // item_count is NOT NULL: a first write that doesn't carry a count
    // (e.g. storing the OneDrive sign-in) starts it at 0.
    `INSERT INTO sync_state (source, last_sync_at, last_cursor, item_count, last_error, updated_at)
     VALUES ($1, $2, $3, COALESCE($4, 0), $5, NOW())
     ON CONFLICT (source) DO UPDATE SET
       last_sync_at = COALESCE($2, sync_state.last_sync_at),
       last_cursor  = COALESCE($3, sync_state.last_cursor),
       item_count   = COALESCE($4, sync_state.item_count),
       last_error   = $5,
       updated_at   = NOW()`,
    [
      source,
      updates.lastSyncAt ?? null,
      updates.lastCursor ?? null,
      updates.itemCount ?? null,
      updates.lastError ?? null,
    ],
  );
}

// ── Row mapping ───────────────────────────────────────────────────────────────

interface ContentItemRow {
  id: string;
  source: string;
  source_id: string;
  title: string;
  summary: string;
  body?: string;
  published_at: Date;
  indexed_at: Date;
  url: string | null;
  project_context: string;
  metadata: unknown;
  tags: string[];
  taxonomy_tag_ids: string[] | null;
}

function rowToSummary(row: ContentItemRow): ContentItemSummary {
  const base: ContentItemSummary = {
    id: row.id,
    source: row.source as ContentItemSummary['source'],
    sourceId: row.source_id,
    title: row.title,
    summary: row.summary,
    publishedAt: row.published_at.toISOString(),
    indexedAt: row.indexed_at.toISOString(),
    projectContext: row.project_context,
    metadata: row.metadata as Record<string, unknown>,
    tags: row.tags,
    taxonomyTagIds: row.taxonomy_tag_ids ?? [],
  };
  if (row.url !== null) {
    base.url = row.url;
  }
  return base;
}

function rowToItem(row: ContentItemRow & { body: string }): ContentItem {
  return {
    ...rowToSummary(row),
    body: row.body,
  };
}
