/**
 * GET /api/documents/library?repos[]=owner/repo&repoLabels={"owner/repo":"Label"}
 *   Returns a unified flat list of formal markdown documents from:
 *     1. richardichogan/content-store  — all .md files
 *     2. /docs folders + README.md in each provided ?repos[] param
 *
 * GET /api/documents/content?repo=owner/repo&path=file.md
 *   Returns the decoded content of a single file.
 *
 * Uses the server-side GITHUB_ACCESS_TOKEN.  Never exposes the token
 * to the browser.
 */

import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import type { ContainerClient } from '@azure/storage-blob';
import { GitHubClient } from '../integrations/github/githubClient.js';
import { getDb } from '../db/db.js';
import { CONTENT_STORE, HTTP_STATUS } from '../config/constants.js';
import { ValidationError } from '../types/errors.js';
import type { ApiSuccess } from '../types/apiResponse.js';
import { loadConceptTags, invalidateConceptTagCache } from '../services/taxonomyService.js';
import { FoundryClient } from '../ai/foundryClient.js';
import { promptGuidance } from '../ai/operationalGuidance.js';
import { addChatFile, ONEDRIVE_FILE_PREFIX, SPREADSHEET_EXTENSIONS } from '../ai/chatFiles.js';
import { OneDriveUnavailableError, uploadChatFileToOneDrive } from '../integrations/alliance/oneDriveUpload.js';
import { indexContentItem } from '../ai/foundryIqIndexer.js';
import { findLocalDocument, listLocalIndex, parseLocalUploadFields, removeLocalDocuments } from '../services/localDocuments.js';
import { getAthenaStorage } from '../services/athenaStorage.js';
import {
  KB_DOCUMENTS_CONTAINER, UPLOAD_ALLOWED_EXTS, UPLOAD_SUMMARY_CHARS, UnsupportedDocumentTypeError, documentExtension, resolveProject, storeUploadedDocument,
} from '../services/documentUpload.js';
import {
  ONEDRIVE_REPO_SENTINEL, UPLOAD_REPO_SENTINEL, findIndexedDocumentBody, findStoredDocumentBody, inferDocType, inferTags,
  listDocumentLibrary, listDocumentTagIds, listProjectGithubRepos, replaceDocumentTags, type DocEntry,
} from '../services/documentLibrary.js';

const router = Router();

// ── Shared types ──────────────────────────────────────────────────────────────

export type { DocEntry, DocType } from '../services/documentLibrary.js';

export interface DocumentContent {
  path: string;
  content: string;
  sha: string;
  /** True when GitHub was unreachable and this is the indexed (plain-text) copy. */
  fromIndex?: boolean;
}

// ── GitHub API shapes ─────────────────────────────────────────────────────────

interface GitHubTreeItem {
  path: string;
  type: 'blob' | 'tree';
  sha: string;
  size?: number;
}

interface GitHubTree {
  sha: string;
  truncated: boolean;
  tree: GitHubTreeItem[];
}

interface GitHubBlobResponse {
  sha: string;
  content: string;
  encoding: string;
}

interface GitHubRepoRef {
  object: { sha: string };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function titleFromPath(filePath: string): string {
  const filename = filePath.split('/').pop() ?? filePath;
  return filename
    .replace(/\.md$/i, '')
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

async function getRepoTree(gh: GitHubClient, repo: string): Promise<GitHubTreeItem[]> {
  const ref = await gh
    .get<GitHubRepoRef>(`/repos/${repo}/git/ref/heads/main`)
    .catch(() => gh.get<GitHubRepoRef>(`/repos/${repo}/git/ref/heads/master`));

  const tree = await gh.get<GitHubTree>(
    `/repos/${repo}/git/trees/${ref.object.sha}`,
    { recursive: '1' },
  );

  return tree.tree;
}

/**
 * Root-level .md files that are repo meta/housekeeping — never surfaced as documents.
 * Everything else under docs/ and other named doc folders is included.
 */
const EXCLUDED_META_FILES = new Set([
  'contributing.md', 'changelog.md', 'code_of_conduct.md',
  'license.md', 'security.md', 'codeowners.md', 'authors.md',
  'maintainers.md', 'notice.md', 'patents.md',
]);

/**
 * Returns true if a file path from a project repo should appear in the Library.
 * Rules:
 *   - Never include .github/ or hidden directories
 *   - Root-level: README.md and any .md not in the meta exclusion list above
 *   - Sub-directories: only docs/, architecture/, specs/, rfcs/, wiki/, design/
 */
function isDocumentablePath(filePath: string): boolean {
  const lower = filePath.toLowerCase();

  // Never include .github/ templates, hidden dirs, or node_modules
  if (lower.startsWith('.github/') || lower.startsWith('.') || lower.startsWith('node_modules/')) return false;

  const hasDir = lower.includes('/');

  if (!hasDir) {
    // Root-level: include README and curated doc files, exclude meta/housekeeping
    return lower.endsWith('.md') && !EXCLUDED_META_FILES.has(lower);
  }

  // Sub-directory: only explicit documentation folders
  return (
    lower.startsWith('docs/') ||
    lower.startsWith('architecture/') ||
    lower.startsWith('specs/') ||
    lower.startsWith('rfcs/') ||
    lower.startsWith('wiki/') ||
    lower.startsWith('design/')
  );
}

export async function buildLibrary(gh: GitHubClient, extraRepos: string[], labelMap: Record<string, string>): Promise<DocEntry[]> {
  const docs: DocEntry[] = [];

  // 1. Content store — all .md files. This repo must exist; log an error if it's unreachable.
  try {
    const tree = await getRepoTree(gh, CONTENT_STORE);
    for (const item of tree) {
      if (item.type !== 'blob' || !item.path.endsWith('.md')) continue;
      docs.push({
        id: `${CONTENT_STORE}::${item.path}`,
        title: titleFromPath(item.path),
        type: inferDocType(item.path, true),
        repo: CONTENT_STORE,
        path: item.path,
        sourceLabel: 'Content Store',
        projectId: 'personal',
        htmlUrl: `https://github.com/${CONTENT_STORE}/blob/main/${item.path}`,
        size: item.size ?? 0,
        tags: inferTags(item.path, 'Content Store', true),
        taxonomyTagIds: [],
      });
    }
  } catch (err) {
    console.error(`[Documents] CRITICAL: content-store (${CONTENT_STORE}) is unreachable — Library will be empty. Check GITHUB_ACCESS_TOKEN has access to this repo.`, err instanceof Error ? err.message : err);
  }

  // 2. Project repos — docs/, README, root-level .md files, and common doc folders
  await Promise.allSettled(
    extraRepos.map(async (repo) => {
      const label = labelMap[repo] ?? repo.split('/')[1] ?? repo;
      try {
        const tree = await getRepoTree(gh, repo);
        for (const item of tree) {
          if (item.type !== 'blob' || !item.path.endsWith('.md')) continue;
          if (!isDocumentablePath(item.path)) continue;
          docs.push({
            id: `${repo}::${item.path}`,
            title: titleFromPath(item.path),
            type: inferDocType(item.path, false),
            repo,
            path: item.path,
            sourceLabel: label,
            projectId: 'personal',
            htmlUrl: `https://github.com/${repo}/blob/main/${item.path}`,
            size: item.size ?? 0,
            tags: inferTags(item.path, label, false),
            taxonomyTagIds: [],
          });
        }
      } catch { /* repo inaccessible — skip */ }
    }),
  );

  return docs;
}

// ── Routes ────────────────────────────────────────────────────────────────────

/**
 * GET /api/documents/library
 *
 * Returns the indexed Library view from PostgreSQL, not a live GitHub scrape.
 * Sources:
 *   1. github-content-store
 *   2. github-doc
 */
router.get('/library', (_req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      const docs = await listDocumentLibrary(db);

      const body: ApiSuccess<DocEntry[]> = { success: true, data: docs };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * GET /api/documents/content?repo=owner/repo&path=file.md
 * Returns the decoded markdown content of a single file.
 */
router.get('/content', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const repo = req.query['repo'] as string | undefined;
      const filePath = req.query['path'] as string | undefined;

      if (!filePath) {
        res.status(HTTP_STATUS.BAD_REQUEST).json({
          success: false,
          error: { message: 'Missing or invalid ?repo=owner/repo&path=file.md' },
        });
        return;
      }

      // Uploaded documents aren't GitHub-backed — content lives directly in
      // content_items.body, keyed by content_items.id (see UPLOAD_REPO_SENTINEL).
      if (repo === UPLOAD_REPO_SENTINEL || repo === ONEDRIVE_REPO_SENTINEL) {
        const db = getDb();
        const row = await findStoredDocumentBody(db, filePath, repo);
        if (!row) {
          res.status(HTTP_STATUS.NOT_FOUND).json({ success: false, error: { message: 'Uploaded document not found' } });
          return;
        }
        const body: ApiSuccess<DocumentContent> = {
          success: true,
          data: { path: filePath, content: row.body ?? '', sha: filePath },
        };
        res.status(HTTP_STATUS.OK).json(body);
        return;
      }

      if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
        res.status(HTTP_STATUS.BAD_REQUEST).json({
          success: false,
          error: { message: 'Missing or invalid ?repo=owner/repo&path=file.md' },
        });
        return;
      }

      const gh = new GitHubClient();
      let blob: GitHubBlobResponse;
      try {
        blob = await gh.get<GitHubBlobResponse>(`/repos/${repo}/contents/${filePath}`);
      } catch (ghErr) {
        // GitHub unavailable for this repo (token access, renamed repo, rate
        // limit). Fall back to the copy the sync already indexed, so the
        // document still opens and Athena still gets its text.
        const db = getDb();
        const cachedBody = await findIndexedDocumentBody(db, repo, filePath);
        if (cachedBody === undefined || cachedBody === null) throw ghErr;
        console.warn(`[documents] GitHub fetch failed for ${repo}/${filePath}; serving indexed copy`);
        const fallback: ApiSuccess<DocumentContent> = {
          success: true,
          data: { path: filePath, content: cachedBody, sha: '', fromIndex: true },
        };
        res.status(HTTP_STATUS.OK).json(fallback);
        return;
      }
      const content =
        blob.encoding === 'base64'
          ? Buffer.from(blob.content.replace(/\n/g, ''), 'base64').toString('utf8')
          : blob.content;

      const body: ApiSuccess<DocumentContent> = {
        success: true,
        data: { path: filePath, content, sha: blob.sha },
      };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * GET /api/documents/tags?docId=repo::path
 * Returns taxonomy tag IDs for a document.
 */
router.get('/tags', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const docId = req.query['docId'] as string | undefined;
      if (!docId) throw new ValidationError('docId is required', {});
      const db = getDb();
      const tagIds = await listDocumentTagIds(db, docId);
      const body: ApiSuccess<string[]> = { success: true, data: tagIds };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

/**
 * PUT /api/documents/tags
 * Body: { docId: string; tagIds: string[] }
 * Replaces all tags for a document.
 */
router.put('/tags', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { docId, tagIds } = req.body as { docId?: string; tagIds?: unknown };
      if (!docId || typeof docId !== 'string') throw new ValidationError('docId is required', {});
      if (!Array.isArray(tagIds)) throw new ValidationError('tagIds must be an array', {});
      const ids = (tagIds as unknown[]).filter((id): id is string => typeof id === 'string');
      const db = getDb();
      await replaceDocumentTags(db, docId, ids);
      const body: ApiSuccess<string[]> = { success: true, data: ids };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

// ── Document retag progress state ─────────────────────────────────────────────
let docRetagProgress: { done: number; total: number; running: boolean; completedAt: string | null } = {
  done: 0, total: 0, running: false, completedAt: null,
};

const DOC_SUMMARY_CHARS = 3_000;

const DOC_MAX_TOKENS = 300;

const DOC_TAG_OUTPUT_CONTRACT = `Apply between 0 and 6 tags. Return ONLY valid JSON:
{ "tags": ["Tag Name", "Tag Name"] }`;

/**
 * GET /api/documents/retag/status
 * Returns the current document retag progress.
 */
router.get('/retag/status', (_req: Request, res: Response): void => {
  res.status(HTTP_STATUS.OK).json({ success: true, data: docRetagProgress });
});

/**
 * POST /api/documents/retag
 * Re-runs AI tagging on all documents in the library (content-store + project repos).
 * Runs in background — returns 202 immediately.
 */
router.post('/retag', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const db = getDb();
      const gh = new GitHubClient();

      invalidateConceptTagCache();
      const conceptTags = await loadConceptTags(db);
      if (conceptTags.length === 0) {
        res.status(HTTP_STATUS.OK).json({ success: true, data: { queued: 0, message: 'No concept tags in taxonomy' } });
        return;
      }

      // Build taxonomy string for the AI prompt
      const groups: Record<string, string[]> = {};
      for (const t of conceptTags) {
        (groups[t.parentName] ??= []).push(t.name);
      }
      const taxonomyListing = Object.entries(groups)
        .map(([parent, children]) => `${parent}: ${children.join(', ')}`)
        .join('\n');

      // Get project repos from DB + optional body override
      const body = req.body as { repos?: unknown };
      const bodyRepos = Array.isArray(body?.repos)
        ? (body.repos as unknown[]).filter((r): r is string => typeof r === 'string')
        : [];
      const dbRepos: string[] = await listProjectGithubRepos(db);
      const extraRepos: string[] = [...new Set([...dbRepos, ...bodyRepos])];

      // Collect all docs (same logic as /library)
      type DocSpec = { id: string; repo: string; path: string; title: string };
      const docs: DocSpec[] = [];

      try {
        if (CONTENT_STORE) {
          const tree = await getRepoTree(gh, CONTENT_STORE);
          for (const item of tree) {
            if (item.type !== 'blob' || !item.path.endsWith('.md')) continue;
            docs.push({ id: `${CONTENT_STORE}::${item.path}`, repo: CONTENT_STORE, path: item.path, title: titleFromPath(item.path) });
          }
        }
      } catch { /* content-store inaccessible */ }

      await Promise.allSettled(
        extraRepos.map(async (repo) => {
          const tree = await getRepoTree(gh, repo);
          for (const item of tree) {
            if (item.type !== 'blob' || !item.path.endsWith('.md')) continue;
            if (!isDocumentablePath(item.path)) continue;
            docs.push({ id: `${repo}::${item.path}`, repo, path: item.path, title: titleFromPath(item.path) });
          }
        }),
      );

      const total = docs.length;
      docRetagProgress = { done: 0, total, running: true, completedAt: null };

      res.status(HTTP_STATUS.OK).json({
        success: true,
        data: { queued: total, message: `Retagging ${total} documents in background` },
      });

      // Background processing — rate-limited: 1 GitHub call per 500ms to avoid secondary rate limit
      void (async (): Promise<void> => {
        const client = new FoundryClient('document-ai');
        const docSystemPrompt = [await promptGuidance('document-retag', {}, db), DOC_TAG_OUTPUT_CONTRACT].filter(Boolean).join('\n');
        let done = 0;
        const RATE_LIMIT_DELAY_MS = 500;

        for (const doc of docs) {
          try {
            // Fetch file content via blob SHA (already in DocSpec) or fall back to contents API
            await new Promise((r) => setTimeout(r, RATE_LIMIT_DELAY_MS));
            const blob = await gh.get<GitHubBlobResponse>(`/repos/${doc.repo}/contents/${doc.path}`);
            const content = blob.encoding === 'base64'
              ? Buffer.from(blob.content.replace(/\n/g, ''), 'base64').toString('utf8')
              : blob.content;

            const truncated = content.slice(0, DOC_SUMMARY_CHARS);

            const raw = await client.chat('light', [
              { role: 'system', content: docSystemPrompt },
              { role: 'user', content: `Document: ${doc.title}\n\n${truncated}\n\nAvailable concept tags:\n${taxonomyListing}` },
            ], DOC_MAX_TOKENS);

            const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
            const parsed = JSON.parse(cleaned) as { tags?: string[] };

            const matchedIds: string[] = [];
            for (const tagName of parsed.tags ?? []) {
              const match = conceptTags.find((t) => t.name.toLowerCase() === tagName.toLowerCase());
              if (match) matchedIds.push(match.id);
            }

            if (matchedIds.length > 0) {
              // Replace existing tags for this doc
              await replaceDocumentTags(db, doc.id, matchedIds);
            }
          } catch (err) {
            console.error(`[DocRetag] failed for ${doc.id}:`, err);
          }
          done++;
          docRetagProgress.done = done;
        }

        docRetagProgress.running = false;
        docRetagProgress.completedAt = new Date().toISOString();
        process.stdout.write(`[DocRetag] complete — ${done} documents processed\n`);
      })();

    } catch (err) { next(err); }
  })();
});

/** Most extracted text returned to the caller for chat context; the stored body is always the whole extraction. */
const EXTRACTED_TEXT_MAX_CHARS = 50_000;

function uploadFields(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('Expected multipart upload fields.');
  return value as Record<string, unknown>;
}

/**
 * POST /api/documents/upload
 * Body: multipart/form-data
 *   file: Buffer (PDF, DOCX, PPTX, XLSX, MD, TXT)
 *
 * Extracts plain text, uploads the original file to the kb-documents blob
 * container, and persists it as a `user-upload` content_items row so it's
 * immediately visible in the Documents library and searchable via
 * search_knowledge_base — going forward, not just for the current chat turn.
 * The full extracted text is stored; only the returned `text` is capped.
 *
 * This endpoint only stores and extracts — it never invokes the AI or any
 * note/task-creation tool. Callers that want Athena to comment on the
 * upload should send the extracted text as chat context separately.
 */
router.post('/upload', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { file } = req;
      if (!file || !file.buffer) {
        res.status(HTTP_STATUS.BAD_REQUEST).json({
          success: false,
          error: { message: 'No file provided' },
        });
        return;
      }

      const filename = file.originalname || 'document';
      const ext = documentExtension(filename);
      const fields = uploadFields(req.body);
      const requestedTitle = typeof fields['title'] === 'string' ? fields['title'].trim() : '';
      if (!UPLOAD_ALLOWED_EXTS.includes(ext)) throw new UnsupportedDocumentTypeError(ext);

      // A file from a folder Athena Desktop indexes: unchanged files are skipped, changed ones replace their copy.
      const local = parseLocalUploadFields(fields);
      const db = getDb();
      const existingLocal = local !== null ? await findLocalDocument(db, local.localKey) : null;
      if (local !== null && existingLocal !== null && existingLocal.localHash === local.localHash) {
        const body: ApiSuccess<{ contentItemId: string; filename: string; unchanged: true }> = {
          success: true,
          data: { contentItemId: existingLocal.contentItemId, filename, unchanged: true },
        };
        res.status(HTTP_STATUS.OK).json(body);
        return;
      }

      const stored = await storeUploadedDocument(db, {
        file, projectId: fields['projectId'], projectName: fields['projectName'], title: requestedTitle, local,
      });
      // The replaced version's file is no longer referenced.
      if (existingLocal?.blobPath != null && existingLocal.blobPath !== stored.blobName) {
        await documentsContainer().getBlockBlobClient(existingLocal.blobPath).deleteIfExists();
      }

      // A spreadsheet attached in a chat is linked to it for the calculator.
      const chatSessionId = typeof fields['sessionId'] === 'string' ? fields['sessionId'].trim() : '';
      if (chatSessionId !== '' && SPREADSHEET_EXTENSIONS.has(ext)) {
        await addChatFile(db, chatSessionId, { contentItemId: stored.contentItemId, filename, blobPath: stored.blobName, contentType: file.mimetype ?? '' })
          .catch((err: unknown) => { console.error('[documents] could not link spreadsheet to chat:', err); });
      }

      const truncated = stored.text.length > EXTRACTED_TEXT_MAX_CHARS;
      const body: ApiSuccess<{ contentItemId: string; filename: string; text: string; truncated: boolean; blobUrl: string; projectId: string; projectName: string }> = {
        success: true,
        data: {
          contentItemId: stored.contentItemId, filename,
          text: truncated ? stored.text.slice(0, EXTRACTED_TEXT_MAX_CHARS) : stored.text, truncated,
          blobUrl: stored.blobUrl, projectId: stored.project.id, projectName: stored.project.name,
        },
      };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

const CHAT_UPLOAD_EXTS = new Set(['pdf', 'docx', 'pptx', 'xlsx', 'csv']);

/**
 * POST /api/documents/chat-upload
 * Body: multipart/form-data — file, projectId, projectName?, sessionId?
 *
 * A document attached in chat is saved to OneDrive (<root>/Chat uploads/<Project>/)
 * and indexed immediately as a OneDrive document. A spreadsheet is also linked to
 * the chat for the calculator. 503 ONEDRIVE_UNAVAILABLE when OneDrive can't take
 * it (signed out, or connected without upload permission); nothing is stored then.
 */
router.post('/chat-upload', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const { file } = req;
      if (!file || !file.buffer) throw new ValidationError('No file provided');
      const filename = file.originalname || 'document';
      const ext = filename.toLowerCase().split('.').pop() || '';
      if (!CHAT_UPLOAD_EXTS.has(ext)) throw new ValidationError(`Unsupported file type: .${ext}. Supported: PDF, DOCX, PPTX, XLSX, CSV`);
      const db = getDb();
      const fields = uploadFields(req.body);
      const project = await resolveProject(db, fields['projectId'], fields['projectName']);
      let saved;
      try {
        saved = await uploadChatFileToOneDrive(db, { buffer: file.buffer, filename }, project);
      } catch (err) {
        if (!(err instanceof OneDriveUnavailableError)) throw err;
        res.status(HTTP_STATUS.SERVICE_UNAVAILABLE).json({ success: false, error: { code: 'ONEDRIVE_UNAVAILABLE', message: err.message } });
        return;
      }

      void indexContentItem({
        id: saved.contentItemId, source: 'onedrive-document', sourceId: saved.driveItemId, title: saved.filename.replace(/\.[^.]+$/, ''),
        summary: saved.text.slice(0, UPLOAD_SUMMARY_CHARS), body: saved.text, publishedAt: new Date().toISOString(), indexedAt: new Date().toISOString(),
        url: saved.url, projectContext: project.id, metadata: { projectName: project.name }, tags: ['onedrive'],
      }).catch((err: unknown) => {
        console.error('[documents] Foundry IQ index push failed for chat upload', err instanceof Error ? err.message : err);
      });

      const chatSessionId = typeof fields['sessionId'] === 'string' ? fields['sessionId'].trim() : '';
      if (chatSessionId !== '' && SPREADSHEET_EXTENSIONS.has(ext)) {
        await addChatFile(db, chatSessionId, {
          contentItemId: saved.contentItemId, filename: saved.filename, blobPath: `${ONEDRIVE_FILE_PREFIX}${saved.driveItemId}`, contentType: file.mimetype ?? '',
        }).catch((err: unknown) => { console.error('[documents] could not link spreadsheet to chat:', err); });
      }

      const truncated = saved.text.length > EXTRACTED_TEXT_MAX_CHARS;
      const body: ApiSuccess<{ contentItemId: string; filename: string; text: string; truncated: boolean; url: string; path: string; projectId: string; projectName: string; warning?: string }> = {
        success: true,
        data: {
          contentItemId: saved.contentItemId, filename: saved.filename, text: truncated ? saved.text.slice(0, EXTRACTED_TEXT_MAX_CHARS) : saved.text,
          truncated, url: saved.url, path: saved.path, projectId: project.id, projectName: project.name,
          ...(saved.warning !== undefined && { warning: saved.warning }),
        },
      };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * GET /api/documents/local-index?deviceId=
 * What Athena Desktop has indexed from one PC, so it can skip unchanged files and remove deleted ones.
 */
router.get('/local-index', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const entries = await listLocalIndex(getDb(), String(req.query['deviceId'] ?? ''));
      const body: ApiSuccess<typeof entries> = { success: true, data: entries };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

/**
 * POST /api/documents/local-index/remove
 * Body: { localKeys: string[] } — files deleted on the PC or in a folder that is no longer indexed.
 */
router.post('/local-index/remove', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const localKeys = (req.body as { localKeys?: unknown }).localKeys;
      if (!Array.isArray(localKeys) || localKeys.some((k) => typeof k !== 'string')) {
        throw new ValidationError('localKeys must be an array of strings', { localKeys: 'invalid' });
      }
      const container = documentsContainer();
      const removed = await removeLocalDocuments(getDb(), localKeys as string[], async (blobPath) => {
        await container.getBlockBlobClient(blobPath).deleteIfExists();
      });
      const body: ApiSuccess<{ removed: number }> = { success: true, data: { removed } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) { next(err); }
  })();
});

function documentsContainer(): ContainerClient {
  const { service } = getAthenaStorage();
  return service.getContainerClient(KB_DOCUMENTS_CONTAINER);
}

export { router as documentsRouter };