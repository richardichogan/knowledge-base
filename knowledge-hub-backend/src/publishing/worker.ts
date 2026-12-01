import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Pool } from 'pg';
import { env } from '../config/env.js';
import { ValidationError, IntegrationError } from '../types/errors.js';
import { blogLinkForCopyBudget, parsePublishBody, sendToBlog } from '../services/blogPublisher.js';
import { blueskyCopyAllowance, composeBlueskyText, graphemeLength, postToBluesky } from '../integrations/social/bluesky.js';
import { postToLinkedIn, getLinkedInMember } from '../integrations/social/linkedin.js';
import { articleProse, readPublicPage } from '../utils/articleReading.js';
import { microsoftRelevanceSql } from '../utils/microsoftRelevance.js';
import { assessTopic, editorialServices, parseDraftContent, readSources, reviewDraft, shortenApprovedBlueskyCopy, type EditorialServices } from './editorial.js';
import { prepareScheduledBlueskyCopy } from './blueskyHashtags.js';
import { normalisePublishingBlogCategories } from './blogCategories.js';
import { BlogVerificationPending, deliver, destinationAccount, PublicationDeferred, PublicationUnconfirmed, type DeliveryContext } from './delivery.js';
import { deliveryColumns, draftColumns, event, feeds, closeDeadPackages, holdTopic, intake, isDiscardedDraft, regenerateStoppedPackages, releaseTopic, listTopics, sourceColumns, topicColumns, transaction, writtenPublishingSourcesSql } from './store.js';
import { PUBLISH_LIMITS, type Delivery, type Draft, type Source, type Topic } from './contracts.js';
import { refreshSchedule } from './schedule.js';
import { MS_PER_MINUTE } from '../config/constants.js';
import { lockPublishingEditors } from './editorPresence.js';
import { recordPublishingDraft } from '../ai/aiLedger.js';

export interface PublishingServices {
  blog: typeof sendToBlog; bluesky: typeof postToBluesky; linkedin: typeof postToLinkedIn; read: typeof readPublicPage;
  member: typeof getLinkedInMember;
  shortenBluesky?: typeof shortenApprovedBlueskyCopy;
  prepareBluesky?: typeof prepareScheduledBlueskyCopy;
}
const publishingServices: PublishingServices = { blog: sendToBlog, bluesky: postToBluesky, linkedin: postToLinkedIn, read: readPublicPage, member: getLinkedInMember };
const normalise = (value: string): string => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export async function verifyBlog(url: string, content: Record<string, unknown>, read = readPublicPage): Promise<{ url: string; verifiedAt: string }> {
  let target: URL;
  try { target = new URL(url); } catch { throw new ValidationError('Provide the final public HTTPS article URL.'); }
  if (target.protocol !== 'https:' || target.username || target.password || target.search || /preview|wp-admin|\/edit(?:\/|$)/i.test(target.pathname)
    || target.hostname !== new URL(env.BLOG_POSTS_URL).hostname) throw new ValidationError('Provide the final public HTTPS article URL on the configured blog, not an editor or preview.');
  const actual = await read(target.href);
  if (actual.finalUrl) {
    const final = new URL(actual.finalUrl);
    if (final.hostname !== target.hostname || final.search || /preview|wp-admin|\/edit(?:\/|$)/i.test(final.pathname)) throw new ValidationError('The article redirected away from its public blog location.');
  }
  const expected = normalise(articleProse(String(content.content)));
  const body = normalise(actual.text);
  const snippet = PUBLISH_LIMITS.verificationChars;
  if (!normalise(actual.title).includes(normalise(String(content.title)))
    || expected.length < snippet || !body.includes(expected.slice(0, snippet))
    || !body.includes(expected.slice(Math.floor(expected.length / PUBLISH_LIMITS.half), Math.floor(expected.length / PUBLISH_LIMITS.half) + snippet))) {
    throw new ValidationError('The public URL does not contain the expected article. Check the blog before promoting it.');
  }
  return { url: target.href, verifiedAt: new Date().toISOString() };
}

export async function verifyBlogForPromotion(url: string, content: Record<string, unknown>, read = readPublicPage): Promise<void> {
  try { await verifyBlog(url, content, read); }
  catch (error) {
    if (error instanceof ValidationError) throw error;
    throw new PublicationDeferred(`Waiting to recheck the published blog before promotion: ${error instanceof Error ? error.message : 'Page unavailable'}`);
  }
}

/** Inspect an accepted article without repeating its creation request. */
export async function inspectAcceptedBlog(delivery: Delivery, content: Record<string, unknown>, read = readPublicPage): Promise<{
  receipt: Record<string, unknown>; verified: boolean; error: string | null; next: string | null;
}> {
  const interrupted = delivery.status === 'sending' && Date.now() - Date.parse(delivery.attemptedAt) >= PUBLISH_LIMITS.leaseMinutes * MS_PER_MINUTE;
  if (delivery.destination !== 'blog' || (delivery.status !== 'unconfirmed' && !interrupted)
    || (delivery.receipt?.accepted !== true && !delivery.error?.includes('Blog accepted, but public verification failed:'))) {
    throw new ValidationError('Only an accepted blog awaiting public verification can be recovered automatically.');
  }
  const attempts = typeof delivery.receipt?.verificationAttempts === 'number' ? delivery.receipt.verificationAttempts : 1;
  let receipt: Record<string, unknown> = { ...delivery.receipt, accepted: true, verificationAttempts: attempts + 1 };
  let verified = false;
  let error: string | null = null;
  let next: string | null = null;
  try {
    const url = typeof receipt.url === 'string' ? receipt.url : blogLinkForCopyBudget(content, new Date(delivery.attemptedAt));
    receipt = { ...receipt, url };
    receipt = { ...receipt, ...await verifyBlog(url, content, read) };
    verified = true;
  } catch (failure) {
    error = `Blog accepted; public verification pending: ${failure instanceof Error ? failure.message : 'Unknown verification error'}`;
    if (!(failure instanceof ValidationError)) {
      const delay = PUBLISH_LIMITS.retryMinutes[Math.min(attempts, PUBLISH_LIMITS.retryMinutes.length - 1)]!;
      next = new Date(Date.now() + delay * MS_PER_MINUTE).toISOString();
    }
    console.warn('[Publishing] Blog confirmation:', error);
  }
  return { receipt, verified, error, next };
}
/** Recheck an accepted article, never repeat its creation request. */
export async function recoverBlogPublication(db: Pool, delivery: Delivery, read = readPublicPage): Promise<boolean> {
  const draft = (await db.query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts WHERE id=$1 AND version=$2`,
    [delivery.draftId, delivery.version])).rows[0];
  if (!draft) throw new ValidationError('The exact accepted blog draft is unavailable; reconcile it manually.');
  const { receipt, verified, error, next } = await inspectAcceptedBlog(delivery, draft.content, read);
  return transaction(db, async c => {
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`athena-publish:blog:${delivery.account}`]);
    const current = await c.query('SELECT id FROM publishing_drafts WHERE id=$1 AND version=$2 FOR UPDATE', [draft.id, delivery.version]);
    if (!current.rowCount) return false;
    const changed = await c.query(`UPDATE publishing_deliveries SET status=$2,receipt=$3,error=$4,next_attempt_at=$5,
      published_at=CASE WHEN $2='sent' THEN COALESCE(published_at,attempted_at) ELSE published_at END
      WHERE id=$1 AND status=$8 AND attempted_at=$6
        AND next_attempt_at IS NOT DISTINCT FROM $7::timestamptz RETURNING id`,
    [delivery.id, verified ? 'sent' : 'unconfirmed', JSON.stringify(receipt), error, next, delivery.attemptedAt, delivery.nextAttemptAt, delivery.status]);
    if (!changed.rowCount) return false;
    await c.query(`UPDATE publishing_drafts SET held=CASE WHEN $3 THEN FALSE ELSE held END,reason=$4
      WHERE id=$1 AND version=$2 AND reason=$5 AND approval='approved' AND review='pass'`,
    [draft.id, draft.version, verified, verified ? 'Published; public blog URL verified.' : error, delivery.error]);
    await event(c, delivery.topicId, 'publication-verifier', verified ? 'blog-confirmed' : 'blog-verification-pending',
      { id: delivery.id, receipt, error, nextAttemptAt: next });
    return verified;
  });
}
export async function publishBlogWithVerification(db: Pool, account: string, context: DeliveryContext,
  content: Record<string, unknown>, services: PublishingServices = publishingServices, preservePodcastCopy = false): Promise<void> {
  await deliver(db, 'blog', account, context, async () => {
    const result = await services.blog(parsePublishBody(content, preservePodcastCopy));
    if (!result.payload.success) {
      if (result.httpStatus >= PUBLISH_LIMITS.serverError || result.payload.error.code === 'BLOG_DUPLICATE') throw new PublicationUnconfirmed(result.payload.error.message);
      throw new IntegrationError('blog', result.payload.error.message);
    }
    if (!result.payload.data.url) throw new PublicationUnconfirmed('Blog accepted the article without a public URL. Reconcile it; do not republish.');
    const accepted = { ...result.payload.data, accepted: true, verificationAttempts: 1 };
    const saved = await db.query(`UPDATE publishing_deliveries SET receipt=$2 WHERE identity=$1 AND destination='blog' AND status='sending' RETURNING id`,
      [context.identity, JSON.stringify(accepted)]);
    if (!saved.rowCount) throw new PublicationUnconfirmed('Blog accepted, but its delivery claim changed. Reconcile before continuing.');
    try { return { ...result.payload.data, ...await verifyBlog(result.payload.data.url, content, services.read) }; }
    catch (error) {
      throw new BlogVerificationPending(`Blog accepted, but public verification failed: ${error instanceof Error ? error.message : 'unknown error'}`,
        accepted, !(error instanceof ValidationError));
    }
  });
}
async function saveAutomaticBlueskyCopy(db: Pool, draft: Draft, copy: string, url: string, reason: 'shortened' | 'hashtags'): Promise<Draft> {
  const parsed = parseDraftContent('bluesky', { copy });
  composeBlueskyText(String(parsed.copy), url);
  if (reason === 'shortened' && graphemeLength(String(parsed.copy).trim()) >= graphemeLength(String(draft.content.copy).trim())) {
    throw new ValidationError('The revised Bluesky copy was not shortened.');
  }
  const saved = await transaction(db, async c => {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('athena-publishing-schedule'))");
    const feed = await c.query<{ enabled: boolean }>("SELECT enabled FROM publishing_feeds WHERE id='bluesky' FOR UPDATE");
    if (!feed.rows[0]?.enabled) throw new PublicationDeferred('Posting automation is off for this feed.');
    await lockPublishingEditors(c, draft.topicId);
    if ((await c.query('SELECT 1 FROM publishing_editor_presence WHERE topic_id=$1 LIMIT 1', [draft.topicId])).rowCount) {
      throw new PublicationDeferred('A publishing editor is open. Delivery will resume when editing is finished.');
    }
    const topic = await c.query<{ state: string }>('SELECT state FROM publishing_topics WHERE id=$1 FOR NO KEY UPDATE', [draft.topicId]);
    if (!topic.rows[0] || ['held', 'rejected'].includes(topic.rows[0].state)) throw new PublicationDeferred('Topic is held or rejected.');
    const current = (await c.query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts WHERE id=$1 FOR UPDATE`, [draft.id])).rows[0];
    if (!current || current.version !== draft.version || !isDeepStrictEqual(current.content, draft.content)
      || current.approval !== 'approved' || current.held) {
      throw new PublicationDeferred('The approved draft changed while its copy was being updated.');
    }
    const scheduled = await c.query('SELECT draft_id FROM publishing_schedule WHERE draft_id=$1 AND version=$2 AND scheduled_at<=NOW() FOR UPDATE', [draft.id, draft.version]);
    if (!scheduled.rowCount) throw new PublicationDeferred('The publishing slot changed while the copy was being updated.');
    const attempts = (await c.query<Delivery>(`SELECT ${deliveryColumns} FROM publishing_deliveries
      WHERE draft_id=$1 ORDER BY attempted_at DESC FOR UPDATE`, [draft.id])).rows;
    if (attempts.some(attempt => ['sent', 'sending', 'unconfirmed'].includes(attempt.status))) {
      throw new PublicationDeferred('This draft has a sent or unresolved delivery. Reconcile it before continuing.');
    }
    const failed = attempts.find(attempt => attempt.version === draft.version && attempt.status === 'failed');
    if (failed && (!failed.nextAttemptAt || Date.parse(failed.nextAttemptAt) > Date.now())) {
      throw new PublicationDeferred(failed.error ?? 'Delivery is held.');
    }
    const link = (await c.query<{ url: string }>(`SELECT COALESCE(
      (SELECT p.receipt->>'url' FROM publishing_drafts b JOIN publishing_deliveries p
        ON p.draft_id=b.id AND p.version=b.version AND p.destination='blog' AND p.status='sent'
        WHERE $2='blog' AND b.topic_id=$1 AND b.destination='blog' AND p.receipt->>'verifiedAt' IS NOT NULL
          AND NOT (b.approval='rejected' AND b.reason IS NOT DISTINCT FROM 'Discarded by the user; source article retained.') LIMIT 1),
      (SELECT s.url FROM publishing_sources s WHERE s.topic_id=$1 AND s.read_at IS NOT NULL ORDER BY s.url,s.discovered_at LIMIT 1)
      ) AS url`, [draft.topicId, draft.variant])).rows[0]?.url;
    if (link !== url) throw new PublicationDeferred('The destination link changed while the copy was being updated.');
    const next = current.version + 1;
    const content = { ...current.content, copy: String(parsed.copy).trim() };
    const changed = await c.query<Draft>(`UPDATE publishing_drafts SET version=$2,content=$3,
      reason=$5,updated_at=NOW()
      WHERE id=$1 AND version=$4 RETURNING ${draftColumns}`, [draft.id, next, JSON.stringify(content), draft.version,
      reason === 'shortened' ? 'Approved copy shortened automatically to fit the delivery link.'
        : 'Inline hashtags added automatically to the approved copy.']);
    const version = await c.query(`INSERT INTO publishing_versions(draft_id,version,content,reviews,approved_by,approved_at)
      SELECT draft_id,$3,$4,'[]'::jsonb,approved_by,approved_at FROM publishing_versions WHERE draft_id=$1 AND version=$2 RETURNING draft_id`,
    [draft.id, draft.version, next, JSON.stringify(content)]);
    if (!version.rowCount) throw new PublicationDeferred('The approved version history is unavailable.');
    await c.query('UPDATE publishing_schedule SET version=$2 WHERE draft_id=$1 AND version=$3', [draft.id, next, draft.version]);
    if (failed) await c.query(`INSERT INTO publishing_deliveries
      (identity,destination,topic_id,draft_id,version,account,status,attempted_at,next_attempt_at,attempts,receipt,error)
      SELECT $2,destination,topic_id,draft_id,$3,account,status,attempted_at,next_attempt_at,attempts,receipt,error
      FROM publishing_deliveries WHERE id=$1`, [failed.id, `draft:${draft.id}:v${next}`, next]);
    await event(c, draft.topicId, 'publisher', reason === 'shortened' ? 'bluesky-copy-shortened' : 'bluesky-hashtags-added', {
      draftId: draft.id, previousVersion: draft.version, version: next, url, previousCopy: current.content.copy, copy: content.copy,
      approvalCarried: true, reviewInheritedFromVersion: draft.version,
    });
    return changed.rows[0]!;
  });
  recordPublishingDraft(db, saved.id, saved.content, true);
  return saved;
}
export async function publishDraft(db: Pool, draft: Draft, services = publishingServices, hasPreparedBluesky = false): Promise<void> {
  const feed = draft.destination === 'bluesky' ? 'bluesky' : 'blog-linkedin';
  const account = draft.destination === 'linkedin' ? String(draft.content.account) : destinationAccount(draft.destination);
  const context = { identity: `draft:${draft.id}:v${draft.version}`, topicId: draft.topicId, draftId: draft.id, version: draft.version, feed, distinctArgument: draft.distinctArgument } as const;
  if (draft.destination === 'blog') {
    await publishBlogWithVerification(db, account, context, normalisePublishingBlogCategories(draft.content), services);
    return;
  }
  let url: string;
  let title: string;
  const blog = draft.variant === 'blog'
    ? (await db.query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts WHERE topic_id=$1 AND destination='blog'`, [draft.topicId])).rows[0]
    : undefined;
  const blogReceipt = blog && !isDiscardedDraft(blog)
    ? (await db.query<Delivery>(`SELECT ${deliveryColumns} FROM publishing_deliveries WHERE draft_id=$1 AND version=$2 AND destination='blog' AND status='sent'`, [blog.id, blog.version])).rows[0]?.receipt
    : undefined;
  if (draft.variant === 'blog' && draft.destination !== 'bluesky' && !isDiscardedDraft(blog)) {
    if (!blog) throw new PublicationDeferred('The companion blog is missing.');
    if (!blogReceipt?.verifiedAt || typeof blogReceipt.url !== 'string') throw new PublicationDeferred('Waiting for the verified public blog URL.');
    url = blogReceipt.url;
    title = String(blog.content.title);
  } else if (draft.destination === 'bluesky' && blog && blogReceipt?.verifiedAt && typeof blogReceipt.url === 'string') {
    url = blogReceipt.url;
    title = String(blog.content.title);
  } else {
    const source = (await db.query<Source>(`SELECT ${sourceColumns} FROM publishing_sources WHERE topic_id=$1 AND read_at IS NOT NULL ORDER BY url,discovered_at LIMIT 1`, [draft.topicId])).rows[0];
    if (!source) throw new PublicationDeferred('No fully read source is available.');
    url = source.url; title = source.title;
  }
  const copy = String(draft.content.copy);
  if (draft.destination === 'bluesky' && graphemeLength(copy.trim()) > blueskyCopyAllowance(url)) {
    const shortened = await (services.shortenBluesky ?? shortenApprovedBlueskyCopy)(copy, url);
    await saveAutomaticBlueskyCopy(db, draft, shortened, url, 'shortened');
    return;
  }
  if (draft.destination === 'bluesky' && !hasPreparedBluesky) {
    let tagged = await (services.prepareBluesky ?? prepareScheduledBlueskyCopy)(copy, url);
    if (tagged.length > PUBLISH_LIMITS.maxBlueCopy && copy.length <= PUBLISH_LIMITS.maxBlueCopy) {
      try {
        tagged = await (services.shortenBluesky ?? shortenApprovedBlueskyCopy)(tagged, url);
      } catch (error) {
        console.warn('[Publishing] Could not fit added hashtags within the draft limit; publishing the original copy:',
          error instanceof Error ? error.message : 'Unknown shortening error');
        tagged = copy;
      }
    }
    if (tagged !== copy) {
      const saved = await saveAutomaticBlueskyCopy(db, draft, tagged, url, 'hashtags');
      await publishDraft(db, saved, services, true);
      return;
    }
  }
  const receipt = draft.destination === 'bluesky'
    ? await deliver(db, 'bluesky', account, context, () => services.bluesky(copy, { url, title, description: '' }))
    : await deliver(db, 'linkedin', account, context, () => services.linkedin(copy, { url, title }, account));
  const key = draft.destination === 'bluesky' ? 'blueskyPost' : 'linkedinPost';
  await db.query(`UPDATE content_items SET workflow_state='published',
    metadata=COALESCE(metadata,'{}') || jsonb_build_object($2::text,$3::jsonb)
    WHERE id IN (SELECT item_id FROM publishing_sources WHERE topic_id=$1)`, [draft.topicId, key,
    JSON.stringify({ ...receipt, status: 'posted', postedAt: new Date().toISOString(), ledgerManaged: true, draftId: draft.id })]);
}

const AUTO_RETRY_LIMIT = 3;
// Packages stopped by Athena's own workers retry on their own, spaced out; a hold or rejection from the user never does.
async function retryStoppedPackages(db: Pool): Promise<void> {
  const stopped = (await db.query<{ id: string }>(`SELECT t.id FROM publishing_topics t WHERE t.state='held' AND t.error IS NOT NULL
    AND EXISTS(SELECT 1 FROM publishing_drafts WHERE topic_id=t.id)
    AND NOT EXISTS(SELECT 1 FROM publishing_drafts WHERE topic_id=t.id AND approval='rejected')
    AND NOT EXISTS(SELECT 1 FROM publishing_schedule s JOIN publishing_drafts d ON d.id=s.draft_id AND d.version=s.version
      WHERE d.topic_id=t.id AND s.scheduled_at IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM publishing_deliveries WHERE topic_id=t.id)
    AND (SELECT COUNT(*) FROM publishing_events e WHERE e.topic_id=t.id AND e.event='topic-retried' AND e.actor='publishing-auto-retry')<$1
    AND EXISTS(SELECT 1 FROM (SELECT event,actor,created_at FROM publishing_events WHERE topic_id=t.id
      AND event IN ('topic-held','topic-rejected','topic-retried','draft-hold','draft-reject','draft-resume','cold-drafts-held','draft-refresh-error','draft-recovery-error') ORDER BY id DESC LIMIT 1) last
      WHERE (last.event IN ('draft-refresh-error','draft-recovery-error') OR (last.event='topic-held' AND last.actor IN ('review-worker','editorial-worker')))
        AND last.created_at<NOW()-INTERVAL '30 minutes') ORDER BY t.created_at DESC LIMIT 20`, [AUTO_RETRY_LIMIT])).rows;
  for (const topic of stopped) if (await releaseTopic(db, topic.id, 'publishing-auto-retry')) break;
}
export async function tickPublishing(db: Pool, editorial: EditorialServices = editorialServices, publishing = publishingServices): Promise<void> {
  if (env.NODE_ENV !== 'production' || env.isDevelopment) return;
  const lock = await db.connect();
  const key = 'athena-discover-publishing';
  let acquired = false;
  try {
    acquired = (await lock.query<{ locked: boolean }>('SELECT pg_try_advisory_lock(hashtext($1)) AS locked', [key])).rows[0]?.locked === true;
    if (!acquired) return;
    const confirmations = (await db.query<Delivery>(`SELECT ${deliveryColumns} FROM publishing_deliveries p
      WHERE destination='blog'
        AND ((status='unconfirmed' AND ((receipt->>'accepted'='true' AND next_attempt_at<=NOW())
          OR (receipt IS NULL AND error LIKE '%Blog accepted, but public verification failed:%')))
          OR (status='sending' AND receipt->>'accepted'='true'
            AND attempted_at<NOW()-($2 * INTERVAL '1 minute')))
        AND EXISTS(SELECT 1 FROM publishing_drafts d WHERE d.id=p.draft_id AND d.version=p.version)
      ORDER BY next_attempt_at NULLS FIRST,attempted_at LIMIT $1`, [PUBLISH_LIMITS.intake, PUBLISH_LIMITS.leaseMinutes])).rows;
    for (const delivery of confirmations) await recoverBlogPublication(db, delivery, publishing.read);
    await db.query(`UPDATE publishing_topics SET state='held',lease=NULL,lease_until=NULL,error='Editorial worker interrupted. Review or reassess this topic.'
      WHERE state='assessing' AND lease_until<NOW()`);
    await closeDeadPackages(db);
    await retryStoppedPackages(db);
    await regenerateStoppedPackages(db);
    await intake(db);
    const hasDraftCapacity = (await listTopics(db, 0, true)).length < PUBLISH_LIMITS.draftShortlist;
    const lease = randomUUID();
    const topic = (await db.query<Topic>(`UPDATE publishing_topics SET state='assessing',lease=$1,lease_until=NOW()+INTERVAL '15 minutes'
      WHERE id=(SELECT id FROM publishing_topics WHERE state='pending'
        AND ${writtenPublishingSourcesSql('publishing_topics.id')}
        AND created_at>=NOW()-INTERVAL '7 days'
        AND $2
        ORDER BY EXISTS(SELECT 1 FROM publishing_sources s WHERE s.topic_id=publishing_topics.id AND ${microsoftRelevanceSql('s')}) DESC,
          (SELECT MAX(discovered_at) FROM publishing_sources s WHERE s.topic_id=publishing_topics.id) DESC,priority DESC,created_at DESC LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING ${topicColumns}`, [lease, hasDraftCapacity])).rows[0];
    if (topic) {
      await event(db, topic.id, 'editorial-worker', 'preparation-started', {});
      try { await assessTopic(db, topic, editorial); }
      catch (error) {
        const message = error instanceof Error ? error.message : 'Editorial preparation failed';
        console.error('[Publishing] Editorial preparation held:', message);
        await holdTopic(db, topic.id, false, 'editorial-worker', message);
      } finally { await db.query('UPDATE publishing_topics SET lease=NULL,lease_until=NULL WHERE id=$1 AND lease=$2', [topic.id, lease]); }
    }
    const review = (await db.query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts WHERE review='pending' AND NOT held AND approval='pending'
      AND created_at>=NOW()-INTERVAL '7 days'
      AND ${writtenPublishingSourcesSql('publishing_drafts.topic_id')}
      AND (destination='bluesky' OR NOT EXISTS(SELECT 1 FROM publishing_schedule s JOIN publishing_drafts d ON d.id=s.draft_id AND d.version=s.version
        WHERE d.topic_id=publishing_drafts.topic_id AND s.scheduled_at IS NOT NULL))
      AND (variant='source' OR destination IN ('blog','bluesky') OR EXISTS(SELECT 1 FROM publishing_drafts blog
        WHERE blog.topic_id=publishing_drafts.topic_id AND blog.destination='blog' AND blog.review='pass'))
      AND topic_id IN(SELECT id FROM publishing_topics WHERE state='ready')
      ORDER BY CASE destination WHEN 'blog' THEN 0 WHEN 'linkedin' THEN 1 ELSE 2 END,updated_at LIMIT 1`)).rows[0];
    if (review) {
      const delivered = await db.query("SELECT id FROM publishing_deliveries WHERE draft_id=$1 AND status IN ('sent','sending','unconfirmed')", [review.id]);
      try { await reviewDraft(db, review, await readSources(db, review.topicId, editorial), editorial, !delivered.rowCount, true); }
      catch (error) { await holdTopic(db, review.topicId, false, 'review-worker', error instanceof Error ? error.message : 'Review failed'); console.error('[Publishing] Review failed:', error); }
    }
    await refreshSchedule(db);
    const settings = await feeds(db);
    const enabled = settings.filter(f => f.enabled).map(f => f.id);
    if (!enabled.length) return;
    const queue = (await db.query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts d
      WHERE NOT held AND approval='approved'
      AND EXISTS(SELECT 1 FROM publishing_schedule s WHERE s.draft_id=d.id AND s.version=d.version AND s.scheduled_at<=NOW())
      AND ((destination='bluesky' AND $1) OR (destination<>'bluesky' AND $2))
      AND NOT EXISTS(SELECT 1 FROM publishing_deliveries p WHERE p.draft_id=d.id AND p.version=d.version AND p.status IN ('sent','sending','unconfirmed'))
      ORDER BY (SELECT scheduled_at FROM publishing_schedule WHERE draft_id=d.id),created_at LIMIT 20`,
    [enabled.includes('bluesky'), enabled.includes('blog-linkedin')])).rows;
    for (const draft of queue) {
      if (!enabled.includes(draft.destination === 'bluesky' ? 'bluesky' : 'blog-linkedin')) continue;
      try {
        // A passed review is permanent: delivery never reopens it for age, feed settings, guidance or source changes.
        await publishDraft(db, draft, publishing);
        break;
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'Publishing failed';
        await db.query('UPDATE publishing_drafts SET reason=$2 WHERE id=$1', [draft.id, reason]);
        if (error instanceof PublicationDeferred) continue;
        const retry = await db.query<{ next_attempt_at: string | null }>('SELECT next_attempt_at FROM publishing_deliveries WHERE draft_id=$1 AND version=$2', [draft.id, draft.version]);
        if (!retry.rows[0]?.next_attempt_at) await db.query('UPDATE publishing_drafts SET held=TRUE WHERE id=$1', [draft.id]);
        console.error('[Publishing] Delivery held:', reason);
        await event(db, draft.topicId, 'publisher', 'publishing-error', { draftId: draft.id, error: reason });
        break;
      }
    }
  } finally {
    try { if (acquired) await lock.query('SELECT pg_advisory_unlock(hashtext($1))', [key]); } finally { lock.release(); }
  }
}
