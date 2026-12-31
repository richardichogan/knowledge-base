/**
 * services/backgroundNoteEdits.ts — saves a background chat task's note edits
 * on the server, whether or not the note is open. Runs the same applier as the
 * live editor against the saved note, keeps the previous writing as a
 * restorable "Before Athena task" version recording what each edit did, and
 * returns the receipt Athena's next turn sees.
 */
import type { Pool, PoolClient } from 'pg';
import { transaction } from '../db/transaction.js';
import { ConflictError, ValidationError } from '../types/errors.js';
import type { Note } from '../types/index.js';
import type { NoteEditProposal } from '../ai/noteEdits.js';
import { setNoteEditReceipt, type NoteEditReceipt } from '../ai/chatSessionStore.js';
import { applyNoteEdits, type NoteEditOutcome } from '../utils/noteEditApplier.js';
import { JsonNoteEditor } from '../utils/jsonNoteEditor.js';
import { namedLinkMode, relinkChangedBlocks, resolveMentionLabels } from './noteLinks.js';
import { parseWriting, writeNoteInTransaction, type AthenaTaskAudit } from './noteVersionService.js';
import { scheduleGitHubPublish } from './noteGitHubService.js';
import { recordAiAuthoredNote } from '../ai/aiLedger.js';

export interface BackgroundNoteEditResult {
  receipt: NoteEditReceipt;
  outcomes: NoteEditOutcome[];
  note: Note | null;
}

type Task = Omit<AthenaTaskAudit, 'edits' | 'at'>;

async function applyLocked(
  client: PoolClient, noteId: string, edits: NoteEditProposal[], task: Task, signal?: AbortSignal,
): Promise<BackgroundNoteEditResult & { publish?: boolean }> {
    signal?.throwIfAborted();
    const current = await client.query<{ content: string; revision: number }>(
      "SELECT content, revision FROM notes WHERE id = $1 AND status = 'active' FOR UPDATE", [noteId]);
    signal?.throwIfAborted();
    const row = current.rows[0];
    if (!row) return blocked(edits, 'That note has been archived or deleted, so I left it alone.');
    if (edits.some(edit => edit.expectedRevision !== row.revision)) {
      return blocked(edits, 'The note changed after these edits were prepared. Your saved writing was left alone.');
    }
    const writing = parseWriting(row.content);
    const editor = new JsonNoteEditor(JSON.parse(writing.contentJson) as unknown[]);
    const before = structuredClone(editor.document);
    const resolveMention = await resolveMentionLabels(client, editor.document);
    const result = applyNoteEdits(editor, edits, { script: writing.contentType === 'script', resolveMention });
    if (result.applied === 0) {
      return { receipt: { state: 'blocked', applied: 0, failed: result.failed, background: true }, outcomes: result.outcomes, note: null };
    }
    const document = namedLinkMode(row.content) === 'live'
      ? await relinkChangedBlocks(client, { contentType: writing.contentType, before, after: editor.document, exclude: noteId })
      : editor.document;
    const wrapper: unknown = row.content.trim().startsWith('{') ? JSON.parse(row.content) : null;
    const base = typeof wrapper === 'object' && wrapper !== null && !Array.isArray(wrapper) ? wrapper : {};
    const content = JSON.stringify({ ...base, ...writing, contentJson: JSON.stringify(document) });
    const written = await writeNoteInTransaction(client, noteId, {
      content, expectedRevision: row.revision, passageTagsSupported: true,
      athenaTask: { ...task, at: new Date().toISOString(), edits: result.outcomes },
    });
    if (!written.taskVersionId) throw new Error('No version was returned for the background edit.');
    return {
      receipt: {
        state: result.failed.length > 0 ? 'partial' : 'saved', applied: result.applied, failed: result.failed, background: true,
        versionId: written.taskVersionId, noteId,
      },
      outcomes: result.outcomes,
      note: written.note,
      publish: written.publish,
    };
}

export async function applyBackgroundNoteEdits(
  db: Pool, noteId: string, edits: NoteEditProposal[], task: Task, signal?: AbortSignal,
): Promise<BackgroundNoteEditResult> {
  let result: Awaited<ReturnType<typeof applyLocked>>;
  try {
    result = await transaction(db, async client => {
      const saved = await applyLocked(client, noteId, edits, task, signal);
      if (saved.note && task.messageId && !await setNoteEditReceipt(client, task.messageId, saved.receipt)) {
        throw new Error('The assistant message for this edit is no longer available.');
      }
      signal?.throwIfAborted();
      return saved;
    });
  } catch (error) {
    if (error instanceof ValidationError || error instanceof ConflictError) return blocked(edits, error.message);
    throw error;
  }
  const { publish, ...saved } = result;
  if (saved.note) {
    if (publish) scheduleGitHubPublish(db, noteId);
    recordAiAuthoredNote(db, noteId, saved.note.content);
  }
  return saved;
}

export function blocked(edits: NoteEditProposal[], reason: string): BackgroundNoteEditResult {
  return {
    receipt: { state: 'blocked', applied: 0, failed: [], error: reason, background: true },
    outcomes: edits.map(edit => ({ summary: edit.summary, outcome: 'skipped', reason })),
    note: null,
  };
}
