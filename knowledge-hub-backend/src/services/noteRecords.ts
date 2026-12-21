import type { Pool } from 'pg';
import { recordAiAuthoredNote, recordUserNoteEdit } from '../ai/aiLedger.js';
import { transaction, transactionWithEffects, type PendingWrite } from '../db/transaction.js';
import type { CreateNoteInput, Note } from '../types/index.js';
import { NotFoundError, ValidationError } from '../types/errors.js';
import { buildDemoPackageNote, type DemoManifest } from '../utils/scriptDemoPackage.js';
import { kickIndexingWork } from './knowledge/indexingWorkRunner.js';
import { cancelNoteIndexing, indexSavedNote, scheduleNoteIndexing } from './noteIndexing.js';
import { linkNamedReferences } from './noteLinks.js';
import { parseWriting, restoreArchivedNote, writeNote } from './noteVersionService.js';

interface NoteRow {
  id: string;
  content: string;
  created_at: string;
  updated_at: string;
  linked_items: string[];
  status: Note['status'];
  project_id: string | null;
}

function noteFromRow(row: NoteRow): Note {
  return {
    id: row.id, content: row.content, createdAt: row.created_at, updatedAt: row.updated_at,
    linkedItems: row.linked_items, status: row.status,
    ...(row.project_id !== null && { projectId: row.project_id }),
  };
}

export async function readNoteRecord(db: Pool, id: string, status: Note['status']): Promise<Note> {
  const { rows } = await db.query<NoteRow & {
    taxonomy_tag_ids: string[]; revision: number; demo_manifest: DemoManifest | null;
  }>(
    `SELECT n.id, n.content, n.created_at, n.updated_at, n.linked_items, n.status, n.project_id, n.revision, n.demo_manifest,
            COALESCE(ARRAY_AGG(nt.tag_id) FILTER (WHERE nt.tag_id IS NOT NULL), '{}') AS taxonomy_tag_ids
       FROM notes n
       LEFT JOIN note_tags nt ON nt.note_id = n.id
      WHERE n.id::text = $1 AND n.status = $2
      GROUP BY n.id`, [id, status]);
  const row = rows[0];
  if (!row) throw new NotFoundError(`Note ${id} not found`);
  return { ...noteFromRow(row), taxonomyTagIds: row.taxonomy_tag_ids, revision: row.revision,
    ...(row.demo_manifest !== null && { demoManifest: row.demo_manifest }) };
}

export interface EditorInput {
  content?: unknown;
  expectedRevision?: number;
  projectId?: unknown;
  passageTagsSupported?: unknown;
  author?: unknown;
}

export async function saveNoteRecord(db: Pool, id: string, input: EditorInput): Promise<Note> {
  if (typeof input?.content !== 'string' || !input.content.trim()) {
    throw new ValidationError('content is required', { content: 'must be a non-empty string' });
  }
  const projectId = typeof input.projectId === 'string' ? input.projectId.trim() || null : null;
  const note = await writeNote(db, id, {
    content: input.content.trim(), expectedRevision: input.expectedRevision,
    passageTagsSupported: input.passageTagsSupported === true,
    ...('projectId' in input && { projectId }),
  });
  if (input.author === 'athena') recordAiAuthoredNote(db, note.id, note.content, 'athena');
  else recordUserNoteEdit(db, note.id, note.content);
  scheduleNoteIndexing(db, note);
  return note;
}

export async function checkpointNote(db: Pool, id: string, input: EditorInput): Promise<Note> {
  if (typeof input?.content !== 'string' || !input.content.trim()) throw new ValidationError('content is required', {});
  const note = await writeNote(db, id, { content: input.content, expectedRevision: input.expectedRevision, protect: true });
  recordUserNoteEdit(db, note.id, note.content);
  return note;
}

export async function restoreNoteVersion(db: Pool, id: string, versionId: string, input: EditorInput): Promise<Note> {
  const { content, expectedRevision } = input;
  if (content !== undefined && (typeof content !== 'string' || !content.trim())) {
    throw new ValidationError('content must be a non-empty string', {});
  }
  const note = await writeNote(db, id, { expectedRevision, restoreId: versionId, ...(content !== undefined && { content }) });
  scheduleNoteIndexing(db, note);
  return note;
}

export async function restoreNoteRecord(db: Pool, id: string, expected: unknown): Promise<{ note: Note; restored: boolean }> {
  if (typeof expected !== 'number' || !Number.isSafeInteger(expected) || expected < 0) {
    throw new ValidationError('Current archived-note revision is required');
  }
  const result = await restoreArchivedNote(db, id, expected);
  if (result.restored) scheduleNoteIndexing(db, result.note);
  return result;
}

const MAX_RECOVERY_TITLE = 10_000;
const MAX_RECOVERY_CONTENT_TYPE = 128;
const MAX_RECOVERY_BODY = 2_000_000;

export async function recoverNoteDraft(db: Pool, id: string, input: { writing?: unknown; expectedRevision?: unknown }): Promise<Note> {
  const { writing, expectedRevision } = input;
  if (!writing || typeof writing !== 'object' || Array.isArray(writing)) throw new ValidationError('Reviewed local writing is required');
  if (typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    throw new ValidationError('Reviewed saved-note revision is required');
  }
  if (!('title' in writing) || typeof writing.title !== 'string' || writing.title.length > MAX_RECOVERY_TITLE
    || !('contentType' in writing) || typeof writing.contentType !== 'string' || !writing.contentType || writing.contentType.length > MAX_RECOVERY_CONTENT_TYPE
    || !('contentJson' in writing) || typeof writing.contentJson !== 'string' || writing.contentJson.length > MAX_RECOVERY_BODY) {
    throw new ValidationError('Complete, bounded local writing is required');
  }
  const note = await writeNote(db, id, { expectedRevision, restoreWriting: parseWriting(JSON.stringify(writing)) });
  scheduleNoteIndexing(db, note);
  return note;
}

function recordCreatedNote(db: Pool, note: Note, agent?: string): void {
  indexSavedNote(db, note, 'new');
  recordAiAuthoredNote(db, note.id, note.content, agent);
}

export async function importDemoPackage(db: Pool, input: Record<string, unknown>): Promise<Note> {
  let built: ReturnType<typeof buildDemoPackageNote>;
  try {
    built = buildDemoPackageNote({ manifest: input['manifest'], script: input['script'], plan: input['plan'] });
  } catch (error) {
    throw new ValidationError(`The demo package was not imported. ${error instanceof Error ? error.message : 'It is invalid.'}`);
  }
  const projectId = typeof input['projectId'] === 'string' ? input['projectId'].trim() : '';
  return transactionWithEffects(db, async pending => {
    const note = await createNoteRecord(db, {
      content: JSON.stringify({ title: built.title, contentType: 'script', contentJson: JSON.stringify(built.blocks) }),
      ...(projectId && { projectId }),
    }, pending);
    const result = await pending.client.query('UPDATE notes SET demo_manifest = $2::jsonb WHERE id = $1 RETURNING id', [note.id, JSON.stringify(built.manifest)]);
    if (result.rows.length !== 1) throw new Error('The demo manifest could not be saved.');
    return { ...note, revision: 0, demoManifest: built.manifest };
  });
}

export async function archiveNote(db: Pool, id: string): Promise<void> {
  await transaction(db, async client => {
    const result = await client.query(
      `UPDATE notes SET status = 'archived', updated_at = NOW()
       WHERE id = $1 AND status = 'active' RETURNING id`, [id]);
    if (result.rows.length !== 1) throw new NotFoundError(`Note ${id} not found or already archived`);
    await client.query(`DELETE FROM content_items WHERE source = 'note' AND source_id = $1`, [id]);
  });
  cancelNoteIndexing(id);
  kickIndexingWork(db);
}

export async function createNoteRecord(
  db: Pool,
  input: Partial<CreateNoteInput>,
  pending?: PendingWrite,
): Promise<Note> {
  return (await insertNoteRecord(db, input, { pending })).note;
}

/** Stable IDs make retries reads of the winning note, not fresh edits or new authorship. */
export async function insertNoteRecord(
  db: Pool, input: Partial<CreateNoteInput>,
  { stableId, pending, agent, linkNames = true }: {
    stableId?: string | undefined; pending?: PendingWrite | undefined; agent?: string; linkNames?: boolean;
  },
): Promise<{ note: Note; created: boolean }> {
  if (typeof input.content !== 'string' || input.content.trim() === '') {
    throw new ValidationError('content is required', { content: 'must be a non-empty string' });
  }

  const projectId: string | null =
    typeof input.projectId === 'string' && input.projectId.trim() !== ''
      ? input.projectId.trim()
      : null;
  const writer = pending?.client ?? db;
  const content = linkNames ? await linkNamedReferences(writer, input.content.trim(), stableId) : input.content.trim();

  const result = await writer.query<NoteRow>(
    stableId ? `INSERT INTO notes (content, project_id, id)
     VALUES ($1, $2, $3::uuid)
     ON CONFLICT (id) DO NOTHING
     RETURNING id, content, created_at, updated_at, linked_items, status, project_id`
      : `INSERT INTO notes (content, project_id)
     VALUES ($1, $2)
     RETURNING id, content, created_at, updated_at, linked_items, status, project_id`,
    stableId ? [content, projectId, stableId] : [content, projectId],
  );

  const created = result.rows.length === 1;
  // Use a new statement snapshot: a concurrent insert can win after INSERT's snapshot was taken.
  const row = !created && stableId
    ? (await writer.query<NoteRow>(
      'SELECT id, content, created_at, updated_at, linked_items, status, project_id FROM notes WHERE id=$1', [stableId])).rows[0]
    : result.rows[0];
  if (!row) throw new Error('The saved note could not be confirmed.');

  const note = noteFromRow(row);

  if (created) {
    if (pending) pending.afterCommit.push(() => recordCreatedNote(db, note, agent));
    else recordCreatedNote(db, note, agent);
  }
  return { note, created };
}

/**
 * Appends BlockNote blocks to the end of an existing note (e.g. a mind-map
 * branch sent to a linked note). Same save + settle-then-index path as PATCH.
 */
export async function appendBlocksToNoteRecord(
  db: Pool,
  id: string,
  blocks: unknown[],
): Promise<Note> {
  const note = await writeNote(db, id, { appendBlocks: blocks });
  scheduleNoteIndexing(db, note);
  return note;
}
