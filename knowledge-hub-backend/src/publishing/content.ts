import type { Pool } from 'pg';
import { MS_PER_DAY } from '../config/constants.js';
import { DAYS_PER_WEEK } from '../sync/ukClock.js';
import { object, type JobRun } from '../jobs/contracts.js';
import { activeJobRunsSql, jobSlots, listSchedule, type JobSlot, type ScheduledPost } from './schedule.js';
import { deliveryColumns } from './store.js';
import type { Delivery } from './contracts.js';
import { listPodcastSchedule } from './podcastCampaignStore.js';
import type { ScheduledPodcastPost } from './podcastCampaign.js';
import { listBlueskyReplies, type BlueskyReplyDraft } from './blueskyReplies.js';

export interface PublishingJobPost extends Omit<ScheduledPost, 'topicId'> {
  jobId: string; runId: string; copy: string;
  blog: Record<string, unknown> | null;
}
export interface PublishingReplyPost extends Omit<ScheduledPost, 'topicId'> {
  replyId: string; copy: string | null; reply: BlueskyReplyDraft;
  deliveryStatus: string | null; deliveryError: string | null;
}

export function jobPublishingPosts(run: JobRun, slots: JobSlot[] = []): PublishingJobPost[] {
  const weekly = run.definition.kind === 'weekly-microsoft' && !run.preview;
  const sources = Array.isArray(run.artifacts.sources) ? run.artifacts.sources.map(value => {
    const source = object(value);
    return { id: typeof source.id === 'string' ? source.id : '',
      title: typeof source.title === 'string' ? source.title : 'Saved job evidence',
      url: typeof source.url === 'string' ? source.url : null };
  }) : [];
  const blog = run.artifacts.blog ? object(run.artifacts.blog) : null;
  return run.definition.outputs.flatMap(destination => {
    if (destination !== 'blog' && destination !== 'linkedin' && destination !== 'bluesky') return [];
    const step = run.steps.find(item => item.key === destination);
    if (step?.status === 'succeeded') return [];
    const copy = run.artifacts[destination];
    const slot = slots.find(item => item.draftId === `job:${run.id}:${destination}`);
    return [{
      draftId: `job:${run.id}:${destination}`, jobId: run.jobId, runId: run.id,
      title: typeof blog?.title === 'string' ? blog.title : run.definition.name,
      destination, version: run.revision, scheduledAt: (slot?.at ?? new Date(run.scheduledAt)).toISOString(),
      timezone: run.definition.schedule.timezone, paused: false,
      origin: run.definition.kind === 'weekly-microsoft' ? 'Microsoft weekly digest' : 'Scheduled publishing job',
      approved: weekly || (run.status !== 'awaiting-approval' && (run.approvedAt !== null || run.definition.approval === 'automatic')),
      status: step?.status === 'unconfirmed' ? 'Awaiting confirmation'
        : step?.status === 'failed' ? 'Needs attention' : weekly && run.status === 'awaiting-approval' ? 'Preparing' : run.status,
      reason: step?.error ?? (typeof run.artifacts.error === 'string' ? run.artifacts.error
        : run.status === 'awaiting-approval' ? weekly ? 'The weekly update is automatically approved and will resume.'
          : 'Awaiting approval in Jobs; this date is not permission to publish.'
          : `Job run: ${run.status}. Publishing is managed by the saved job, not the Discover schedule.`),
      sources, copy: typeof copy === 'string' ? copy : '',
      blog: destination === 'blog' ? blog : null,
    }];
  });
}

export async function listPublishingContent(db: Pool): Promise<Array<ScheduledPost | ScheduledPodcastPost | PublishingJobPost | PublishingReplyPost>> {
  const [regular, podcast, runs, history, replies, blueskyFeed, automaticReplies] = await Promise.all([
    listSchedule(db, true), listPodcastSchedule(db, true),
    db.query<JobRun>(activeJobRunsSql),
    db.query<Delivery>(`SELECT ${deliveryColumns} FROM publishing_deliveries
      WHERE destination IN ('linkedin','bluesky') AND status='sent' AND published_at>NOW()-INTERVAL '2 days'`),
    listBlueskyReplies(db),
    db.query<{ enabled: boolean }>("SELECT enabled FROM publishing_feeds WHERE id='bluesky'"),
    db.query<{ enabled: boolean }>("SELECT enabled FROM builtin_routine_settings WHERE id='bluesky-auto-replies'"),
  ]);
  const replyPosts: PublishingReplyPost[] = replies.map(reply => ({
    draftId: `reply:${reply.id}`, replyId: reply.id, title: `Reply to @${reply.sourceAuthorHandle}`,
    destination: 'bluesky', version: reply.version, scheduledAt: null, timezone: 'UTC',
    paused: reply.autoReply ? automaticReplies.rows[0]?.enabled === false : blueskyFeed.rows[0]?.enabled === false,
    approved: reply.status === 'approved',
    status: reply.status === 'preparing' ? 'Preparing'
      : reply.deliveryStatus === 'unconfirmed' || reply.deliveryStatus === 'sending' ? 'Awaiting confirmation'
        : reply.deliveryStatus === 'failed' ? 'Needs attention' : reply.status === 'approved' ? 'Approved' : 'Draft',
    reason: reply.deliveryError ?? reply.error ?? (reply.status === 'preparing' ? 'Preparing a reply.'
      : reply.status === 'approved' ? reply.autoReply ? 'Automatic reply awaiting delivery.' : 'Approved; awaiting delivery.' : 'Awaiting your approval.'),
    origin: reply.kind === 'reply' ? 'Reply to your post' : 'Bluesky discovery',
    sources: [{
      id: reply.sourceUri, title: `@${reply.sourceAuthorHandle}`,
      url: `https://bsky.app/profile/${encodeURIComponent(reply.sourceAuthorDid)}/post/${encodeURIComponent(reply.sourceUri.split('/').pop() ?? '')}`,
    }],
    copy: reply.copy, reply, deliveryStatus: reply.deliveryStatus, deliveryError: reply.deliveryError,
  }));
  return [...regular, ...podcast, ...runs.rows.flatMap(run => jobPublishingPosts(run, jobSlots(run, history.rows))
    .filter(post => post.approved || Date.parse(run.createdAt) >= Date.now() - DAYS_PER_WEEK * MS_PER_DAY)), ...replyPosts]
    .sort((a, b) => (a.scheduledAt ?? 'z').localeCompare(b.scheduledAt ?? 'z'));
}
