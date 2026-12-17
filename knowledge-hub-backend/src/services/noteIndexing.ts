import type { Pool, PoolClient } from 'pg';
import { queueNoteNames } from '../ai/noteNames.js';
import { NOTE_SUMMARY_MAX_LENGTH, NOTE_TITLE_MAX_LENGTH } from '../config/constants.js';
import { env } from '../config/env.js';
import { upsertBySourceId } from '../db/queries.js';
import { transaction } from '../db/transaction.js';
import type { ContentItem, Note } from '../types/index.js';
import { blockContentSpans, parseNoteContent } from '../utils/noteContent.js';
import { queueAutoTag } from './autoTagging.js';
import { kickIndexingWork } from './knowledge/indexingWorkRunner.js';
import { upsertNode } from './nodeService.js';
import { readNoteTags } from './noteTagService.js';
import { renderNoteAsText } from './noteTextService.js';

const INDEX_SETTLE_MS = 30_000;
const pendingIndexTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function cancelNoteIndexing(id: string): void {
  const timer = pendingIndexTimers.get(id);
  if (timer !== undefined) {
    clearTimeout(timer);
    pendingIndexTimers.delete(id);
  }
}

export function scheduleNoteIndexing(db: Pool, note: Note): void {
  cancelNoteIndexing(note.id);
  const timer = setTimeout(() => {
    pendingIndexTimers.delete(note.id);
    indexSavedNote(db, note, 'updated');
  }, INDEX_SETTLE_MS);
  timer.unref();
  pendingIndexTimers.set(note.id, timer);
}

export function indexSavedNote(db: Pool, note: Note, change: 'new' | 'updated'): void {
  queueNoteNames(db, note);
  void syncNoteToTimeline(db, note).catch((error: unknown) => {
    console.error(`[notes] Failed to sync ${change} note to timeline:`, error);
  });
  queueAutoTag(db, 'note', note.id, change === 'updated' ? 0 : undefined);
  void syncNoteNode(db, note).catch((error: unknown) => {
    console.error('[notes] Failed to upsert graph node:', error);
  });
}

export async function syncNoteNode(db: Pool, note: IndexableNote): Promise<boolean> {
  const wrapper: unknown = note.content.trimStart().startsWith('{') ? JSON.parse(note.content) : null;
  const title = wrapper && typeof wrapper === 'object' && 'title' in wrapper && typeof wrapper.title === 'string'
    ? wrapper.title : 'Untitled Note';
  return projectCurrentNote(db, note, async client => {
    const tags = await readNoteTags(client, note.id);
    await upsertNode(client, note.id, 'note', title, tags.map(tag => tag.name));
  });
}

export function extractNoteTitle(contentJson: string): string {
  return displayTitle(parseNoteContent(contentJson));
}

function displayTitle({ title, blocks }: ReturnType<typeof parseNoteContent>): string {
  if (title !== null) return title.slice(0, NOTE_TITLE_MAX_LENGTH);
  // Fall back to first heading, then first paragraph text
  for (const type of ['heading', 'paragraph']) {
    const block = blocks.find((b) => b.type === type);
    if (block) {
      const text = blockContentSpans(block).map((c) => c.text ?? '').join('').trim();
      if (text) return text.slice(0, NOTE_TITLE_MAX_LENGTH);
    }
  }
  return 'Untitled Note';
}

function extractNoteSummary({ blocks }: ReturnType<typeof parseNoteContent>): string {
  return blocks
    .flatMap((b) => blockContentSpans(b))
    .map((c) => c.text ?? '')
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NOTE_SUMMARY_MAX_LENGTH);
}

/** Turns a stored content type id into a readable label for the indexed text. */
function contentTypeLabel(contentType: string | null): string {
  if (contentType === null || contentType === 'note') return 'Note';
  return contentType
    .split('-')
    .map((part) => (part.length > 0 ? part[0]?.toUpperCase() + part.slice(1) : part))
    .join(' ');
}

/** The subset of a note needed to build its content_items mirror. */
export interface IndexableNote {
  id: string;
  content: string;
  projectId?: string | null;
  updatedAt: string;
}

/**
 * Builds the content_items payload for a note.
 *
 * The indexed body is rendered plain text, NOT the raw BlockNote wrapper
 * JSON. Indexing the raw JSON meant the FTS tsvector and the Foundry IQ
 * embedding were built almost entirely from structural boilerplate
 * ({"type":"paragraph","props":{...}}) that is identical across every note,
 * which is why notes kept failing to surface for questions their prose
 * clearly answered.
 *
 * The content type is prefixed onto the indexed text and carried in metadata
 * so Athena can tell a use case from a meeting note, and answer questions
 * like "what use cases do we have for Imagine?".
 */
async function renderNoteIndexPayload(
  db: Pool,
  note: IndexableNote,
): Promise<Omit<ContentItem, 'id' | 'indexedAt'>> {
  const parsed = parseNoteContent(note.content);
  const title = displayTitle(parsed);
  const { contentType } = parsed;
  const typeLabel = contentTypeLabel(contentType);
  const rawSummary = extractNoteSummary(parsed);
  const noteText = await renderNoteAsText(db, note.content);

  return {
    source: 'note',
    sourceId: note.id,
    title,
    summary: `${typeLabel}: ${rawSummary}`.slice(0, NOTE_SUMMARY_MAX_LENGTH),
    body: `${typeLabel}: ${title}\n\n${noteText}`,
    publishedAt: note.updatedAt,
    url: `${env.FRONTEND_BASE_URL}/think?noteId=${note.id}`,
    projectContext: note.projectId ?? 'personal',
    metadata: { noteId: note.id, contentType: contentType ?? 'note' },
    tags: [],
  };
}

type IndexPayload = Awaited<ReturnType<typeof renderNoteIndexPayload>>;

async function withCurrentFiling(db: Pool | PoolClient, noteId: string, payload: IndexPayload): Promise<IndexPayload> {
  const tags = await readNoteTags(db, noteId);
  return {
    ...payload,
    metadata: { ...payload.metadata, taxonomyTagIds: tags.map(tag => tag.id) },
    tags: tags.map(tag => tag.name),
  };
}

/** The reindex job can compare an unlocked snapshot; an actual write always reads filing under the note lock. */
export async function buildNoteIndexPayload(db: Pool, note: IndexableNote): Promise<IndexPayload> {
  return withCurrentFiling(db, note.id, await renderNoteIndexPayload(db, note));
}

/** Rendering can overlap a later save or archive. Lock only for the final comparison and projection. */
async function projectCurrentNote(
  db: Pool, note: IndexableNote, write: (client: PoolClient) => Promise<unknown>,
): Promise<boolean> {
  return transaction(db, async client => {
    const current = await client.query(
      `SELECT id FROM notes WHERE id=$1 AND status='active' AND content=$2
         AND project_id IS NOT DISTINCT FROM $3 FOR SHARE`, [note.id, note.content, note.projectId ?? null]);
    if (!current.rows.length) return false;
    await write(client);
    return true;
  });
}

export async function persistNoteIndexPayload(
  db: Pool, note: IndexableNote, payload: IndexPayload,
): Promise<boolean> {
  if (payload.source !== 'note' || payload.sourceId !== note.id || payload.projectContext !== (note.projectId ?? 'personal')) {
    throw new Error('Mismatched note index payload.');
  }
  return projectCurrentNote(db, note, async client => {
    const current = await withCurrentFiling(client, note.id, payload);
    await upsertBySourceId(client, current);
  });
}

async function syncNoteToTimeline(db: Pool, note: IndexableNote): Promise<void> {
  const payload = await renderNoteIndexPayload(db, note);
  if (!await persistNoteIndexPayload(db, note, payload)) return;

  // The write itself enqueued durable indexing work (DB trigger); this only
  // nudges the worker, so a semantic outage can delay but never lose the edit.
  kickIndexingWork(db);
}
