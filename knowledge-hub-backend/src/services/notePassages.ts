/**
 * services/notePassages.ts — passage tags saved in notes and the tasks raised from Follow-up passages.
 */
import type { Pool, PoolClient } from 'pg';
import { ConflictError, NotFoundError, ValidationError } from '../types/errors.js';
import { notePassageTags, type NotePassageTag } from '../utils/notePassageTags.js';
import { prepareAutomaticTaskAssistance, type AutomaticTaskAssistance } from '../work/taskAssistanceQueue.js';
import { queueAutoTag } from './autoTagging.js';
import { extractNoteTitle } from './noteIndexing.js';
import { rowToTask, syncTaskToTimeline } from './taskRecords.js';

const PASSAGE_SEARCH_MAX_RESULTS = 100;
export const FOLLOWUP_TITLE_MAX_LENGTH = 300;
const FOLLOWUP_BODY_MAX_LENGTH = 5000;

export type NotePassageMatch = NotePassageTag & { noteId: string; noteTitle: string };

/** Tagged passages in active notes whose label, text or note title contains the lower-cased query. */
export async function searchPassageTags(db: Pool, q: string, tagIds: string[]): Promise<{ items: NotePassageMatch[]; hasMore: boolean }> {
  const markers = ['important', 'followUp', 'question', 'risk', 'issue']
    .flatMap(kind => [`"${kind}"`, `\\"${kind}\\"`]);
  const rows = await db.query<{ id: string; content: string }>(
    `SELECT id, content FROM notes n WHERE status = 'active'
         AND EXISTS (SELECT 1 FROM unnest($1::text[]) AS marker(value) WHERE strpos(content, marker.value) > 0)
         ${tagIds.length ? 'AND EXISTS (SELECT 1 FROM note_tags nt WHERE nt.note_id=n.id AND nt.tag_id=ANY($2::uuid[]))' : ''}
         ORDER BY updated_at DESC`, tagIds.length ? [markers, tagIds] : [markers]);
  const items = rows.rows.flatMap(row => {
    const title = extractNoteTitle(row.content);
    return notePassageTags(row.content)
      .filter(tag => `${tag.label} ${tag.text} ${title}`.toLocaleLowerCase().includes(q))
      .map(tag => ({ ...tag, noteId: row.id, noteTitle: title }));
  });
  return { items: items.slice(0, PASSAGE_SEARCH_MAX_RESULTS), hasMore: items.length > PASSAGE_SEARCH_MAX_RESULTS };
}

export interface PassageFollowup {
  tagId: string;
  taskId: string | null;
  state: 'pending' | 'created';
  taskTitle: string | null;
}

export async function listPassageFollowups(db: Pool, noteId: string): Promise<PassageFollowup[]> {
  const result = await db.query<{ tag_id: string; task_id: string | null; state: 'pending' | 'created'; title: string | null }>(
    `SELECT f.tag_id, f.task_id, f.state, t.title FROM note_passage_followups f
         LEFT JOIN tasks t ON t.id = f.task_id WHERE f.note_id = $1`, [noteId]);
  return result.rows.map(row => ({
    tagId: row.tag_id, taskId: row.task_id, state: row.state, taskTitle: row.title,
  }));
}

export interface FollowupWorkstream { id: string; name: string; description: string }

/** The saved Follow-up passage and the active workstreams a drafted task may be filed under. */
export async function readFollowupDraftContext(db: Pool, noteId: string, tagId: string): Promise<{ passage: NotePassageTag; projects: FollowupWorkstream[] }> {
  const result = await db.query<{ content: string }>(
    "SELECT content FROM notes WHERE id = $1 AND status = 'active'", [noteId]);
  if (!result.rows[0]) throw new NotFoundError('Note not found');
  const passage = notePassageTags(result.rows[0].content).find(tag => tag.kind === 'followUp' && tag.id === tagId);
  if (!passage) throw new ConflictError('The Follow-up passage no longer exists in the saved note.', 'PASSAGE_NOT_FOUND');
  const projects = await db.query<FollowupWorkstream>(
    "SELECT id, name, description FROM projects WHERE lifecycle_state = 'active' ORDER BY name");
  if (projects.rows.length === 0) throw new ValidationError('No active workstreams are available for Athena to choose.');
  return { passage, projects: projects.rows };
}

export interface PassageFollowupInput { title?: unknown; body?: unknown; projectId?: unknown; passageText?: unknown }

export interface PassageFollowupResult {
  taskId: string | null;
  state: string;
  assistanceStatus?: AutomaticTaskAssistance['status'];
}

/**
 * Records the Follow-up for a saved passage and, while it is pending, creates its task in the same
 * transaction. Task assistance, timeline sync and auto-tagging run only after the commit.
 */
export async function createPassageFollowup(
  db: Pool, noteId: string, tagId: string, input: PassageFollowupInput, ownerId: string | undefined,
): Promise<PassageFollowupResult> {
  let client: PoolClient | undefined;
  try {
    client = await db.connect();
    await client.query('BEGIN');
    const current = await client.query<{ content: string }>("SELECT content FROM notes WHERE id = $1 AND status = 'active' FOR UPDATE", [noteId]);
    const row = current.rows[0];
    if (!row) throw new NotFoundError('Note not found');
    const passage = notePassageTags(row.content).find(tag => tag.kind === 'followUp' && tag.id === tagId);
    if (!passage) throw new ConflictError('The Follow-up passage no longer exists in the saved note.', 'PASSAGE_NOT_FOUND');
    const existing = await client.query<{ state: string; task_id: string | null }>(
      `INSERT INTO note_passage_followups (note_id, tag_id) VALUES ($1, $2)
         ON CONFLICT (note_id, tag_id) DO UPDATE SET tag_id = EXCLUDED.tag_id
         RETURNING state, task_id`, [noteId, tagId]);
    const followup = existing.rows[0]!;
    let taskId = followup.task_id;
    let task: ReturnType<typeof rowToTask> | undefined;
    if (followup.state === 'pending' && typeof input.title === 'string') {
      const title = input.title.trim();
      if (!title || title.length > FOLLOWUP_TITLE_MAX_LENGTH || typeof input.projectId !== 'string') throw new ValidationError('A task title and workstream are required');
      if (typeof input.passageText !== 'string' || input.passageText !== passage.text.trim()) {
        throw new ConflictError('The passage changed while Athena was preparing the task. Retry with the updated text.', 'PASSAGE_CHANGED');
      }
      const project = await client.query("SELECT id FROM projects WHERE id = $1 AND lifecycle_state = 'active' FOR SHARE", [input.projectId]);
      if (project.rowCount === 0) throw new ConflictError('The selected workstream is no longer active. Retry to choose a workstream.', 'PASSAGE_PROJECT_CHANGED');
      const result = await client.query<Record<string, unknown>>(
        `INSERT INTO tasks (title, body, status, project_id) VALUES ($1, $2, 'backlog', $3)
           RETURNING *, created_at::text AS created_at, updated_at::text AS updated_at`,
        [title, typeof input.body === 'string' ? input.body.slice(0, FOLLOWUP_BODY_MAX_LENGTH) : '', input.projectId]);
      task = rowToTask(result.rows[0]!);
      taskId = task.id;
      await client.query('UPDATE note_passage_followups SET state = $3, task_id = $4 WHERE note_id = $1 AND tag_id = $2',
        [noteId, tagId, 'created', taskId]);
      await client.query(
        `INSERT INTO task_links (task_id, target_type, target_id, target_title, target_url) VALUES ($1, 'note', $2, $3, $4)`,
        [taskId, noteId, extractNoteTitle(row.content), `/think?noteId=${encodeURIComponent(noteId)}&passageId=${encodeURIComponent(tagId)}`]);
    }
    await client.query('COMMIT');
    client.release();
    client = undefined;
    const assistance = task ? await prepareAutomaticTaskAssistance(db, task.id, ownerId, { kind: 'app' }) : undefined;
    if (task) { await syncTaskToTimeline(db, task); queueAutoTag(db, 'task', task.id); }
    return { taskId, state: task ? 'created' : followup.state,
      ...(assistance ? { assistanceStatus: assistance.status } : {}) };
  } catch (error) {
    if (client) await client.query('ROLLBACK');
    throw error;
  } finally { client?.release(); }
}

/**
 * Forgets the Follow-up of a passage that has been removed from the saved note, optionally deleting
 * its task. The linked task must still be the one the caller reviewed.
 */
export async function removePassageFollowup(
  db: Pool, noteId: string, tagId: string, removeTask: boolean, expectedTaskId: string | null,
): Promise<{ removed: boolean }> {
  let client: PoolClient | undefined;
  try {
    client = await db.connect();
    await client.query('BEGIN');
    const current = await client.query<{ content: string }>("SELECT content FROM notes WHERE id = $1 AND status = 'active' FOR UPDATE", [noteId]);
    if (!current.rows[0]) throw new NotFoundError('Note not found');
    if (notePassageTags(current.rows[0].content).some(tag => tag.kind === 'followUp' && tag.id === tagId)) {
      throw new ConflictError('The Follow-up passage still exists. Its linked task was not changed.', 'PASSAGE_STILL_EXISTS');
    }
    const result = await client.query<{ task_id: string | null }>(
      'SELECT task_id FROM note_passage_followups WHERE note_id = $1 AND tag_id = $2 FOR UPDATE',
      [noteId, tagId]);
    const taskId = result.rows[0]?.task_id;
    if (result.rows[0] && taskId !== expectedTaskId) throw new ConflictError('The linked task changed. Review it before continuing.', 'PASSAGE_TASK_CHANGED');
    if (removeTask && taskId) {
      await client.query('DELETE FROM tasks WHERE id = $1', [taskId]);
      await client.query("DELETE FROM content_items WHERE source = 'task' AND source_id = $1", [taskId]);
    }
    await client.query('DELETE FROM note_passage_followups WHERE note_id = $1 AND tag_id = $2',
      [noteId, tagId]);
    await client.query('COMMIT');
    return { removed: result.rowCount !== 0 };
  } catch (error) {
    if (client) await client.query('ROLLBACK');
    throw error;
  } finally { client?.release(); }
}
