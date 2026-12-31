import type { Pool } from 'pg';
import { env } from '../config/env.js';
import { upsertBySourceId } from '../db/queries.js';
import { kickIndexingWork } from './knowledge/indexingWorkRunner.js';
import { readChecklist, type ChecklistItem } from './taskChecklist.js';
import { normaliseTaskStatus, type TaskStatus } from './taskStatus.js';

const TASK_SUMMARY_CHARS = 500;

export interface Task {
  id: string;
  title: string;
  body: string;
  status: TaskStatus;
  /** Who/what a Waiting task is waiting on. */
  waitingOn: string | null;
  projectId: string;
  tags: string[];
  priority: 'low' | 'normal' | 'high' | 'urgent';
  task_type: 'standard' | 'cert_session' | 'cert_review';
  dueDate: string | null;
  startDate: string | null;
  endDate: string | null;
  externalUrl: string | null;
  linkedTagId: string | null;
  taxonomyTagIds: string[];
  recurringCadence: 'daily' | 'weekly' | 'fortnightly' | 'monthly' | null;
  checklist: ChecklistItem[];
  /** How many times the due date has been pushed later. */
  rescheduleCount: number;
  archived: boolean;
  /** First linked item (chat/note) — where the task came from. Only set by the list endpoint. */
  origin: { type: string; id: string; title: string; url: string } | null;
  /** Latest Athena assistance state. Only set by the list endpoint. */
  athenaState?: 'help-ready' | 'working' | 'result-ready' | null;
  createdAt: string;
  updatedAt: string;
}

export function rowToTask(row: Record<string, unknown>): Task {
  const DATE_PART_WIDTH = 2;
  const toDate = (val: unknown): string | null =>
    val instanceof Date
      ? `${val.getFullYear()}-${String(val.getMonth() + 1).padStart(DATE_PART_WIDTH, '0')}-${String(val.getDate()).padStart(DATE_PART_WIDTH, '0')}`
      : typeof val === 'string' ? val.slice(0, 'YYYY-MM-DD'.length) : null;
  return {
    id: row['id'] as string,
    title: row['title'] as string,
    body: row['body'] as string,
    status: normaliseTaskStatus(row['status']) ?? 'backlog',
    waitingOn: (row['waiting_on'] as string | null | undefined) ?? null,
    projectId: row['project_id'] as string,
    tags: row['tags'] as string[],
    priority: row['priority'] as Task['priority'],
    task_type: (row['task_type'] as Task['task_type'] | undefined) ?? 'standard',
    dueDate: toDate(row['due_date']),
    startDate: toDate(row['start_date']),
    endDate: toDate(row['end_date']),
    externalUrl: row['external_url'] as string | null,
    linkedTagId: row['linked_tag_id'] as string | null ?? null,
    taxonomyTagIds: ((row['taxonomy_tag_ids'] as string[] | null) ?? []).filter(Boolean),
    recurringCadence: (row['recurring_cadence'] as Task['recurringCadence']) ?? null,
    checklist: readChecklist(row['checklist']),
    rescheduleCount: Number(row['reschedule_count'] ?? 0),
    archived: Boolean(row['archived']),
    origin: typeof row['origin_type'] === 'string'
      ? { type: row['origin_type'], id: String(row['origin_id'] ?? ''), title: String(row['origin_title'] ?? ''), url: String(row['origin_url'] ?? '') }
      : null,
    ...('athena_state' in row && { athenaState: (row['athena_state'] as Task['athenaState']) ?? null }),
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
  };
}

const taskSearchUrl = (taskId: string): string => `${env.FRONTEND_BASE_URL}/plan?taskId=${taskId}`;

/** Archived suggestions that were never completed stay out of search. */
const isSearchable = (task: Task): boolean => !task.archived || task.status === 'completed';
const SEARCHABLE_SQL = `(NOT t.archived OR t.status = 'completed')`;

/** Tasks carry their own tags (queueAutoTag), so this skips the content tagging in upsertContentItem. */
async function writeTaskSearchRow(db: Pool, task: Task): Promise<void> {
  await upsertBySourceId(db, {
    source: 'task',
    sourceId: task.id,
    title: task.title,
    summary: task.body ? task.body.slice(0, TASK_SUMMARY_CHARS) : `Status: ${task.status}`,
    body: [task.title, task.body].filter(Boolean).join('\n\n'),
    // rowToTask stringifies dates in a format PostgreSQL rejects.
    publishedAt: new Date(task.updatedAt).toISOString(),
    url: taskSearchUrl(task.id),
    projectContext: task.projectId || 'personal',
    metadata: { taskId: task.id, status: task.status, priority: task.priority, dueDate: task.dueDate },
    tags: task.tags,
  });
}

export async function removeTaskFromSearch(db: Pool, taskId: string): Promise<void> {
  try {
    await db.query("DELETE FROM content_items WHERE source = 'task' AND source_id = $1", [taskId]);
    kickIndexingWork(db);
  } catch (err) {
    console.error('[tasks] Failed to remove task from search:', err instanceof Error ? err.message : err);
  }
}

/**
 * Mirrors a task into content_items so search_knowledge_base can find it;
 * database triggers queue the semantic index. Failures are repaired by
 * reconcileTaskSearch.
 */
export async function syncTaskToTimeline(db: Pool, task: Task): Promise<void> {
  if (!isSearchable(task)) return removeTaskFromSearch(db, task.id);
  try {
    await writeTaskSearchRow(db, task);
    kickIndexingWork(db);
  } catch (err) {
    console.error('[tasks] Failed to sync task to content_items:', err instanceof Error ? err.message : err);
  }
}

/**
 * Brings the search copies in line with the tasks table. Tasks are written from
 * many places (chat, goals, insights, meetings), so this covers any that do not
 * sync themselves, as well as failed syncs and deletions.
 */
export async function reconcileTaskSearch(db: Pool): Promise<{ written: number; removed: number; failed: number }> {
  const stale = await db.query<Record<string, unknown>>(
    `SELECT t.* FROM tasks t
       LEFT JOIN content_items c ON c.source = 'task' AND c.source_id = t.id::text
      WHERE ${SEARCHABLE_SQL}
        AND (c.id IS NULL
          OR date_trunc('second', c.published_at) <> date_trunc('second', t.updated_at)
          OR c.body IS DISTINCT FROM concat_ws(E'\\n\\n', NULLIF(t.title, ''), NULLIF(t.body, ''))
          OR c.metadata->>'status' IS DISTINCT FROM t.status
          OR c.url IS DISTINCT FROM $1 || t.id::text)
      ORDER BY t.updated_at DESC`,
    [taskSearchUrl('')],
  );
  let written = 0;
  let failed = 0;
  for (const row of stale.rows) {
    try {
      await writeTaskSearchRow(db, rowToTask(row));
      written++;
    } catch (err) {
      failed++;
      console.error(`[tasks] Failed to add task ${String(row['id'])} to search:`, err instanceof Error ? err.message : err);
    }
  }
  const gone = await db.query(
    `DELETE FROM content_items c WHERE c.source = 'task'
        AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id::text = c.source_id AND ${SEARCHABLE_SQL})
      RETURNING c.id`,
  );
  const removed = gone.rows.length;
  if (written + removed + failed > 0) {
    console.warn(`[tasks] Search reconciled: ${written} written, ${removed} removed, ${failed} failed`);
    kickIndexingWork(db);
  }
  return { written, removed, failed };
}
