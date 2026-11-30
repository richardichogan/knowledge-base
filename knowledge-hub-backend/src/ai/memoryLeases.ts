import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { ConflictError, ValidationError } from '../types/errors.js';
import type { MemoryScopeType } from './athenaMemory.js';

const LEASE_SECONDS = 90;

export interface SharedMemoryDraft {
  content: string;
  scopeType: MemoryScopeType;
  scopeValue: string;
  revision: number;
  sequence: number;
}

interface DraftRow {
  memory_id: string;
  token: string;
  content: string;
  scope_type: MemoryScopeType;
  scope_value: string;
  revision: number;
  sequence: string | number;
}

function draftFromRow(row: DraftRow): SharedMemoryDraft {
  return { content: row.content, scopeType: row.scope_type, scopeValue: row.scope_value,
    revision: row.revision, sequence: Number(row.sequence) };
}

function parseDraft(value: unknown): SharedMemoryDraft {
  if (!value || typeof value !== 'object') throw new ValidationError('A memory draft is required.');
  const input = value as Record<string, unknown>;
  const scopeType = (['global', 'persona', 'project', 'output', 'agent', 'feature', 'skill'] as const).find(scope => scope === input.scopeType);
  if (typeof input.content !== 'string' || typeof input.scopeValue !== 'string' || !scopeType
    || !Number.isSafeInteger(input.revision) || Number(input.revision) < 1
    || !Number.isSafeInteger(input.sequence) || Number(input.sequence) < 1) {
    throw new ValidationError('The memory draft is invalid.');
  }
  return { content: input.content, scopeType, scopeValue: input.scopeValue,
    revision: Number(input.revision), sequence: Number(input.sequence) };
}

export async function listSharedMemoryDrafts(db: Pool): Promise<Array<{ memoryId: string; draft: SharedMemoryDraft }>> {
  const { rows } = await db.query<DraftRow>('SELECT * FROM athena_memory_drafts ORDER BY updated_at DESC');
  return rows.map(row => ({ memoryId: row.memory_id, draft: draftFromRow(row) }));
}

export async function saveSharedMemoryDraft(db: Pool, memoryId: string, token: string, value: unknown): Promise<void> {
  const draft = parseDraft(value);
  await transaction(db, async client => {
    const lease = await client.query("SELECT 1 FROM athena_memory_edit_leases WHERE kind='edit' AND memory_id::text=$1 AND token::text=$2", [memoryId, token]);
    if (!lease.rowCount) throw new ConflictError('Edit protection was lost. Your local draft has not been discarded.', 'MEMORY_EDIT_EXPIRED');
    const saved = await client.query(`INSERT INTO athena_memory_drafts(memory_id,token,content,scope_type,scope_value,revision,sequence)
      VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(memory_id) DO UPDATE SET content=EXCLUDED.content,scope_type=EXCLUDED.scope_type,
        scope_value=EXCLUDED.scope_value,revision=EXCLUDED.revision,sequence=EXCLUDED.sequence,updated_at=NOW()
      WHERE athena_memory_drafts.token=EXCLUDED.token AND (athena_memory_drafts.sequence<EXCLUDED.sequence OR
        (athena_memory_drafts.sequence=EXCLUDED.sequence AND athena_memory_drafts.content=EXCLUDED.content
          AND athena_memory_drafts.scope_type=EXCLUDED.scope_type AND athena_memory_drafts.scope_value=EXCLUDED.scope_value
          AND athena_memory_drafts.revision=EXCLUDED.revision))
      RETURNING memory_id`, [memoryId, token, draft.content, draft.scopeType, draft.scopeValue, draft.revision, draft.sequence]);
    if (!saved.rowCount) throw new ConflictError('A newer shared draft already exists. Your local draft has not been discarded.', 'MEMORY_DRAFT_CONFLICT');
  });
}

export async function discardSharedMemoryDraft(db: Pool, memoryId: string, token: string, sequence: number): Promise<void> {
  if (!Number.isSafeInteger(sequence) || sequence < 1) throw new ValidationError('A current draft sequence is required.');
  await transaction(db, async client => {
    const removed = await client.query(`DELETE FROM athena_memory_drafts WHERE memory_id::text=$1 AND token::text=$2 AND sequence=$3
      AND EXISTS (SELECT 1 FROM athena_memory_edit_leases WHERE kind='edit' AND memory_id::text=$1 AND token::text=$2) RETURNING memory_id`,
    [memoryId, token, sequence]);
    if (!removed.rowCount) throw new ConflictError('The shared draft changed or edit protection was lost. Reload before discarding it.', 'MEMORY_DRAFT_CONFLICT');
    await client.query("DELETE FROM athena_memory_edit_leases WHERE kind='edit' AND memory_id::text=$1 AND token::text=$2", [memoryId, token]);
  });
}

async function transaction<T>(db: Pool, action: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('athena-memory-edit-leases'))");
    await client.query('DELETE FROM athena_memory_edit_leases WHERE expires_at <= NOW()');
    const result = await action(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function beginMemoryTurn(db: Pool): Promise<string> {
  const token = randomUUID();
  await transaction(db, async client => {
    await client.query(`INSERT INTO athena_memory_edit_leases(token,kind,expires_at)
      VALUES($1,'turn',NOW() + $2 * INTERVAL '1 second')`, [token, LEASE_SECONDS]);
  });
  return token;
}

export async function acquireMemoryEdit(db: Pool, memoryId: string, takeover = false): Promise<{ token: string; draft: SharedMemoryDraft | null }> {
  return transaction(db, async client => {
    const running = await client.query("SELECT 1 FROM athena_memory_edit_leases WHERE kind='turn' LIMIT 1");
    if (running.rowCount) throw new ConflictError('Wait for Athena’s active conversation turns to finish before editing.', 'MEMORY_TURN_ACTIVE');
    const existing = await client.query('SELECT 1 FROM athena_memories WHERE id::text=$1', [memoryId]);
    if (!existing.rowCount) throw new ConflictError('This entry was removed. Reload Memory.', 'MEMORY_CONFLICT');
    const editing = await client.query("SELECT 1 FROM athena_memory_edit_leases WHERE kind='edit' AND memory_id::text=$1", [memoryId]);
    const drafts = await client.query<DraftRow>('SELECT * FROM athena_memory_drafts WHERE memory_id::text=$1', [memoryId]);
    if ((editing.rowCount || drafts.rowCount) && !takeover) {
      throw new ConflictError('This entry has an existing edit or saved draft. Confirm takeover to restore it.', 'MEMORY_EDIT_ACTIVE');
    }
    if (takeover) await client.query("DELETE FROM athena_memory_edit_leases WHERE kind='edit' AND memory_id::text=$1", [memoryId]);
    const token = randomUUID();
    await client.query(`INSERT INTO athena_memory_edit_leases(token,kind,memory_id,expires_at)
      VALUES($1,'edit',$2,NOW() + $3 * INTERVAL '1 second')`, [token, memoryId, LEASE_SECONDS]);
    if (drafts.rows[0]) await client.query('UPDATE athena_memory_drafts SET token=$2 WHERE memory_id::text=$1', [memoryId, token]);
    return { token, draft: drafts.rows[0] ? draftFromRow(drafts.rows[0]) : null };
  });
}

export async function renewMemoryLease(db: Pool, token: string, kind: 'edit' | 'turn'): Promise<boolean> {
  const result = await db.query(`UPDATE athena_memory_edit_leases
    SET expires_at=NOW() + $3 * INTERVAL '1 second'
    WHERE token::text=$1 AND kind=$2 AND expires_at>NOW()`, [token, kind, LEASE_SECONDS]);
  return (result.rowCount ?? 0) > 0;
}

export async function releaseMemoryLease(db: Pool, token: string, kind: 'edit' | 'turn'): Promise<void> {
  await db.query('DELETE FROM athena_memory_edit_leases WHERE token::text=$1 AND kind=$2', [token, kind]);
}

export async function memoryTurnsActive(db: Pool): Promise<boolean> {
  const result = await db.query("SELECT 1 FROM athena_memory_edit_leases WHERE kind='turn' AND expires_at>NOW() LIMIT 1");
  return (result.rowCount ?? 0) > 0;
}

export async function withMemoryCreation<T>(db: Pool, action: (client: PoolClient) => Promise<T>): Promise<T> {
  return transaction(db, async client => {
    const turn = await client.query("SELECT 1 FROM athena_memory_edit_leases WHERE kind='turn' LIMIT 1");
    if (turn.rowCount) throw new ConflictError('Wait for Athena’s active conversation turns to finish before changing this entry.', 'MEMORY_TURN_ACTIVE');
    return action(client);
  });
}

export async function withMemoryMutation<T>(
  db: Pool, memoryId: string, actor: { type: 'editor'; token?: string; draftSequence?: number;
    draftContent?: string; draftRevision?: number; draftScopeType?: MemoryScopeType; draftScopeValue?: string | null } | { type: 'athena'; token?: string },
  action: (client: PoolClient) => Promise<T>,
): Promise<T> {
  return transaction(db, async client => {
    if (actor.type === 'athena') {
      const turn = actor.token && await client.query("SELECT 1 FROM athena_memory_edit_leases WHERE kind='turn' AND token::text=$1", [actor.token]);
      if (!turn || !turn.rowCount) throw new ConflictError('The conversation’s memory protection expired. Start a new turn before changing this entry.', 'MEMORY_TURN_EXPIRED');
    } else {
      const turn = await client.query("SELECT 1 FROM athena_memory_edit_leases WHERE kind='turn' LIMIT 1");
      if (turn.rowCount) throw new ConflictError('Wait for Athena’s active conversation turns to finish before changing this entry.', 'MEMORY_TURN_ACTIVE');
    }
    const edit = await client.query<{ token: string }>("SELECT token::text FROM athena_memory_edit_leases WHERE kind='edit' AND memory_id::text=$1", [memoryId]);
    if (edit.rows[0] && (actor.type !== 'editor' || edit.rows[0].token !== actor.token)) {
      throw new ConflictError('This entry has an unsaved edit. Save or cancel it before changing the entry.', 'MEMORY_EDIT_ACTIVE');
    }
    if (actor.type === 'editor' && actor.token && edit.rows[0]?.token !== actor.token) {
      throw new ConflictError('Your edit lease expired. Copy your draft and reopen the entry before saving.', 'MEMORY_EDIT_EXPIRED');
    }
    const drafts = await client.query<DraftRow>('SELECT * FROM athena_memory_drafts WHERE memory_id::text=$1', [memoryId]);
    const draft = drafts.rows[0];
    if (draft && (actor.type !== 'editor' || draft.token !== actor.token || Number(draft.sequence) !== actor.draftSequence
      || draft.content.trim() !== actor.draftContent || draft.revision !== actor.draftRevision
      || actor.draftScopeType !== draft.scope_type
      || actor.draftScopeValue !== (draft.scope_type === 'global' ? null : draft.scope_value.trim() || null))) {
      throw new ConflictError('This entry has a saved draft. Restore it before changing the entry.', 'MEMORY_EDIT_ACTIVE');
    }
    const result = await action(client);
    if (draft && result !== null && result !== false) {
      await client.query('DELETE FROM athena_memory_drafts WHERE memory_id::text=$1', [memoryId]);
      await client.query("DELETE FROM athena_memory_edit_leases WHERE kind='edit' AND memory_id::text=$1 AND token::text=$2", [memoryId, draft.token]);
    }
    return result;
  });
}
