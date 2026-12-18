/**
 * services/noteList.ts — the paginated Think note list and its lightweight sidebar summaries.
 */
import type { Pool } from 'pg';
import { DESIGN_NOTE_MEMBERSHIPS_SQL } from '../designs/designStore.js';
import type { Note, PaginatedList } from '../types/index.js';
import { exactTotal } from '../utils/queryValidation.js';

/** Lightweight list row for the Think sidebar — no note body (bodies can be MBs with images). */
export interface NoteSummary {
  id: string;
  title: string;
  contentType: string;
  preview: string;
  createdAt: string;
  updatedAt: string;
  projectId?: string;
  taxonomyTagIds: string[];
}

interface NoteListBaseRow {
  id: string;
  created_at: string;
  updated_at: string;
  project_id: string | null;
  taxonomy_tag_ids: string[];
}

interface NoteSummaryRow extends NoteListBaseRow {
  preview: string;
  list_metadata: { title: string; contentType: string };
}

interface NoteListRow extends NoteListBaseRow {
  content: string;
  linked_items: string[];
  status: Note['status'];
  revision: number;
}

const NOTE_PREVIEW_CHARS = 200;
const SLOW_NOTE_LIST_MS = 2_000;

// Match String.trim(), including non-ASCII whitespace, before skipping repeated title lines.
const PREVIEW_TRIM_SQL = String.raw`U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'`;

/** Project only the sidebar preview across the DB connection, not complete writing or media. */
export const NOTE_SUMMARY_PREVIEW_SQL = `(
  WITH RECURSIVE payload AS MATERIALIZED (
    SELECT CASE WHEN pg_input_is_valid(n.content, 'jsonb') THEN n.content::jsonb END AS value,
      lower(btrim(note_list_metadata(n.content)->>'title', ${PREVIEW_TRIM_SQL})) AS title
  ), body AS MATERIALIZED (
    SELECT CASE
      WHEN jsonb_typeof(value)='array' THEN value
      WHEN jsonb_typeof(value->'contentJson')='string'
        AND pg_input_is_valid(value->>'contentJson', 'jsonb') THEN (value->>'contentJson')::jsonb
      ELSE '[]'::jsonb END AS value FROM payload
  ), blocks AS (
    SELECT entry.value AS block, ARRAY[entry.ordinality] AS path
    FROM body CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(body.value)='array' THEN body.value ELSE '[]'::jsonb END
    ) WITH ORDINALITY entry
    UNION ALL
    SELECT child.value, blocks.path || child.ordinality
    FROM blocks CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(blocks.block->'children')='array'
        THEN blocks.block->'children' ELSE '[]'::jsonb END
    ) WITH ORDINALITY child
  ), lines AS MATERIALIZED (
    SELECT path, btrim(COALESCE((
      SELECT string_agg(span.value->>'text', '' ORDER BY span.ordinality)
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(block->'content')='array'
        THEN block->'content' ELSE '[]'::jsonb END) WITH ORDINALITY span
      WHERE jsonb_typeof(span.value->'text')='string'
    ), ''), ${PREVIEW_TRIM_SQL}) AS text FROM blocks
  ), visible AS (
    SELECT path, text, bool_or(lower(text) <> (SELECT title FROM payload)) OVER (ORDER BY path) AS started
    FROM lines WHERE text <> ''
  )
  SELECT left(COALESCE(string_agg(text, E'\\n' ORDER BY path) FILTER (WHERE started), ''), ${NOTE_PREVIEW_CHARS})
  FROM visible
)`;

/**
 * Title / type / preview from the stored wrapper JSON — the same rules the
 * web client used when it derived these from full bodies (preview skips
 * leading lines that just repeat the title).
 */
function summariseNote(row: NoteSummaryRow): NoteSummary {
  const { title, contentType } = row.list_metadata;
  return {
    id: row.id,
    title,
    contentType,
    preview: row.preview.slice(0, NOTE_PREVIEW_CHARS),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.project_id !== null && { projectId: row.project_id }),
    taxonomyTagIds: row.taxonomy_tag_ids ?? [],
  };
}

/** A validated note list request. */
export interface NoteListQuery {
  status: 'active' | 'archived';
  page: number;
  pageSize: number;
  offset: number;
  structure: 'flat' | 'designs';
  excludeTaskEmails: boolean;
  q: string | undefined;
  contentType: string | undefined;
  excludeContentType: string | undefined;
  tagIds: string[];
  projectId: string | undefined;
  projectTagIds: string[];
  sort: string;
  summary: boolean;
}

export async function listNotes(db: Pool, query: NoteListQuery): Promise<PaginatedList<Note | NoteSummary>> {
  const { page, pageSize, offset, structure, q, contentType, excludeContentType, tagIds, projectId, projectTagIds, sort, summary } = query;
  const conditions = ['n.status = $1', `NOT EXISTS (
        SELECT 1 FROM podcast_episodes episode
        WHERE n.id = episode.show_notes_note_id OR n.id = episode.script_note_id
      )`];
  const params: unknown[] = [query.status];
  const grouped = structure === 'designs';
  // Email and chat drafts live in Plan > Drafts, not in Think.
  if (query.excludeTaskEmails && params[0] === 'active') conditions.push(`NOT (
        EXISTS (SELECT 1 FROM task_assistance assistance
          WHERE assistance.result_note_id=n.id AND assistance.proposal->>'kind' IN ('email','message'))
        OR note_list_metadata(n.content)->>'contentType'='email-draft'
      )`);
  if (grouped) conditions.push(`(
        note_list_metadata(n.content)->>'contentType'='design'
        OR NOT EXISTS (SELECT 1 FROM design_note_memberships member WHERE member.note_id=n.id::text)
      )`);
  const ctes: string[] = [];
  if (grouped) ctes.push(`design_note_memberships AS MATERIALIZED (${DESIGN_NOTE_MEMBERSHIPS_SQL})`);
  if (q !== undefined) {
    params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
    // Scan note bodies once; correlated per-row ILIKEs over child notes took seconds per search.
    ctes.push(`matched_notes AS MATERIALIZED (
          SELECT id FROM notes WHERE status = 'active' AND content ILIKE $${params.length})`);
    const episodeMatch = `EXISTS (
          SELECT 1 FROM podcast_episodes episode JOIN matched_notes child
            ON child.id = episode.show_notes_note_id OR child.id = episode.script_note_id
          WHERE episode.note_id = n.id
        )`;
    const selfMatch = `(n.content ILIKE $${params.length})`;
    conditions.push(grouped ? `(${selfMatch} OR ${episodeMatch} OR EXISTS (
          SELECT 1 FROM design_note_memberships member JOIN matched_notes child ON child.id::text=member.note_id
          WHERE member.parent_note_id=n.id
        ))` : `(${selfMatch} OR ${episodeMatch})`);
  }
  const prefix = ctes.length > 0 ? `WITH ${ctes.join(', ')}` : '';
  if (contentType !== undefined) {
    params.push(contentType);
    conditions.push(`note_list_metadata(n.content)->>'contentType' = $${params.length}`);
  }
  if (excludeContentType !== undefined) {
    params.push(excludeContentType);
    conditions.push(`COALESCE(note_list_metadata(n.content)->>'contentType', 'note') <> $${params.length}`);
  }
  if (tagIds.length > 0) {
    params.push(tagIds);
    const selfMatch = `EXISTS (SELECT 1 FROM note_tags filtered WHERE filtered.note_id = n.id AND filtered.tag_id = ANY($${params.length}::uuid[]))`;
    const episodeMatch = `EXISTS (SELECT 1 FROM podcast_episodes episode
          JOIN notes child ON child.id=episode.show_notes_note_id OR child.id=episode.script_note_id
          JOIN note_tags filtered ON filtered.note_id=child.id AND filtered.tag_id=ANY($${params.length}::uuid[])
          WHERE episode.note_id=n.id AND child.status='active')`;
    conditions.push(grouped ? `(${selfMatch} OR ${episodeMatch} OR EXISTS (
          SELECT 1 FROM design_note_memberships member
          JOIN notes child ON child.id::text=member.note_id AND child.status='active'
          JOIN note_tags filtered ON filtered.note_id=child.id AND filtered.tag_id=ANY($${params.length}::uuid[])
          WHERE member.parent_note_id=n.id))` : `(${selfMatch} OR ${episodeMatch})`);
  }
  if (projectId === '__none__') {
    conditions.push(`n.project_id IS NULL AND NOT EXISTS (
          SELECT 1 FROM note_tags legacy JOIN tags tag ON tag.id = legacy.tag_id
          WHERE legacy.note_id = n.id AND tag.parent_id IS NOT NULL)`);
  } else if (projectId !== undefined) {
    params.push(projectId);
    const explicit = `n.project_id::text = $${params.length}`;
    if (projectTagIds.length > 0) {
      params.push(projectTagIds);
      conditions.push(`(${explicit} OR (n.project_id IS NULL AND (
            SELECT legacy.tag_id FROM note_tags legacy JOIN tags tag ON tag.id = legacy.tag_id
            WHERE legacy.note_id = n.id AND tag.parent_id IS NOT NULL
            ORDER BY legacy.tag_id LIMIT 1) = ANY($${params.length}::uuid[])))`);
    } else conditions.push(explicit);
  }
  const order = sort === 'title' ? `lower(note_list_metadata(n.content)->>'title') ASC`
    : sort === 'modified' ? 'n.updated_at DESC' : 'n.created_at DESC';
  const where = conditions.join(' AND ');
  const limitIndex = params.length + 1;
  const offsetIndex = limitIndex + 1;
  const queryStarted = performance.now();
  let rowsMs = 0;
  let countMs = 0;

  const listSql = (projection: string): string =>
          `${prefix} SELECT n.id, n.created_at, n.updated_at, n.project_id, ${projection},
                  COALESCE(ARRAY_AGG(nt.tag_id ORDER BY nt.tag_id) FILTER (WHERE nt.tag_id IS NOT NULL), '{}') AS taxonomy_tag_ids
           FROM notes n
           LEFT JOIN note_tags nt ON nt.note_id = n.id
           WHERE ${where}
           GROUP BY n.id
           ORDER BY ${order}, n.id DESC
           LIMIT $${limitIndex} OFFSET $${offsetIndex}`;
  const listParams = [...params, pageSize, offset];
  const rowsRequest = summary
    ? db.query<NoteSummaryRow>(
      listSql(`${NOTE_SUMMARY_PREVIEW_SQL} AS preview, note_list_metadata(n.content) AS list_metadata`), listParams,
    ).then(result => result.rows.map(summariseNote))
    : db.query<NoteListRow>(
      listSql('n.content, n.linked_items, n.status, n.revision'), listParams,
    ).then(result => result.rows.map((row): Note => ({
      id: row.id,
      content: row.content,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      linkedItems: row.linked_items,
      status: row.status,
      ...(row.project_id !== null && { projectId: row.project_id }),
      taxonomyTagIds: row.taxonomy_tag_ids,
      revision: row.revision,
    })));
  const [items, countResult] = await Promise.all([
    rowsRequest.then(result => { rowsMs = performance.now() - queryStarted; return result; }),
    db.query<{ count: string }>(
      `${prefix} SELECT COUNT(*) AS count FROM notes n WHERE ${where}`, params,
    ).then(result => { countMs = performance.now() - queryStarted; return result; }),
  ]);
  if (Math.max(rowsMs, countMs) > SLOW_NOTE_LIST_MS) {
    console.warn('[notes:list] Slow listing', {
      structure, summary, page, pageSize, rows: items.length,
      rowsMs: Math.round(rowsMs), countMs: Math.round(countMs),
    });
  }

  const total = exactTotal(countResult.rows[0]?.count);
  return { items, total, page, pageSize, hasMore: offset + items.length < total };
}
