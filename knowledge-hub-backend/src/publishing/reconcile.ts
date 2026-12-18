import type { Pool } from 'pg';
import { text } from '../jobs/contracts.js';
import { ValidationError, ConflictError, NotFoundError } from '../types/errors.js';
import { MS_PER_MINUTE } from '../config/constants.js';
import { deliveryColumns, draftColumns, event, transaction } from './store.js';
import { PUBLISH_LIMITS, uuid, type Delivery, type Draft } from './contracts.js';
import { verifyBlog } from './worker.js';
import { podcastDeliveryPost } from './podcastCampaignStore.js';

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
