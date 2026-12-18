/**
 * ai/chatTaskTools.ts — Athena's Plan task operations: list, create and update tasks, with their tags and chat links.
 */
import type { Pool } from 'pg';
import { AI_TOOL_SEARCH_DEFAULT_LIMIT, AI_TOOL_SEARCH_MAX_LIMIT } from '../config/constants.js';
import { env } from '../config/env.js';
import { queueAutoTag } from '../services/autoTagging.js';
import { parseChecklist } from '../services/taskChecklist.js';
import { rowToTask, type Task } from '../services/taskRecords.js';
import { normaliseTaskStatus } from '../services/taskStatus.js';
import { NotFoundError, ValidationError } from '../types/errors.js';
import { prepareAutomaticTaskAssistance } from '../work/taskAssistanceQueue.js';
import { diffTaskForActivity, recordTaskCreated, recordTaskEdit } from '../work/taskEditActivity.js';
import { STATUS_NOTE_LIMIT, type TaskStatusProposal } from '../work/taskStatusChange.js';
import { MIN_TERM_CHARS } from './chatKnowledgeTools.js';
import { getOutput } from './chatOutputs.js';
import { TASK_PRIORITIES } from './chatToolDefinitions.js';

const CONFIDENT_MATCH_SCORE = 0.5;
const CONFIDENT_MATCH_MARGIN = 0.25;
const PLAUSIBLE_MATCH_SCORE = 0.34;
const MAX_AMBIGUOUS_CANDIDATES = 5;
const MAX_TASK_TAGS = 10;

// ── list_tasks ────────────────────────────────────────────────────────────────

export async function listTasks(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  const conditions: string[] = ['archived = false'];
  const params: unknown[] = [];

  const includeCompleted = args['includeCompleted'] === true;
  const overdueOnly = args['overdueOnly'] === true;

  const statusFilter = normaliseTaskStatus(args['status']);
  if (statusFilter !== undefined) {
    params.push(statusFilter);
    conditions.push(`status = $${params.length}`);
  } else if (!includeCompleted) {
    conditions.push(`status != 'completed'`);
  }

  if (typeof args['projectId'] === 'string' && args['projectId'].trim() !== '') {
    params.push(args['projectId'].trim());
    conditions.push(`project_id = $${params.length}`);
  }

  if (typeof args['tag'] === 'string' && args['tag'].trim() !== '') {
    params.push(args['tag'].trim());
    conditions.push(`id IN (SELECT tt.task_id FROM task_tags tt JOIN tags g ON g.id = tt.tag_id
                            WHERE g.slug = lower(regexp_replace($${params.length}, '\\s+', '-', 'g')) OR lower(g.name) = lower($${params.length}))`);
  }

  if (overdueOnly) {
    conditions.push(`due_date IS NOT NULL AND due_date < CURRENT_DATE`);
  } else if (typeof args['dueOnOrBefore'] === 'string' && args['dueOnOrBefore'].trim() !== '') {
    params.push(args['dueOnOrBefore'].trim());
    conditions.push(`due_date IS NOT NULL AND due_date <= $${params.length}`);
  }

  const rawLimit = Number(args['limit']);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(Math.trunc(rawLimit), AI_TOOL_SEARCH_MAX_LIMIT)
    : AI_TOOL_SEARCH_DEFAULT_LIMIT;
  params.push(limit);

  const result = await db.query<Record<string, unknown>>(
    `SELECT * FROM tasks WHERE ${conditions.join(' AND ')} ORDER BY due_date ASC NULLS LAST, created_at DESC LIMIT $${params.length}`,
    params,
  );

  const tasks = result.rows.map(rowToTask);
  const tagNames = await taskTagNames(db, tasks.map((t) => t.id));
  const includeBody = args['includeBody'] === true;
  return {
    resultCount: tasks.length,
    tasks: tasks.map((t) => ({
      ...summariseTask(t),
      tags: tagNames.get(t.id) ?? [],
      ...(includeBody && { body: t.body.length > TASK_BODY_CHARS ? `${t.body.slice(0, TASK_BODY_CHARS)}…` : t.body }),
    })),
  };
}

// ── create_task / update_task ────────────────────────────────────────────────

export function summariseTask(task: Task): Record<string, unknown> {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    ...(task.waitingOn !== null && { waitingOn: task.waitingOn }),
    priority: task.priority,
    projectId: task.projectId,
    dueDate: task.dueDate,
    ...(task.checklist.length > 0 && { checklist: task.checklist }),
    // Deep link back into the Plan board — lets chat replies point at the
    // actual task in the app instead of just naming it in plain text.
    url: `${env.FRONTEND_BASE_URL}/plan?taskId=${task.id}`,
  };
}

export async function createTask(
  db: Pool,
  args: Record<string, unknown>,
  sessionId: string | undefined,
  userId: string | undefined,
): Promise<unknown> {
  const title = typeof args['title'] === 'string' ? args['title'].trim() : '';
  if (title === '') return { error: 'title is required' };

  // Athena's tasks go to the Inbox for review unless the user asked for a specific working state.
  const requestedStatus = normaliseTaskStatus(args['status']);
  const status = requestedStatus === undefined || requestedStatus === 'backlog' ? 'inbox' : requestedStatus;
  const waitingOn = status === 'waiting' && typeof args['waitingOn'] === 'string' && args['waitingOn'].trim() !== '' ? args['waitingOn'].trim() : null;
  const priority = TASK_PRIORITIES.includes(args['priority'] as typeof TASK_PRIORITIES[number]) ? args['priority'] as string : 'normal';
  const projectId = typeof args['projectId'] === 'string' && args['projectId'].trim() !== '' ? args['projectId'].trim() : 'personal';
  const body = typeof args['body'] === 'string' ? args['body'] : '';
  const dueDate = typeof args['dueDate'] === 'string' && args['dueDate'].trim() !== '' ? args['dueDate'].trim() : null;

  // First guard: if an active task with the same title already exists in the
  // same project, reuse it instead of creating a second open copy.
  const openDupe = await db.query<Record<string, unknown>>(
    `SELECT * FROM tasks
     WHERE archived = false
       AND status <> 'completed'
       AND project_id = $1
       AND lower(title) = lower($2)
     ORDER BY updated_at DESC
     LIMIT 1`,
    [projectId, title],
  );
  const openDupeRow = openDupe.rows[0];
  if (openDupeRow !== undefined) {
    return { success: true, task: summariseTask(rowToTask(openDupeRow)), duplicate: true };
  }

  // Second guard: catches immediate accidental replays (e.g. duplicate tool
  // call in the same chat turn) even when the first row was completed quickly.
  const recentDupe = await db.query<Record<string, unknown>>(
    `SELECT * FROM tasks
     WHERE archived = false
       AND project_id = $1
       AND lower(title) = lower($2)
       AND created_at > now() - interval '5 minutes'
     ORDER BY created_at DESC
     LIMIT 1`,
    [projectId, title],
  );
  const recentDupeRow = recentDupe.rows[0];
  if (recentDupeRow !== undefined) {
    return { success: true, task: summariseTask(rowToTask(recentDupeRow)), duplicate: true };
  }

  // Third guard: the same action already exists in any state (done, archived,
  // other project) — report it rather than adding it to the Plan again.
  const anyDupe = await db.query<Record<string, unknown>>(
    `SELECT * FROM tasks WHERE lower(title) = lower($1) ORDER BY updated_at DESC LIMIT 1`,
    [title],
  );
  const anyDupeRow = anyDupe.rows[0];
  if (anyDupeRow !== undefined) {
    return {
      success: true,
      task: summariseTask(rowToTask(anyDupeRow)),
      duplicate: true,
      note: `Not added — this task already exists (status: ${String(anyDupeRow['status'])}${anyDupeRow['archived'] === true ? ', archived' : ''}). Tell the user rather than creating another.`,
    };
  }

  const result = await db.query<Record<string, unknown>>(
    `INSERT INTO tasks (title, body, status, project_id, tags, priority, due_date, waiting_on)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [title, body, status, projectId, [], priority, dueDate, waitingOn],
  );
  const row = result.rows[0];
  if (row === undefined) return { error: 'Insert returned no rows' };

  const task = rowToTask(row);
  await recordTaskCreated(db, task.id, 'athena');
  queueAutoTag(db, 'task', task.id);
  const tags = Array.isArray(args['tags']) ? await setTaskTags(db, task.id, args['tags']) : [];
  const linkedChat = args['linkThisChat'] === true && sessionId !== undefined ? await linkChat(db, task.id, sessionId) : false;
  const assistance = await prepareAutomaticTaskAssistance(db, task.id, userId, sessionId
    ? { kind: 'chat', conversationId: sessionId } : { kind: 'app' });
  return {
    success: true, task: { ...summariseTask(task), tags },
    assistance,
    ...(linkedChat && { linkedChat: true }),
  };
}

// Common English filler words to strip when tokenizing a matchTitle for fuzzy
// keyword matching — keeps the signal on the words that actually identify
// the task (names, subjects) rather than connective words every title has.
const TITLE_STOPWORDS = new Set([
  'a', 'an', 'the', 'to', 'for', 'and', 'or', 'of', 'with', 'on', 'in', 'at', 'is', 'are',
  'we', 'i', 've', 'have', 'has', 'got', 'please', 'set', 'up', 'set up', 'that', 'this',
  'task', 'organise', 'organize', 'arrange', 'schedule', 'about', 'our', 'the', 'move', 'mark',
]);

function tokenizeTitle(text: string): string[] {
  return Array.from(new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9']+/)
      .map((w) => w.replace(/^'|'s$|'$/g, ''))
      .filter((w) => w.length >= MIN_TERM_CHARS && !TITLE_STOPWORDS.has(w)),
  ));
}

async function resolveTask(
  db: Pool,
  taskId: unknown,
  matchTitle: unknown,
): Promise<
  | { id: string; title: string }
  | { ambiguous: Array<{ id: string; title: string }> }
  | { suggested: { id: string; title: string } }
  | { notFound: true }
  | { error: string }
> {
  if (typeof taskId === 'string' && taskId.trim() !== '') {
    const r = await db.query<{ id: string; title: string }>(
      `SELECT id, title FROM tasks WHERE id = $1 AND archived = false`,
      [taskId.trim()],
    );
    const row = r.rows[0];
    return row !== undefined ? row : { notFound: true };
  }
  if (typeof matchTitle === 'string' && matchTitle.trim() !== '') {
    const trimmed = matchTitle.trim();
    const r = await db.query<{ id: string; title: string }>(
      `SELECT id, title FROM tasks WHERE archived = false AND title ILIKE $1 ORDER BY created_at DESC LIMIT 5`,
      [`%${trimmed}%`],
    );
    if (r.rows.length === 1) return r.rows[0] as { id: string; title: string };
    if (r.rows.length > 1) return { ambiguous: r.rows };

    // No literal substring match — fall back to fuzzy keyword-overlap matching
    // so a paraphrase like "organise a meeting with Kyle Thompson" can still
    // find "Speak to Kyle's EA and set up meeting on Project Imagine...".
    const keywords = tokenizeTitle(trimmed);
    if (keywords.length === 0) return { notFound: true };

    const orConditions = keywords.map((_, i) => `title ILIKE $${i + 1}`).join(' OR ');
    const params = keywords.map((kw) => `%${kw}%`);
    const fuzzy = await db.query<{ id: string; title: string }>(
      `SELECT id, title FROM tasks WHERE archived = false AND (${orConditions}) ORDER BY created_at DESC LIMIT 20`,
      params,
    );
    if (fuzzy.rows.length === 0) return { notFound: true };

    const scored = fuzzy.rows
      .map((row) => {
        const titleLower = row.title.toLowerCase();
        const matched = keywords.filter((kw) => titleLower.includes(kw)).length;
        return { row, score: matched / keywords.length };
      })
      .sort((a, b) => b.score - a.score);

    const best = scored[0];
    if (best === undefined) return { notFound: true };

    // All keywords present — confident enough to resolve outright.
    if (best.score === 1) return best.row;

    const runnerUp = scored[1];
    // Best candidate matched most keywords and clearly beats the next one —
    // still surface it for confirmation rather than silently updating the
    // wrong task, but as a single suggestion rather than a raw "not found".
    if (best.score >= CONFIDENT_MATCH_SCORE && (runnerUp === undefined || best.score - runnerUp.score >= CONFIDENT_MATCH_MARGIN)) {
      return { suggested: best.row };
    }

    // Multiple plausible candidates within the same ballpark — let the user pick.
    const topCandidates = scored.filter((s) => s.score >= PLAUSIBLE_MATCH_SCORE).slice(0, MAX_AMBIGUOUS_CANDIDATES).map((s) => s.row);
    if (topCandidates.length > 0) return { ambiguous: topCandidates };

    return { notFound: true };
  }
  return { error: 'Provide either taskId or matchTitle' };
}

export async function updateTask(db: Pool, args: Record<string, unknown>, sessionId: string | undefined, userId: string | undefined,
  statusChanges?: TaskStatusProposal[]): Promise<unknown> {
  const resolved = await resolveTask(db, args['taskId'], args['matchTitle']);
  if ('error' in resolved) return resolved;
  if ('notFound' in resolved) {
    return {
      error: 'No matching task found — this may be worded very differently from any task title. ' +
        'Ask the user for more detail (a keyword, workstream, or the exact title) rather than giving up silently.',
    };
  }
  if ('ambiguous' in resolved) {
    return {
      ambiguous: true,
      message: 'Multiple tasks matched — ask the user which one they mean, or re-call with the exact taskId.',
      candidates: resolved.ambiguous,
    };
  }
  if ('suggested' in resolved) {
    return {
      needsConfirmation: true,
      message:
        `Found a likely match — "${resolved.suggested.title}" — but the wording didn't match closely enough ` +
        'to update it automatically. Ask the user to confirm this is the right task before re-calling with ' +
        'its exact taskId.',
      candidate: resolved.suggested,
    };
  }
  const proposedStatus = normaliseTaskStatus(args['status']);
  if (proposedStatus !== undefined) {
    const current = (await db.query<{ status: string }>('SELECT status FROM tasks WHERE id=$1 AND NOT archived', [resolved.id])).rows[0];
    if (!current) throw new NotFoundError('Task');
    if (current.status !== proposedStatus) {
      if (!statusChanges) throw new ValidationError('Task status changes require the user-reviewed note popup. No fields were changed.');
      const reason = typeof args['statusChangeNote'] === 'string' ? args['statusChangeNote'].trim() : '';
      if (!reason || reason.length > STATUS_NOTE_LIMIT) throw new ValidationError(`Provide a proposed status-change note of up to ${STATUS_NOTE_LIMIT} characters for user review. No fields were changed.`);
      const existing = statusChanges.find(change => change.taskId === resolved.id);
      if (existing && existing.to !== proposedStatus) throw new ValidationError('Two different status changes were proposed for this task. Ask the user which move they want.');
      if (existing) return { proposed: true, taskId: resolved.id, statusChanged: false, instructions: 'This move is already awaiting the user-reviewed popup. No task fields were changed.' };
      statusChanges.push({ taskId: resolved.id, title: resolved.title, from: current.status, to: proposedStatus, note: reason,
        ...(typeof args['waitingOn'] === 'string' ? { waitingOn: args['waitingOn'] } : {}) });
      return { proposed: true, taskId: resolved.id, statusChanged: false,
        instructions: 'The mandatory status-note popup will show this reason for user review and Submit. No task fields were changed. Do not claim completion or retry to bypass review; other requested field edits need a separate call without a status change.' };
    }
  }
  const fields: string[] = [];
  const params: unknown[] = [];
  const add = (col: string, val: unknown): void => { params.push(val); fields.push(`${col} = $${params.length}`); };

  if (typeof args['title'] === 'string' && args['title'].trim() !== '') add('title', args['title'].trim());
  if (typeof args['body'] === 'string') add('body', args['body']);
  // Status is never written by a chat tool, even when a no-op request races another editor.
  if (typeof args['waitingOn'] === 'string') add('waiting_on', args['waitingOn'].trim() || null);
  if (args['checklist'] !== undefined) add('checklist', JSON.stringify(parseChecklist(args['checklist'])));
  if (TASK_PRIORITIES.includes(args['priority'] as typeof TASK_PRIORITIES[number])) add('priority', args['priority']);
  if ('dueDate' in args) add('due_date', args['dueDate'] === null ? null : (typeof args['dueDate'] === 'string' ? args['dueDate'] : null));

  // Description changes that build on what's there: an appended note, or a spec from Outputs.
  const appendBody = typeof args['appendBody'] === 'string' ? args['appendBody'].trim() : '';
  const specOutputId = typeof args['specFromOutputId'] === 'string' ? args['specFromOutputId'].trim() : '';
  let specTitle: string | null = null;
  if (appendBody !== '' || specOutputId !== '') {
    let body = typeof args['body'] === 'string'
      ? args['body']
      : ((await db.query<{ body: string | null }>(`SELECT body FROM tasks WHERE id = $1`, [resolved.id])).rows[0]?.body ?? '');
    if (specOutputId !== '') {
      const output = /^[0-9a-f-]{36}$/i.test(specOutputId) ? await getOutput(db, specOutputId) : null;
      if (output === null || output.sessionId !== sessionId) return { error: 'No Output with that id in this chat — check the Outputs list and use its id.' };
      const latest = output.versions[output.versions.length - 1];
      if (latest === undefined) return { error: 'That Output has no content yet.' };
      specTitle = `${output.title} (v${latest.version.toString()})`;
      body = withSpecSection(body, output.title, latest.version, latest.content);
    }
    if (appendBody !== '') {
      // Notes go above the Spec section, so replacing the spec later keeps them.
      const spec = /^## Spec\b/m.exec(body);
      const head = (spec === null ? body : body.slice(0, spec.index)).trimEnd();
      const tail = spec === null ? '' : `\n\n${body.slice(spec.index)}`;
      body = `${head === '' ? appendBody : `${head}\n\n${appendBody}`}${tail}`;
    }
    if (typeof args['body'] === 'string') params[fields.findIndex((f) => f.startsWith('body ='))] = body;
    else add('body', body);
  }

  const wantsTags = Array.isArray(args['tags']);
  const wantsLink = args['linkThisChat'] === true && sessionId !== undefined;
  if (fields.length === 0 && !wantsTags && !wantsLink) return { error: 'No fields to update were provided.' };

  fields.push('updated_at = NOW()');
  params.push(resolved.id);
  const result = await db.query<Record<string, unknown>>(
    `WITH previous AS MATERIALIZED (SELECT * FROM tasks WHERE id=$${params.length} AND NOT archived FOR UPDATE)
     UPDATE tasks t SET ${fields.join(', ')} FROM previous p WHERE t.id=p.id RETURNING t.*,p.status AS previous_status,to_jsonb(p) AS previous_row`,
    params,
  );
  const row = result.rows[0];
  if (row === undefined) return { error: 'Update returned no rows' };

  const task = rowToTask(row);
  const tagsBefore = wantsTags ? (await taskTagNames(db, [task.id])).get(task.id) ?? [] : [];
  const tags = wantsTags ? await setTaskTags(db, task.id, args['tags'] as unknown[]) : (await taskTagNames(db, [task.id])).get(task.id) ?? [];
  await recordTaskEdit(db, task.id, 'athena', await diffTaskForActivity(db, rowToTask(row['previous_row'] as Record<string, unknown>), task,
    wantsTags ? { before: tagsBefore, after: tags } : undefined));
  const linkedChat = wantsLink ? await linkChat(db, task.id, sessionId) : false;
  const assistance = row['previous_status'] === 'inbox' && task.status !== 'inbox'
    ? await prepareAutomaticTaskAssistance(db, task.id, userId, sessionId
      ? { kind: 'chat', conversationId: sessionId } : { kind: 'app' }) : undefined;
  return {
    success: true,
    task: { ...summariseTask(task), tags },
    ...(assistance ? { assistance } : {}),
    ...(specTitle !== null && { specAdded: specTitle }),
    ...(linkedChat && { linkedChat: true }),
  };
}

// ── Plan task helpers: tags, chat links, spec section ──────────────────────────

const TASK_BODY_CHARS = 1_500;

async function taskTagNames(db: Pool, taskIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (taskIds.length === 0) return map;
  const { rows } = await db.query<{ task_id: string; name: string }>(
    `SELECT tt.task_id::text, g.name FROM task_tags tt JOIN tags g ON g.id = tt.tag_id WHERE tt.task_id::text = ANY($1) ORDER BY g.name`,
    [taskIds],
  );
  for (const r of rows) map.set(r.task_id, [...(map.get(r.task_id) ?? []), r.name]);
  return map;
}

/** Sets a task's Plan tags by name (existing tags matched by name or slug; missing ones created as top-level filing tags). */
async function setTaskTags(db: Pool, taskId: string, raw: unknown[]): Promise<string[]> {
  const names = [...new Set(raw.filter((t): t is string => typeof t === 'string').map((t) => t.trim()).filter(Boolean))].slice(0, MAX_TASK_TAGS);
  const ids: string[] = [];
  const out: string[] = [];
  for (const name of names) {
    const slug = name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
    if (slug === '') continue;
    const found = await db.query<{ id: string; name: string }>(
      `SELECT id::text, name FROM tags WHERE slug = $1 OR lower(name) = lower($2) ORDER BY (slug = $1) DESC LIMIT 1`,
      [slug, name],
    );
    const tag = found.rows[0] ?? (await db.query<{ id: string; name: string }>(
      `INSERT INTO tags (name, slug, role) VALUES ($1, $2, 'filing')
       ON CONFLICT (slug) DO UPDATE SET slug = EXCLUDED.slug RETURNING id::text, name`,
      [name, slug],
    )).rows[0];
    if (tag === undefined) continue;
    ids.push(tag.id);
    out.push(tag.name);
  }
  await db.query(`DELETE FROM task_tags WHERE task_id = $1`, [taskId]);
  if (ids.length > 0) {
    await db.query(`INSERT INTO task_tags (task_id, tag_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`, [taskId, ids]);
  }
  return out;
}

/** Links this chat to a task (shown under Linked items in Plan; opens the chat). */
async function linkChat(db: Pool, taskId: string, sessionId: string): Promise<boolean> {
  const { rows } = await db.query<{ title: string | null }>(`SELECT title FROM ai_chat_sessions WHERE id = $1`, [sessionId]);
  const title = rows[0]?.title ?? 'Athena chat';
  await db.query(
    `INSERT INTO task_links (task_id, target_type, target_id, target_title, target_url)
     VALUES ($1, 'chat', $2, $3, $4)
     ON CONFLICT (task_id, target_type, target_id) DO UPDATE SET target_title = EXCLUDED.target_title`,
    [taskId, sessionId, title, `/chat?session=${encodeURIComponent(sessionId)}`],
  );
  return true;
}

/** Puts a spec under a '## Spec' heading at the end of the description, replacing an earlier one. */
function withSpecSection(body: string, title: string, version: number, content: string): string {
  const marker = /^## Spec\b.*$/m;
  const match = marker.exec(body);
  const before = (match === null ? body : body.slice(0, match.index)).trimEnd();
  const section = `## Spec — ${title} (v${version.toString()})\n\n${content.trim()}`;
  return before === '' ? section : `${before}\n\n${section}`;
}
