import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { recordAiDecision } from '../ai/aiLedger.js';
import { createMemory, listMemories, parseMemoryPatch, updateMemory } from '../ai/athenaMemory.js';
import { withMemoryCreation, withMemoryMutation } from '../ai/memoryLeases.js';
import { feedId } from '../publishing/contracts.js';
import { saveFeed } from '../publishing/store.js';
import { saveWatchlist } from '../services/discoverWatchlists.js';
import { applyNewWatchlistDraftProposal, applySharedWatchlistDraftProposal, withWatchlistMutation } from '../services/watchlistDrafts.js';
import { sendNoteToBlog } from '../services/noteBlogPackage.js';
import { ConflictError, KnowledgeHubError, ValidationError } from '../types/errors.js';
import { saveBuiltinRoutine } from './builtinRoutines.js';
import { object, revision, text, uuid, JOB_LIMITS } from './contracts.js';
import { decideRun, enqueue, getJob, getRun, saveJob } from './store.js';

export async function listPendingProposals(db: Pool, sessionId: string): Promise<Record<string, unknown>[]> {
  return (await db.query<Record<string, unknown>>(`SELECT id,payload,created_at AS "createdAt" FROM managed_job_proposals
    WHERE session_id=$1 AND status='pending' ORDER BY created_at DESC LIMIT 10`, [sessionId])).rows;
}

/** The operation of a proposal that is still pending, read without claiming it. */
export async function pendingProposalOperation(db: Pool, id: string): Promise<unknown> {
  const pending = await db.query<{ payload: Record<string, unknown> }>("SELECT payload FROM managed_job_proposals WHERE id=$1 AND status='pending'", [id]);
  return pending.rows[0]?.payload.operation;
}

/** Claims a pending proposal and applies it once; any failure leaves the proposal failed rather than pending. */
export async function confirmProposal(db: Pool, id: string, actor: string, body: unknown): Promise<unknown> {
  const proposed = await db.query<{ payload: Record<string, unknown>; sessionId: string | null }>(
    `UPDATE managed_job_proposals SET status='confirming' WHERE id=$1 AND status='pending' RETURNING payload, session_id::text AS "sessionId"`, [id]);
  const p = proposed.rows[0]?.payload;
  if (!p) throw new ConflictError('Proposal already handled.', 'JOB_CONFLICT');
  try {
    let result: unknown;
    if (p.operation === 'feed-settings') result = await saveFeed(db, feedId(p.id), p.revision, p.enabled, p.policy, `chat:${actor}`);
    else if (p.operation === 'builtin-settings') result = await saveBuiltinRoutine(db, text(p.id, 'routine ID', JOB_LIMITS.name), p, `chat:${actor}`);
    else if (p.operation === 'feature-guidance' || p.operation === 'memory-update') {
      result = await withMemoryMutation(db, uuid(p.id), { type: 'editor' },
        client => updateMemory(client, uuid(p.id), parseMemoryPatch(object(p.patch)), revision(p.revision)));
      if (!result) throw new ConflictError('Guidance changed or was removed. Request a new proposal.', 'MEMORY_CONFLICT');
    }
    else if (p.operation === 'memory-create') {
      const kind = p.kind === 'rule' ? 'rule' : 'instruction';
      const scopeType = (['global', 'persona', 'project', 'output', 'agent'] as const).find(scope => scope === p.scopeType);
      if (!scopeType || p.kind !== kind) throw new ValidationError('Invalid memory proposal.');
      const content = text(p.content, 'instruction', JOB_LIMITS.prompt);
      const scopeValue = scopeType === 'global' ? null : text(p.scopeValue, 'scope value', JOB_LIMITS.name);
      if (!content || scopeType !== 'global' && !scopeValue) throw new ValidationError('Invalid memory proposal.');
      const sourceSessionId = proposed.rows[0]?.sessionId ?? null;
      result = await withMemoryCreation(db, client => createMemory(client, { kind, content, scopeType, scopeValue, origin: 'chat', sourceSessionId }));
    }
    else if (p.operation === 'blog-publish') {
      const { sent, missing } = await sendNoteToBlog(db, uuid(p.noteId), 'published');
      if (!sent.payload.success) throw new KnowledgeHubError(sent.payload.error.message, sent.httpStatus, sent.payload.error.code);
      result = { ...sent.payload.data, ...(missing.length > 0 ? { missingFields: missing } : {}) };
    }
    else if (p.operation === 'feature-guidance-create') {
      const feature = text(p.feature, 'operational guidance');
      const content = text(p.content, 'guidance');
      result = await withMemoryCreation(db, async client => {
        const existing = (await listMemories(client)).some(memory =>
          memory.kind === 'instruction' && memory.scopeType === 'feature' && memory.scopeValue === feature);
        if (existing) throw new ConflictError('Guidance now exists. Open Skills and request an update instead.', 'MEMORY_CONFLICT');
        return createMemory(client, {
          kind: 'instruction',
          content,
          scopeType: 'feature',
          scopeValue: feature,
          origin: 'chat',
        });
      });
    }
    else if (p.operation === 'watchlist-update') {
      const watchlist = uuid(p.id);
      result = await withWatchlistMutation(db, watchlist, {},
        client => saveWatchlist(client, p.config, watchlist, revision(p.revision)));
    }
    else if (p.operation === 'watchlist-draft-update') {
      const b = object(body ?? {});
      result = await applySharedWatchlistDraftProposal(db, uuid(p.id), p.revision, p.sequence, p.version, p.current, p.draft,
        b.editToken === undefined ? undefined : uuid(b.editToken));
    }
    else if (p.operation === 'new-watchlist-draft-update') {
      if (p.owner !== actor) throw new ValidationError('This draft proposal belongs to another user.');
      const b = object(body ?? {});
      result = await applyNewWatchlistDraftProposal(db, actor, p.sequence, p.version, p.current, p.draft,
        b.editToken === undefined ? undefined : uuid(b.editToken));
    }
    else if (p.operation === 'save') result = await saveJob(db, p.id ? uuid(p.id) : undefined, p.id ? revision(p.revision) : 0, p.definition, p.enabled === true, `chat:${actor}`);
    else if (p.operation === 'approve') { await decideRun(db, uuid(p.runId), true, `chat:${actor}`); result = await getRun(db, uuid(p.runId)); }
    else if (p.operation === 'run') {
      const job = await getJob(db, uuid(p.id));
      if (job.revision !== p.revision) throw new ConflictError('Job changed; request a new run confirmation.', 'JOB_CONFLICT');
      result = await enqueue(db, job, new Date(), `manual:${randomUUID()}`, p.preview === true, `chat:${actor}`);
    }
    else throw new ValidationError('Unknown proposal operation.');
    await db.query("UPDATE managed_job_proposals SET status='confirmed' WHERE id=$1", [id]);
    recordAiDecision(db, { kind: 'confirm', agent: 'athena', targetType: 'job-proposal', targetId: id, details: { proposal: p } });
    return result;
  } catch (error) {
    await db.query("UPDATE managed_job_proposals SET status='failed' WHERE id=$1", [id]);
    throw error;
  }
}

export async function rejectProposal(db: Pool, id: string): Promise<void> {
  const rejected = await db.query<{ payload: Record<string, unknown> }>(
    "UPDATE managed_job_proposals SET status='rejected' WHERE id=$1 AND status='pending' RETURNING payload", [id]);
  if (rejected.rows[0]) recordAiDecision(db, { kind: 'reject', agent: 'athena', targetType: 'job-proposal', targetId: id, details: { proposal: rejected.rows[0].payload } });
}
