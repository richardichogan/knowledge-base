/**
 * agents/engine.ts — runs specialist jobs in the background.
 *
 * Athena (or a button in the app) hands work off with handOff(); the job is
 * saved, any prerequisite jobs are queued ahead of it, and this server's worker
 * picks it up. Progress and results are saved as they happen and pushed to the
 * app live. When a handoff came from a chat, Athena posts the outcome there.
 *
 * Local development shares the production database, so every job belongs to a
 * worker pool and a server only runs its own pool's jobs.
 */
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import type { Pool, PoolClient } from 'pg';
import { env } from '../config/env.js';
import { ConflictError, KnowledgeHubError, NotFoundError, ValidationError } from '../types/errors.js';
import { currentTurnTraceId } from '../ai/turnTrace.js';
import { getSpecialist, listSpecialists, type Prerequisite } from './registry.js';
import { withAiWorkflow } from '../ai/aiWorkflow.js';
import { withAgentAttempt } from './attempt.js';
import { AGENT_HEARTBEAT_MS, AGENT_LEASE_MS, AGENT_MAX_ATTEMPTS, AGENT_PROTOCOL_VERSION, contentSignature } from './workforce/contracts.js';
import { claimConfiguredAssignment, recoverConfiguredAssignments, runConfiguredAssignment } from './workforce/dispatcher.js';
import { deliverAssignmentNotices } from './workforce/notices.js';
import { deliverAgentJobNotices } from './jobNotices.js';
import { transaction } from '../db/transaction.js';
import { assignTaskAgent, recordTaskAgentActivity } from '../work/taskAgentActivity.js';
import { syncTaskToTimeline, type Task } from '../services/taskRecords.js';
import { assertAgentRetryPause, checkAgentLoop, resolveCompletedAgentRetries, type LoopPause } from '../goals/loopBreaker.js';
import { failureReason } from '../utils/failureReason.js';

export type AgentJobStatus = 'queued' | 'running' | 'done' | 'failed';

export interface AgentJob {
  id: string;
  specialist: string;
  specialistName: string;
  subjectType: string;
  subjectId: string;
  subjectTitle: string;
  subjectUrl: string;
  status: AgentJobStatus;
  progress: string[];
  summary: string | null;
  result: Record<string, unknown> | null;
  error: string | null;
  dependsOn: string | null;
  isStep: boolean;
  /** The parts of the subject the job works on, for specialists whose jobs run side by side. */
  scopes: string[];
  conversationId: string | null;
  originMessageId: string | null;
  requestedBy: 'app' | 'chat';
  acknowledged: boolean;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface PlannedStep { specialist: string; specialistName: string; reason: string; overwrites: boolean }

export type HandOffResult =
  | { status: 'queued'; job: AgentJob; steps: AgentJob[] }
  | { status: 'already_running'; job: AgentJob }
  | { status: 'needs_confirmation'; plan: PlannedStep[]; message: string };

interface JobRow {
  id: string; specialist: string; subject_type: string; subject_id: string; subject_title: string; subject_url: string;
  input: Record<string, unknown>; status: AgentJobStatus; progress: string[]; result: Record<string, unknown> | null;
  error: string | null; depends_on: string | null; is_step: boolean; conversation_id: string | null;
  requested_by: 'app' | 'chat'; attempts: number; acknowledged_at: Date | null; created_at: Date;
  started_at: Date | null; finished_at: Date | null;
  lease_owner: string | null; lease_until: Date | null; assignment_id: string | null;
  origin_message_id: string | null;
  loop_retry_pause?: LoopPause | null;
}

const CONCURRENCY = 4;
const POLL_MS = 5_000;
const MAX_PROGRESS = 30;
const ACTIVE = ['queued', 'running'];
const MAX_LISTENERS = 100;
const DEFAULT_LIST = 10;
const MAX_LIST = 100;
const MAX_PROGRESS_CHARS = 300;

export const agentJobEvents = new EventEmitter();
agentJobEvents.setMaxListeners(MAX_LISTENERS);

export function workerPool(): string {
  if (env.ATHENA_AGENT_POOL) return env.ATHENA_AGENT_POOL;
  return env.isProduction ? 'production' : `local-${hostname()}`;
}

function toJob(row: JobRow): AgentJob {
  const result = row.result;
  const researchTitle = row.specialist === 'chat-researcher' && typeof row.input['title'] === 'string'
    ? row.input['title'].trim() : '';
  return {
    id: row.id,
    specialist: row.specialist,
    specialistName: getSpecialist(row.specialist)?.name ?? row.specialist,
    subjectType: row.subject_type,
    subjectId: row.subject_id,
    subjectTitle: researchTitle || row.subject_title,
    subjectUrl: row.subject_url,
    status: row.status,
    progress: row.progress,
    summary: typeof result?.['summary'] === 'string' ? result['summary'] : null,
    result: result && typeof result['data'] === 'object' ? result['data'] as Record<string, unknown> : null,
    error: row.error,
    dependsOn: row.depends_on,
    isStep: row.is_step,
    scopes: getSpecialist(row.specialist)?.parallelScopes?.(row.input) ?? [],
    conversationId: row.conversation_id,
    originMessageId: row.origin_message_id ?? null,
    requestedBy: row.requested_by,
    acknowledged: row.acknowledged_at !== null,
    createdAt: row.created_at.toISOString(),
    startedAt: row.started_at?.toISOString() ?? null,
    finishedAt: row.finished_at?.toISOString() ?? null,
  };
}

function emit(row: JobRow): AgentJob {
  const job = toJob(row);
  agentJobEvents.emit('job', job);
  return job;
}

export async function getAgentJob(db: Pool, id: string, ownerId?: string): Promise<AgentJob> {
  const { rows } = await db.query<JobRow>(
    `SELECT * FROM agent_jobs j WHERE j.id=$1 AND (j.assignment_id IS NULL
      OR EXISTS(SELECT 1 FROM agent_assignments a WHERE a.id=j.assignment_id AND a.owner_id=$2))`, [id, ownerId ?? null],
  );
  if (rows[0]) return toJob(rows[0]);
  if (ownerId) {
    const receipt = await db.query<JobRow & { assignment_status: string; reason: string | null }>(
      `SELECT j.*,a.status AS assignment_status,a.reason FROM agent_assignments a JOIN agent_jobs j ON j.assignment_id=a.id
        WHERE a.id=$1 AND a.owner_id=$2 AND a.workflow='manual-blog' AND j.step_key IN ('research','draft')
        ORDER BY (j.step_key='draft') DESC LIMIT 1`, [id, ownerId]);
    const row = receipt.rows[0];
    if (row) {
      if (row.id === id || row.input['blogCheckpoint']) return toJob(row);
      const active = row.assignment_status === 'queued' || row.assignment_status === 'running';
      return { ...toJob(row), id, status: active ? 'running' : 'failed', result: null, summary: null, finishedAt: null,
        error: active ? null : row.reason ?? `The blog assignment is ${row.assignment_status}; no draft is available.` };
    }
  }
  throw new NotFoundError('Specialist job');
}

/** Jobs still running anywhere plus finished ones the app has not shown yet. */
export async function listLiveAgentJobs(db: Pool): Promise<AgentJob[]> {
  const { rows } = await db.query<JobRow>(
    `SELECT * FROM agent_jobs
      WHERE assignment_id IS NULL AND (status = ANY($1) OR (acknowledged_at IS NULL AND finished_at > NOW() - INTERVAL '1 day')
        OR (input->>'blogDraftDeletedAt' IS NOT NULL AND updated_at>NOW()-INTERVAL '1 minute'))
      ORDER BY created_at`,
    [ACTIVE],
  );
  return rows.map(toJob);
}

export async function linkChatHandoffs(db: Pool, sessionId: string, messageId: string): Promise<void> {
  const traceId = currentTurnTraceId();
  if (!traceId || !messageId) return;
  const { rows } = await db.query<JobRow>(
    `UPDATE agent_jobs SET origin_message_id=$3
     WHERE origin_trace_id=$1 AND conversation_id=$2 AND requested_by='chat' AND origin_message_id IS NULL
     RETURNING *`, [traceId, sessionId, messageId],
  );
  rows.forEach(emit);
}

export async function listAgentJobs(db: Pool, filter: { subjectType?: string | undefined; subjectId?: string | undefined; limit?: number | undefined }): Promise<AgentJob[]> {
  const { rows } = await db.query<JobRow>(
    `SELECT * FROM agent_jobs
      WHERE assignment_id IS NULL AND input->>'blogDraftDeletedAt' IS NULL
        AND ($1::text IS NULL OR subject_type = $1) AND ($2::text IS NULL OR subject_id = $2)
      ORDER BY created_at DESC LIMIT $3`,
    [filter.subjectType ?? null, filter.subjectId ?? null, Math.min(Math.max(filter.limit ?? DEFAULT_LIST, 1), MAX_LIST)],
  );
  return rows.map(toJob);
}

export async function acknowledgeAgentJob(db: Pool, id: string): Promise<void> {
  await db.query(`UPDATE agent_jobs SET acknowledged_at = COALESCE(acknowledged_at, NOW()) WHERE id = $1`, [id]);
}

interface HandOffRequest {
  specialist: string;
  subjectId: string;
  input?: Record<string, unknown>;
  conversationId?: string | null;
  requestedBy: 'app' | 'chat';
  /** The user agreed to the plan, including anything it overwrites. */
  confirmed?: boolean;
  /** Automatic creation hooks must not repeat a previous attempt, even after completion or failure. */
  once?: boolean;
}

/** Hands work to a specialist. Queues prerequisites first and wakes the worker. */
export async function handOff(db: Pool, request: HandOffRequest): Promise<HandOffResult> {
  const specialist = getSpecialist(request.specialist);
  if (!specialist) throw new ValidationError(`There is no specialist called ${request.specialist}.`);
  const subject = await specialist.resolveSubject(db, request.subjectId);
  const parsedInput = specialist.parseInput ? specialist.parseInput(request.input ?? {}) : request.input ?? {};
  const capturedInput = specialist.captureInput ? await specialist.captureInput(db, subject.id, parsedInput) : undefined;
  const input = capturedInput === undefined ? parsedInput
    : specialist.parseInput ? specialist.parseInput(capturedInput) : capturedInput;
  const requestSignature = (value: Record<string, unknown>): string => contentSignature(
    specialist.requestIdentity ? specialist.requestIdentity(value) : value,
  );
  const prerequisites: Prerequisite[] = specialist.prerequisites ? await specialist.prerequisites(db, subject.id, input) : [];
  const overwrites = specialist.overwrites ? await specialist.overwrites(db, subject.id, input) : false;
  const plan: PlannedStep[] = [
    ...prerequisites.map((step) => ({
      specialist: step.specialist,
      specialistName: getSpecialist(step.specialist)?.name ?? step.specialist,
      reason: step.reason,
      overwrites: step.overwrites,
    })),
    { specialist: specialist.id, specialistName: specialist.name, reason: specialist.description, overwrites },
  ];

  const loop = await checkAgentLoop(db, {
    specialist: specialist.id, specialistName: specialist.name, subjectType: specialist.subjectType, subjectId: subject.id, subjectTitle: subject.title,
  });
  const explicitRetry = loop && request.requestedBy === 'chat' && !request.once ? loop : null;
  if (loop && !explicitRetry) {
    throw new ConflictError(loop.status === 'stopped'
      ? `${specialist.name} is stopped on ${subject.title || 'this'} after repeated failures. Resume it from Today first.`
      : `Paused after repeated failures. ${loop.question}`, 'AGENT_LOOP_PAUSED', { pause: loop.key });
  }

  const client = await db.connect();
  const created: JobRow[] = [];
  let assignedTask: Task | undefined;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`agent-subject:${specialist.subjectType}:${subject.id}`]);
    if (specialist.id === 'blog-writer' && input['mode'] === 'recheck') {
      const source = await client.query(
        `SELECT id FROM agent_jobs WHERE id=$1 AND specialist='blog-writer' AND subject_type=$2 AND subject_id=$3
          AND input->'blogCheckpoint'->'draft' IS NOT NULL AND input->>'blogDraftDeletedAt' IS NULL FOR SHARE`,
        [input['sourceJobId'], specialist.subjectType, subject.id],
      );
      if (!source.rowCount) throw new ConflictError('The source draft changed or was deleted before recheck.', 'BLOG_DELETE_CONFLICT');
    }
    const { rows: active } = await client.query<JobRow>(
      `SELECT * FROM agent_jobs WHERE subject_type = $1 AND subject_id = $2 AND status = ANY($3)
        AND assignment_id IS NULL ORDER BY created_at`,
      [specialist.subjectType, subject.id, ACTIVE],
    );
    const scopes = specialist.parallelScopes;
    const inputScopes = new Set(scopes ? scopes(input) : []);
    const overlaps = (row: JobRow): boolean => !scopes || scopes(row.input).some(scope => inputScopes.has(scope));
    const same = active.find((row) => row.specialist === specialist.id && !row.is_step && overlaps(row))
      ?? active.find((row) => row.specialist === specialist.id && overlaps(row));
    if (same) {
      const previousInput = specialist.parseInput ? specialist.parseInput(same.input) : same.input;
      if (requestSignature(previousInput) !== requestSignature(input)) {
        throw new ConflictError('This specialist is already working on a different request for this subject.', 'AGENT_SUBJECT_BUSY');
      }
      await client.query('COMMIT');
      return { status: 'already_running', job: toJob(same) };
    }
    if (request.once) {
      const prior = await client.query(`SELECT input FROM agent_jobs
        WHERE subject_type=$1 AND subject_id=$2 AND specialist=$3 AND assignment_id IS NULL
          AND NOT (status='done' AND COALESCE(result->'data'->>'skipped','false')='true')`,
      [specialist.subjectType, subject.id, specialist.id]);
      if (prior.rows.some((row: { input: Record<string, unknown> }) =>
        requestSignature(specialist.parseInput ? specialist.parseInput(row.input) : row.input) === requestSignature(input))) {
        throw new ConflictError('This automatic specialist request has already been attempted. Retry explicitly.', 'AGENT_ALREADY_REQUESTED');
      }
    }
    const blocking = scopes ? active.filter(row => row.specialist !== specialist.id) : active;
    if (blocking[0]) {
      const busy = getSpecialist(blocking[0].specialist)?.name ?? 'Another specialist';
      throw new ConflictError(`${busy} is already working on ${subject.title || 'this'}. Try again when it finishes.`, 'AGENT_SUBJECT_BUSY');
    }
    const assignment = await client.query(
      `SELECT id FROM agent_assignments WHERE subject_type=$1 AND subject_id=$2 AND status IN ('queued','running','waiting')`,
      [specialist.subjectType, subject.id],
    );
    if (assignment.rowCount) throw new ConflictError('An Athena assignment already owns this subject.', 'AGENT_SUBJECT_BUSY');

    if (!request.confirmed && plan.some((step) => step.overwrites)) {
      const replaced = plan.filter((step) => step.overwrites).map((step) => `${step.specialistName}: ${step.reason}`);
      await client.query('COMMIT');
      return { status: 'needs_confirmation', plan, message: `This replaces existing work. ${replaced.join(' ')}` };
    }

    if (explicitRetry) await assertAgentRetryPause(client, explicitRetry);
    const pool = workerPool();
    let previous: string | null = null;
    for (const step of prerequisites) {
      const stepSpecialist = getSpecialist(step.specialist);
      if (!stepSpecialist) throw new Error(`Unregistered prerequisite specialist ${step.specialist}`);
      const row = await insertJob(client, {
        specialist: step.specialist, subjectType: stepSpecialist.subjectType, subject, input: step.input,
        dependsOn: previous, isStep: true, request, pool,
      });
      created.push(row);
      previous = row.id;
    }
    created.push(await insertJob(client, {
      specialist: specialist.id, subjectType: specialist.subjectType, subject, input, dependsOn: previous, isStep: false, request, pool,
    }));
    if (explicitRetry) await client.query('UPDATE agent_jobs SET loop_retry_pause=$2::jsonb WHERE id=$1',
      [created[created.length - 1]!.id, JSON.stringify(explicitRetry)]);
    assignedTask = await assignTaskAgent(client, created[created.length - 1]!, specialist.name, input['proposalId']);
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); }
    catch (rollbackError) { console.error('[agents] Handoff rollback failed:', rollbackError); }
    throw error;
  } finally {
    client.release();
  }
  if (assignedTask) await syncTaskToTimeline(db, assignedTask);
  const jobs = created.map(emit);
  wakeWorker();
  return { status: 'queued', job: jobs[jobs.length - 1]!, steps: jobs.slice(0, -1) };
}

async function insertJob(client: PoolClient, job: {
  specialist: string; subjectType: string; subject: { id: string; title: string; url: string };
  input: Record<string, unknown>; dependsOn: string | null; isStep: boolean; request: HandOffRequest; pool: string;
}): Promise<JobRow> {
  const { rows } = await client.query<JobRow>(
    `INSERT INTO agent_jobs (id, specialist, subject_type, subject_id, subject_title, subject_url, input,
       depends_on, is_step, conversation_id, requested_by, worker_pool, protocol_version, origin_trace_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 2, $13) RETURNING *`,
    [randomUUID(), job.specialist, job.subjectType, job.subject.id, job.subject.title, job.subject.url,
      JSON.stringify(job.input), job.dependsOn, job.isStep, job.request.conversationId ?? null, job.request.requestedBy, job.pool,
      job.request.requestedBy === 'chat' && job.request.conversationId ? currentTurnTraceId() : null],
  );
  return rows[0]!;
}

// ── Worker ───────────────────────────────────────────────────────────────────

let workerDb: Pool | null = null;
let timer: NodeJS.Timeout | null = null;
let running = 0;
let draining = false;
let filling: Promise<void> | undefined;
let shutdown = new AbortController();
let workerOwner = randomUUID();
const inFlight = new Set<Promise<void>>();

function wakeWorker(): void {
  if (!workerDb || draining || filling) return;
  filling = fill().finally(() => { filling = undefined; });
}

async function fill(): Promise<void> {
  const db = workerDb;
  if (!db || draining) return;
  try {
    await recoverExpiredJobs(db, workerPool());
    await recoverConfiguredAssignments(db, workerPool());
    try { await deliverAssignmentNotices(db, workerPool()); }
    catch (error) {
      console.error('[workforce] Chat notice delivery failed; pending events will be retried without stopping job execution:', error);
    }
    try { await deliverAgentJobNotices(db, workerPool()); }
    catch (error) {
      console.error('[agents] Chat notice delivery failed; pending notices will be retried:', error);
    }
    try { await resolveCompletedAgentRetries(db, workerPool()); }
    catch (error) {
      console.error('[agents] Successful retry pause could not be cleared; it will be retried:', error);
    }
    await failBlockedJobs(db, workerPool());
    while (running < CONCURRENCY && !shutdown.signal.aborted) {
      const row = await claim(db);
      const assignment = row ? null : await claimConfiguredAssignment(db, workerPool(), workerOwner, shutdown.signal);
      if (!row && !assignment) break;
      running += 1;
      let execution: Promise<void>;
      if (row) execution = runJob(db, row, workerOwner);
      else if (assignment) execution = runConfiguredAssignment(db, assignment, completion => { agentJobEvents.emit('assignment', completion.assignment.id); });
      else break;
      const work = execution.catch((error: unknown) => {
        // An unrecorded result is recoverable only after this owner's lease expires.
        console.error(`[agents] Job ${row?.id ?? assignment?.identity.jobId} could not record its outcome:`, error);
      }).finally(() => {
        running -= 1;
        inFlight.delete(work);
        wakeWorker();
      });
      inFlight.add(work);
    }
  } catch (error) {
    console.error('[agents] Worker could not claim jobs:', error);
  }
}

async function claim(db: Pool): Promise<JobRow | null> {
  const { rows } = await db.query<JobRow>(
    `UPDATE agent_jobs SET status = 'running', started_at = NOW(), attempts = attempts + 1, updated_at = NOW(),
        lease_owner=$2,lease_until=clock_timestamp()+$3*INTERVAL '1 millisecond',protocol_version=$4
      WHERE id = (
        SELECT j.id FROM agent_jobs j LEFT JOIN agent_jobs d ON d.id = j.depends_on
         WHERE j.worker_pool = $1 AND j.status = 'queued' AND j.protocol_version<=$4 AND j.assignment_id IS NULL
           AND (j.result->>'resumeAt' IS NULL OR (j.result->>'resumeAt')::timestamptz<=clock_timestamp())
           AND (j.depends_on IS NULL OR d.status = 'done')
         ORDER BY j.created_at LIMIT 1 FOR UPDATE OF j SKIP LOCKED)
      RETURNING *`,
    [workerPool(), workerOwner, AGENT_LEASE_MS, AGENT_PROTOCOL_VERSION],
  );
  if (!rows[0]) return null;
  emit(rows[0]);
  return rows[0];
}

const RECOVERABLE_DESIGN_RECEIPT = `COALESCE((specialist='spec-writer' AND result->'designSaveReceipt'->>'kind'='spec')
  OR (specialist='blueprint-designer' AND result->'designSaveReceipt'->>'kind'='blueprint'),false)`;
const RECOVERABLE_PODCAST_RECEIPT = `COALESCE((specialist='podcast-script-writer' AND result ? 'podcastScriptReceipt')
  OR (specialist='podcast-recording-teaser-writer' AND result ? 'podcastTeaserReceipt'),false)`;
const RECOVERABLE_SAVED_RECEIPT = `(${RECOVERABLE_DESIGN_RECEIPT} OR ${RECOVERABLE_PODCAST_RECEIPT})`;

async function recoverJobs(db: Pool, candidates: string[], sql: string, params: unknown[], terminal: boolean): Promise<void> {
  for (const id of candidates) {
    let row: JobRow | undefined;
    try {
      row = await transaction(db, async client => {
        const result = await client.query<JobRow>(sql, [...params, id]);
        const updated = result.rows[0];
        if (updated) await taskJobOutcome(client, updated);
        return updated;
      });
    } catch (error) {
      console.error('[agents] Could not confirm job and task activity recovery; the worker will check again:', id, error);
      continue;
    }
    if (row && terminal) await finish(db, row);
    else if (row) emit(row);
  }
}

export async function recoverExpiredJobs(db: Pool, pool: string): Promise<void> {
  const failed = await db.query<{ id: string }>(
    `SELECT id FROM agent_jobs WHERE worker_pool=$1 AND assignment_id IS NULL AND protocol_version<=$3 AND status='running'
      AND (lease_until IS NULL OR lease_until<=clock_timestamp()) AND attempts>=$2
      AND NOT (specialist='task-researcher' AND input ? 'researchFormattingCheckpoint')
      AND NOT (specialist='chat-researcher' AND input ? 'researchCheckpoint')
      AND NOT (specialist='document-compiler' AND input ? 'compileCheckpoint')
      AND NOT (attempts=$2 AND ${RECOVERABLE_SAVED_RECEIPT})
      ORDER BY created_at,id`, [pool, AGENT_MAX_ATTEMPTS, AGENT_PROTOCOL_VERSION]);
  await recoverJobs(db, failed.rows.map(row => row.id),
    `UPDATE agent_jobs SET status='failed',finished_at=clock_timestamp(),updated_at=clock_timestamp(),
      chat_notice_status=CASE WHEN requested_by='chat' AND conversation_id IS NOT NULL THEN 'pending' ELSE NULL END,
      lease_owner=NULL,lease_until=NULL,error=CASE WHEN ${RECOVERABLE_DESIGN_RECEIPT}
        THEN 'The Design work was saved, but follow-up was interrupted too many times. Review the saved work.'
        WHEN ${RECOVERABLE_PODCAST_RECEIPT}
        THEN 'A podcast save receipt exists, but follow-up was interrupted too many times. Review the saved work.'
        ELSE 'It was interrupted too many times and stopped.' END
      WHERE worker_pool=$1 AND assignment_id IS NULL AND protocol_version<=$3 AND status='running'
        AND id=$4
        AND (lease_until IS NULL OR lease_until<=clock_timestamp()) AND attempts>=$2
        AND NOT (specialist='task-researcher' AND input ? 'researchFormattingCheckpoint')
        AND NOT (specialist='chat-researcher' AND input ? 'researchCheckpoint')
        AND NOT (specialist='document-compiler' AND input ? 'compileCheckpoint')
        AND NOT (attempts=$2 AND ${RECOVERABLE_SAVED_RECEIPT}) RETURNING *`,
    [pool, AGENT_MAX_ATTEMPTS, AGENT_PROTOCOL_VERSION], true);
  const recovered = await db.query<{ id: string }>(
    `SELECT id FROM agent_jobs WHERE worker_pool=$1 AND assignment_id IS NULL AND protocol_version<=$2 AND status='running'
      AND (lease_until IS NULL OR lease_until<=clock_timestamp())
      AND (attempts<$3 OR (specialist='task-researcher' AND input ? 'researchFormattingCheckpoint')
        OR (specialist='chat-researcher' AND input ? 'researchCheckpoint')
        OR (specialist='document-compiler' AND input ? 'compileCheckpoint')
        OR (attempts=$3 AND ${RECOVERABLE_SAVED_RECEIPT}))
      ORDER BY created_at,id`, [pool, AGENT_PROTOCOL_VERSION, AGENT_MAX_ATTEMPTS]);
  await recoverJobs(db, recovered.rows.map(row => row.id),
    `UPDATE agent_jobs SET status='queued',lease_owner=NULL,lease_until=NULL,updated_at=clock_timestamp()
      WHERE worker_pool=$1 AND assignment_id IS NULL AND protocol_version<=$2 AND status='running'
        AND id=$4
        AND (attempts<$3 OR (specialist='task-researcher' AND input ? 'researchFormattingCheckpoint')
          OR (specialist='chat-researcher' AND input ? 'researchCheckpoint')
          OR (specialist='document-compiler' AND input ? 'compileCheckpoint')
          OR (attempts=$3 AND ${RECOVERABLE_SAVED_RECEIPT}))
        AND (lease_until IS NULL OR lease_until<=clock_timestamp()) RETURNING *`,
    [pool, AGENT_PROTOCOL_VERSION, AGENT_MAX_ATTEMPTS], false);
}

/** Fails jobs whose prerequisite failed, so a handoff never waits forever. */
export async function failBlockedJobs(db: Pool, pool: string): Promise<void> {
  const names = Object.fromEntries(listSpecialists().map(specialist => [specialist.id, specialist.name]));
  const { rows } = await db.query<{ id: string }>(
    `SELECT j.id FROM agent_jobs j JOIN agent_jobs d ON d.id=j.depends_on
      WHERE j.status='queued' AND d.status='failed' AND j.worker_pool=$1
        AND j.assignment_id IS NULL AND d.assignment_id IS NULL AND j.protocol_version<=$2
      ORDER BY j.created_at,j.id`, [pool, AGENT_PROTOCOL_VERSION]);
  await recoverJobs(db, rows.map(row => row.id),
    `UPDATE agent_jobs j SET status = 'failed', finished_at = NOW(), updated_at = NOW(),
      error = TRIM('It could not start because ' || COALESCE($3::jsonb->>d.specialist, 'An earlier step')
        || ' did not finish. ' || COALESCE(d.error, '')),
       chat_notice_status=CASE WHEN j.requested_by='chat' AND j.conversation_id IS NOT NULL THEN 'pending' ELSE NULL END
       FROM agent_jobs d
      WHERE d.id = j.depends_on AND j.status = 'queued' AND d.status = 'failed' AND j.worker_pool = $1
        AND j.assignment_id IS NULL AND d.assignment_id IS NULL AND j.protocol_version <= $2 AND j.id=$4
      RETURNING j.*`,
    [pool, AGENT_PROTOCOL_VERSION, JSON.stringify(names)], true);
}

const RECORD_ATTEMPTS = 4;
const RECORD_BACKOFF_MS = 2_000;

async function taskJobOutcome(client: PoolClient, row: JobRow): Promise<void> {
  const summary = typeof row.result?.['summary'] === 'string' ? row.result['summary'] : '';
  await recordTaskAgentActivity(client, row, getSpecialist(row.specialist)?.name ?? row.specialist,
    row.status === 'failed' ? 'agent-blocked' : row.status === 'done' ? 'agent-finished' : 'agent-waiting',
    row.status === 'failed' ? `Work could not finish: ${row.error ?? 'Unknown error'}. No task completion was recorded by this agent.`
      : row.status === 'done' ? `${summary || 'Assigned work finished.'} Task completion remains your decision.`
        : summary || 'Work is queued to resume. No task status was changed.');
}

/** Writes a job's outcome, retrying briefly so a database blip doesn't lose finished work. */
export async function record(db: Pool, sql: string, params: unknown[], beforeCommit?: (client: PoolClient) => Promise<void>): Promise<JobRow | undefined> {
  for (let attempt = 1; ; attempt += 1) {
    let client: PoolClient | undefined;
    let guardFailed = false;
    try {
      client = await db.connect();
      await client.query('BEGIN');
      try { await beforeCommit?.(client); }
      catch (error) { guardFailed = true; throw error; }
      const { rows } = await client.query<JobRow>(sql, params);
      const row = rows[0];
      if (!row) {
        await client.query('ROLLBACK');
        return undefined;
      }
      await taskJobOutcome(client, row);
      await client.query('COMMIT');
      return rows[0];
    } catch (error) {
      if (client) {
        try { await client.query('ROLLBACK'); }
        catch (rollbackError) { console.error('[agents] Outcome rollback failed:', rollbackError); }
      }
      if (guardFailed || attempt >= RECORD_ATTEMPTS) throw error;
    } finally { client?.release(); }
    await new Promise(resolve => setTimeout(resolve, RECORD_BACKOFF_MS * attempt));
  }
}

export async function restartSavedJob(db: Pool, row: JobRow, owner: string, input: Record<string, unknown>,
  guard?: (client: PoolClient) => Promise<void>): Promise<{ original: JobRow; restarted: JobRow }> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await guard?.(client);
    const updated = await client.query<JobRow>(
      `UPDATE agent_jobs SET status='failed', error=$4, finished_at=NOW(), updated_at=NOW(), lease_until=NULL, lease_owner=NULL,
         chat_notice_status=CASE WHEN requested_by='chat' AND conversation_id IS NOT NULL THEN 'pending' ELSE NULL END
       WHERE id=$1 AND status='running' AND attempts=$2 AND lease_owner=$3 AND lease_until>clock_timestamp() RETURNING *`,
      [row.id, row.attempts, owner, 'The saved draft is retained in this job. A clean restart was queued separately under the current source exclusions.'],
    );
    if (!updated.rows[0]) throw new ConflictError('The specialist attempt stopped before its restart was saved.', 'AGENT_ATTEMPT_CONFLICT');
    const restarted = await insertJob(client, {
      specialist: row.specialist, subjectType: row.subject_type,
      subject: { id: row.subject_id, title: row.subject_title, url: row.subject_url },
      input, dependsOn: null, isStep: row.is_step,
      request: { specialist: row.specialist, subjectId: row.subject_id, requestedBy: row.requested_by, conversationId: row.conversation_id },
      pool: workerPool(),
    });
    const linked = await client.query<JobRow>(
      'UPDATE agent_jobs SET origin_message_id=$2,loop_retry_pause=$3::jsonb WHERE id=$1 RETURNING *',
      [restarted.id, row.origin_message_id, updated.rows[0].loop_retry_pause == null ? null : JSON.stringify(updated.rows[0].loop_retry_pause)],
    );
    await client.query('COMMIT');
    return { original: updated.rows[0], restarted: linked.rows[0]! };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

async function runJob(db: Pool, row: JobRow, owner: string): Promise<void> {
  const specialist = getSpecialist(row.specialist);
  const lease = new AbortController();
  const signal = AbortSignal.any([shutdown.signal, lease.signal]);
  let renewing = false;
  const heartbeat = setInterval(() => {
    if (renewing || signal.aborted) return;
    renewing = true;
    void db.query(
      `UPDATE agent_jobs SET lease_until=clock_timestamp()+$4*INTERVAL '1 millisecond'
        WHERE id=$1 AND attempts=$2 AND lease_owner=$3 AND status='running' AND lease_until>clock_timestamp() RETURNING id`,
      [row.id, row.attempts, owner, AGENT_LEASE_MS],
    ).then(result => {
      if (!result.rowCount) lease.abort(new ConflictError('The specialist lost ownership of this attempt.', 'AGENT_ATTEMPT_CONFLICT'));
    }).catch((error: unknown) => {
      console.error('[agents] Lease renewal failed; stopping this attempt:', row.id, error);
      lease.abort(new ConflictError('The specialist could not renew its ownership lease.', 'AGENT_ATTEMPT_CONFLICT'));
    }).finally(() => { renewing = false; });
  }, AGENT_HEARTBEAT_MS);
  heartbeat.unref();
  let writes = Promise.resolve();
  const progress = (message: string): void => {
    const text = message.trim().slice(0, MAX_PROGRESS_CHARS);
    if (!text || signal.aborted) return;
    writes = writes.then(async () => {
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query<JobRow>(
          `UPDATE agent_jobs SET updated_at = NOW(),
                progress = (SELECT COALESCE(jsonb_agg(value ORDER BY n), '[]'::jsonb) FROM (
                  SELECT value, n FROM jsonb_array_elements(progress || jsonb_build_array($2::text)) WITH ORDINALITY AS p(value, n)
                   ORDER BY n DESC LIMIT ${MAX_PROGRESS}) recent)
          WHERE id = $1 AND status = 'running' AND attempts = $3 AND lease_owner=$4
            AND lease_until>clock_timestamp() RETURNING *`,
          [row.id, text, row.attempts, owner],
        );
        if (rows[0]) await recordTaskAgentActivity(client, rows[0], specialist?.name ?? row.specialist, 'agent-progress', text);
        await client.query('COMMIT');
        if (rows[0]) emit(rows[0]);
      } catch (error) { await client.query('ROLLBACK'); throw error; }
      finally { client.release(); }
    }).catch((error: unknown) => { console.error('[agents] Could not save progress:', error); });
  };
  try {
    if (!specialist) throw new ValidationError(`The ${row.specialist} specialist is not available on this server.`);
    if (row.subject_type === 'task' && row.specialist !== 'task-assistance-assessor') progress('Started the assigned work.');
    const done = await withAgentAttempt({ jobId: row.id, attempt: row.attempts, owner, assignmentId: row.assignment_id, signal, budgetDb: db },
      () => withAiWorkflow(db, { feature: row.specialist, jobId: row.id, attempt: row.attempts, signal }, async () => {
        signal.throwIfAborted();
        const outcome = await specialist.run({ db, jobId: row.id, attempt: row.attempts, subjectId: row.subject_id, input: row.input, progress, signal });
        if (outcome.restartInput) {
          await writes;
          signal.throwIfAborted();
          const restarted = await restartSavedJob(db, row, owner, outcome.restartInput, outcome.beforeCommit);
          emit(restarted.restarted);
          wakeWorker();
          return restarted.original;
        }
        const delay = outcome.continueAfterMs;
        if (delay !== undefined && (!Number.isSafeInteger(delay) || delay <= 0 || !Number.isFinite(new Date(Date.now() + delay).getTime()))) {
          throw new ValidationError('A specialist continuation requires a positive delay.');
        }
        const resumeAt = delay === undefined ? undefined : new Date(Date.now() + delay).toISOString();
        await writes;
        signal.throwIfAborted();
        const saved = await record(db,
          `UPDATE agent_jobs SET status = $5, result = $2, error = NULL,
              finished_at = CASE WHEN $5='done' THEN NOW() ELSE NULL END,
              chat_notice_status = CASE WHEN $5='done' AND NOT is_step AND requested_by='chat' AND conversation_id IS NOT NULL
                THEN 'pending' ELSE NULL END,
              updated_at = NOW(),lease_until=NULL,lease_owner=NULL
            WHERE id = $1 AND status = 'running' AND attempts = $3 AND lease_owner=$4 AND lease_until>clock_timestamp() RETURNING *`,
          [row.id, JSON.stringify({ data: outcome.data, summary: outcome.summary,
            ...(resumeAt ? { resumeAt } : {}) }),
            row.attempts, owner, resumeAt ? 'queued' : 'done'], outcome.beforeCommit,
        );
        if (!saved) throw new ConflictError('The specialist attempt stopped before its outcome was saved.', 'AGENT_ATTEMPT_CONFLICT');
        return saved;
      }));
    if (done?.status === 'queued') emit(done);
    else if (done) await finish(db, done);
  } catch (error) {
    await writes;
    if (shutdown.signal.aborted) {
      await record(db, `UPDATE agent_jobs SET status = 'queued', updated_at = NOW(),lease_owner=NULL,lease_until=NULL
        WHERE id = $1 AND status = 'running' AND attempts = $2 AND lease_owner=$3 AND lease_until>clock_timestamp() RETURNING *`, [row.id, row.attempts, owner]);
      return;
    }
    if (lease.signal.aborted) return;
    const message = failureReason(error, 'The specialist hit an unexpected error');
    if (!(error instanceof KnowledgeHubError)) console.error(`[agents] ${row.specialist} job ${row.id} failed:`, error);
    const failed = await record(db,
      `UPDATE agent_jobs SET status = 'failed',
        error = CASE WHEN ${RECOVERABLE_DESIGN_RECEIPT}
          THEN 'The Design work was saved, but follow-up did not complete. ' || $2
          WHEN ${RECOVERABLE_PODCAST_RECEIPT} THEN 'A podcast save receipt exists, but follow-up did not complete. ' || $2 ELSE $2 END,
        finished_at = NOW(), updated_at = NOW(),lease_owner=NULL,lease_until=NULL,
        chat_notice_status=CASE WHEN requested_by='chat' AND conversation_id IS NOT NULL THEN 'pending' ELSE NULL END
        WHERE id = $1 AND status = 'running' AND attempts = $3 AND lease_owner=$4 AND lease_until>clock_timestamp() RETURNING *`,
      [row.id, message, row.attempts, owner],
    );
    if (failed) await finish(db, failed);
  } finally { clearInterval(heartbeat); }
}

/** Publishes the outcome and, for the last job of a chat handoff, has Athena report back in that chat. */
async function finish(db: Pool, row: JobRow): Promise<void> {
  const job = toJob(row);
  try { await resolveCompletedAgentRetries(db, workerPool()); }
  catch (error) {
    console.error('[agents] Successful retry pause could not be cleared; it will be retried:', error);
  }
  try { await deliverAgentJobNotices(db, workerPool()); }
  catch (error) {
    console.error('[agents] Could not post the job outcome to the chat; delivery will be retried:', error);
  }
  if (row.status === 'failed') wakeWorker();
  agentJobEvents.emit('job', job);
}

/** Starts this worker without stealing another process's unexpired jobs. */
export function startAgentWorker(db: Pool): Promise<void> {
  if (workerDb) return Promise.reject(new ConflictError('The specialist worker is already started.', 'AGENT_WORKER_STARTED'));
  workerDb = db;
  draining = false;
  shutdown = new AbortController();
  workerOwner = randomUUID();
  const pool = workerPool();
  timer = setInterval(wakeWorker, POLL_MS);
  timer.unref();
  console.warn(`[agents] Specialist worker started for pool ${pool}.`);
  wakeWorker();
  return Promise.resolve();
}

/** Stops claiming work; running jobs are returned to the queue for the next start. */
export async function stopAgentWorker(): Promise<void> {
  draining = true;
  if (timer) clearInterval(timer);
  timer = null;
  shutdown.abort();
  await filling;
  await Promise.allSettled([...inFlight]);
  workerDb = null;
}
