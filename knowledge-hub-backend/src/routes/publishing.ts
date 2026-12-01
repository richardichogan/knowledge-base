import { Router, type RequestHandler } from 'express';
import { recordAiDecision } from '../ai/aiLedger.js';
import type { Pool } from 'pg';
import { getDb as defaultGetDb } from '../db/db.js';
import type { AuthenticatedRequest } from '../middleware/auth.js';
import { env } from '../config/env.js';
import { object, text } from '../jobs/contracts.js';
import { ValidationError, ConflictError, NotFoundError } from '../types/errors.js';
import { getLinkedInMember } from '../integrations/social/linkedin.js';
import { approvePackage, decideDraft, discardDraft, rejectDraftTopic, deliveryColumns, draftColumns, event, feeds, holdTopic, listTopics, releaseTopic, requestRegeneration, saveFeed, topicDetail, transaction } from '../publishing/store.js';
import { feedId, PUBLISH_LIMITS, uuid, type Delivery, type Draft } from '../publishing/contracts.js';
import { editDraft } from '../publishing/editorial.js';
import { verifyBlog } from '../publishing/worker.js';
import { destinationAccount } from '../publishing/delivery.js';
import { MS_PER_MINUTE } from '../config/constants.js';
import { listSchedule, refreshSchedule, type ScheduledPost } from '../publishing/schedule.js';
import type { ScheduledPodcastPost } from '../publishing/podcastCampaign.js';
import { createPodcastCampaignRouter } from './podcastCampaigns.js';
import { listPodcastSchedule, podcastDeliveryPost } from '../publishing/podcastCampaignStore.js';
import { publishingRefreshStatus, startPublishingDraftRefresh } from '../publishing/refresh.js';
import { listPublishingContent } from '../publishing/content.js';
import { getPublishingPicks, holdColdDrafts, refreshPublishingPicks } from '../publishing/picks.js';
import { publishingEditorSnapshot, releasePublishingEditors, setPublishingEditorPresence } from '../publishing/editorPresence.js';
import { decideBlueskyReply, editBlueskyReply, listBlueskyReplyEditors, readBlueskyReply, releaseBlueskyReplyEditors, setBlueskyReplyEditor } from '../publishing/blueskyReplies.js';

export function publishingProduction(): void {
  if (env.NODE_ENV !== 'production' && !env.isDevelopment) throw new ValidationError('Publishing changes require an application server or an isolated production-mode test.');
}
export async function reconcilePublishing(db: Pool, id: string, body: Record<string, unknown>, actor: string): Promise<void> {
  const delivery = (await db.query<Delivery>(`SELECT ${deliveryColumns} FROM publishing_deliveries WHERE id=$1`, [id])).rows[0];
  if (!delivery) throw new NotFoundError('Publishing delivery');
  if (!['unconfirmed', 'sending', 'failed'].includes(delivery.status)) throw new ValidationError('This delivery does not need reconciliation.');
  if (delivery.status === 'sending' && Date.now() - new Date(delivery.attemptedAt).getTime() < PUBLISH_LIMITS.leaseMinutes * MS_PER_MINUTE) throw new ConflictError('Delivery may still be in flight. Wait before reconciling it.', 'PUBLISHING_IN_FLIGHT');
  if (typeof body.delivered !== 'boolean') throw new ValidationError('Confirm whether the delivery actually occurred.');
  let receipt: Record<string, unknown> | null = null;
  let at: string | null = null;
  if (body.delivered) {
    let url: URL;
    try { url = new URL(text(body.url, 'public URL')); } catch { throw new ValidationError('Provide the confirmed public HTTPS post URL.'); }
    if (url.protocol !== 'https:' || url.username || url.password) throw new ValidationError('Provide the confirmed public HTTPS post URL.');
    at = text(body.publishedAt, 'actual publication time');
    if (!Number.isFinite(Date.parse(at)) || new Date(at) > new Date()) throw new ValidationError('Provide the actual publication time, not a future time.');
    receipt = { url: url.href, manuallyConfirmed: true };
    if (delivery.destination === 'blog') {
      const draft = (await db.query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts WHERE id=$1 AND version=$2`, [delivery.draftId, delivery.version])).rows[0];
      const podcast = draft ? null : await podcastDeliveryPost(db, delivery.identity);
      const content = draft?.content ?? (podcast?.blog ? { ...podcast.blog } : null);
      if (!content) throw new ValidationError('The exact published blog draft is unavailable.');
      receipt = { ...receipt, ...await verifyBlog(url.href, content) };
    } else if (url.hostname !== (delivery.destination === 'bluesky' ? 'bsky.app' : 'www.linkedin.com')) throw new ValidationError('The receipt must be a public post on the selected social network.');
  }
  await transaction(db, async c => {
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`athena-publish:${delivery.destination}:${delivery.account}`]);
    const changed = await c.query(`UPDATE publishing_deliveries SET status=$2,receipt=$3,published_at=$4,next_attempt_at=$5,error=NULL
      WHERE id=$1 AND status=$6 AND attempted_at=$7 RETURNING id`, [id, body.delivered ? 'sent' : 'failed', receipt ? JSON.stringify(receipt) : null,
      at, body.delivered ? null : new Date().toISOString(), delivery.status, delivery.attemptedAt]);
    if (!changed.rowCount) throw new ConflictError('Delivery changed; reload.', 'PUBLISHING_CONFLICT');
    if (delivery.draftId) await c.query(`UPDATE publishing_drafts SET held=FALSE,reason=$3
      WHERE id=$1 AND version=$2 AND (NOT $4 OR reason=$5)`,
    [delivery.draftId, delivery.version, body.delivered ? 'Published; delivery confirmed.' : 'Delivery confirmed not sent; retry requested.', body.delivered, delivery.error]);
    if (delivery.identity.startsWith('discover:')) {
      const itemId = uuid(delivery.identity.slice('discover:'.length));
      const key = delivery.destination === 'bluesky' ? 'blueskyPost' : 'linkedinPost';
      if (body.delivered) await c.query(`UPDATE content_items SET workflow_state='published',
        metadata=COALESCE(metadata,'{}') || jsonb_build_object($2::text,$3::jsonb) WHERE id=$1`,
      [itemId, key, JSON.stringify({ status: 'posted', url: receipt?.url, postedAt: at, ledgerManaged: true })]);
      else await c.query('UPDATE content_items SET metadata=metadata-$2::text WHERE id=$1', [itemId, key]);
    }
    if (delivery.identity.startsWith('jobs:')) {
      const [, runId, key] = delivery.identity.split(':');
      await c.query(`UPDATE managed_job_runs SET steps=(SELECT jsonb_agg(CASE WHEN s->>'key'=$2
        THEN s || jsonb_build_object('status',$3::text,'result',$4::jsonb,'finishedAt',$5::text) ELSE s END)
        FROM jsonb_array_elements(steps) s),status='partial',updated_at=NOW()
        WHERE id=$1 AND (lease_until IS NULL OR lease_until<NOW())`,
      [uuid(runId), key, body.delivered ? 'succeeded' : 'failed', JSON.stringify(receipt), at ?? new Date().toISOString()]);
    }
    if (delivery.identity.startsWith('podcast:')) {
      await c.query('UPDATE podcast_campaigns SET error=NULL WHERE note_id=$1', [uuid(delivery.identity.split(':')[1])]);
    }
    await event(c, delivery.topicId, actor, 'delivery-reconciled', { id, delivered: body.delivered, receipt, publishedAt: at, reason: text(body.reason ?? '', 'reason', PUBLISH_LIMITS.maxGuidance) });
  });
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
    const delivery = (await getDb().query<Delivery>(`SELECT ${deliveryColumns} FROM publishing_deliveries
      WHERE identity=$1 AND destination='bluesky'`, [`bluesky-reply:${id}`])).rows[0] ?? null;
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
      const changed = await getDb().query(`UPDATE publishing_topics SET state='pending',error=NULL
        WHERE id=$1 AND state IN ('held','rejected') AND NOT EXISTS(SELECT 1 FROM publishing_drafts WHERE topic_id=$1) RETURNING id`, [id]);
      if (!changed.rowCount) throw new ValidationError('Only held topics without drafts can be reassessed; edit existing drafts instead.');
      await event(getDb(), id, actor(req), 'reassessment-requested', {});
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
      await getDb().query("UPDATE publishing_topics SET state='ready',error=NULL WHERE id=(SELECT topic_id FROM publishing_drafts WHERE id=$1) AND state='held'", [id]);
    }
    await refreshSchedule(getDb());
    return { saved: true };
  }));
  router.post('/drafts/:id/review', route(async req => {
    publishingProduction(); const b = object(req.body);
    await transaction(getDb(), async c => {
      const draft = (await c.query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts WHERE id=$1 FOR UPDATE`, [uuid(req.params.id)])).rows[0];
      if (!draft || draft.version !== b.version) throw new ConflictError('Draft changed; reload.', 'PUBLISHING_CONFLICT');
      const delivered = await c.query("SELECT id FROM publishing_deliveries WHERE draft_id=$1 AND status IN ('sent','sending','unconfirmed')", [draft.id]);
      if (delivered.rowCount) throw new ValidationError('This draft has a delivered or unresolved publication. Reconcile it before requesting another review.');
      await c.query(`UPDATE publishing_drafts SET review='pending',approval='pending',held=FALSE,reviewed_at=NULL,
        reason='Review requested.',updated_at=NOW() WHERE id=$1`, [draft.id]);
      await c.query("UPDATE publishing_topics SET state='ready',error=NULL WHERE id=$1 AND state IN ('held','rejected')", [draft.topicId]);
      await event(c, draft.topicId, actor(req), 'review-requested', { id: draft.id, version: b.version });
    });
    await refreshSchedule(getDb()); return { queued: true };
  }));
  router.post('/drafts/:id/account', route(async req => {
    publishingProduction();
    const id = uuid(req.params.id); const b = object(req.body);
    const draft = (await getDb().query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts WHERE id=$1`, [id])).rows[0];
    if (!draft) throw new NotFoundError('Draft');
    const member = draft.destination === 'linkedin' ? await getLinkedInMember() : null;
    const account = member?.id ?? destinationAccount(draft.destination);
    await editDraft(getDb(), id, b.version, draft.content, actor(req), { id: account, ...(member ? { name: member.name } : {}) });
    await refreshSchedule(getDb());
    return { saved: true };
  }));
  router.get('/history', route(async req => {
    const offset = Number(req.query.offset ?? 0);
    if (!Number.isInteger(offset) || offset < 0 || offset > PUBLISH_LIMITS.historyOffset) throw new ValidationError('Invalid history offset.');
    return (await getDb().query<Delivery>(`SELECT ${deliveryColumns} FROM publishing_deliveries ORDER BY attempted_at DESC LIMIT $1 OFFSET $2`, [PUBLISH_LIMITS.maxHistory, offset])).rows;
  }));
  router.get('/audit', route(async req => {
    const offset = Number(req.query.offset ?? 0);
    if (!Number.isInteger(offset) || offset < 0 || offset > PUBLISH_LIMITS.historyOffset) throw new ValidationError('Invalid audit offset.');
    return (await getDb().query<Record<string, unknown>>('SELECT id,topic_id AS "topicId",actor,event,detail,created_at AS "createdAt" FROM publishing_events ORDER BY id DESC LIMIT $1 OFFSET $2', [PUBLISH_LIMITS.maxHistory, offset])).rows;
  }));
  router.post('/deliveries/:id/reconcile', route(async req => {
    publishingProduction(); await reconcilePublishing(getDb(), uuid(req.params.id), object(req.body), actor(req));
    await refreshSchedule(getDb()); return { saved: true };
  }));
  return router;
}
export const publishingRouter = createPublishingRouter();
