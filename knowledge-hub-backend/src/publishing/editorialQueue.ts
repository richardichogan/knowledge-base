import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { workerPool } from '../agents/workerPool.js';
import { transaction } from '../db/transaction.js';
import { ConflictError } from '../types/errors.js';
import { env } from '../config/env.js';
import { localClock, nextOccurrence, wallInstant } from '../jobs/schedule.js';
import type { JobDefinition } from '../jobs/contracts.js';

export const EDITORIAL_SPECIALIST = 'discover-editorial';
const SATURDAY = 6;
const CHAT_ACTOR_PREFIX = 'chat:';

export async function recordEditorialJobOutcome(client: PoolClient, job: {
  specialist: string; input: Record<string, unknown>; status: 'queued' | 'running' | 'done' | 'failed';
}): Promise<void> {
  const period = job.input['period'];
  if (job.specialist !== EDITORIAL_SPECIALIST || job.input['kind'] !== 'refresh' || typeof period !== 'string') return;
  const status = job.status === 'done' ? 'succeeded' : job.status === 'failed' ? 'failed' : 'running';
  await client.query(`UPDATE scheduled_job_claims SET status=$2,finished_at=CASE WHEN $2='running' THEN NULL ELSE NOW() END
    WHERE job='discover-daily-editorial' AND period=$1`, [period, status]);
}

async function enqueueRefresh(client: PoolClient, input: { kind: 'refresh'; actor: string; period?: string }): Promise<void> {
  await client.query(`INSERT INTO agent_jobs
    (id,specialist,subject_type,subject_id,subject_title,subject_url,input,requested_by,worker_pool,protocol_version)
    VALUES($1,$2,'publishing-refresh',$3,'Publishing draft refresh','/publishing',$4,'app',$5,2)`,
  [randomUUID(), EDITORIAL_SPECIALIST, input.period ?? randomUUID(), JSON.stringify(input), workerPool()]);
}

export async function enqueueManualEditorialRefresh(db: Pool, actor: string): Promise<void> {
  await transaction(db, async client => {
    const lock = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_xact_lock(hashtext('athena-discover-publishing')) AS locked");
    const active = await client.query(`SELECT id FROM agent_jobs WHERE specialist=$1 AND worker_pool=$2
      AND subject_type='publishing-refresh' AND status IN ('queued','running') LIMIT 1`, [EDITORIAL_SPECIALIST, workerPool()]);
    if (!lock.rows[0]?.locked || active.rowCount) throw new ConflictError('Publishing is already working. Wait for it to finish before refreshing drafts.', 'PUBLISHING_BUSY');
    await enqueueRefresh(client, { kind: 'refresh', actor });
  });
}

export async function enqueueDailyEditorialRefresh(db: Pool, managedRunId?: string, now = new Date()): Promise<boolean> {
  if (env.NODE_ENV !== 'production' || env.isDevelopment) return false;
  const { day, time } = localClock(now, 'Europe/London');
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  if (weekday === 0 || weekday === SATURDAY || time < '06:00') return false;
  const morning = wallInstant(day, '06:00', 'Europe/London');
  return transaction(db, async client => {
    const pending = await client.query(`SELECT 1 FROM managed_job_runs
      WHERE definition->>'kind'='content-sync' AND scheduled_at=$1 AND occurrence_key=$2
        AND (status='running' OR (status='queued' AND deadline>$4))
        AND id::text IS DISTINCT FROM $3 LIMIT 1`,
    [morning, morning.toISOString(), managedRunId ?? null, now]);
    if (pending.rowCount) return false;
    const due = await client.query<{ schedule: JobDefinition['schedule'] }>(`SELECT definition->'schedule' AS schedule FROM managed_jobs
      WHERE enabled AND NOT archived AND definition->>'kind'='content-sync' AND next_at=$1`, [morning]);
    if (due.rows.some(job => nextOccurrence(job.schedule, morning) > now)) return false;
    const claim = await client.query(`INSERT INTO scheduled_job_claims(job,period,status,environment)
      VALUES('discover-daily-editorial',$1,'running','prod') ON CONFLICT DO NOTHING RETURNING job`, [day]);
    if (!claim.rowCount) return false;
    await enqueueRefresh(client, { kind: 'refresh', actor: 'content-sync', period: day });
    return true;
  });
}

// Call only while holding the publishing advisory lock.
export async function recoverInterruptedAssessments(db: Pool, topicId?: string): Promise<void> {
  await db.query(`UPDATE publishing_topics t SET lease=NULL,lease_until=NULL,
    state=CASE WHEN EXISTS(SELECT 1 FROM publishing_drafts d WHERE d.topic_id=t.id) THEN 'ready' ELSE 'pending' END
    WHERE t.state='assessing' AND ($1::uuid IS NULL OR t.id=$1)`, [topicId ?? null]);
}

export async function enqueueEditorialTopic(client: PoolClient, topicId: string, actor: string): Promise<void> {
  const topic = await client.query<{ title: string }>('SELECT title FROM publishing_topics WHERE id=$1', [topicId]);
  if (!topic.rows[0]) throw new Error('The publishing topic no longer exists.');
  const conversationId = actor.startsWith(CHAT_ACTOR_PREFIX) && actor !== 'chat:unsaved' ? actor.slice(CHAT_ACTOR_PREFIX.length) : null;
  await client.query(`INSERT INTO agent_jobs
    (id,specialist,subject_type,subject_id,subject_title,subject_url,input,conversation_id,requested_by,worker_pool,protocol_version)
    VALUES($1,$2,'publishing-topic',$3,$4,'/publishing',$5,$6,$7,$8,2)`,
  [randomUUID(), EDITORIAL_SPECIALIST, topicId, topic.rows[0].title,
    JSON.stringify({ kind: 'topic' }), conversationId, conversationId ? 'chat' : 'app', workerPool()]);
}
