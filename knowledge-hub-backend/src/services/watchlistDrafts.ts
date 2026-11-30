import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { ConflictError, ValidationError } from '../types/errors.js';
import { getWatchlist, parseWatchlist, saveWatchlist, watchlistId } from './discoverWatchlists.js';
import type { Watchlist, WatchlistInput } from '../types/watchlists.js';

const LEASE_SECONDS = 90;
const MAX_DRAFT_BYTES = 100_000;

interface DraftRow {
  token: string;
  lease_active: boolean;
  draft: unknown;
  revision: number;
  sequence: string | number;
}

export interface SharedWatchlistDraft {
  draft: unknown;
  revision: number;
  savedRevision: number;
  sequence: number;
  version: string;
  leaseActive: boolean;
}

interface WatchlistDraft {
  config: WatchlistInput;
  criteria: string;
  links: string;
}

function draftRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('Invalid watchlist draft.');
  return value as Record<string, unknown>;
}

function isDraftConfig(value: unknown): value is WatchlistInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const config = value as Record<string, unknown>;
  if (!config['baseline'] || typeof config['baseline'] !== 'object' || Array.isArray(config['baseline'])) return false;
  const baseline = config['baseline'] as Record<string, unknown>;
  const strings = (item: unknown): item is string[] => Array.isArray(item) && item.every(value => typeof value === 'string');
  return typeof config['name'] === 'string' && typeof config['description'] === 'string' && typeof config['question'] === 'string'
    && (config['searchContext'] === undefined || typeof config['searchContext'] === 'string')
    && Array.isArray(config['entities']) && config['entities'].length >= 1 && config['entities'].length <= 20
    && config['entities'].every(value => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
      const entity = value as Record<string, unknown>;
      return typeof entity['name'] === 'string'
        && (entity['relationship'] === 'competitor' || entity['relationship'] === 'partner'
          || entity['relationship'] === 'platform-provider' || entity['relationship'] === 'market-reference');
    })
    && strings(config['criteria']) && strings(config['sourceIds']) && strings(config['projectIds'])
    && typeof baseline['text'] === 'string' && strings(baseline['links'])
    && (config['cadence'] === 'daily' || config['cadence'] === 'weekly') && typeof config['paused'] === 'boolean';
}

function parseDraft(value: unknown): WatchlistDraft {
  const draft = draftRecord(value);
  if (typeof draft['criteria'] !== 'string' || typeof draft['links'] !== 'string'
    || !isDraftConfig(draft['config']) || JSON.stringify(value).length > MAX_DRAFT_BYTES) {
    throw new ValidationError('Invalid watchlist draft.');
  }
  return { config: draft['config'], criteria: draft['criteria'], links: draft['links'] };
}

export async function readSharedWatchlistDraft(db: Pool, id: string): Promise<SharedWatchlistDraft | null> {
  const result = await db.query<{ draft: unknown; revision: number; saved_revision: number; sequence: string | number; lease_active: boolean; token: string }>(
    `SELECT d.draft,d.revision,d.sequence,d.token::text,d.lease_until>NOW() AS lease_active,w.revision AS saved_revision
     FROM discover_watchlist_drafts d JOIN discover_watchlists w ON w.id=d.watchlist_id
     WHERE d.watchlist_id=$1 AND d.draft IS NOT NULL`, [watchlistId(id)]);
  const row = result.rows[0];
  return row ? { draft: row.draft, revision: row.revision, savedRevision: row.saved_revision,
    sequence: Number(row.sequence), version: draftVersion(row.token, Number(row.sequence)), leaseActive: row.lease_active } : null;
}

export async function readNewWatchlistDraft(db: Pool, owner: string): Promise<Omit<SharedWatchlistDraft, 'revision' | 'savedRevision'> | null> {
  const result = await db.query<{ draft: unknown; sequence: string | number; lease_active: boolean; token: string }>(
    `SELECT draft,sequence,lease_until>NOW() AS lease_active,token::text FROM discover_new_watchlist_drafts
     WHERE owner_id=$1 AND draft IS NOT NULL`, [owner]);
  const row = result.rows[0];
  return row ? { draft: row.draft, sequence: Number(row.sequence), version: draftVersion(row.token, Number(row.sequence)),
    leaseActive: row.lease_active } : null;
}

function draftVersion(token: string, sequence: number): string {
  return createHash('sha256').update(`${token}:${sequence}`).digest('hex');
}

export function patchSharedWatchlistDraft(value: unknown, patch: unknown): WatchlistDraft {
  const draft = parseDraft(value);
  const fields = draftRecord(patch);
  const allowed = ['name', 'description', 'question', 'searchContext', 'entities', 'sourceIds', 'projectIds', 'cadence', 'paused',
    'criteria', 'baselineText', 'baselineLinks'];
  if (!Object.keys(fields).length || Object.keys(fields).some(key => !allowed.includes(key))) throw new ValidationError('Provide valid watchlist draft fields to change.');
  const { criteria, baselineText, baselineLinks, ...configFields } = fields;
  if (criteria !== undefined && typeof criteria !== 'string'
    || baselineText !== undefined && typeof baselineText !== 'string'
    || baselineLinks !== undefined && typeof baselineLinks !== 'string') throw new ValidationError('Draft text fields must be strings.');
  return parseDraft({
    config: { ...draft.config, ...configFields, baseline: { ...draft.config.baseline,
      ...(baselineText !== undefined && { text: baselineText }) } },
    criteria: criteria ?? draft.criteria,
    links: baselineLinks ?? draft.links,
  });
}

export async function applySharedWatchlistDraftProposal(db: Pool, id: string, revision: unknown, sequence: unknown, version: unknown,
  expected: unknown, replacement: unknown, editToken?: string): Promise<SharedWatchlistDraft> {
  if (!Number.isSafeInteger(revision) || Number(revision) < 1 || !Number.isSafeInteger(sequence) || Number(sequence) < 1
    || typeof version !== 'string' || !/^[a-f0-9]{64}$/.test(version)) {
    throw new ValidationError('The draft revision and sequence are required.');
  }
  const checkedExpected = parseDraft(expected);
  const checkedReplacement = parseDraft(replacement);
  return transaction(db, watchlistId(id), async client => {
    const current = await client.query<{ token: string }>('SELECT token::text FROM discover_watchlist_drafts WHERE watchlist_id=$1', [id]);
    if (!current.rows[0] || draftVersion(current.rows[0].token, Number(sequence)) !== version) {
      throw new ConflictError('The shared draft changed or was taken over. Read it again before proposing an edit.', 'WATCHLIST_DRAFT_CONFLICT');
    }
    const updated = await client.query<{ revision: number; saved_revision: number; sequence: string | number }>(`
      UPDATE discover_watchlist_drafts d SET draft=$5::jsonb,sequence=d.sequence+1,updated_at=NOW()
      FROM discover_watchlists w WHERE d.watchlist_id=$1 AND w.id=d.watchlist_id
        AND d.revision=$2 AND w.revision=$2 AND d.sequence=$3 AND d.draft=$4::jsonb AND d.token::text=$6
        AND (($7::text IS NULL AND d.lease_until<=NOW()) OR (d.lease_until>NOW() AND d.token::text=$7))
      RETURNING d.revision,w.revision AS saved_revision,d.sequence`,
    [id, revision, sequence, JSON.stringify(checkedExpected), JSON.stringify(checkedReplacement), current.rows[0].token, editToken ?? null]);
    const row = updated.rows[0];
    if (!row) throw new ConflictError('The shared draft changed or an editor is active. Read it again before proposing an edit.', 'WATCHLIST_DRAFT_CONFLICT');
    return { draft: checkedReplacement, revision: row.revision, savedRevision: row.saved_revision,
      sequence: Number(row.sequence), version: draftVersion(current.rows[0].token, Number(row.sequence)), leaseActive: editToken !== undefined };
  });
}

export async function applyNewWatchlistDraftProposal(db: Pool, owner: string, sequence: unknown, version: unknown,
  expected: unknown, replacement: unknown, editToken?: string): Promise<Omit<SharedWatchlistDraft, 'revision' | 'savedRevision'>> {
  if (!Number.isSafeInteger(sequence) || Number(sequence) < 1 || typeof version !== 'string' || !/^[a-f0-9]{64}$/.test(version)) {
    throw new ValidationError('The draft sequence and version are required.');
  }
  const checkedExpected = parseDraft(expected);
  const checkedReplacement = parseDraft(replacement);
  return transaction(db, `new:${owner}`, async client => {
    const current = await client.query<{ token: string }>('SELECT token::text FROM discover_new_watchlist_drafts WHERE owner_id=$1', [owner]);
    if (!current.rows[0] || draftVersion(current.rows[0].token, Number(sequence)) !== version) {
      throw new ConflictError('The shared draft changed or was taken over.', 'WATCHLIST_DRAFT_CONFLICT');
    }
    const updated = await client.query<{ sequence: string | number }>(`UPDATE discover_new_watchlist_drafts
      SET draft=$4::jsonb,sequence=sequence+1,updated_at=NOW()
      WHERE owner_id=$1 AND sequence=$2 AND draft=$3::jsonb AND token::text=$5
        AND (($6::text IS NULL AND lease_until<=NOW()) OR (lease_until>NOW() AND token::text=$6)) RETURNING sequence`,
    [owner, sequence, JSON.stringify(checkedExpected), JSON.stringify(checkedReplacement), current.rows[0].token, editToken ?? null]);
    if (!updated.rows[0]) throw new ConflictError('The shared draft changed or an editor is active.', 'WATCHLIST_DRAFT_CONFLICT');
    const next = Number(updated.rows[0].sequence);
    return { draft: checkedReplacement, sequence: next, version: draftVersion(current.rows[0].token, next), leaseActive: editToken !== undefined };
  });
}

async function transaction<T>(db: Pool, id: string, action: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('watchlist-edit'),hashtext($1))", [id]);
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

export async function acquireWatchlistEdit(db: Pool, id: string, takeover: boolean): Promise<{
  token: string; draft: unknown; revision: number; sequence: number;
}> {
  return transaction(db, id, async client => {
    const current = await client.query<{ revision: number }>('SELECT revision FROM discover_watchlists WHERE id=$1', [id]);
    if (!current.rows[0]) throw new ConflictError('The watchlist was removed.', 'WATCHLIST_CONFLICT');
    const result = await client.query<DraftRow>(`SELECT token::text,lease_until>NOW() AS lease_active,draft,revision,sequence
      FROM discover_watchlist_drafts WHERE watchlist_id=$1`, [id]);
    const previous = result.rows[0];
    if (previous && (previous.lease_active || previous.draft !== null) && !takeover) {
      throw new ConflictError('An edit or shared draft already exists. Confirm takeover to restore it.', 'WATCHLIST_EDIT_ACTIVE');
    }
    const token = randomUUID();
    const revision = previous?.draft !== null && previous !== undefined ? previous.revision : current.rows[0].revision;
    await client.query(`INSERT INTO discover_watchlist_drafts(watchlist_id,token,lease_until,draft,revision,sequence)
      VALUES($1,$2,NOW()+$3*INTERVAL '1 second',$4::jsonb,$5,$6)
      ON CONFLICT(watchlist_id) DO UPDATE SET token=EXCLUDED.token,lease_until=EXCLUDED.lease_until,updated_at=NOW()`,
    [id, token, LEASE_SECONDS, previous?.draft == null ? null : JSON.stringify(previous.draft), revision, previous?.sequence ?? 0]);
    return { token, draft: previous?.draft ?? null, revision, sequence: Number(previous?.sequence ?? 0) };
  });
}

export async function renewWatchlistEdit(db: Pool, id: string, token: string): Promise<void> {
  const result = await db.query(`UPDATE discover_watchlist_drafts SET lease_until=NOW()+$3*INTERVAL '1 second'
    WHERE watchlist_id=$1 AND token::text=$2 AND lease_until>NOW() RETURNING watchlist_id`, [id, token, LEASE_SECONDS]);
  if (!result.rowCount) throw new ConflictError('Watchlist edit protection expired or was taken over.', 'WATCHLIST_EDIT_EXPIRED');
}

export async function saveWatchlistDraft(db: Pool, id: string, token: string, value: unknown, revision: unknown, sequence: unknown): Promise<void> {
  if (!Number.isSafeInteger(revision) || Number(revision) < 1 || !Number.isSafeInteger(sequence) || Number(sequence) < 1) {
    throw new ValidationError('Invalid watchlist draft.');
  }
  const draft = parseDraft(value);
  await transaction(db, id, async client => {
    const result = await client.query(`UPDATE discover_watchlist_drafts SET draft=$3::jsonb,revision=$4,sequence=$5,updated_at=NOW()
      WHERE watchlist_id=$1 AND token::text=$2 AND lease_until>NOW()
        AND (sequence<$5 OR (sequence=$5 AND draft=$3::jsonb AND revision=$4)) RETURNING watchlist_id`,
    [id, token, JSON.stringify(draft), revision, sequence]);
    if (!result.rowCount) throw new ConflictError('Watchlist draft protection was lost or a newer draft exists.', 'WATCHLIST_EDIT_EXPIRED');
  });
}

export async function releaseWatchlistEdit(db: Pool, id: string, token: string): Promise<void> {
  await transaction(db, id, async client => {
    await client.query('DELETE FROM discover_watchlist_drafts WHERE watchlist_id=$1 AND token::text=$2 AND draft IS NULL', [id, token]);
    await client.query('UPDATE discover_watchlist_drafts SET lease_until=NOW() WHERE watchlist_id=$1 AND token::text=$2', [id, token]);
  });
}

export async function acquireNewWatchlistEdit(db: Pool, owner: string, creationToken: string, takeover: boolean): Promise<{
  token: string; creationToken: string; draft: unknown; sequence: number;
}> {
  watchlistId(creationToken);
  return transaction(db, `new:${owner}`, async client => {
    const result = await client.query<DraftRow & { creation_token: string }>(
      `SELECT token::text,creation_token::text,lease_until>NOW() AS lease_active,draft,0 AS revision,sequence
       FROM discover_new_watchlist_drafts WHERE owner_id=$1`, [owner]);
    const previous = result.rows[0];
    if (previous && (previous.lease_active || previous.draft !== null) && !takeover) {
      throw new ConflictError('A new watchlist edit or shared draft already exists. Confirm takeover to restore it.', 'WATCHLIST_EDIT_ACTIVE');
    }
    const token = randomUUID();
    const nextCreationToken = previous?.draft != null ? previous.creation_token : creationToken;
    await client.query(`INSERT INTO discover_new_watchlist_drafts(owner_id,token,creation_token,lease_until,draft,sequence)
      VALUES($1,$2,$3,NOW()+$4*INTERVAL '1 second',$5::jsonb,$6)
      ON CONFLICT(owner_id) DO UPDATE SET token=EXCLUDED.token,creation_token=EXCLUDED.creation_token,
        lease_until=EXCLUDED.lease_until,updated_at=NOW()`,
    [owner, token, nextCreationToken, LEASE_SECONDS, previous?.draft == null ? null : JSON.stringify(previous.draft), previous?.sequence ?? 0]);
    return { token, creationToken: nextCreationToken, draft: previous?.draft ?? null, sequence: Number(previous?.sequence ?? 0) };
  });
}

export async function renewNewWatchlistEdit(db: Pool, owner: string, token: string): Promise<void> {
  const result = await db.query(`UPDATE discover_new_watchlist_drafts SET lease_until=NOW()+$3*INTERVAL '1 second'
    WHERE owner_id=$1 AND token::text=$2 AND lease_until>NOW() RETURNING owner_id`, [owner, token, LEASE_SECONDS]);
  if (!result.rowCount) throw new ConflictError('New watchlist edit protection expired or was taken over.', 'WATCHLIST_EDIT_EXPIRED');
}

export async function saveNewWatchlistDraft(db: Pool, owner: string, token: string, creationToken: string, value: unknown, sequence: unknown): Promise<void> {
  if (!Number.isSafeInteger(sequence) || Number(sequence) < 1) throw new ValidationError('Invalid watchlist draft sequence.');
  watchlistId(creationToken);
  const draft = parseDraft(value);
  await transaction(db, `new:${owner}`, async client => {
    const result = await client.query(`UPDATE discover_new_watchlist_drafts SET draft=$3::jsonb,sequence=$4,creation_token=$5,updated_at=NOW()
      WHERE owner_id=$1 AND token::text=$2 AND lease_until>NOW()
        AND (sequence<$4 OR (sequence=$4 AND draft=$3::jsonb AND creation_token=$5::uuid)) RETURNING owner_id`,
    [owner, token, JSON.stringify(draft), sequence, creationToken]);
    if (!result.rowCount) throw new ConflictError('New watchlist draft protection was lost or a newer draft exists.', 'WATCHLIST_EDIT_EXPIRED');
  });
}

export async function releaseNewWatchlistEdit(db: Pool, owner: string, token: string): Promise<void> {
  await transaction(db, `new:${owner}`, async client => {
    await client.query('DELETE FROM discover_new_watchlist_drafts WHERE owner_id=$1 AND token::text=$2 AND draft IS NULL', [owner, token]);
    await client.query('UPDATE discover_new_watchlist_drafts SET lease_until=NOW() WHERE owner_id=$1 AND token::text=$2', [owner, token]);
  });
}

export async function discardNewWatchlistDraft(db: Pool, owner: string, token: string, sequence: unknown): Promise<void> {
  if (!Number.isSafeInteger(sequence) || Number(sequence) < 1) throw new ValidationError('A current draft sequence is required.');
  await transaction(db, `new:${owner}`, async client => {
    const result = await client.query(`DELETE FROM discover_new_watchlist_drafts
      WHERE owner_id=$1 AND token::text=$2 AND lease_until>NOW() AND sequence=$3 AND draft IS NOT NULL RETURNING owner_id`,
    [owner, token, sequence]);
    if (!result.rowCount) throw new ConflictError('The shared draft changed or edit protection was lost.', 'WATCHLIST_DRAFT_CONFLICT');
  });
}

export async function discardWatchlistDraft(db: Pool, id: string, token: string, sequence: unknown): Promise<void> {
  if (!Number.isSafeInteger(sequence) || Number(sequence) < 1) throw new ValidationError('A current draft sequence is required.');
  await transaction(db, id, async client => {
    const result = await client.query(`DELETE FROM discover_watchlist_drafts
      WHERE watchlist_id=$1 AND token::text=$2 AND lease_until>NOW() AND sequence=$3 AND draft IS NOT NULL RETURNING watchlist_id`,
    [id, token, sequence]);
    if (!result.rowCount) throw new ConflictError('The shared draft changed or edit protection was lost. Restore it before discarding.', 'WATCHLIST_DRAFT_CONFLICT');
  });
}

export async function withWatchlistMutation<T>(db: Pool, id: string, actor: { token?: string; sequence?: number; input?: unknown; revision?: unknown },
  action: (client: PoolClient) => Promise<T>): Promise<T> {
  return transaction(db, id, async client => {
    const result = await client.query<DraftRow>(`SELECT token::text,lease_until>NOW() AS lease_active,draft,revision,sequence
      FROM discover_watchlist_drafts WHERE watchlist_id=$1`, [id]);
    const current = result.rows[0];
    if (current && (current.lease_active || current.draft !== null)
      && (current.token !== actor.token || !current.lease_active || Number(current.sequence) !== actor.sequence)) {
      throw new ConflictError('This watchlist has a protected edit or shared draft.', 'WATCHLIST_EDIT_ACTIVE');
    }
    if (actor.token && (!current || current.token !== actor.token || !current.lease_active)) {
      throw new ConflictError('Watchlist edit protection expired or was taken over.', 'WATCHLIST_EDIT_EXPIRED');
    }
    if (current?.draft !== null && current?.draft !== undefined &&
      (current.revision !== actor.revision || JSON.stringify(watchlistInputFromDraft(current.draft)) !== JSON.stringify(parseWatchlist(actor.input)))) {
      throw new ConflictError('The shared draft differs from this save. Restore or synchronise it first.', 'WATCHLIST_DRAFT_CONFLICT');
    }
    const saved = await action(client);
    if (current && actor.token === current.token) await client.query('DELETE FROM discover_watchlist_drafts WHERE watchlist_id=$1', [id]);
    return saved;
  });
}

async function assertNoNewWatchlistDraft(client: PoolClient, owner: string): Promise<void> {
  const result = await client.query(`SELECT 1 FROM discover_new_watchlist_drafts
    WHERE owner_id=$1 AND (lease_until>NOW() OR draft IS NOT NULL)`, [owner]);
  if (result.rowCount) throw new ConflictError('A protected new watchlist draft exists. Restore it before creating another watchlist.', 'WATCHLIST_EDIT_ACTIVE');
}

export async function createWatchlistWithoutDraft(db: Pool, owner: string, input: unknown): Promise<Watchlist> {
  return transaction(db, `new:${owner}`, async client => {
    await assertNoNewWatchlistDraft(client, owner);
    return saveWatchlist(client, input);
  });
}

export async function createWatchlistOnce(db: Pool, token: string, input: unknown,
  edit?: { owner: string; token: string; sequence: number }, legacyOwner?: string): Promise<Watchlist> {
  watchlistId(token);
  const config = parseWatchlist(input);
  return transaction(db, `create:${token}`, async client => {
    const previous = await client.query<{ watchlist_id: string; same: boolean }>(
      'SELECT watchlist_id,config=$2::jsonb AS same FROM discover_watchlist_creations WHERE token=$1',
      [token, JSON.stringify(config)]);
    if (previous.rows[0]) {
      if (!previous.rows[0].same) throw new ConflictError(`An earlier request created watchlist ${previous.rows[0].watchlist_id}. Review it before saving this different draft.`, 'WATCHLIST_CREATION_CONFLICT');
      const saved = await getWatchlist(client, previous.rows[0].watchlist_id);
      if (saved.revision !== 1) throw new ConflictError(`An earlier request created watchlist ${saved.id}, which has since changed. Review it before saving this draft.`, 'WATCHLIST_CREATION_CONFLICT');
      if (edit) {
        await client.query("SELECT pg_advisory_xact_lock(hashtext('watchlist-edit'),hashtext($1))", [`new:${edit.owner}`]);
        const current = await client.query<{ draft: unknown }>(`SELECT draft FROM discover_new_watchlist_drafts
          WHERE owner_id=$1 AND token::text=$2 AND sequence=$3 AND creation_token=$4::uuid AND lease_until>NOW()`,
        [edit.owner, edit.token, edit.sequence, token]);
        if (current.rows[0]?.draft != null
          && JSON.stringify(watchlistInputFromDraft(current.rows[0].draft)) === JSON.stringify(config)) {
          await client.query('DELETE FROM discover_new_watchlist_drafts WHERE owner_id=$1 AND token::text=$2 AND sequence=$3',
            [edit.owner, edit.token, edit.sequence]);
        }
      }
      return saved;
    }
    const owner = edit?.owner ?? legacyOwner;
    if (owner) {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('watchlist-edit'),hashtext($1))", [`new:${owner}`]);
      if (!edit) await assertNoNewWatchlistDraft(client, owner);
    }
    if (edit) {
      const current = await client.query<{ draft: unknown; sequence: string | number; lease_active: boolean; creation_token: string; token: string }>(
        `SELECT draft,sequence,lease_until>NOW() AS lease_active,creation_token::text,token::text
         FROM discover_new_watchlist_drafts WHERE owner_id=$1`, [edit.owner]);
      const draft = current.rows[0];
      if (!draft || !draft.lease_active || draft.token !== edit.token || draft.creation_token !== token
        || Number(draft.sequence) !== edit.sequence || draft.draft === null
        || JSON.stringify(watchlistInputFromDraft(draft.draft)) !== JSON.stringify(config)) {
        throw new ConflictError('The shared new watchlist draft changed or edit protection was lost.', 'WATCHLIST_DRAFT_CONFLICT');
      }
    }
    const saved = await saveWatchlist(client, config);
    await client.query('INSERT INTO discover_watchlist_creations(token,config,watchlist_id) VALUES($1,$2::jsonb,$3)',
      [token, JSON.stringify(config), saved.id]);
    if (edit) await client.query('DELETE FROM discover_new_watchlist_drafts WHERE owner_id=$1 AND token::text=$2', [edit.owner, edit.token]);
    return saved;
  });
}

export function watchlistInputFromDraft(value: unknown): ReturnType<typeof parseWatchlist> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('Invalid watchlist draft.');
  const draft = value as { config?: Record<string, unknown>; criteria?: unknown; links?: unknown };
  if (!draft.config || typeof draft.criteria !== 'string' || typeof draft.links !== 'string') throw new ValidationError('Invalid watchlist draft.');
  const baseline = draft.config.baseline;
  if (!baseline || typeof baseline !== 'object' || Array.isArray(baseline)) throw new ValidationError('Invalid watchlist draft baseline.');
  const lines = (text: string): string[] => text.split('\n').map(line => line.trim()).filter(Boolean);
  const entities = Array.isArray(draft.config.entities)
    ? draft.config.entities.filter(entity => entity && typeof entity.name === 'string' && entity.name.trim()) : draft.config.entities;
  return parseWatchlist({ ...draft.config, entities, criteria: lines(draft.criteria), baseline: { ...baseline, links: lines(draft.links) } });
}
