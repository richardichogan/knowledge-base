import type { Pool, PoolClient } from 'pg';
import { createTodoTask } from '../integrations/graph/todoSync.js';
import { createGitHubIssue } from '../integrations/github/issuesSync.js';
import { ValidationError, NotFoundError } from '../types/errors.js';
import { rememberRejection } from './taxonomyService.js';
import { rowToTask, type Task } from './taskRecords.js';
import { normaliseTaskStatus } from './taskStatus.js';
import { parseChecklist } from './taskChecklist.js';
import { isLaterDueDate } from './planNudges.js';
import { prepareAutomaticTaskAssistance, type AutomaticTaskAssistance } from '../work/taskAssistanceQueue.js';
import { recordTaskStatusChange } from '../work/taskStatusChange.js';
import { diffTaskForActivity, recordTaskCreated, recordTaskEdit, taxonomyTagNames } from '../work/taskEditActivity.js';

const TAG_PARAM_OFFSET = 2;

export type TaskCreateInput = Partial<{ title: string; body: string; status: string; projectId: string; tags: string[]; priority: string; task_type: Task['task_type']; dueDate: string; startDate: string; endDate: string; pushToTodo: boolean; pushToGithub: boolean; githubRepo: string; taxonomyTagIds: string[]; recurringCadence: string; waitingOn: string }>;

export type TaskUpdateInput = Partial<{ title: string; body: string; status: string; statusChangeNote: string; expectedStatus: string; projectId: string; tags: string[]; priority: string; task_type: Task['task_type']; dueDate: string | null; startDate: string | null; endDate: string | null; linkedTagId: string | null; taxonomyTagIds: string[]; recurringCadence: string | null; waitingOn: string | null; checklist: unknown }>;

const sameIds = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && [...a].sort().join() === [...b].sort().join();

export async function listTasks(
  pool: Pool,
  filters: { status?: string | undefined; projectId?: string | undefined; ownerId: string | null },
): Promise<Task[]> {
  const { status, projectId } = filters;
  const conditions: string[] = ['t.archived = false'];
  const params: unknown[] = [];
  if (status) { params.push(normaliseTaskStatus(status) ?? status); conditions.push(`status = $${params.length}`); }
  if (projectId) { params.push(projectId); conditions.push(`project_id = $${params.length}`); }
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  params.push(filters.ownerId);
  const ownerParam = `$${params.length}`;
  const result = await pool.query<Record<string, unknown>>(
    `SELECT t.id, t.title, t.body, t.status, t.project_id, t.tags, t.priority,
                t.due_date, t.start_date, t.end_date, t.external_url, t.linked_tag_id,
                t.recurring_cadence, t.task_type, t.waiting_on, t.reschedule_count, t.archived, t.checklist, t.created_at, t.updated_at,
                ARRAY_REMOVE(ARRAY_AGG(tt.tag_id), NULL) AS taxonomy_tag_ids,
                o.target_type AS origin_type, o.target_id AS origin_id, o.target_title AS origin_title, o.target_url AS origin_url,
                ast.athena_state
         FROM tasks t
         LEFT JOIN task_tags tt ON tt.task_id = t.id
         LEFT JOIN LATERAL (
           SELECT target_type, target_id, target_title, target_url FROM task_links
           WHERE task_id = t.id ORDER BY created_at ASC LIMIT 1
         ) o ON true
         LEFT JOIN LATERAL (
           SELECT CASE
             WHEN EXISTS (SELECT 1 FROM agent_jobs j JOIN task_assistance pa ON pa.id::text = j.input->>'proposalId'
               WHERE pa.task_id = t.id AND pa.owner_id = ${ownerParam} AND j.subject_type = 'task' AND j.subject_id = t.id
                 AND j.status IN ('queued', 'running')) THEN 'working'
             WHEN latest.approved_at IS NULL THEN 'help-ready'
             WHEN latest.result_note_id IS NOT NULL THEN 'result-ready'
           END AS athena_state
           FROM (SELECT approved_at, result_note_id FROM task_assistance
             WHERE task_id = t.id AND owner_id = ${ownerParam} ORDER BY created_at DESC LIMIT 1) latest
         ) ast ON true
         ${where ? where.replace(/status/g, 't.status').replace(/project_id/g, 't.project_id') : ''}
         GROUP BY t.id, o.target_type, o.target_id, o.target_title, o.target_url, ast.athena_state
         ORDER BY
           CASE t.status WHEN 'inbox' THEN 0 WHEN 'in-progress' THEN 1 WHEN 'blocked' THEN 2 WHEN 'waiting' THEN 3 WHEN 'backlog' THEN 4 WHEN 'completed' THEN 5 END,
           CASE t.priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'normal' THEN 3 WHEN 'low' THEN 4 END,
           t.created_at DESC`,
    params,
  );
  return result.rows.map(rowToTask);
}

/**
 * Creates a task in one transaction, then runs the post-commit pushes (Microsoft To Do, GitHub)
 * and automatic assistance. Timeline sync and auto-tagging remain with the caller.
 */
export async function createTask(
  pool: Pool,
  input: TaskCreateInput,
  ownerId: string | undefined,
): Promise<{ task: Task; assistance: AutomaticTaskAssistance }> {
  let client: PoolClient | undefined;
  try {
    const db = await pool.connect();
    client = db;
    if (!input.title?.trim()) throw new ValidationError('title is required', { title: 'required' });
    if (input.task_type !== undefined && !['standard', 'cert_session', 'cert_review'].includes(input.task_type)) throw new ValidationError('Invalid task type');
    const status = input.status === undefined ? 'backlog' : normaliseTaskStatus(input.status);
    if (status === undefined) throw new ValidationError('Invalid task status', { status: 'invalid' });
    await db.query('BEGIN');
    const result = await db.query<Record<string, unknown>>(
      `INSERT INTO tasks (title, body, status, project_id, tags, priority, due_date, start_date, end_date, recurring_cadence, task_type, waiting_on) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [input.title.trim(), input.body?.trim() ?? '', status, input.projectId ?? 'personal', input.tags ?? [], input.priority ?? 'normal', input.dueDate ?? null, input.startDate ?? null, input.endDate ?? null, input.recurringCadence ?? null, input.task_type ?? 'standard', status === 'waiting' ? input.waitingOn?.trim() || null : null],
    );
    const task = rowToTask(result.rows[0] as Record<string, unknown>);

    // Save taxonomy tags
    const tagIds = input.taxonomyTagIds ?? [];
    if (tagIds.length > 0) {
      const vals = tagIds.map((_, i) => `($1, $${i + TAG_PARAM_OFFSET})`).join(', ');
      await db.query(`INSERT INTO task_tags (task_id, tag_id) VALUES ${vals} ON CONFLICT DO NOTHING`, [task.id, ...tagIds]);
      task.taxonomyTagIds = tagIds;
    }
    await recordTaskCreated(db, task.id, 'richard');
    await db.query('COMMIT');
    client.release();
    client = undefined;
    if (input.pushToTodo === true) {
      try { await createTodoTask({ title: task.title, ...(task.body !== '' && { body: task.body }) }); } catch (e) { console.error('[tasks] MS Todo push failed:', e); }
    }
    if (input.pushToGithub === true && input.githubRepo) {
      try {
        const url = await createGitHubIssue(input.githubRepo, task.title, task.body);
        await pool.query(`UPDATE tasks SET external_url=$1, updated_at=NOW() WHERE id=$2`, [url, task.id]);
        task.externalUrl = url;
      } catch (e) { console.error('[tasks] GitHub issue push failed:', e); }
    }
    const assistance = await prepareAutomaticTaskAssistance(pool, task.id, ownerId, { kind: 'app' });
    return { task, assistance };
  } catch (err) {
    if (client !== undefined) await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error('[tasks] Failed to roll back task creation:', rollbackError);
    });
    throw err;
  } finally {
    client?.release();
  }
}

/**
 * Updates a task under a row lock, spawning the next instance when a recurring task is completed.
 * Automatic assistance runs after commit when the task leaves the Inbox; timeline sync and
 * auto-tagging remain with the caller.
 */
export async function updateTask(
  pool: Pool,
  id: string,
  input: TaskUpdateInput,
  ownerId: string | undefined,
): Promise<{ task: Task; spawnedTasks: Task[]; assistance: AutomaticTaskAssistance | undefined }> {
  let client: PoolClient | undefined;
  try {
    const db = await pool.connect();
    client = db;
    await db.query('BEGIN');
    const previous = await db.query<Record<string, unknown>>(`SELECT *, to_char(due_date, 'YYYY-MM-DD') AS due_text FROM tasks WHERE id = $1 FOR UPDATE`, [id]);
    const previousRow = previous.rows[0];
    if (previousRow === undefined) throw new NotFoundError(`Task ${id} not found`);
    const before = rowToTask(previousRow);
    const previousStatus = before.status;
    const previousDue = (previousRow['due_text'] as string | null) ?? null;
    if (input.task_type !== undefined && !['standard', 'cert_session', 'cert_review'].includes(input.task_type)) throw new ValidationError('Invalid task type');
    const fields: string[] = [];
    const params: unknown[] = [];
    const add = (col: string, val: unknown): void => { params.push(val); fields.push(`${col} = $${params.length}`); };
    if (input.title !== undefined) add('title', input.title.trim());
    if (input.body !== undefined) add('body', input.body);
    if (input.status !== undefined) {
      const status = normaliseTaskStatus(input.status);
      if (status === undefined) throw new ValidationError('Invalid task status', { status: 'invalid' });
      await recordTaskStatusChange(db, String(id), previousStatus, status, input);
      add('status', status);
    }
    if (input.checklist !== undefined) add('checklist', JSON.stringify(parseChecklist(input.checklist)));
    if ('waitingOn' in input) add('waiting_on', input.waitingOn?.trim() || null);
    if (input.projectId !== undefined) add('project_id', input.projectId);
    if (input.tags !== undefined) add('tags', input.tags);
    if (input.priority !== undefined) add('priority', input.priority);
    if (input.task_type !== undefined) add('task_type', input.task_type);
    if ('dueDate' in input) {
      add('due_date', input.dueDate ?? null);
      // A due date pushed later is a slip; Athena uses the count to spot tasks the user keeps putting off.
      if (isLaterDueDate(previousDue, input.dueDate ?? null)) fields.push('reschedule_count = reschedule_count + 1');
    }
    if ('startDate' in input) add('start_date', input.startDate ?? null);
    if ('endDate' in input) add('end_date', input.endDate ?? null);
    if ('linkedTagId' in input) add('linked_tag_id', input.linkedTagId ?? null);
    if ('recurringCadence' in input) add('recurring_cadence', input.recurringCadence ?? null);

    // Sync taxonomy tags if provided
    const syncTags = input.taxonomyTagIds !== undefined;
    if (fields.length === 0 && !syncTags) throw new ValidationError('no fields to update', {});

    let task: Task;
    if (fields.length > 0) {
      fields.push(`updated_at = NOW()`);
      params.push(id);
      const result = await db.query<Record<string, unknown>>(`UPDATE tasks SET ${fields.join(', ')} WHERE id = $${params.length} RETURNING *`, params);
      if (result.rows.length === 0) throw new NotFoundError(`Task ${id} not found`);
      task = rowToTask(result.rows[0] as Record<string, unknown>);
    } else {
      const result = await db.query<Record<string, unknown>>(`SELECT * FROM tasks WHERE id = $1`, [id]);
      if (result.rows.length === 0) throw new NotFoundError(`Task ${id} not found`);
      task = rowToTask(result.rows[0] as Record<string, unknown>);
    }

    const existingTags = await db.query<{ tag_id: string }>('SELECT tag_id::text FROM task_tags WHERE task_id = $1', [id]);
    task.taxonomyTagIds = existingTags.rows.map((row) => row.tag_id);
    if (syncTags) {
      const tagIds = input.taxonomyTagIds ?? [];
      // An auto tag the user takes off is remembered, so it isn't put back.
      const autoBefore = await db.query<{ tag_id: string }>(`SELECT tag_id::text FROM task_tags WHERE task_id = $1 AND source = 'auto'`, [id]);
      const removedAuto = autoBefore.rows.map((r) => r.tag_id).filter((t) => !tagIds.includes(t));
      if (removedAuto.length > 0) await rememberRejection(db, 'task', String(id), removedAuto);
      await db.query('DELETE FROM task_tags WHERE task_id = $1', [id]);
      if (tagIds.length > 0) {
        const vals = tagIds.map((_, i) => `($1, $${i + TAG_PARAM_OFFSET})`).join(', ');
        await db.query(`INSERT INTO task_tags (task_id, tag_id) VALUES ${vals}`, [id, ...tagIds]);
      }
      task.taxonomyTagIds = tagIds;
    }
    const tagNames = syncTags && !sameIds(existingTags.rows.map((row) => row.tag_id), task.taxonomyTagIds)
      ? { before: await taxonomyTagNames(db, existingTags.rows.map((row) => row.tag_id)), after: await taxonomyTagNames(db, task.taxonomyTagIds) }
      : undefined;
    await recordTaskEdit(db, String(id), 'richard', await diffTaskForActivity(db, before, task, tagNames));
    const spawnedTasks: Task[] = [];

    // Auto-spawn next instance when a recurring task is completed
    if (input.status === 'completed' && previousStatus !== 'completed' && task.recurringCadence != null) {
      const cadence = task.recurringCadence;
      const DATE_LEN = 'YYYY-MM-DD'.length;
      const todayStr = new Date().toISOString().substring(0, DATE_LEN);
      const baseStr: string = task.startDate ?? task.dueDate ?? todayStr;
      const base = new Date(baseStr);
      const next = new Date(base);
      const WEEK_DAYS = 7;
      const FORTNIGHT_DAYS = 14;
      if (cadence === 'daily')            { next.setUTCDate(base.getUTCDate() + 1); }
      else if (cadence === 'weekly')      { next.setUTCDate(base.getUTCDate() + WEEK_DAYS); }
      else if (cadence === 'fortnightly') { next.setUTCDate(base.getUTCDate() + FORTNIGHT_DAYS); }
      else                               { next.setUTCMonth(base.getUTCMonth() + 1); }
      const nextStart = next.toISOString().substring(0, DATE_LEN);
      const nextDue = task.dueDate === null ? null : new Date(
        new Date(task.dueDate).getTime() + next.getTime() - base.getTime(),
      ).toISOString().substring(0, DATE_LEN);
      // Don't spawn if next start would be after the recurrence end date
      const shouldSpawn = task.endDate == null || nextStart <= task.endDate;
      if (shouldSpawn) {
        const spawnResult = await db.query<Record<string, unknown>>(
          `INSERT INTO tasks (title, body, status, project_id, tags, priority, start_date, end_date, recurring_cadence, task_type, recurring_parent_id, due_date)
             VALUES ($1,$2,'backlog',$3,$4,$5,$6,$7,$8,$9,$10,$11)
             ON CONFLICT (recurring_parent_id) WHERE recurring_parent_id IS NOT NULL DO NOTHING RETURNING *`,
          [task.title, task.body, task.projectId, task.tags, task.priority, nextStart, task.endDate, cadence, task.task_type, id, nextDue],
        );
        const spawnedRow = spawnResult.rows[0];
        if (spawnedRow !== undefined) {
          const spawned = rowToTask(spawnedRow);
          if (task.taxonomyTagIds.length > 0) {
            const tagOffset = 2;
            const vals = task.taxonomyTagIds.map((_, i) => `($1, $${i + tagOffset})`).join(', ');
            await db.query(`INSERT INTO task_tags (task_id, tag_id) VALUES ${vals}`, [spawned.id, ...task.taxonomyTagIds]);
            spawned.taxonomyTagIds = task.taxonomyTagIds;
          }
          spawnedTasks.push(spawned);
        }
      }
    }

    await db.query('COMMIT');
    client.release();
    client = undefined;
    const assistance = previousStatus === 'inbox' && task.status !== 'inbox'
      ? await prepareAutomaticTaskAssistance(pool, task.id, ownerId, { kind: 'app' }) : undefined;
    return { task, spawnedTasks, assistance };
  } catch (err) {
    if (client !== undefined) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('[tasks] Failed to roll back task update:', rollbackError);
      });
    }
    throw err;
  } finally {
    client?.release();
  }
}

export async function archiveTask(pool: Pool, id: string): Promise<Task> {
  const result = await pool.query<Record<string, unknown>>(
    `UPDATE tasks SET archived = true, updated_at = NOW() WHERE id = $1 RETURNING *`,
    [id],
  );
  if (result.rows.length === 0) throw new NotFoundError(`Task ${id} not found`);
  return rowToTask(result.rows[0] as Record<string, unknown>);
}

export async function deleteTask(pool: Pool, id: string): Promise<void> {
  const result = await pool.query(`DELETE FROM tasks WHERE id = $1`, [id]);
  if (result.rowCount === 0) throw new NotFoundError(`Task ${id} not found`);
}

export async function readTask(pool: Pool, id: string): Promise<Task> {
  const row = (await pool.query<Record<string, unknown>>(`SELECT t.*,
      ARRAY(SELECT tt.tag_id::text FROM task_tags tt WHERE tt.task_id=t.id ORDER BY tt.tag_id) AS taxonomy_tag_ids
      FROM tasks t WHERE t.id=$1 AND NOT archived`, [id])).rows[0];
  if (!row) throw new NotFoundError('Task');
  return rowToTask(row);
}
