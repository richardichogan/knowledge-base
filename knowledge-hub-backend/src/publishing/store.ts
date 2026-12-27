import { createHash } from 'node:crypto';
import { recordPublishingDraft } from '../ai/aiLedger.js';
import type { Pool, PoolClient } from 'pg';
import { transaction } from '../db/transaction.js';
import { ConflictError, NotFoundError, ValidationError } from '../types/errors.js';
import { cleanUrl } from '../integrations/discovery/feedReader.js';
import { getLinkedInMember } from '../integrations/social/linkedin.js';
import { microsoftRelevanceSql } from '../utils/microsoftRelevance.js';
import { MS_PER_HOUR } from '../config/constants.js';
import { parsePolicy, PUBLISH_LIMITS, uuid, type PublishingFeed, type Topic, type Source, type Draft, type Delivery, type FeedId } from './contracts.js';
import { enqueueEditorialTopic } from './editorialQueue.js';

export const topicColumns = `id,title,fingerprint,event_key AS "eventKey",rationale,priority,state,error,created_at::text AS "createdAt",assessed_at::text AS "assessedAt"`;
export const sourceColumns = `item_id AS "itemId",topic_id AS "topicId",title,url,body,read_at::text AS "readAt",discovered_at::text AS "discoveredAt"`;
export const draftColumns = `id,topic_id AS "topicId",destination,variant,version,content,review,approval,held,reason,
  distinct_argument AS "distinctArgument",reviewed_at::text AS "reviewedAt",expires_at::text AS "expiresAt",
  reviewed_blog_version AS "reviewedBlogVersion",reviewed_feed_revision AS "reviewedFeedRevision"`;
export const deliveryColumns = `id,identity,destination,topic_id AS "topicId",draft_id AS "draftId",version,account,status,
  attempted_at::text AS "attemptedAt",published_at::text AS "publishedAt",next_attempt_at::text AS "nextAttemptAt",attempts,receipt,error`;

export async function lastBlueskyPublication(db: Pool | PoolClient, topicId: string, account: string): Promise<string | null> {
  const result = await db.query<{ publishedAt: string | null }>(`SELECT MAX(p.published_at)::text AS "publishedAt"
    FROM publishing_deliveries p JOIN publishing_topics t ON t.id=p.topic_id
    WHERE p.destination='bluesky' AND p.account=$2 AND p.status='sent'
      AND t.event_key=(SELECT event_key FROM publishing_topics WHERE id=$1)`, [topicId, account]);
  return result.rows[0]?.publishedAt ?? null;
}
export function blueskyRepeatBlocker(draft: Pick<Draft, 'destination' | 'distinctArgument'>,
  publishedAt: string | null, at?: Date): string | null {
  if (draft.destination !== 'bluesky' || !publishedAt) return null;
  if (!draft.distinctArgument) return 'This topic has already been posted to Bluesky. A repeat needs a distinct argument before it can be scheduled.';
  if (at && at.getTime() - Date.parse(publishedAt) < PUBLISH_LIMITS.sameTopicHours * MS_PER_HOUR) {
    return 'Same-topic promotion needs at least 24 hours after the previous Bluesky post.';
  }
  return null;
}

const YOUTUBE_URL = String.raw`^https?://([^/]+\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com)([/:?#]|$)`;
export function writtenPublishingSourcesSql(topicId: string): string {
  return `NOT EXISTS(SELECT 1 FROM publishing_sources video
    LEFT JOIN content_items item ON item.id=video.item_id
    WHERE video.topic_id=${topicId} AND (video.url ~* '${YOUTUBE_URL}'
      OR item.metadata->>'contentKind'='youtube-video'))`;
}

export { transaction };
export async function event(db: Pick<Pool, 'query'>, topicId: string | null, actor: string, name: string, detail: unknown): Promise<void> {
  await db.query('INSERT INTO publishing_events(topic_id,actor,event,detail) VALUES($1,$2,$3,$4)', [topicId, actor, name, JSON.stringify(detail)]);
}
export async function feeds(db: Pick<Pool, 'query'>): Promise<PublishingFeed[]> {
  return (await db.query<PublishingFeed>('SELECT id,enabled,revision,policy FROM publishing_feeds ORDER BY id')).rows;
}
export async function saveFeed(db: Pool, id: FeedId, revision: unknown, enabled: unknown, policy: unknown, actor: string): Promise<PublishingFeed> {
  if (!Number.isInteger(revision) || typeof enabled !== 'boolean') throw new ValidationError('Provide the current feed revision and explicit automation setting.');
  return transaction(db, async c => {
    const prior = (await c.query<PublishingFeed>('SELECT id,enabled,revision,policy FROM publishing_feeds WHERE id=$1 FOR UPDATE', [id])).rows[0];
    const parsed = parsePolicy(policy);
    if (id === 'bluesky' && parsed.hashtagWords === undefined && prior?.policy.hashtagWords !== undefined) {
      parsed.hashtagWords = prior.policy.hashtagWords;
    }
    const result = await c.query<PublishingFeed>(`UPDATE publishing_feeds SET enabled=$3,policy=$4,revision=revision+1,updated_at=NOW()
      WHERE id=$1 AND revision=$2 RETURNING id,enabled,revision,policy`, [id, revision, enabled, JSON.stringify(parsed)]);
    if (!result.rows[0]) throw new ConflictError('Feed changed. Reload before saving.', 'PUBLISHING_CONFLICT');
    if (prior?.policy.guidance !== parsed.guidance) await c.query(`UPDATE publishing_drafts SET review='pending',approval='pending',reviewed_at=NULL,
      reason='Editorial guidance changed; review and approval required.' WHERE (destination='bluesky')=$1 AND review<>'pass'`, [id === 'bluesky']);
    await event(c, null, actor, 'feed-configured', result.rows[0]);
    return result.rows[0];
  });
}
export async function listTopics(db: Pool, offset = 0, shortlist = false): Promise<Array<Topic & { drafts: Draft[]; deliveries: Delivery[] }>> {
  const microsoft = `EXISTS(SELECT 1 FROM publishing_sources s WHERE s.topic_id=publishing_topics.id AND ${microsoftRelevanceSql('s')})`;
  const fresh = '(SELECT MAX(discovered_at) FROM publishing_sources s WHERE s.topic_id=publishing_topics.id)';
  const curated = shortlist ? `WITH eligible AS (
    SELECT d.topic_id,d.destination,row_number() OVER(PARTITION BY d.destination
      ORDER BY ${microsoft} DESC,${fresh} DESC,priority DESC,publishing_topics.created_at DESC,publishing_topics.id) AS position
    FROM publishing_topics JOIN publishing_drafts d ON d.topic_id=publishing_topics.id
    WHERE state='ready' AND d.destination IN ('bluesky','blog') AND d.review='pass' AND NOT d.held
      AND d.created_at>=NOW()-INTERVAL '7 days'
      AND ${writtenPublishingSourcesSql('publishing_topics.id')}
      AND d.approval='pending' AND d.reviewed_at IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM publishing_drafts scheduled
        WHERE scheduled.topic_id=d.topic_id AND scheduled.approval='approved')
      AND NOT EXISTS(SELECT 1 FROM publishing_schedule scheduled
        JOIN publishing_drafts member ON member.id=scheduled.draft_id
        WHERE member.topic_id=d.topic_id AND member.version=scheduled.version)
      AND NOT EXISTS(SELECT 1 FROM publishing_deliveries delivered
        WHERE delivered.topic_id=d.topic_id AND delivered.status IN ('sent','sending','unconfirmed'))
      AND ((${microsoft}) OR (priority>=${PUBLISH_LIMITS.exceptionPriority} AND EXISTS(
        SELECT 1 FROM publishing_events e WHERE e.topic_id=publishing_topics.id AND e.event='selection'
          AND length(COALESCE(e.detail->>'exceptionReason',''))>0)))
      AND (CASE WHEN d.destination='blog' THEN NULLIF(BTRIM(d.content->>'content'),'') IS NOT NULL
        AND NULLIF(BTRIM(d.content->>'title'),'') IS NOT NULL AND NULLIF(BTRIM(d.content->>'summary'),'') IS NOT NULL
        ELSE NULLIF(BTRIM(d.content->>'copy'),'') IS NOT NULL END)
      AND NOT EXISTS(SELECT 1 FROM publishing_deliveries p WHERE p.draft_id=d.id AND p.version=d.version AND p.status IN ('sent','sending','unconfirmed'))
      AND NOT EXISTS(SELECT 1 FROM publishing_deliveries p WHERE p.topic_id=d.topic_id AND p.destination='bluesky' AND p.status='sent')
      AND (d.destination='bluesky' OR d.variant='source' OR (SELECT COUNT(*) FROM publishing_drafts companion
        WHERE companion.topic_id=d.topic_id AND companion.destination IN ('blog','linkedin') AND companion.review='pass'
          AND NOT companion.held AND companion.approval<>'rejected'
          AND companion.reviewed_at IS NOT NULL)=${PUBLISH_LIMITS.packageDestinations})
      AND (d.destination='bluesky' OR EXISTS(SELECT 1 FROM publishing_drafts hook
        WHERE hook.topic_id=d.topic_id AND hook.destination='linkedin' AND hook.review='pass' AND NOT hook.held
          AND hook.approval<>'rejected' AND hook.reviewed_at IS NOT NULL
          AND hook.reviewed_blog_version=d.version AND NULLIF(BTRIM(hook.content->>'copy'),'') IS NOT NULL))
    ), shortlist AS (
      SELECT id FROM publishing_topics WHERE id IN (
        SELECT topic_id FROM eligible WHERE position<=CASE WHEN destination='bluesky'
          THEN ${PUBLISH_LIMITS.blueskyCap + PUBLISH_LIMITS.alternatives} ELSE ${PUBLISH_LIMITS.linkedinCap + PUBLISH_LIMITS.alternatives} END)
      ORDER BY ${microsoft} DESC,${fresh} DESC,priority DESC,created_at DESC,id
      LIMIT ${PUBLISH_LIMITS.draftShortlist}
    )` : '';
  const rows = (await db.query<Topic>(`${curated} SELECT ${topicColumns} FROM publishing_topics
    ${shortlist ? 'WHERE id IN (SELECT id FROM shortlist)' : ''}
    ORDER BY EXISTS(SELECT 1 FROM publishing_drafts d WHERE d.topic_id=publishing_topics.id) DESC,
      ${shortlist ? `${microsoft} DESC,${fresh} DESC,priority DESC,` : ''}created_at DESC,id
    LIMIT ${PUBLISH_LIMITS.maxHistory} OFFSET $1`, [offset])).rows;
  const drafts = (await db.query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts WHERE topic_id=ANY($1::uuid[])`, [rows.map(t => t.id)])).rows;
  const deliveries = (await db.query<Delivery>(`SELECT ${deliveryColumns} FROM publishing_deliveries WHERE topic_id=ANY($1::uuid[])`, [rows.map(t => t.id)])).rows;
  return rows.map(t => ({ ...t, drafts: drafts.filter(d => d.topicId === t.id), deliveries: deliveries.filter(d => d.topicId === t.id) }));
}
export interface TopicDetail {
  topic: Topic;
  sources: Source[];
  drafts: Draft[];
  versions: Record<string, unknown>[];
  deliveries: Delivery[];
  events: Record<string, unknown>[];
  schedule: { draftId: string; version: number; scheduledAt: string | null; reason: string }[];
  editors: { draftId: string; count: number }[];
}

export async function topicDetail(db: Pool, id: string): Promise<TopicDetail> {
  const topic = (await db.query<Topic>(`SELECT ${topicColumns} FROM publishing_topics WHERE id=$1`, [id])).rows[0];
  if (!topic) throw new NotFoundError('Publishing topic');
  const [sources, drafts, versions, attempts, events, schedule, editors] = await Promise.all([
    db.query<Source>(`SELECT ${sourceColumns} FROM publishing_sources WHERE topic_id=$1`, [id]),
    db.query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts WHERE topic_id=$1`, [id]),
    db.query<Record<string, unknown>>(`SELECT v.* FROM publishing_versions v JOIN publishing_drafts d ON d.id=v.draft_id WHERE d.topic_id=$1 ORDER BY v.version DESC`, [id]),
    db.query<Delivery>(`SELECT ${deliveryColumns} FROM publishing_deliveries WHERE topic_id=$1 ORDER BY attempted_at DESC`, [id]),
    db.query<Record<string, unknown>>('SELECT id,actor,event,detail,created_at FROM publishing_events WHERE topic_id=$1 ORDER BY id DESC LIMIT 50', [id]),
    db.query<TopicDetail['schedule'][number]>(`SELECT s.draft_id AS "draftId",s.version,s.scheduled_at::text AS "scheduledAt",s.reason
      FROM publishing_schedule s JOIN publishing_drafts d ON d.id=s.draft_id AND d.version=s.version WHERE d.topic_id=$1`, [id]),
    db.query<TopicDetail['editors'][number]>(`SELECT draft_id AS "draftId",COUNT(*)::integer AS count
      FROM publishing_editor_presence WHERE topic_id=$1 GROUP BY draft_id`, [id]),
  ]);
  return { topic, sources: sources.rows, drafts: drafts.rows, versions: versions.rows, deliveries: attempts.rows, events: events.rows, schedule: schedule.rows, editors: editors.rows };
}
export async function intake(db: Pool): Promise<void> {
  const rows = (await db.query<{ id: string; title: string; url: string; discoveredAt: string }>(`
    SELECT c.id,c.title,c.url,COALESCE(c.metadata->>'discoveredAt',c.indexed_at::text) AS "discoveredAt"
    FROM content_items c WHERE c.source='discovered-article' AND c.url IS NOT NULL
      AND c.url !~* '${YOUTUBE_URL}' AND COALESCE(c.metadata->>'contentKind','')<>'youtube-video'
      AND c.indexed_at>NOW()-INTERVAL '48 hours' AND c.published_at>NOW()-INTERVAL '7 days'
      AND COALESCE(c.workflow_state,'to-review') NOT IN ('archived','shelved')
      AND NOT EXISTS(SELECT 1 FROM publishing_sources s WHERE s.item_id=c.id)
    ORDER BY ${microsoftRelevanceSql('c')} DESC,c.published_at DESC,c.relevance_score DESC NULLS LAST,c.indexed_at DESC LIMIT $1`, [PUBLISH_LIMITS.intake])).rows;
  for (const row of rows) {
    const url = cleanUrl(row.url);
    const fingerprint = createHash('sha256').update(row.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()).digest('hex');
    await transaction(db, async c => {
      const existing = await c.query<{ id: string }>('SELECT topic_id AS id FROM publishing_sources WHERE url=$1 LIMIT 1', [url]);
      const topic = existing.rows.length ? existing : await c.query<{ id: string }>(`INSERT INTO publishing_topics(title,fingerprint) VALUES($1,$2)
        ON CONFLICT(fingerprint) DO UPDATE SET fingerprint=publishing_topics.fingerprint RETURNING id`, [row.title, fingerprint]);
      const id = topic.rows[0]!.id;
      await c.query('UPDATE publishing_deliveries SET topic_id=$2 WHERE identity=$1 AND topic_id IS NULL', [`discover:${row.id}`, id]);
      const inserted = await c.query(`INSERT INTO publishing_sources(item_id,topic_id,title,url,discovered_at) VALUES($1,$2,$3,$4,$5)
        ON CONFLICT DO NOTHING RETURNING item_id`, [row.id, id, row.title, url, row.discoveredAt]);
      if (inserted.rowCount && !existing.rows.length) {
        await c.query(`UPDATE publishing_drafts SET review='pending',approval='pending',reviewed_at=NULL,
          reason='Additional source coverage requires review.' WHERE topic_id=$1 AND approval='pending' AND NOT held AND review<>'pass'
          AND NOT EXISTS(SELECT 1 FROM publishing_schedule s WHERE s.draft_id=publishing_drafts.id)`, [id]);
      }
      await c.query('DELETE FROM publishing_topics WHERE id=$1 AND NOT EXISTS(SELECT 1 FROM publishing_sources WHERE topic_id=$1)', [id]);
      if (!/^https?:\/\//i.test(url)) await c.query("UPDATE publishing_topics SET state='held',error='Source URL is not a public web article.' WHERE id=$1", [id]);
    });
  }
}
export async function saveDraft(db: Pool, topicId: string, destination: Draft['destination'], variant: Draft['variant'],
  content: Record<string, unknown>, expiresAt: string, distinct: boolean): Promise<void> {
  let createdId: string | undefined;
  await transaction(db, async c => {
    const draft = await c.query<{ id: string; version: number }>(`INSERT INTO publishing_drafts(topic_id,destination,variant,content,expires_at,distinct_argument)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(topic_id,destination) DO NOTHING RETURNING id,version`,
    [topicId, destination, variant, JSON.stringify(content), expiresAt, distinct]);
    const d = draft.rows[0];
    if (d) await c.query('INSERT INTO publishing_versions(draft_id,version,content) VALUES($1,$2,$3)', [d.id, d.version, JSON.stringify(content)]);
    createdId = d?.id;
  });
  if (createdId !== undefined) recordPublishingDraft(db, createdId, content, true);
}
function assertApprovable(d: Draft): void {
  const complete = (d.destination === 'blog' ? ['title', 'summary', 'content'] : ['copy'])
    .every(field => typeof d.content[field] === 'string' && Boolean(d.content[field].trim()));
  if (!complete || d.held || d.review !== 'pass' || !d.reviewedAt) {
    throw new ValidationError(`${d.destination === 'blog' ? 'Blog' : d.destination === 'linkedin' ? 'LinkedIn' : 'Bluesky'} v${d.version} needs complete copy and a passed review before scheduling.`);
  }
  if (typeof d.content.account !== 'string' || !d.content.account.trim() || d.content.account === '(not connected)') {
    throw new ValidationError('Connect and bind the destination account before scheduling.');
  }
}
export async function approvePackage(db: Pool, topicId: string, versions: { blog: unknown; linkedin: unknown }, actor: string,
  member: () => Promise<{ id: string }> = getLinkedInMember): Promise<void> {
  const account = await member();
  await transaction(db, async c => {
    const topic = (await c.query<{ state: string }>('SELECT state FROM publishing_topics WHERE id=$1 FOR NO KEY UPDATE', [topicId])).rows[0];
    if (!topic) throw new NotFoundError('Publishing package');
    if (topic.state !== 'ready') throw new ValidationError('This package is held or is still being prepared.');
    const pair = (await c.query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts
      WHERE topic_id=$1 AND destination IN ('blog','linkedin') ORDER BY id FOR UPDATE`, [topicId])).rows;
    const blog = pair.find(d => d.destination === 'blog');
    const linkedin = pair.find(d => d.destination === 'linkedin');
    if (!blog || !linkedin) throw new ValidationError('The blog and LinkedIn copy must both exist before approving the package.');
    if (blog.version !== versions.blog || linkedin.version !== versions.linkedin) {
      throw new ConflictError('The package changed. Reload and read the current saved versions.', 'PUBLISHING_CONFLICT');
    }
    for (const draft of pair) assertApprovable(draft);
    if (linkedin.content.account !== account.id) throw new ValidationError('The LinkedIn account changed. Rebind the hook before scheduling.');
    if (linkedin.reviewedBlogVersion !== blog.version) throw new ValidationError('LinkedIn copy needs its consistency review against the current blog version.');
    const unresolved = await c.query(`SELECT id FROM publishing_deliveries WHERE draft_id=ANY($1::uuid[])
      AND status IN ('sending','unconfirmed')`, [pair.map(d => d.id)]);
    if (unresolved.rowCount) throw new ValidationError('A package delivery is unresolved. Reconcile it in History before approving.');
    for (const draft of pair) {
      await c.query("UPDATE publishing_drafts SET approval='approved',reason='',updated_at=NOW() WHERE id=$1", [draft.id]);
      await c.query('UPDATE publishing_versions SET approved_by=$3,approved_at=NOW() WHERE draft_id=$1 AND version=$2',
        [draft.id, draft.version, actor]);
    }
    await event(c, topicId, actor, 'package-approved', { blog: { id: blog.id, version: blog.version }, linkedin: { id: linkedin.id, version: linkedin.version } });
  });
}
export async function decideDraft(db: Pool, id: string, version: unknown, action: 'approve' | 'reject' | 'hold' | 'resume', actor: string, reason: string): Promise<void> {
  await transaction(db, async c => {
    const d = (await c.query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts WHERE id=$1 FOR UPDATE`, [id])).rows[0];
    if (!d) throw new NotFoundError('Publishing draft');
    if (d.version !== version) throw new ConflictError('Draft changed. Review the current version.', 'PUBLISHING_CONFLICT');
    if (action === 'approve' || action === 'resume') {
      if (action === 'approve') assertApprovable(d);
      if (action === 'approve') {
        const topic = await c.query<{ state: string }>('SELECT state FROM publishing_topics WHERE id=$1', [d.topicId]);
        if (topic.rows[0]?.state !== 'ready') throw new ValidationError('Finish preparing the topic before scheduling.');
        if (d.variant === 'blog' && d.destination !== 'bluesky') {
          const pair = (await c.query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts
            WHERE topic_id=$1 AND destination IN ('blog','linkedin') ORDER BY id`, [d.topicId])).rows;
          if (pair.length !== PUBLISH_LIMITS.packageDestinations) throw new ValidationError('Finish the Blog/LinkedIn package before scheduling.');
          for (const companion of pair) assertApprovable(companion);
          const blog = pair.find(companion => companion.destination === 'blog')!;
          const linkedin = pair.find(companion => companion.destination === 'linkedin')!;
          if (linkedin.reviewedBlogVersion !== blog.version || (d.destination !== 'blog' && d.reviewedBlogVersion !== blog.version)) {
            throw new ValidationError('Finish checking the hooks against the current blog before scheduling.');
          }
          throw new ValidationError('Use the single package approval to approve Blog and LinkedIn together.');
        }
      }
      if (action === 'approve' && d.destination === 'bluesky') {
        const blocker = blueskyRepeatBlocker(d, await lastBlueskyPublication(c, d.topicId, String(d.content.account)));
        if (blocker) throw new ValidationError(blocker);
      }
    }
    await c.query(`UPDATE publishing_drafts SET approval=$2,held=$3,reason=$4,updated_at=NOW() WHERE id=$1`,
      [id, action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : d.approval, action === 'hold' || action === 'reject', reason]);
    if (action === 'approve') await c.query('UPDATE publishing_versions SET approved_by=$3,approved_at=NOW() WHERE draft_id=$1 AND version=$2', [id, version, actor]);
    if (action === 'resume') {
      await c.query("UPDATE publishing_topics SET state='ready',error=NULL WHERE id=$1 AND state='held'", [d.topicId]);
      if (d.review === 'pending' && d.approval === 'pending') await enqueueEditorialTopic(c, d.topicId, actor);
    }
    await event(c, d.topicId, actor, `draft-${action}`, { id, version, reason });
  });
}
const DISCARDED_REASON = 'Discarded by the user; source article retained.';
export function isDiscardedDraft(draft: Draft | undefined): boolean {
  return draft?.approval === 'rejected' && draft.reason === DISCARDED_REASON;
}
export async function discardDraft(db: Pool, id: string, versions: Record<string, unknown>, actor: string): Promise<void> {
  await transaction(db, async c => {
    const target = (await c.query<{ topicId: string }>('SELECT topic_id AS "topicId" FROM publishing_drafts WHERE id=$1', [id])).rows[0];
    if (!target) throw new NotFoundError('Publishing draft');
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`publishing-editors:${target.topicId}`]);
    await c.query('SELECT id FROM publishing_topics WHERE id=$1 FOR NO KEY UPDATE', [target.topicId]);
    const drafts = (await c.query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts WHERE topic_id=$1 ORDER BY id FOR UPDATE`, [target.topicId])).rows;
    const selected = drafts.find(draft => draft.id === id);
    if (!selected) throw new NotFoundError('Publishing draft');
    if (selected.approval !== 'pending') throw new ConflictError('Only an unapproved draft can be deleted.', 'PUBLISHING_PROTECTED');
    const discarded = selected.variant === 'blog' && selected.destination !== 'bluesky'
      ? drafts.filter(draft => draft.variant === 'blog' && ['blog', 'linkedin'].includes(draft.destination) && draft.approval === 'pending') : [selected];
    for (const draft of discarded) {
      if (draft.approval !== 'pending' || versions[draft.id] !== draft.version) throw new ConflictError('The draft changed. Reload before discarding.', 'PUBLISHING_CONFLICT');
    }
    const ids = discarded.map(draft => draft.id);
    const protectedRows = await c.query(`SELECT id FROM publishing_deliveries WHERE draft_id=ANY($1::uuid[])
      UNION ALL SELECT draft_id AS id FROM publishing_schedule WHERE draft_id=ANY($1::uuid[]) AND scheduled_at IS NOT NULL
      UNION ALL SELECT draft_id AS id FROM publishing_editor_presence WHERE draft_id=ANY($1::uuid[])`, [ids]);
    if (protectedRows.rowCount) {
      throw new ConflictError('A selected draft is scheduled, has a delivery attempt, or has an open editor. Nothing was deleted.', 'PUBLISHING_PROTECTED');
    }
    await c.query(`UPDATE publishing_drafts SET approval='rejected',held=TRUE,reason=$2,updated_at=NOW()
      WHERE id=ANY($1::uuid[])`, [ids, DISCARDED_REASON]);
    await event(c, target.topicId, actor, 'drafts-discarded', { drafts: discarded.map(draft => ({ id: draft.id, version: draft.version })), sourceRetained: true });
  });
}
export async function rejectDraftTopic(db: Pool, topicId: string, versions: Record<string, unknown>, actor: string): Promise<void> {
  await transaction(db, async c => {
    const topic = await c.query('SELECT id FROM publishing_topics WHERE id=$1 FOR NO KEY UPDATE', [topicId]);
    if (!topic.rowCount) throw new NotFoundError('Publishing topic');
    const drafts = (await c.query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts WHERE topic_id=$1 ORDER BY id FOR UPDATE`, [topicId])).rows;
    if (!drafts.length) throw new ValidationError('This topic has no draft to reject.');
    const protectedRows = await c.query(`SELECT id FROM publishing_deliveries WHERE topic_id=$1
      OR draft_id=ANY($2::uuid[]) UNION ALL SELECT draft_id AS id FROM publishing_schedule WHERE draft_id=ANY($2::uuid[])`,
    [topicId, drafts.map(draft => draft.id)]);
    if (drafts.some(draft => draft.approval === 'approved') || protectedRows.rowCount) {
      throw new ConflictError('This topic has approved, scheduled or attempted posts; no drafts were rejected.', 'PUBLISHING_PROTECTED');
    }
    if (drafts.some(draft => versions[draft.id] !== draft.version)) {
      throw new ConflictError('The draft changed. Reload before rejecting it.', 'PUBLISHING_CONFLICT');
    }
    await c.query(`UPDATE publishing_drafts SET approval='rejected',held=TRUE,
      reason='Rejected by the user; source article retained.',updated_at=NOW() WHERE topic_id=$1`, [topicId]);
    await c.query("UPDATE publishing_topics SET state='rejected',error='Rejected by the user.' WHERE id=$1", [topicId]);
    await event(c, topicId, actor, 'draft-topic-rejected', {
      drafts: drafts.map(draft => ({ id: draft.id, version: draft.version })), sourceRetained: true,
    });
  });
}
// Marks an unfinished package for a fresh rewrite from its sources. The review worker sees the marker, rewrites each failed draft, then reviews it again.
export const REGENERATION_REQUEST = 'Rewriting from the source after failed checks.';
export async function requestRegeneration(db: Pool, id: string, actor: string): Promise<boolean> {
  return transaction(db, async c => {
    const topic = await c.query(`UPDATE publishing_topics SET state='ready',error=NULL WHERE id=$1 AND state IN ('held','ready')
      AND EXISTS(SELECT 1 FROM publishing_drafts WHERE topic_id=$1 AND approval='pending' AND review<>'pass')
      AND NOT EXISTS(SELECT 1 FROM publishing_drafts WHERE topic_id=$1 AND approval='rejected')
      AND NOT EXISTS(SELECT 1 FROM publishing_schedule s JOIN publishing_drafts d ON d.id=s.draft_id AND d.version=s.version WHERE d.topic_id=$1 AND s.scheduled_at IS NOT NULL)
      AND NOT EXISTS(SELECT 1 FROM publishing_deliveries WHERE topic_id=$1) RETURNING id`, [id]);
    if (!topic.rowCount) return false;
    await c.query(`UPDATE publishing_drafts SET held=FALSE,review=CASE WHEN review='pass' OR approval='approved' THEN review ELSE 'pending' END,
      reason=CASE WHEN review='pass' OR approval='approved' THEN reason ELSE $2 END,updated_at=NOW()
      WHERE topic_id=$1 AND approval<>'rejected' AND (held OR approval='pending' AND review<>'pass')`, [id, REGENERATION_REQUEST]);
    await event(c, id, actor, 'regeneration-requested', {});
    if (actor !== 'publishing-auto-regenerate') await enqueueEditorialTopic(c, id, actor);
    return true;
  });
}
// Packages Athena stopped on its own (a failed repair or an exhausted revision limit) are rewritten once automatically, so none waits for a manual review.
export async function regenerateStoppedPackages(db: Pool): Promise<void> {
  const stopped = (await db.query<{ id: string }>(`SELECT t.id FROM publishing_topics t WHERE t.state IN ('held','ready')
    AND EXISTS(SELECT 1 FROM publishing_drafts WHERE topic_id=t.id AND approval='pending' AND review<>'pass')
    AND NOT EXISTS(SELECT 1 FROM publishing_drafts WHERE topic_id=t.id AND approval='rejected')
    AND NOT EXISTS(SELECT 1 FROM publishing_schedule s JOIN publishing_drafts d ON d.id=s.draft_id AND d.version=s.version
      WHERE d.topic_id=t.id AND s.scheduled_at IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM publishing_deliveries WHERE topic_id=t.id)
    AND NOT EXISTS(SELECT 1 FROM publishing_events e WHERE e.topic_id=t.id AND e.event='regeneration-requested')
    AND (SELECT actor FROM publishing_events WHERE topic_id=t.id
      AND event IN ('topic-held','topic-rejected','topic-retried','draft-hold','draft-reject','draft-resume','cold-drafts-held',
        'review-error','review-hold','regeneration-exhausted','draft-refresh-error','draft-recovery-error')
      ORDER BY id DESC LIMIT 1) IN ('review-worker','editorial-worker','editorial-review','content-sync',
        'publishing-auto-retry','user-requested-targeted-draft-recovery')
    ORDER BY t.created_at DESC LIMIT 3`)).rows;
  for (const topic of stopped) await requestRegeneration(db, topic.id, 'publishing-auto-regenerate');
}
// Returns a stopped package to editorial preparation. Passed reviews, approvals and anything scheduled or delivered are untouched.
export async function releaseTopic(db: Pool, id: string, actor: string): Promise<boolean> {
  return transaction(db, async c => {
    const topic = await c.query(`UPDATE publishing_topics SET state='ready',error=NULL WHERE id=$1 AND state='held'
      AND EXISTS(SELECT 1 FROM publishing_drafts WHERE topic_id=$1)
      AND NOT EXISTS(SELECT 1 FROM publishing_drafts WHERE topic_id=$1 AND approval='rejected')
      AND NOT EXISTS(SELECT 1 FROM publishing_schedule s JOIN publishing_drafts d ON d.id=s.draft_id AND d.version=s.version WHERE d.topic_id=$1 AND s.scheduled_at IS NOT NULL)
      AND NOT EXISTS(SELECT 1 FROM publishing_deliveries WHERE topic_id=$1) RETURNING id`, [id]);
    if (!topic.rowCount) return false;
    await c.query(`UPDATE publishing_drafts SET held=FALSE,review=CASE WHEN review='pass' OR approval='approved' THEN review ELSE 'pending' END,
      reason=CASE WHEN review='pass' OR approval='approved' THEN reason ELSE 'Preparation retried.' END,updated_at=NOW()
      WHERE topic_id=$1 AND approval<>'rejected' AND (held OR approval='pending' AND review<>'pass')`, [id]);
    await event(c, id, actor, 'topic-retried', {});
    if (actor !== 'publishing-auto-retry') await enqueueEditorialTopic(c, id, actor);
    return true;
  });
}
const AUTO_RETRY_LIMIT = 3;
export async function retryStoppedPackages(db: Pool): Promise<void> {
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
// Packages that can never ship are closed so they leave Drafts instead of waiting on the user: a package with a rejected destination, and held leftovers of a topic already published.
export async function closeDeadPackages(db: Pool): Promise<number> {
  return transaction(db, async c => {
    const noDelivery = 'NOT EXISTS(SELECT 1 FROM publishing_deliveries WHERE topic_id=t.id)';
    const rejectedParts = (await c.query<{ id: string }>(`UPDATE publishing_topics t SET state='rejected' WHERE state='held'
      AND EXISTS(SELECT 1 FROM publishing_drafts WHERE topic_id=t.id AND approval='rejected'
        AND reason<>'Discarded by the user; source article retained.')
      AND NOT EXISTS(SELECT 1 FROM publishing_drafts WHERE topic_id=t.id AND approval='approved')
      AND NOT EXISTS(SELECT 1 FROM publishing_schedule s JOIN publishing_drafts d ON d.id=s.draft_id WHERE d.topic_id=t.id)
      AND ${noDelivery} RETURNING t.id`)).rows;
    for (const topic of rejectedParts) {
      await c.query(`UPDATE publishing_drafts SET approval='rejected',held=TRUE,reason='A destination was rejected, so the package was closed; source article retained.',updated_at=NOW()
        WHERE topic_id=$1 AND approval='pending'`, [topic.id]);
      await event(c, topic.id, 'package-cleanup', 'package-closed', { reason: 'rejected destination' });
    }
    const leftovers = (await c.query<{ id: string; topic_id: string }>(`UPDATE publishing_drafts d SET approval='rejected',held=TRUE,
      reason='This topic was already published; the leftover copy was closed.',updated_at=NOW()
      WHERE d.approval='pending' AND d.held
      AND EXISTS(SELECT 1 FROM publishing_deliveries x WHERE x.topic_id=d.topic_id AND x.status='sent')
      AND NOT EXISTS(SELECT 1 FROM publishing_schedule s WHERE s.draft_id=d.id) RETURNING d.id,d.topic_id`)).rows;
    for (const draft of leftovers) await event(c, draft.topic_id, 'package-cleanup', 'package-closed', { draftId: draft.id, reason: 'already published' });
    return rejectedParts.length + leftovers.length;
  });
}
export async function holdTopic(db: Pool, id: string, rejected: boolean, actor: string, reason: string): Promise<void> {
  await transaction(db, async c => {
    if (['review-worker', 'editorial-worker'].includes(actor)) {
      await c.query('SELECT id FROM publishing_topics WHERE id=$1 FOR NO KEY UPDATE', [id]);
      const protectedDrafts = await c.query(`SELECT d.id FROM publishing_drafts d
        LEFT JOIN publishing_schedule s ON s.draft_id=d.id AND s.version=d.version
        WHERE d.topic_id=$1 AND (d.approval='approved' OR s.scheduled_at IS NOT NULL)`, [id]);
      if (protectedDrafts.rowCount) {
        await event(c, id, actor, 'preparation-skipped', { reason: 'The package contains an approved or scheduled post.' });
        return;
      }
    }
    const changed = await c.query("UPDATE publishing_topics SET state=$2,error=$3 WHERE id=$1 RETURNING id", [id, rejected ? 'rejected' : 'held', reason]);
    if (!changed.rowCount) throw new NotFoundError('Publishing topic');
    await c.query('UPDATE publishing_drafts SET held=TRUE,reason=$2 WHERE topic_id=$1', [id, reason]);
    await event(c, id, actor, rejected ? 'topic-rejected' : 'topic-held', { reason });
  });
}
export async function reassessTopic(db: Pool, id: string, actor: string): Promise<boolean> {
  return transaction(db, async c => {
    const changed = await c.query(`UPDATE publishing_topics SET state='pending',error=NULL
        WHERE id=$1 AND state IN ('held','rejected') AND NOT EXISTS(SELECT 1 FROM publishing_drafts WHERE topic_id=$1) RETURNING id`, [id]);
    if (!changed.rowCount) return false;
    await event(c, id, actor, 'reassessment-requested', {});
    await enqueueEditorialTopic(c, id, actor);
    return true;
  });
}
export async function requestDraftReview(db: Pool, rawId: unknown, version: unknown, actor: string): Promise<void> {
  await transaction(db, async c => {
    const draft = (await c.query<Draft>(`SELECT ${draftColumns} FROM publishing_drafts WHERE id=$1 FOR UPDATE`, [uuid(rawId)])).rows[0];
    if (!draft || draft.version !== version) throw new ConflictError('Draft changed; reload.', 'PUBLISHING_CONFLICT');
    const delivered = await c.query("SELECT id FROM publishing_deliveries WHERE draft_id=$1 AND status IN ('sent','sending','unconfirmed')", [draft.id]);
    if (delivered.rowCount) throw new ValidationError('This draft has a delivered or unresolved publication. Reconcile it before requesting another review.');
    await c.query(`UPDATE publishing_drafts SET review='pending',approval='pending',held=FALSE,reviewed_at=NULL,
        reason='Review requested.',updated_at=NOW() WHERE id=$1`, [draft.id]);
    await c.query("UPDATE publishing_topics SET state='ready',error=NULL WHERE id=$1 AND state IN ('held','rejected')", [draft.topicId]);
    await event(c, draft.topicId, actor, 'review-requested', { id: draft.id, version });
    await enqueueEditorialTopic(c, draft.topicId, actor);
  });
}
export async function listDeliveryHistory(db: Pool, offset: number): Promise<Delivery[]> {
  return (await db.query<Delivery>(`SELECT ${deliveryColumns} FROM publishing_deliveries ORDER BY attempted_at DESC LIMIT $1 OFFSET $2`, [PUBLISH_LIMITS.maxHistory, offset])).rows;
}
export async function listPublishingAudit(db: Pool, offset: number): Promise<Array<Record<string, unknown>>> {
  return (await db.query<Record<string, unknown>>('SELECT id,topic_id AS "topicId",actor,event,detail,created_at AS "createdAt" FROM publishing_events ORDER BY id DESC LIMIT $1 OFFSET $2', [PUBLISH_LIMITS.maxHistory, offset])).rows;
}
