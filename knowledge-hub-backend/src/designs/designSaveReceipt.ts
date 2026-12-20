import type { Pool, PoolClient } from 'pg';
import { currentAgentAttempt, lockAgentAttempt } from '../agents/attempt.js';
import { ConflictError } from '../types/errors.js';

export type DesignSaveReceipt =
  | { kind: 'spec'; designId: string; noteId: string; architectureNoteId: string | null; title: string; created: boolean;
      designRevision: number; notes: Array<{ id: string; revision: number }>;
      sources: Array<{ id: string; role: string; revision: number }>; publish: string[] }
  | { kind: 'blueprint'; designId: string; artifactId: string; revision: number };

function validReceipt(value: unknown): value is DesignSaveReceipt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const receipt = value as Record<string, unknown>;
  if (typeof receipt['designId'] !== 'string') return false;
  if (receipt['kind'] === 'blueprint') return typeof receipt['artifactId'] === 'string'
    && Number.isSafeInteger(receipt['revision']) && Number(receipt['revision']) > 0;
  return receipt['kind'] === 'spec' && typeof receipt['noteId'] === 'string'
    && (receipt['architectureNoteId'] === null || typeof receipt['architectureNoteId'] === 'string')
    && typeof receipt['title'] === 'string' && typeof receipt['created'] === 'boolean'
    && Number.isSafeInteger(receipt['designRevision']) && Array.isArray(receipt['publish'])
    && receipt['publish'].every((id: unknown) => typeof id === 'string') && Array.isArray(receipt['notes'])
    && receipt['notes'].length > 0 && receipt['notes'].every((note: unknown) => !!note && typeof note === 'object'
      && !Array.isArray(note) && typeof (note as Record<string, unknown>)['id'] === 'string'
      && Number.isSafeInteger((note as Record<string, unknown>)['revision']))
    && Array.isArray(receipt['sources']) && receipt['sources'].every((source: unknown) => !!source && typeof source === 'object'
      && !Array.isArray(source) && typeof (source as Record<string, unknown>)['id'] === 'string'
      && typeof (source as Record<string, unknown>)['role'] === 'string'
      && Number.isSafeInteger((source as Record<string, unknown>)['revision']));
}

export async function readDesignSaveReceipt(db: Pool, designId: string, kind: DesignSaveReceipt['kind']): Promise<DesignSaveReceipt | null> {
  const attempt = currentAgentAttempt();
  if (!attempt) return null;
  const { rows } = await db.query<{ receipt: unknown }>(
    `SELECT result->'designSaveReceipt' AS receipt FROM agent_jobs
     WHERE id=$1 AND subject_type='design' AND subject_id=$2 AND assignment_id IS NULL AND specialist=$3`,
    [attempt.jobId, designId, kind === 'spec' ? 'spec-writer' : 'blueprint-designer'],
  );
  if (!rows[0]) throw new ConflictError('The Design job could not be found; its saved result cannot be recovered.', 'DESIGN_RECEIPT_MISSING');
  const receipt = rows[0].receipt;
  if (receipt == null) return null;
  if (!validReceipt(receipt) || receipt.designId !== designId || receipt.kind !== kind) {
    throw new ConflictError('The Design save receipt is invalid; the existing work was not overwritten.', 'DESIGN_RECEIPT_INVALID');
  }
  return receipt;
}

export async function saveDesignReceipt(client: PoolClient, receipt: DesignSaveReceipt): Promise<void> {
  const attempt = currentAgentAttempt();
  if (!attempt) return;
  await lockAgentAttempt(client);
  const { rowCount } = await client.query(
    `UPDATE agent_jobs SET result=jsonb_set(COALESCE(result,'{}'::jsonb),'{designSaveReceipt}',$2::jsonb),updated_at=clock_timestamp()
     WHERE id=$1 AND subject_type='design' AND subject_id=$3 AND assignment_id IS NULL AND specialist=$4
       AND result->'designSaveReceipt' IS NULL`,
    [attempt.jobId, JSON.stringify(receipt), receipt.designId, receipt.kind === 'spec' ? 'spec-writer' : 'blueprint-designer'],
  );
  if (!rowCount) throw new ConflictError('The Design save receipt could not be recorded; no Design changes were committed.', 'DESIGN_RECEIPT_CONFLICT');
}
