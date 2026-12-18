import { Router, type RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { getDb as defaultGetDb } from '../db/db.js';
import type { Pool } from 'pg';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { ValidationError } from '../types/errors.js';
import { env } from '../config/env.js';
import { object, parseJob, revision, text, uuid, JOB_LIMITS } from '../jobs/contracts.js';
import { decideRun, enqueue, getJob, getRun, listAuditEvents, listJobs, listRuns, pauseJob, reconcileRun, retryRun, saveJob } from '../jobs/store.js';
import { nextOccurrence } from '../jobs/schedule.js';
import { listBuiltinRoutines, listInternalRoutines, saveBuiltinRoutine } from '../jobs/builtinRoutines.js';
import { confirmProposal, listPendingProposals, pendingProposalOperation, rejectProposal } from '../jobs/proposals.js';
import { claimDeviceWork, knownDeviceTranscripts, listDevices, submitDeviceResult } from '../jobs/devices.js';

/** Confirmations a development server may apply: settings and content changes, never job runs or approvals. */
const DEVELOPMENT_PROPOSALS = new Set(['feed-settings', 'save', 'builtin-settings', 'feature-guidance', 'feature-guidance-create',
  'memory-create', 'memory-update', 'blog-publish', 'watchlist-update', 'watchlist-draft-update', 'new-watchlist-draft-update']);

export function createJobsRouter(getDb: () => Pool = defaultGetDb): Router {
const jobsRouter = Router();
const route = (action: (req: Parameters<RequestHandler>[0]) => unknown): RequestHandler => (req, res, next) => {
  void Promise.resolve().then(() => action(req)).then(data => res.json({ success: true, data })).catch(next);
};
const actor = (req: Parameters<RequestHandler>[0]): string => (req as AuthenticatedRequest).userId;
const paging = (v: unknown): number => {
  const n = Number(v ?? 0);
  if (!Number.isInteger(n) || n < 0 || n > JOB_LIMITS.historyOffset) throw new ValidationError('Invalid history offset.');
  return n;
};
function production(): void {
  if (env.NODE_ENV !== 'production') throw new ValidationError('Managed job execution is disabled on development servers. Use isolated tests or the production Jobs screen.');
}

jobsRouter.get('/', route(() => listJobs(getDb())));
jobsRouter.get('/builtin', route(() => listBuiltinRoutines(getDb())));
jobsRouter.get('/internal', route(() => listInternalRoutines(getDb())));
jobsRouter.put('/builtin/:id', route(req => saveBuiltinRoutine(getDb(), text(req.params.id, 'routine ID', JOB_LIMITS.name), req.body, actor(req))));
jobsRouter.get('/devices', route(() => listDevices(getDb())));
jobsRouter.get('/proposals', route(async req => {
  const session = text(req.query.sessionId ?? '', 'chat session');
  if (!session) return [];
  return listPendingProposals(getDb(), session);
}));
jobsRouter.post('/proposals/:id/confirm', route(async req => {
  const id = uuid(req.params.id);
  const db = getDb();
  if (env.isDevelopment) {
    if (!DEVELOPMENT_PROPOSALS.has(String(await pendingProposalOperation(db, id)))) production();
  } else production();
  return confirmProposal(db, id, actor(req), req.body);
}));
jobsRouter.post('/proposals/:id/reject', route(async req => {
  await rejectProposal(getDb(), uuid(req.params.id));
  return { rejected: true };
}));
jobsRouter.post('/', route(req => {
  const b = object(req.body);
  return saveJob(getDb(), undefined, 0, b.definition, b.enabled === true, actor(req));
}));
jobsRouter.put('/:id', route(req => {
  const b = object(req.body);
  return saveJob(getDb(), uuid(req.params.id), revision(b.revision), b.definition, b.enabled === true, actor(req));
}));
jobsRouter.post('/:id/pause', route(async req => { await pauseJob(getDb(), uuid(req.params.id), actor(req)); return { paused: true }; }));
jobsRouter.post('/:id/archive', route(async req => { await pauseJob(getDb(), uuid(req.params.id), actor(req), true); return { archived: true }; }));
jobsRouter.post('/:id/run', route(async req => {
  production();
  const job = await getJob(getDb(), uuid(req.params.id));
  return enqueue(getDb(), job, new Date(), `manual:${randomUUID()}`, object(req.body).preview === true, actor(req));
}));
jobsRouter.post('/schedule-preview', route(req => {
  const d = parseJob(object(req.body).definition);
  let at = new Date();
  return Array.from({ length: 5 }, () => { at = nextOccurrence(d.schedule, at); return at.toISOString(); });
}));
jobsRouter.get('/runs', route(async req => {
  const jobId = req.query.jobId ? uuid(req.query.jobId) : undefined;
  const status = req.query.status ? text(req.query.status, 'status', JOB_LIMITS.status) : undefined;
  let from: string | undefined;
  if (req.query.from) {
    from = text(req.query.from, 'from date', JOB_LIMITS.dateInput);
    if (!Number.isFinite(Date.parse(from))) throw new ValidationError('Invalid history date.');
  }
  const offset = paging(req.query.offset);
  return listRuns(getDb(), { jobId, status, from }, offset);
}));
jobsRouter.get('/runs/:runId', route(req => getRun(getDb(), uuid(req.params.runId))));
jobsRouter.post('/runs/:runId/decision', route(async req => {
  production();
  const b = object(req.body);
  if (typeof b.approve !== 'boolean') throw new ValidationError('Choose approve or reject.');
  await decideRun(getDb(), uuid(req.params.runId), b.approve, actor(req));
  return getRun(getDb(), uuid(req.params.runId));
}));
jobsRouter.post('/runs/:runId/retry', route(async req => {
  production(); await retryRun(getDb(), uuid(req.params.runId), actor(req)); return { queued: true };
}));
jobsRouter.post('/runs/:runId/reconcile', route(async req => {
  production();
  return reconcileRun(getDb(), uuid(req.params.runId), req.body, actor(req));
}));
jobsRouter.get('/audit', route(async req => {
  const jobId = req.query.jobId ? uuid(req.query.jobId) : null;
  const from = req.query.from ? text(req.query.from, 'from date', JOB_LIMITS.dateInput) : null;
  if (from && !Number.isFinite(Date.parse(from))) throw new ValidationError('Invalid audit date.');
  const event = req.query.status ? text(req.query.status, 'event status', JOB_LIMITS.status) : null;
  return listAuditEvents(getDb(), jobId, paging(req.query.offset), from, event);
}));

jobsRouter.post('/desktop/claim', route(async req => {
  production();
  const b = object(req.body);
  const deviceId = text(b.deviceId, 'device ID', JOB_LIMITS.name);
  const name = text(b.deviceName, 'device name', JOB_LIMITS.name);
  if (!deviceId || !Array.isArray(b.folders) || b.folders.length > JOB_LIMITS.folderCount) throw new ValidationError('Invalid device registration.');
  const folders = b.folders.map(f => { const folder = object(f); return { id: text(folder.id, 'folder ID'), path: text(folder.path, 'folder path'), name: text(folder.name, 'folder name') }; });
  return claimDeviceWork(getDb(), deviceId, name, folders);
}));
jobsRouter.post('/desktop/transcripts/known', route(async req => {
  production();
  const deviceId = text(object(req.body).deviceId, 'device ID', JOB_LIMITS.name);
  return knownDeviceTranscripts(getDb(), deviceId);
}));
jobsRouter.post('/desktop/:runId/result', route(async req => {
  production();
  const db = getDb();
  const b = object(req.body);
  const id = uuid(req.params.runId);
  const lease = uuid(b.lease);
  const deviceId = text(b.deviceId, 'device ID');
  return submitDeviceResult(db, id, lease, deviceId, b);
}));
return jobsRouter;
}
export const jobsRouter = createJobsRouter();
