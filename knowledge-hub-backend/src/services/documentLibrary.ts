/**
 * services/documentLibrary.ts — the indexed Documents library and document taxonomy tags.
 */
import type { Pool } from 'pg';
import { canonicalContentSql } from '../db/contentVisibility.js';

type Db = Pick<Pool, 'query'>;

/** Sentinel `repo` value used for uploaded-document DocEntry rows so the
 * existing repo/path-keyed library UI and /content endpoint can address them
 * without a schema change — `path` holds the content_items.id instead of a
 * GitHub path. */
export const UPLOAD_REPO_SENTINEL = 'kb-uploads';
/** Sentinel `repo` for documents synced from OneDrive (Alliance); `path` holds content_items.id. */
export const ONEDRIVE_REPO_SENTINEL = 'onedrive';

const DOC_TAG_PARAM_OFFSET = 2;

export type DocType = 'blog-draft' | 'spec' | 'newsletter' | 'readme' | 'doc';

export interface DocEntry {
  /** Unique stable id: `repo::path` */
  id: string;
  /** content_items.id — the document's id in the knowledge graph (nodes.ref_id) and chat links. Absent for live-from-GitHub listings. */
  contentItemId?: string;
  title: string;
  type: DocType;
  /** owner/repo */
  repo: string;
  /** File path within the repo */
  path: string;
  /** Human-readable source label, e.g. "Content Store" or project name */
  sourceLabel: string;
  /** Project context id used to group Library content across source types. */
  projectId: string;
  /** GitHub web URL */
  htmlUrl: string;
  size: number;
  tags: string[];
  /** Taxonomy tag IDs assigned by the user */
  taxonomyTagIds: string[];
  /** Where the file lives on the user's PC, for files indexed by Athena Desktop. */
  localPath?: string;
  /** The PC it was indexed from. */
  deviceName?: string;
}

export function inferDocType(filePath: string, isContentStore: boolean): DocType {
  const lower = filePath.toLowerCase();
  const filename = lower.split('/').pop() ?? '';

  if (filename === 'readme.md') return 'readme';

  if (isContentStore) {
    if (lower.startsWith('posts/') || lower.startsWith('drafts/')) return 'blog-draft';
    if (lower.startsWith('spec') || lower.endsWith('-spec.md') || lower.includes('/spec')) return 'spec';
    if (lower.startsWith('newsletter')) return 'newsletter';
    return 'doc';
  }

  // Project repo heuristics
  if (lower.endsWith('-spec.md') || lower.includes('/spec') || lower.startsWith('specs/') || lower.startsWith('rfcs/')) return 'spec';
  return 'doc';
}

export function inferTags(filePath: string, sourceLabel: string, isContentStore: boolean): string[] {
  const tags: string[] = [sourceLabel.toLowerCase().replace(/\s+/g, '-')];
  if (isContentStore) {
    const folder = filePath.split('/')[0];
    if (folder && folder !== filePath) tags.push(folder.toLowerCase());
  }
  return [...new Set(tags)];
}

/** The indexed Library view from PostgreSQL, sorted by title, with each document's taxonomy tag IDs. */
export async function listDocumentLibrary(db: Db): Promise<DocEntry[]> {
  const result = await db.query<{
    id: string;
    source: 'github-doc' | 'github-content-store' | 'user-upload' | 'onedrive-document';
    title: string;
    html_url: string | null;
    project_context: string | null;
    project_name: string | null;
    metadata: Record<string, unknown> | null;
    body_bytes: number | null;
  }>(
    `SELECT
           ci.id,
           ci.source,
           COALESCE(NULLIF(ci.title, ''), 'Untitled Document') AS title,
           ci.url AS html_url,
           ci.project_context,
           p.name AS project_name,
           ci.metadata,
           octet_length(ci.body) AS body_bytes
         FROM content_items ci
         LEFT JOIN projects p ON p.id = ci.project_context
         WHERE ci.source IN ('github-doc', 'github-content-store', 'user-upload', 'onedrive-document')
           AND ${canonicalContentSql('ci')}
         ORDER BY ci.updated_at DESC, ci.indexed_at DESC`,
  );

  const docsById = new Map<string, DocEntry>();
  for (const row of result.rows) {
    const metadata = row.metadata ?? {};

    if (row.source === 'onedrive-document') {
      const filename = typeof metadata['filename'] === 'string' ? metadata['filename'] : row.title;
      const id = `${ONEDRIVE_REPO_SENTINEL}::${row.id}`;
      if (docsById.has(id)) continue;
      docsById.set(id, {
        id,
        contentItemId: row.id,
        title: row.title,
        type: inferDocType(filename, false),
        repo: ONEDRIVE_REPO_SENTINEL,
        path: row.id,
        sourceLabel: row.project_name ?? row.project_context ?? 'OneDrive',
        projectId: row.project_context ?? 'personal',
        htmlUrl: row.html_url ?? '',
        size: row.body_bytes ?? 0,
        tags: row.project_context ? [row.project_context] : [],
        taxonomyTagIds: [],
      });
      continue;
    }

    if (row.source === 'user-upload') {
      const filename = typeof metadata['filename'] === 'string' ? metadata['filename'] : row.title;
      const id = `${UPLOAD_REPO_SENTINEL}::${row.id}`;
      if (docsById.has(id)) continue;
      docsById.set(id, {
        id,
        contentItemId: row.id,
        title: row.title,
        type: inferDocType(filename, false),
        repo: UPLOAD_REPO_SENTINEL,
        path: row.id,
        sourceLabel: typeof metadata['localPath'] === 'string'
          ? `On ${typeof metadata['deviceName'] === 'string' ? metadata['deviceName'] : 'my PC'}`
          : row.project_name ?? row.project_context ?? 'My Uploads',
        projectId: row.project_context ?? 'personal',
        htmlUrl: row.html_url ?? '',
        size: row.body_bytes ?? 0,
        tags: row.project_context ? [row.project_context] : [],
        taxonomyTagIds: [],
        ...(typeof metadata['localPath'] === 'string' && { localPath: metadata['localPath'] }),
        ...(typeof metadata['deviceName'] === 'string' && { deviceName: metadata['deviceName'] }),
      });
      continue;
    }

    const repo = typeof metadata['repo'] === 'string' ? metadata['repo'] : '';
    const path = typeof metadata['path'] === 'string' ? metadata['path'] : '';
    if (!repo || !path || !path.toLowerCase().endsWith('.md')) continue;

    const sourceLabel =
      typeof metadata['sourceLabel'] === 'string' && metadata['sourceLabel']
        ? metadata['sourceLabel']
        : row.source === 'github-content-store'
          ? 'Content Store'
          : row.project_name ?? row.project_context ?? repo;

    const id = `${repo}::${path}`;
    if (docsById.has(id)) continue;

    docsById.set(id, {
      id,
      contentItemId: row.id,
      title: row.title,
      type: inferDocType(path, row.source === 'github-content-store'),
      repo,
      path,
      sourceLabel,
      projectId: row.project_context ?? 'personal',
      htmlUrl: row.html_url ?? `https://github.com/${repo}/blob/main/${path}`,
      size: row.body_bytes ?? 0,
      tags: inferTags(path, sourceLabel, row.source === 'github-content-store'),
      taxonomyTagIds: [],
    });
  }

  const docs = [...docsById.values()];

  docs.sort((a, b) => a.title.localeCompare(b.title));

  // Join taxonomy tag IDs from document_tags table
  if (docs.length > 0) {
    const docIds = docs.map((d) => d.id);
    const tagRows = await db.query<{ doc_id: string; tag_id: string }>(
      `SELECT doc_id, tag_id::text FROM document_tags WHERE doc_id = ANY($1)`,
      [docIds],
    );
    const tagMap = new Map<string, string[]>();
    for (const row of tagRows.rows) {
      const arr = tagMap.get(row.doc_id) ?? [];
      arr.push(row.tag_id);
      tagMap.set(row.doc_id, arr);
    }
    for (const doc of docs) {
      doc.taxonomyTagIds = tagMap.get(doc.id) ?? [];
    }
  }

  return docs;
}

/** An uploaded or OneDrive document's stored body, addressed by its sentinel repo and content_items.id. */
export async function findStoredDocumentBody(
  db: Db, id: string, sentinel: typeof UPLOAD_REPO_SENTINEL | typeof ONEDRIVE_REPO_SENTINEL,
): Promise<{ body: string | null; metadata: Record<string, unknown> | null } | null> {
  const result = await db.query<{ body: string | null; metadata: Record<string, unknown> | null }>(
    `SELECT body, metadata FROM content_items WHERE id = $1 AND source = $2`,
    [id, sentinel === ONEDRIVE_REPO_SENTINEL ? 'onedrive-document' : 'user-upload'],
  );
  return result.rows[0] ?? null;
}

/** The latest indexed copy of a GitHub document, used when GitHub is unavailable. */
export async function findIndexedDocumentBody(db: Db, repo: string, filePath: string): Promise<string | null | undefined> {
  const cached = await db.query<{ body: string | null }>(
    `SELECT body FROM content_items
            WHERE source IN ('github-doc', 'github-content-store')
              AND metadata->>'repo' = $1 AND metadata->>'path' = $2
            ORDER BY updated_at DESC LIMIT 1`,
    [repo, filePath],
  );
  return cached.rows[0]?.body;
}

export async function listDocumentTagIds(db: Db, docId: string): Promise<string[]> {
  const rows = await db.query<{ tag_id: string }>(
    `SELECT tag_id::text FROM document_tags WHERE doc_id = $1`,
    [docId],
  );
  return rows.rows.map((r) => r.tag_id);
}

/** Replaces all taxonomy tags for a document. */
export async function replaceDocumentTags(db: Db, docId: string, tagIds: string[]): Promise<void> {
  await db.query('DELETE FROM document_tags WHERE doc_id = $1', [docId]);
  if (tagIds.length > 0) {
    const values = tagIds.map((_, i) => `($1, $${i + DOC_TAG_PARAM_OFFSET}::uuid)`).join(', ');
    await db.query(
      `INSERT INTO document_tags (doc_id, tag_id) VALUES ${values} ON CONFLICT DO NOTHING`,
      [docId, ...tagIds],
    );
  }
}

/** GitHub repos linked to any project. */
export async function listProjectGithubRepos(db: Db): Promise<string[]> {
  const projectRows = await db.query<{ github_repos: string[]; name: string }>(
    `SELECT github_repos, name FROM projects WHERE array_length(github_repos, 1) > 0`,
  );
  return projectRows.rows.flatMap((r) => r.github_repos ?? []);
}
