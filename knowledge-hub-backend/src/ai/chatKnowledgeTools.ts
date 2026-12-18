/**
 * ai/chatKnowledgeTools.ts — Athena's read-only knowledge, Library and file searches.
 */
import type { Pool } from 'pg';
import { AI_TOOL_SEARCH_DEFAULT_LIMIT, AI_TOOL_SEARCH_MAX_LIMIT, CONTENT_STORE } from '../config/constants.js';
import { canonicalContentSql } from '../db/contentVisibility.js';
import { createDbSearchBackends, searchKnowledge } from '../services/knowledge/search.js';
import { renderNoteAsText } from '../services/noteTextService.js';
import { isFoundryIqEnabled, retrieveContentItemIds } from './foundryIqClient.js';
import { searchKnowledgeGraph as searchGraph } from './graphInference.js';
import { searchContentPreview } from './knowledge/budgets.js';
import { resolveSearchFilter, RetrievalScopeError, type RetrievalScope, type RetrievalAudit } from './knowledge/retrievalScope.js';

/** Cap on how much note text (including image vision analysis) we hand to the model per result. */
const NOTE_CONTENT_MAX_CHARS = 6000;

/**
 * For a project-scoped search: documents in OTHER projects whose title matches
 * the query, so a file the user names that is filed elsewhere is reported (with where
 * it is) instead of being missed or swapped for a different document.
 */
async function matchesInOtherProjects(db: Pool, projectId: string, query: string): Promise<Record<string, unknown>> {
  const terms = [...new Set((query.toLowerCase().match(/[a-z0-9][a-z0-9_-]{1,}/g) ?? [])
    .flatMap((t) => t.replace(/[-_]+/g, ' ')    .split(' ')).filter((t) => t.length >= MIN_TERM_CHARS))];
  if (terms.length === 0) return {};
  const { rows } = await db.query<{ title: string; project: string; path: string | null }>(
    `SELECT COALESCE(NULLIF(ci.title, ''), 'Untitled Document') AS title, COALESCE(p.name, ci.project_context, 'personal') AS project,
            COALESCE(ci.metadata->>'path', ci.metadata->>'filename') AS path
       FROM content_items ci LEFT JOIN projects p ON p.id = ci.project_context
      WHERE ci.source IN ('github-doc', 'github-content-store', 'user-upload', 'onedrive-document')
        AND ${canonicalContentSql('ci')}
        AND ci.project_context IS DISTINCT FROM $1
        AND to_tsvector('english', coalesce(ci.title, '') || ' ' || coalesce(ci.metadata->>'filename', '')) @@ to_tsquery('english', $2)
      ORDER BY ts_rank_cd(to_tsvector('english', coalesce(ci.title, '')), to_tsquery('english', $2)) DESC, ci.updated_at DESC
      LIMIT 5`,
    [projectId, terms.join(' | ')],
  );
  if (rows.length === 0) return {};
  return {
    inOtherProjects: rows.map((r) => ({ title: r.title, project: r.project, path: r.path ?? '' })),
    otherProjectsNote: 'These documents match by title but are filed in OTHER workstreams, so this workstream-scoped search did not ' +
      'include them. If relevant to the question, search their workstream or omit the workstream filter and read them. ' +
      'No extra permission is needed to use relevant knowledge across workstreams. Identify their source workstream; ' +
      'never substitute a different document from this workstream for a named document.',
  };
}

export async function searchKnowledgeBase(db: Pool, args: Record<string, unknown>, contentChars?: number, turn: {
  sessionId?: string | undefined; retrievalScope?: RetrievalScope | undefined; retrievalAudit?: RetrievalAudit | undefined;
  excludedIds?: ReadonlySet<string>; strictProjectId?: string | null; signal?: AbortSignal | undefined;
} = {}): Promise<unknown> {
  const query = typeof args['query'] === 'string' ? args['query'].trim() : '';
  let filter;
  try { filter = resolveSearchFilter(args, turn.retrievalScope); }
  catch (error) {
    if (error instanceof RetrievalScopeError || error instanceof Error && error.name === 'IntervalError') return { status: 'invalid_request', error: error.message };
    throw error;
  }
  const scopedSources = turn.retrievalScope?.filter.sources;
  if (scopedSources !== undefined) {
    if (Array.isArray(args['sources']) && args['sources'].some(source => !scopedSources.includes(String(source)))) {
      if (turn.retrievalAudit !== undefined) turn.retrievalAudit.blockedCalls++;
    }
  }
  if (query === '' && filter.sources === undefined) return { error: 'A query or explicit sources for browsing is required.' };
  const rawLimit = Number(args['limit']);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(Math.trunc(rawLimit), AI_TOOL_SEARCH_MAX_LIMIT)
    : AI_TOOL_SEARCH_DEFAULT_LIMIT;
  const projectId = typeof args['projectId'] === 'string' ? args['projectId'].trim() : '';

  const search = await searchKnowledge(
    { query, limit, filter, ...(projectId !== '' && { projectId }), ...(turn.signal !== undefined && { signal: turn.signal }) },
    createDbSearchBackends({
      db, filter, ...(turn.sessionId !== undefined && { turnId: turn.sessionId }),
      ...(turn.excludedIds !== undefined && { excludedIds: turn.excludedIds }),
      ...(turn.strictProjectId !== undefined && { strictProjectId: turn.strictProjectId }),
      ...(isFoundryIqEnabled() && { retrieveIds: (q: string, n: number, signal: AbortSignal): Promise<string[]> => retrieveContentItemIds(q, n, signal) }),
    }),
  );
  // Both backends failing is an outage, never "no results".
  if (search.status === 'unavailable') {
    return { error: 'Knowledge search is temporarily unavailable. Do not conclude that nothing exists.', status: 'unavailable', issues: search.issues };
  }
  const items = search.hits.map((hit) => ({
    ...hit.record, projectContext: hit.record.projectContext,
    hit,
  }));
  const results = await Promise.all(items.map(async ({ hit, ...item }) => ({
    // Lets Athena put the item on a canvas (propose_map_changes add_content).
    id: item.id,
    source: item.source,
    title: item.title,
    summary: item.summary,
    projectId: item.projectContext,
    version: hit.version,
    matchKind: hit.matchKind,
    extractionStatus: hit.extractionStatus,
    snippet: hit.snippet,
    readRef: hit.readRef,
    ...(hit.duplicates.length > 0 && { duplicates: hit.duplicates }),
    // Include note/image text rather than summary alone. Orchestration caps search
    // previews so the source budget remains available for explicit record reads.
    ...(item.source === 'note' && { content: searchContentPreview(await buildNoteContentForAI(db, item.body), contentChars) }),
    ...(item.source === 'ica-document' && { content: searchContentPreview(item.body) }),
    ...(item.source === 'user-upload' && { content: searchContentPreview(item.body) }),
    publishedAt: item.publishedAt,
    indexedAt: item.indexedAt,
    discoveredAt: typeof item.metadata['discoveredAt'] === 'string' ? item.metadata['discoveredAt'] : null,
    publicationDateKnown: item.metadata['publicationDateKnown'] ?? null,
    ...(item.state !== undefined && { state: item.state }),
    // For PRs/issues/MRs/pipelines/deployments this is when the item was
    // created, not when it was last worked on — metadata.updatedAt (surfaced
    // below as lastActivityAt) is the source's own last-touched timestamp
    // and is what "what's new"/"recent activity" questions should use.
    lastActivityAt: (item.metadata as { updatedAt?: string } | null)?.updatedAt ?? item.publishedAt,
    url: item.url ?? null,
  })));

  if (turn.retrievalAudit !== undefined) for (const item of results) {
    turn.retrievalAudit.resultSources[item.source] = (turn.retrievalAudit.resultSources[item.source] ?? 0) + 1;
  }
  const elsewhere = projectId !== '' && filter.sources === undefined ? await matchesInOtherProjects(db, projectId, query) : {};
  return {
    resultCount: results.length, results, ...elsewhere,
    appliedScope: { ...filter, ...(turn.retrievalScope !== undefined && { families: turn.retrievalScope.families, inherited: turn.retrievalScope.inherited, timeDefaulted: turn.retrievalScope.timeDefaulted }) },
    note: 'Bounded search/browse sample, not exhaustive or the exact Discover UI ranking. No matches does not permit widening source, state or dates. indexedAt is not first discovery; unknown publication provenance is not proof of newly published news.',
    coverage: { status: search.status, issues: search.issues },
    ...(search.disambiguation !== undefined && { disambiguation: search.disambiguation }),
  };
}

// ── search_knowledge_graph ───────────────────────────────────────────────────

export async function searchKnowledgeGraph(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  const query = typeof args['query'] === 'string' ? args['query'].trim() : '';
  if (query === '') return { error: 'query is required' };
  const rawLimit = Number(args['limit']);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(Math.trunc(rawLimit), AI_TOOL_SEARCH_MAX_LIMIT)
    : AI_TOOL_SEARCH_DEFAULT_LIMIT;
  return searchGraph(db, query, limit);
}

/**
 * Renders a note's stored content as plain text for the model, replacing each
 * embedded image block with its stored GPT-4V vision analysis so Athena
 * actually knows what a pasted diagram/screenshot shows.
 *
 * Note that `content_items.body` for notes now holds already-rendered text
 * rather than the original wrapper JSON, which `renderNoteAsText` passes
 * through unchanged.
 */
async function buildNoteContentForAI(db: Pool, rawContentJson: string): Promise<string> {
  const text = await renderNoteAsText(db, rawContentJson);
  return text.length > NOTE_CONTENT_MAX_CHARS ? `${text.slice(0, NOTE_CONTENT_MAX_CHARS)}…` : text;
}

// ── find_files ──────────────────────────────────────────────────────────────

const FILE_TYPE_EXTENSIONS: Record<string, string[]> = {
  excel: ['xlsx', 'xls', 'xlsm', 'csv'],
  word: ['docx', 'doc'],
  powerpoint: ['pptx', 'ppt'],
  pdf: ['pdf'],
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp'],
  drawio: ['drawio'],
  markdown: ['md', 'markdown'],
};
const FIND_FILES_LIMIT = 25;
const FIND_FILES_CONTENT_CHARS = 8_000;
export const MIN_TERM_CHARS = 3;
const MIN_SHORT_TERM_CHARS = 2;
const ISO_DATE_CHARS = 10;

/** find_files — the user's files by folder, type and name (OneDrive, uploads, repo docs), with content for a single match. */
export async function findFiles(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  const folder = typeof args['folder'] === 'string' ? args['folder'].trim().replace(/^\/+|\/+$/g, '') : '';
  const fileType = typeof args['fileType'] === 'string' ? args['fileType'] : 'any';
  const nameWords = typeof args['name'] === 'string'
    ? args['name'].toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '').split(/[^a-z0-9]+/)
    .filter((w) => w.length >= MIN_SHORT_TERM_CHARS)
    : [];
  const params: unknown[] = [];
  const where = [`ci.source IN ('onedrive-document', 'user-upload', 'github-doc', 'github-content-store')`, canonicalContentSql('ci')];
  const pathExpr = `lower(COALESCE(ci.metadata->>'path', ci.metadata->>'filename', ci.title, ''))`;
  if (folder !== '') {
    params.push(folder.toLowerCase());
    where.push(`(${pathExpr} LIKE $${params.length.toString()} || '/%' OR ${pathExpr} LIKE '%/' || $${params.length.toString()} || '/%')`);
  }
  const exts = FILE_TYPE_EXTENSIONS[fileType];
  if (exts !== undefined) {
    params.push(exts);
    where.push(`(lower(COALESCE(ci.metadata->>'fileType', '')) = ANY($${params.length.toString()}) OR substring(${pathExpr} from '\\.([a-z0-9]+)$') = ANY($${params.length.toString()}))`);
  }
  for (const w of nameWords) {
    params.push(`%${w}%`);
    where.push(`(lower(COALESCE(ci.title, '')) LIKE $${params.length.toString()} OR ${pathExpr} LIKE $${params.length.toString()})`);
  }
  params.push(FIND_FILES_LIMIT);
  const { rows } = await db.query<{ id: string; title: string; source: string; path: string | null; project: string | null; url: string | null; updated_at: Date; body: string | null }>(
    `SELECT ci.id::text, COALESCE(NULLIF(ci.title, ''), 'Untitled') AS title, ci.source,
            COALESCE(ci.metadata->>'path', ci.metadata->>'filename') AS path, COALESCE(p.name, ci.project_context) AS project,
            ci.url, ci.updated_at, ci.body
       FROM content_items ci LEFT JOIN projects p ON p.id = ci.project_context
      WHERE ${where.join(' AND ')}
      ORDER BY ci.updated_at DESC
      LIMIT $${params.length.toString()}`,
    params,
  );
  const withContent = rows.length === 1 || args['includeContent'] === true;
  const files = rows.map((r) => ({
    id: r.id,
    title: r.title,
    where: r.source === 'onedrive-document' ? `OneDrive: ${r.path ?? r.title}` : r.source === 'user-upload' ? `Uploaded: ${r.path ?? r.title}` : `Repo doc: ${r.path ?? r.title}`,
    project: r.project ?? 'personal',
    modified: r.updated_at.toISOString().slice(0, ISO_DATE_CHARS),
    url: r.url ?? '',
    ...(withContent && { content: (r.body ?? '').slice(0, FIND_FILES_CONTENT_CHARS) }),
  }));
  return {
    resultCount: files.length,
    files,
    ...(files.length === 0 && {
      hint: 'No file matched. Tell the user plainly that you cannot find it (and what you looked for) — do not offer a different file as if it were the one the user means. OneDrive files appear here after the hourly sync.',
    }),
  };
}

// ── search_library ──────────────────────────────────────────────────────────

// Library content per result. Enough for the model to reason over a PRD or
// design doc section, bounded so several results fit comfortably in context.
export const LIBRARY_RESULT_CONTENT_CHARS = 6_000;
/** Search result text per item when a canvas is open (enough to choose what to add; the canvas reads it in full). */
export const CANVAS_SEARCH_CONTENT_CHARS = 1_200;

/**
 * search_library — searches every Library document (project repo docs, the
 * content store, uploaded files) by CONTENT, using the indexed stored copies.
 *
 * Previously this re-listed repos live from GitHub on every call (slow, and a
 * repo GitHub refused just vanished), matched only titles/paths for repo docs,
 * and matched the whole query as one exact substring — so multi-word questions
 * found nothing even when PRDs and design docs clearly covered them.
 */
export async function searchLibrary(db: Pool, args: Record<string, unknown>, contentChars = LIBRARY_RESULT_CONTENT_CHARS): Promise<unknown> {
  const query = typeof args['query'] === 'string' ? args['query'].trim() : '';
  const projectId = typeof args['projectId'] === 'string' ? args['projectId'].trim() : '';
  const rawLimit = Number(args['limit']);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(Math.trunc(rawLimit), AI_TOOL_SEARCH_MAX_LIMIT)
    : AI_TOOL_SEARCH_DEFAULT_LIMIT;

  if (projectId !== '') {
    const p = await db.query(`SELECT 1 FROM projects WHERE id = $1`, [projectId]);
    if (p.rowCount === 0) return { error: `No workstream found with id "${projectId}"` };
  }

  // Any-word match, ranked: documents matching more (and rarer) terms, and
  // matching in the title, come first. Words are reduced to safe tokens.
  const terms = [...new Set((query.toLowerCase().match(/[a-z0-9][a-z0-9_-]{1,}/g) ?? [])
    .map((t) => t.replace(/[-_]+/g, ' ').trim())
    .flatMap((t) => t.split(' '))
    .filter((t) => t.length >= MIN_SHORT_TERM_CHARS))];
  const orQuery = terms.join(' | ');

  const params: unknown[] = [];
  const where = [`ci.source IN ('github-doc', 'github-content-store', 'user-upload', 'onedrive-document')`, canonicalContentSql('ci')];
  if (projectId !== '') {
    params.push(projectId);
    where.push(`ci.project_context = $${params.length}`);
  }
  let rankSql = '0';
  let headlineSql = `left(coalesce(ci.body, ''), 400)`;
  if (orQuery !== '') {
    params.push(orQuery);
    const tsq = `to_tsquery('english', $${params.length})`;
    where.push(`ci.search_vector @@ ${tsq}`);
    rankSql = `ts_rank_cd(ci.search_vector, ${tsq}, 32)`;
    headlineSql = `ts_headline('english', coalesce(ci.body, ''), ${tsq},
      'MaxFragments=3, MinWords=12, MaxWords=40, FragmentDelimiter=" … ", StartSel="", StopSel=""')`;
  }
  params.push(limit);

  const rows = await db.query<{
    id: string;
    source: string;
    title: string;
    url: string | null;
    project_name: string | null;
    project_context: string | null;
    metadata: Record<string, unknown> | null;
    body: string | null;
    excerpt: string;
    rank: number;
  }>(
    `SELECT ci.id::text, ci.source, COALESCE(NULLIF(ci.title, ''), 'Untitled Document') AS title, ci.url,
            p.name AS project_name, ci.project_context, ci.metadata, ci.body,
            ${headlineSql} AS excerpt,
            ${rankSql} AS rank
       FROM content_items ci
       LEFT JOIN projects p ON p.id = ci.project_context
      WHERE ${where.join(' AND ')}
      ORDER BY rank DESC, ci.updated_at DESC
      LIMIT $${params.length}`,
    params,
  );

  const documents = rows.rows.map((r) => {
    const repo = typeof r.metadata?.['repo'] === 'string'
      ? r.metadata['repo']
      : r.source === 'user-upload' ? 'Uploaded Library' : r.source === 'onedrive-document' ? 'OneDrive' : '';
    const path = typeof r.metadata?.['path'] === 'string'
      ? r.metadata['path']
      : (typeof r.metadata?.['filename'] === 'string' ? r.metadata['filename'] : r.title);
    return {
      id: r.id,
      title: r.title,
      project: r.project_name ?? r.project_context ?? 'personal',
      repo: repo === CONTENT_STORE ? 'Content Store' : repo,
      path,
      url: r.url ?? '',
      excerpt: r.excerpt,
      content: searchContentPreview(r.body ?? '', contentChars),
    };
  });

  const elsewhere = projectId !== '' ? await matchesInOtherProjects(db, projectId, query) : {};
  return {
    resultCount: documents.length,
    matchedTerms: terms,
    documents,
    ...elsewhere,
    ...(documents.length === 0 && {
      hint: projectId !== ''
        ? 'No Library documents matched in this workstream. Try broader or different terms, or search without the workstream filter.'
        : 'No Library documents matched. Try broader or different terms.',
    }),
  };
}
