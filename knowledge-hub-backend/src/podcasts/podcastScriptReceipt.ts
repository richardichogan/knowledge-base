import type { Pool, PoolClient } from 'pg';
import { ConflictError } from '../types/errors.js';

interface ScriptReceipt { episodeId: string; expectedRevision: number; savedRevision: number }
interface WorkerIdentity { jobId: string; attempt: number }

export async function readScriptReceipt(db: Pool, worker: WorkerIdentity, episodeId: string, expectedRevision: unknown): Promise<ScriptReceipt | null> {
  const { rows } = await db.query<{ has_receipt: boolean; receipt: unknown }>(
    `SELECT COALESCE(result ? 'podcastScriptReceipt',false) AS has_receipt, result->'podcastScriptReceipt' AS receipt FROM agent_jobs
     WHERE id=$1 AND specialist='podcast-script-writer' AND subject_type='podcast-episode' AND subject_id=$2
       AND assignment_id IS NULL AND status='running' AND attempts=$3`,
    [worker.jobId, episodeId, worker.attempt]);
  if (!rows[0]) throw new ConflictError('The podcast script job is no longer current.', 'PODCAST_RECEIPT_MISSING');
  const value = rows[0].receipt;
  if (!rows[0].has_receipt) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ConflictError('The podcast save receipt is invalid; the script was not regenerated.', 'PODCAST_RECEIPT_INVALID');
  }
  const receipt = value as Record<string, unknown>;
  const savedRevision = receipt['savedRevision'];
  if (typeof expectedRevision !== 'number' || receipt['episodeId'] !== episodeId || receipt['expectedRevision'] !== expectedRevision
    || typeof savedRevision !== 'number' || !Number.isSafeInteger(savedRevision) || savedRevision !== expectedRevision + 1) {
    throw new ConflictError('The podcast save receipt is invalid; the script was not regenerated.', 'PODCAST_RECEIPT_INVALID');
  }
  return { episodeId, expectedRevision, savedRevision };
}

export async function saveScriptReceipt(client: PoolClient, worker: WorkerIdentity, receipt: ScriptReceipt): Promise<void> {
  const { rowCount } = await client.query(
    `UPDATE agent_jobs SET result=jsonb_set(COALESCE(result,'{}'::jsonb),'{podcastScriptReceipt}',$3::jsonb),updated_at=clock_timestamp()
     WHERE id=$1 AND specialist='podcast-script-writer' AND subject_type='podcast-episode' AND subject_id=$4
       AND assignment_id IS NULL AND status='running' AND attempts=$2 AND lease_until>clock_timestamp()
       AND result->'podcastScriptReceipt' IS NULL`,
    [worker.jobId, worker.attempt, JSON.stringify(receipt), receipt.episodeId]);
  if (!rowCount) throw new ConflictError('The podcast save receipt could not be recorded; the script was not changed.', 'PODCAST_RECEIPT_CONFLICT');
}
