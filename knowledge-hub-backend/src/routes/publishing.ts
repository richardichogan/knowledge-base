import { Router, type RequestHandler } from 'express';
import { recordAiDecision } from '../ai/aiLedger.js';
import type { Pool } from 'pg';
import { getDb as defaultGetDb } from '../db/db.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { env } from '../config/env.js';
import { object, text } from '../jobs/contracts.js';
import { ValidationError } from '../types/errors.js';
import { approvePackage, decideDraft, discardDraft, rejectDraftTopic, feeds, holdTopic, listDeliveryHistory, listPublishingAudit, listTopics, reassessTopic, releaseTopic, requestDraftReview, requestRegeneration, resumeHeldTopic, saveFeed, topicDetail } from '../publishing/store.js';
import { feedId, PUBLISH_LIMITS, uuid } from '../publishing/contracts.js';
import { assignDraftAccount, editDraft } from '../publishing/editorial.js';
import { reconcilePublishing } from '../publishing/reconcile.js';
import { listSchedule, refreshSchedule, type ScheduledPost } from '../publishing/schedule.js';
import type { ScheduledPodcastPost } from '../publishing/podcastCampaign.js';
import { createPodcastCampaignRouter } from './podcastCampaigns.js';
import { listPodcastSchedule } from '../publishing/podcastCampaignStore.js';
import { publishingRefreshStatus, startPublishingDraftRefresh } from '../publishing/refresh.js';
import { listPublishingContent } from '../publishing/content.js';
import { getPublishingPicks, holdColdDrafts, refreshPublishingPicks } from '../publishing/picks.js';
import { publishingEditorSnapshot, releasePublishingEditors, setPublishingEditorPresence } from '../publishing/editorPresence.js';
import { decideBlueskyReply, editBlueskyReply, listBlueskyReplyEditors, readBlueskyReply, readBlueskyReplyDelivery, releaseBlueskyReplyEditors, setBlueskyReplyEditor } from '../publishing/blueskyReplies.js';

export { reconcilePublishing };
export function publishingProduction(): void {
  if (env.NODE_ENV !== 'production' && !env.isDevelopment) throw new ValidationError('Publishing changes require an application server or an isolated production-mode test.');
}
export function createPublishingRouter(getDb: () => Pool = defaultGetDb): Router {
  const router = Router();
  router.use('/podcasts', createPodcastCampaignRouter(getDb));
  const actor = (req: Parameters<RequestHandler>[0]): string => (req as AuthenticatedRequest).userId;
  const route = (action: (req: Parameters<RequestHandler>[0]) => unknown): RequestHandler => (req, res, next) => {
    void Promise.resolve().then(() => action(req)).then(data => res.json({ success: true, data })).catch(next);
  };
  router.get('/feeds', route(() => feeds(getDb())));
  router.get('/drafts/refresh', route(() => publishingRefreshStatus(getDb())));
  router.get('/drafts/:id/editors', route(req => publishingEditorSnapshot(getDb(), uuid(req.params.id), actor(req))));
  router.post('/drafts/:id/editor-presence', route(async req => {
    const body = object(req.body);
    if (typeof body.open !== 'boolean') throw new ValidationError('Provide the editor state.');
    await setPublishingEditorPresence(getDb(), uuid(req.params.id), body.version, uuid(body.editorId), uuid(body.registrationId), actor(req), body.open);
    return { registered: body.open };
  }));
  router.post('/drafts/:id/editors/release', route(async req => {
    const body = object(req.body);
    if (!Array.isArray(body.editors)) throw new ValidationError('Provide the editor registrations to release.');
    const snapshot = body.editors.map(value => {
      const entry = object(value);
      return { editorId: uuid(entry.editorId), registrationId: uuid(entry.registrationId) };
    });
    await releasePublishingEditors(getDb(), uuid(req.params.id), actor(req), snapshot);
    return { released: true };
  }));
  router.post('/drafts/refresh', route(async req => {
    publishingProduction();
    await startPublishingDraftRefresh(getDb(), actor(req));
    return { started: true };
  }));
  router.post('/drafts/:id/discard', route(async req => {
    publishingProduction();
    await discardDraft(getDb(), uuid(req.params.id), object(object(req.body).versions), actor(req));
    recordAiDecision(getDb(), { kind: 'discard', fallbackAgent: 'publishing', targetType: 'publishing-draft', targetId: uuid(req.params.id) });
    return { discarded: true };
  }));
  router.post('/topics/:id/reject-draft', route(async req => {
    publishingProduction();
    const id = uuid(req.params.id);
    await rejectDraftTopic(getDb(), id, object(object(req.body).versions), actor(req));
    recordAiDecision(getDb(), { kind: 'discard', fallbackAgent: 'discovery-editorial-assessment', targetType: 'publishing-topic', targetId: id });
    return { rejected: true };
  }));
  const schedule = async (): Promise<(ScheduledPost | ScheduledPodcastPost)[]> => {
    const [regular, podcast] = await Promise.all([listSchedule(getDb()), listPodcastSchedule(getDb())]);
    return [...regular, ...podcast].sort((a, b) => (a.scheduledAt ?? 'z').localeCompare(b.scheduledAt ?? 'z'));
  };
  router.get('/schedule', route(schedule));
  router.get('/content', route(() => listPublishingContent(getDb())));
  router.get('/replies/:id', route(async req => {
    const id = uuid(req.params.id);
    const reply = await readBlueskyReply(getDb(), id);
    const delivery = await readBlueskyReplyDelivery(getDb(), id);
    return { reply, delivery };
  }));
  router.post('/replies/:id/editor-presence', route(async req => {
    const b = object(req.body);
    if (typeof b.open !== 'boolean') throw new ValidationError('Provide the editor state.');
    await setBlueskyReplyEditor(getDb(), uuid(req.params.id), b.version, uuid(b.editorId), uuid(b.registrationId), actor(req), b.open);
    return { registered: b.open };
  }));
  router.get('/replies/:id/editors', route(req => listBlueskyReplyEditors(getDb(), uuid(req.params.id), actor(req))));
  router.post('/replies/:id/editors/release', route(async req => {
    const b = object(req.body);
    if (!Array.isArray(b.editors)) throw new ValidationError('Provide the editor registrations to release.');
    const editors = b.editors.map(value => {
      const entry = object(value);
      return { editorId: uuid(entry.editorId), registrationId: uuid(entry.registrationId) };
    });
    await releaseBlueskyReplyEditors(getDb(), uuid(req.params.id), actor(req), editors);
    return { released: true };
  }));
  router.put('/replies/:id', route(async req => {
    publishingProduction();
    const b = object(req.body);
    await editBlueskyReply(getDb(), uuid(req.params.id), b.version, b.copy, actor(req));
    return { saved: true };
  }));
  router.post('/replies/:id/decision', route(async req => {
    publishingProduction();
    const b = object(req.body);
    if (b.action !== 'approve' && b.action !== 'reject') throw new ValidationError('Choose approve or reject.');
    return { status: await decideBlueskyReply(getDb(), uuid(req.params.id), b.version, b.action, actor(req)) };
  }));
  router.get('/picks', route(() => getPublishingPicks(getDb())));
  router.post('/picks/refresh', route(async () => {
    await refreshPublishingPicks(getDb(), 'manual'); return getPublishingPicks(getDb());
  }));
  router.post('/drafts/hold-cold', route(async req => {
    publishingProduction();
    const result = await holdColdDrafts(getDb(), actor(req));
    await refreshSchedule(getDb()); return result;
  }));
  router.post('/schedule/refresh', route(async () => {
    publishingProduction(); await refreshSchedule(getDb()); return schedule();
  }));
  router.put('/feeds/:id', route(async req => {
    publishingProduction(); const b = object(req.body);
    const saved = await saveFeed(getDb(), feedId(req.params.id), b.revision, b.enabled, b.policy, actor(req));
    await refreshSchedule(getDb()); return saved;
  }));
  router.get('/topics', route(req => {
    const offset = Number(req.query.offset ?? 0);
    if (!Number.isInteger(offset) || offset < 0 || offset > PUBLISH_LIMITS.historyOffset) throw new ValidationError('Invalid queue offset.');
    return listTopics(getDb(), offset, true);
  }));
  router.get('/topics/:id', route(req => topicDetail(getDb(), uuid(req.params.id))));
  router.post('/topics/:id/approve', route(async req => {
    publishingProduction(); const b = object(req.body); const versions = object(b.versions);
    await approvePackage(getDb(), uuid(req.params.id), { blog: versions.blog, linkedin: versions.linkedin }, actor(req));
    recordAiDecision(getDb(), { kind: 'approve', agent: 'discover-editorial', targetType: 'publishing-topic', targetId: uuid(req.params.id), details: { versions } });
    await refreshSchedule(getDb());
    return { saved: true };
  }));
  router.post('/topics/:id/decision', route(async req => {
    publishingProduction(); const b = object(req.body); const id = uuid(req.params.id);
    if (b.action === 'reassess') {
      if (!await reassessTopic(getDb(), id, actor(req))) throw new ValidationError('Only held topics without drafts can be reassessed; edit existing drafts instead.');
      recordAiDecision(getDb(), { kind: 'reassess', agent: 'discovery-editorial-assessment', targetType: 'publishing-topic', targetId: id });
    } else if (b.action === 'retry') {
      if (!await releaseTopic(getDb(), id, actor(req))) throw new ValidationError('Only a stopped package without an assigned slot, delivery attempt or rejected copy can be retried. Passed reviews and approvals are retained.');
      recordAiDecision(getDb(), { kind: 'retry', agent: 'discovery-editorial-assessment', targetType: 'publishing-topic', targetId: id });
    } else if (b.action === 'regenerate') {
      if (!await requestRegeneration(getDb(), id, actor(req))) throw new ValidationError('Only unfinished, unapproved copies in a package without an assigned slot or delivery attempt can be rewritten. Passed and approved copies are retained.');
      recordAiDecision(getDb(), { kind: 'regenerate', agent: 'discovery-editorial-assessment', targetType: 'publishing-topic', targetId: id });
    } else {
      if (!['hold', 'reject'].includes(String(b.action))) throw new ValidationError('Choose hold, reject, reassess, retry or regenerate.');
      const reason = text(b.reason ?? '', 'reason', PUBLISH_LIMITS.maxGuidance);
      await holdTopic(getDb(), id, b.action === 'reject', actor(req), reason);
      recordAiDecision(getDb(), { kind: String(b.action), agent: 'discovery-editorial-assessment', targetType: 'publishing-topic', targetId: id, note: reason });
    }
    await refreshSchedule(getDb());
    return topicDetail(getDb(), id);
  }));
  router.put('/drafts/:id', route(async req => {
    publishingProduction(); const b = object(req.body); await editDraft(getDb(), uuid(req.params.id), b.version, b.content, actor(req));
    await refreshSchedule(getDb()); return { saved: true };
  }));
  router.post('/drafts/:id/decision', route(async req => {
    publishingProduction(); const b = object(req.body); const id = uuid(req.params.id);
    if (!['approve', 'reject', 'hold', 'resume'].includes(String(b.action))) throw new ValidationError('Unknown draft decision.');
    const action = b.action as 'approve' | 'reject' | 'hold' | 'resume';
    const reason = text(b.reason ?? '', 'reason', PUBLISH_LIMITS.maxGuidance);
    await decideDraft(getDb(), id, b.version, action, actor(req), reason);
    recordAiDecision(getDb(), { kind: action, fallbackAgent: 'publishing', targetType: 'publishing-draft', targetId: id, note: reason, details: { version: b.version } });
    if (action === 'resume') {
      await resumeHeldTopic(getDb(), id);
    }
    await refreshSchedule(getDb());
    return { saved: true };
  }));
  router.post('/drafts/:id/review', route(async req => {
    publishingProduction(); const b = object(req.body);
    await requestDraftReview(getDb(), req.params.id, b.version, actor(req));
    await refreshSchedule(getDb()); return { queued: true };
  }));
  router.post('/drafts/:id/account', route(async req => {
    publishingProduction();
    const id = uuid(req.params.id); const b = object(req.body);
    await assignDraftAccount(getDb(), id, b.version, actor(req));
    await refreshSchedule(getDb());
    return { saved: true };
  }));
  router.get('/history', route(async req => {
    const offset = Number(req.query.offset ?? 0);
    if (!Number.isInteger(offset) || offset < 0 || offset > PUBLISH_LIMITS.historyOffset) throw new ValidationError('Invalid history offset.');
    return listDeliveryHistory(getDb(), offset);
  }));
  router.get('/audit', route(async req => {
    const offset = Number(req.query.offset ?? 0);
    if (!Number.isInteger(offset) || offset < 0 || offset > PUBLISH_LIMITS.historyOffset) throw new ValidationError('Invalid audit offset.');
    return listPublishingAudit(getDb(), offset);
  }));
  router.post('/deliveries/:id/reconcile', route(async req => {
    publishingProduction(); await reconcilePublishing(getDb(), uuid(req.params.id), object(req.body), actor(req));
    await refreshSchedule(getDb()); return { saved: true };
  }));
  return router;
}
export const publishingRouter = createPublishingRouter();
