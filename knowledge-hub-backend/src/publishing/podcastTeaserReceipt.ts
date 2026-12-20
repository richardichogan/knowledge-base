import type { Pool, PoolClient } from 'pg';
import { ConflictError } from '../types/errors.js';

interface TeaserReceipt { episodeId: string; revision: number }
interface WorkerIdentity { jobId: string; attempt: number }

export async function readTeaserReceipt(db: Pool, worker: WorkerIdentity, episodeId: string): Promise<TeaserReceipt | null> {
  const { rows } = await db.query<{ has_receipt: boolean; receipt: unknown }>(
    `SELECT COALESCE(result ? 'podcastTeaserReceipt',false) AS has_receipt,result->'podcastTeaserReceipt' AS receipt
     FROM agent_jobs WHERE id=$1 AND specialist='podcast-recording-teaser-writer' AND subject_type='podcast-episode'
       AND subject_id=$2 AND assignment_id IS NULL AND status='running' AND attempts=$3`,
    [worker.jobId, episodeId, worker.attempt]);
  if (!rows[0]) throw new ConflictError('The recording teaser job is no longer current.', 'PODCAST_RECEIPT_MISSING');
  if (!rows[0].has_receipt) return null;
  const value = rows[0].receipt;
  if (!value || typeof value !== 'object' || Array.isArray(value) || !('episodeId' in value) || value.episodeId !== episodeId
    || !('revision' in value) || typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 1) {
    throw new ConflictError('The recording teaser receipt is invalid; the draft was not regenerated.', 'PODCAST_RECEIPT_INVALID');
  }
  return { episodeId, revision: value.revision };
}

export async function saveTeaserReceipt(client: PoolClient, worker: WorkerIdentity, receipt: TeaserReceipt): Promise<void> {
  const { rowCount } = await client.query(
    `UPDATE agent_jobs SET result=jsonb_set(COALESCE(result,'{}'::jsonb),'{podcastTeaserReceipt}',$3::jsonb),updated_at=clock_timestamp()
     WHERE id=$1 AND specialist='podcast-recording-teaser-writer' AND subject_type='podcast-episode' AND subject_id=$4
       AND assignment_id IS NULL AND status='running' AND attempts=$2 AND lease_until>clock_timestamp()
       AND result->'podcastTeaserReceipt' IS NULL`,
    [worker.jobId, worker.attempt, JSON.stringify(receipt), receipt.episodeId]);
  if (!rowCount) throw new ConflictError('The teaser save receipt could not be recorded; the draft was not changed.', 'PODCAST_RECEIPT_CONFLICT');
}
