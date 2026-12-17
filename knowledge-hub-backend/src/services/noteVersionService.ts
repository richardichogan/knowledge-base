import { transaction } from '../db/transaction.js';
import { parseWriting, writingFingerprint, type Writing } from '../utils/noteWriting.js';
import { recordAiAuthoredNote } from '../ai/aiLedger.js';
import type { Pool, PoolClient } from 'pg';
import type { Note } from '../types/index.js';
import { ConflictError, NotFoundError, ValidationError } from '../types/index.js';
import { scheduleGitHubPublish } from './noteGitHubService.js';
import { notePassageTags } from '../utils/notePassageTags.js';

export const NOTE_HISTORY_INTERVAL_MS = 1_800_000;
export const NOTE_HISTORY_LIMIT = 30;
type Reason = 'automatic' | 'before_athena' | 'before_restore' | 'before_github' | 'before_athena_task';
/** What a background Athena task did to a note, kept on the version saved before it ran. */
export interface AthenaTaskAudit {
  turnId: string; sessionId: string; messageId?: string; request: string; at: string;
  edits: Array<{ summary: string; outcome: 'applied' | 'skipped'; reason?: string }>;
}
export { parseWriting, writingFingerprint, type Writing };
interface NoteRow {
  id: string; content: string; created_at: Date; updated_at: Date;
  linked_items: string[]; status: Note['status']; project_id: string | null;
  revision: number; last_history_at: Date | null;
}
const NOTE_COLUMNS = 'id, content, created_at, updated_at, linked_items, status, project_id, revision, last_history_at';
export interface VersionRow {
  id: string; note_id: string; writing: Writing; fingerprint: string;
  revision: number; writing_updated_at: Date; created_at: Date; reason: Reason; restored_from: string | null;
  audit: AthenaTaskAudit | null;
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function automaticCheckpointDue(last: Date | null, now: Date): boolean {
  return last === null || now.getTime() - last.getTime() >= NOTE_HISTORY_INTERVAL_MS;
}
function note(row: NoteRow): Note {
  return { id: row.id, content: row.content, createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString(),
    linkedItems: row.linked_items, status: row.status, revision: row.revision,
    ...(row.project_id !== null && { projectId: row.project_id }) };
}
function requireRevision(expected: number | undefined, row: NoteRow): void {
  if (!Number.isInteger(expected) || expected !== row.revision) throw new ConflictError('This note changed elsewhere. Keep your draft and reload the saved note before continuing.', 'NOTE_REVISION_CONFLICT', { revision: String(row.revision) });
}
async function checkpoint(client: PoolClient, row: NoteRow, writing: Writing, reason: Reason, restoredFrom?: string, audit?: AthenaTaskAudit): Promise<string | undefined> {
  const fingerprint = writingFingerprint(writing);
  // A task's audit is always kept, even when the writing matches the latest version.
  if (audit === undefined) {
    const latest = await client.query<{ fingerprint: string }>(
      'SELECT fingerprint FROM note_versions WHERE note_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1', [row.id]);
    if (latest.rows[0]?.fingerprint === fingerprint) return;
  }
  const inserted = await client.query<{ id: string }>(
    `INSERT INTO note_versions (note_id, writing, fingerprint, revision, writing_updated_at, reason, restored_from, audit)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [row.id, JSON.stringify(writing), fingerprint, row.revision, row.updated_at, reason, restoredFrom ?? null, audit === undefined ? null : JSON.stringify(audit)]);
  await client.query(
    `DELETE FROM note_versions WHERE note_id = $1 AND id NOT IN
     (SELECT id FROM note_versions WHERE note_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2)`, [row.id, NOTE_HISTORY_LIMIT]);
  return inserted.rows[0]?.id;
}

export interface NoteWrite {
  content?: string; projectId?: string | null; expectedRevision?: number | undefined;
  protect?: boolean; restoreId?: string; appendBlocks?: unknown[]; importGitHub?: boolean;
  restoreWriting?: Writing;
  protectBefore?: boolean;
  passageTagsSupported?: boolean;
  /** A background Athena task: keep the prior writing as a restorable version with this audit. */
  athenaTask?: AthenaTaskAudit;
}
/** All note writing and checkpoint decisions share the locked note transaction. */
export async function writeNote(db: Pool, id: string, input: NoteWrite): Promise<Note> {
  const result = await transaction(db, client => writeNoteInTransaction(client, id, input));
  if (result.publish) scheduleGitHubPublish(db, id);
  recordAiAuthoredNote(db, id, result.note.content);
  return result.note;
}

/** Caller owns commit/rollback and must schedule publication only after commit. */
export async function writeNoteInTransaction(client: PoolClient, id: string, input: NoteWrite): Promise<{ note: Note; publish: boolean; taskVersionId?: string }> {
    const current = await client.query<NoteRow>(`SELECT ${NOTE_COLUMNS} FROM notes WHERE id = $1 AND status = 'active' FOR UPDATE`, [id]);
    const row = current.rows[0];
    if (!row) throw new NotFoundError('Note not found or archived');
    // Internal append operations compute their changes after acquiring the lock.
    if (input.appendBlocks === undefined) requireRevision(input.expectedRevision, row);
    const before = parseWriting(input.restoreId !== undefined ? input.content ?? row.content : row.content);
    let content = input.content ?? row.content;
    let reason: Reason = 'automatic';
    if (input.restoreWriting !== undefined) {
      let wrapper: unknown;
      try { wrapper = JSON.parse(row.content); } catch { wrapper = {}; }
      content = JSON.stringify({ ...(object(wrapper) ? wrapper : {}), ...input.restoreWriting });
      reason = 'before_restore';
    } else if (input.restoreId !== undefined) {
      const version = await client.query<VersionRow>('SELECT * FROM note_versions WHERE id = $1 AND note_id = $2', [input.restoreId, id]);
      if (!version.rows[0]) throw new NotFoundError('Checkpoint not found for this note');
      const saved = version.rows[0].writing;
      // Preserve wrapper metadata such as githubPath, not historical organisation.
      let wrapper: unknown;
      try { wrapper = JSON.parse(input.content ?? row.content); } catch { wrapper = {}; }
      content = JSON.stringify({ ...(object(wrapper) ? wrapper : {}), ...saved });
      reason = 'before_restore';
    } else if (input.appendBlocks !== undefined) {
      let wrapper: unknown;
      try { wrapper = JSON.parse(row.content); } catch { wrapper = {}; }
      content = JSON.stringify({ ...(object(wrapper) ? wrapper : {}), ...before,
        contentJson: JSON.stringify([...(JSON.parse(before.contentJson) as unknown[]), ...input.appendBlocks]) });
    }
    const previousWrapper: unknown = row.content.trim().startsWith('{') ? JSON.parse(row.content) as unknown : null;
    if (content !== row.content) {
      const nextWrapper: unknown = content.trim().startsWith('{') ? JSON.parse(content) as unknown : null;
      const previous = object(previousWrapper) ? previousWrapper : {};
      if (object(nextWrapper) || previous['namedLinkVersion'] === 1) {
        const next: Record<string, unknown> = object(nextWrapper) ? nextWrapper : { ...parseWriting(content) };
        for (const key of ['automaticNamedLinks', 'namedLinkVersion', 'workforceContract']) {
          if (key in previous) next[key] = previous[key];
          else delete next[key];
        }
        content = JSON.stringify(next);
      }
    }
    const after = parseWriting(content);
    if (!input.passageTagsSupported) {
      const currentTags = notePassageTags(row.content);
      const nextTags = new Set(notePassageTags(content).map(tag => `${tag.kind}:${tag.id}`));
      if (currentTags.some(tag => !nextTags.has(`${tag.kind}:${tag.id}`))) {
        throw new ConflictError('This change would remove tagged passages. Open the note in the updated editor before making this change.', 'NOTE_PASSAGE_TAG_CONFLICT');
      }
    }
    const changed = writingFingerprint(before) !== writingFingerprint(after);
    if (input.athenaTask && !changed) throw new ValidationError('The writing already matches this change. No new version was saved.');
    let taskVersionId: string | undefined;
    if (changed && before.contentType === 'email-draft') {
      const email = await client.query<{ status: string }>('SELECT status FROM email_drafts WHERE note_id=$1', [id]);
      if (email.rows[0]?.status === 'sent') throw new ConflictError('This email is recorded as Sent. Create a new draft for a follow-up; the sent writing is unchanged.', 'WORK_EMAIL_SENT');
    }
    const time = await client.query<{ now: Date }>('SELECT clock_timestamp() AS now');
    const due = changed && automaticCheckpointDue(row.last_history_at, time.rows[0]!.now);
    if (reason === 'before_restore' && changed) {
      const liveDraft = input.content !== undefined && writingFingerprint(before) !== writingFingerprint(parseWriting(row.content));
      await checkpoint(client, liveDraft ? { ...row, updated_at: time.rows[0]!.now } : row, before, reason, input.restoreId);
    } else if (input.importGitHub && changed) {
      await checkpoint(client, row, before, 'before_github');
    } else if (input.athenaTask !== undefined && changed) {
      taskVersionId = await checkpoint(client, row, before, 'before_athena_task', undefined, input.athenaTask);
      if (!taskVersionId) throw new Error('The background edit checkpoint was not recorded.');
    } else if (input.protectBefore && changed) {
      await checkpoint(client, row, before, 'before_athena');
    } else if (input.protect) {
      // The supplied content is the live pre-Athena draft, not a proposed replacement.
      await checkpoint(client, { ...row, revision: row.revision + (changed ? 1 : 0), updated_at: time.rows[0]!.now }, after, 'before_athena');
    } else if (due) {
      await checkpoint(client, row, before, 'automatic');
    }
    const result = await client.query<NoteRow>(
      `UPDATE notes SET content = $2,
       project_id = CASE WHEN $3 THEN $4 ELSE project_id END,
       revision = revision + CASE WHEN content IS DISTINCT FROM $2
         OR ($3 AND project_id IS DISTINCT FROM $4) THEN 1 ELSE 0 END,
       updated_at = CASE WHEN content IS DISTINCT FROM $2
         OR ($3 AND project_id IS DISTINCT FROM $4) THEN clock_timestamp() ELSE updated_at END,
       last_history_at = CASE WHEN $5 THEN clock_timestamp() ELSE last_history_at END
       WHERE id = $1 RETURNING ${NOTE_COLUMNS}`,
      [id, content, 'projectId' in input, input.projectId ?? null,
        due && reason !== 'before_restore' && !input.protect && !input.importGitHub]);
    let publish = false;
    if (changed) {
      const queued = await client.query(
        `UPDATE note_github_publications SET status = 'pending', error = NULL, updated_at = NOW()
         WHERE note_id = $1 AND status <> 'conflict'`, [id]);
      publish = (queued.rowCount ?? 0) > 0;
    }
    return { note: note(result.rows[0]!), publish, ...(taskVersionId && { taskVersionId }) };
}

export async function restoreArchivedNote(db: Pool, id: string, expectedRevision: number): Promise<{ note: Note; restored: boolean }> {
  return transaction(db, async client => {
    const current = await client.query<NoteRow>(`SELECT ${NOTE_COLUMNS} FROM notes WHERE id = $1 FOR UPDATE`, [id]);
    const row = current.rows[0];
    if (!row) throw new NotFoundError('Note not found');
    if (row.status === 'active') {
      return { note: note(row), restored: false };
    }
    if (row.status !== 'archived') throw new ValidationError('Only archived notes can be restored');
    requireRevision(expectedRevision, row);
    const updated = await client.query<NoteRow>(
      `UPDATE notes SET status='active',revision=revision+1,updated_at=clock_timestamp() WHERE id=$1 RETURNING ${NOTE_COLUMNS}`, [id],
    );
    return { note: note(updated.rows[0]!), restored: true };
  });
}

export async function listNoteVersions(db: Pool, id: string): Promise<Omit<VersionRow, 'writing' | 'fingerprint' | 'note_id'>[]> {
  const existing = await db.query("SELECT id FROM notes WHERE id = $1 AND status = 'active'", [id]);
  if (!existing.rows[0]) throw new NotFoundError('Note not found or archived');
  const rows = await db.query<Omit<VersionRow, 'writing' | 'fingerprint' | 'note_id'>>(
    `SELECT id, revision, writing_updated_at, created_at, reason, restored_from, audit FROM note_versions
     WHERE note_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`, [id, NOTE_HISTORY_LIMIT]);
  return rows.rows;
}
export async function getNoteVersion(db: Pool, id: string, versionId: string): Promise<VersionRow> {
  const result = await db.query<VersionRow>(
    `SELECT v.* FROM note_versions v JOIN notes n ON n.id = v.note_id
     WHERE v.note_id = $1 AND v.id = $2 AND n.status = 'active'`, [id, versionId]);
  if (!result.rows[0]) throw new NotFoundError('Checkpoint not found for this note');
  return result.rows[0];
}
