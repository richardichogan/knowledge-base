import type { PodcastPost } from './podcastCampaign';

export type FeedId = 'bluesky' | 'blog-linkedin';
export interface FeedPolicy {
  timezone: string; startHour: number; endHour: number; days: number[]; expiryHours: number; guidance: string; hashtagWords?: string[];
}
export interface PublishingFeed { id: FeedId; enabled: boolean; revision: number; policy: FeedPolicy }
export interface ScheduledPost {
  draftId: string; topicId: string; title: string; destination: 'bluesky' | 'blog' | 'linkedin'; version: number;
  scheduledAt: string | null; timezone: string; paused: boolean; reason: string;
  origin?: string; status?: string;
  approved?: boolean;
  sources?: Array<{ id: string; title: string; url: string | null }>;
}
export interface ScheduledPodcastPost extends Omit<ScheduledPost, 'topicId'> {
  noteId: string; label: string; copy: string;
  blog: { title: string; content: string; summary: string; slug?: string; excerpt: string } | null;
  campaignPaused: boolean; deliveryStatus: 'sending' | 'sent' | 'failed' | 'unconfirmed' | null;
  asset?: NonNullable<PodcastPost['asset']>;
}
export interface PublishingJobPost extends Omit<ScheduledPost, 'topicId'> {
  jobId: string; runId: string; copy: string; blog: Record<string, unknown> | null;
}
export interface PublishingReplyPost extends Omit<ScheduledPost, 'topicId'> {
  replyId: string; copy: string | null;
  reply: {
    id: string; sourceUri: string; sourceAuthorHandle: string; sourceText: string; sourceContext: unknown;
    kind: 'reply' | 'discovery'; status: 'preparing' | 'draft' | 'approved' | 'rejected' | 'sent';
  };
  deliveryStatus: string | null; deliveryError: string | null;
}
export type PublishingScheduleEntry = ScheduledPost | ScheduledPodcastPost | PublishingJobPost | PublishingReplyPost;
export interface PublishingPick { draftId: string; title: string; destinations: string[]; origin: string; reason: string }
export interface PublishingPicks {
  generatedAt: string; trigger: 'job' | 'manual' | 'athena'; picks: PublishingPick[]; considered: number; note: string | null;
  removed: number; cold: number; coldDays: number;
}
export interface PublishingDraft {
  id: string; topicId: string; destination: 'bluesky' | 'blog' | 'linkedin'; variant: 'source' | 'blog';
  version: number; content: Record<string, unknown>; review: string; approval: string; held: boolean;
  reason: string; expiresAt: string; reviewedAt: string | null; reviewedBlogVersion: number | null;
}
export interface PublishingTopic {
  id: string; title: string; rationale: string; priority: number; state: string; error: string | null;
  drafts: PublishingDraft[]; deliveries: PublishingDelivery[];
}
export interface PublishingDelivery {
  id: string; destination: string; status: string; account: string; topicId: string | null; draftId: string | null;
  version: number | null; attemptedAt: string; publishedAt: string | null; nextAttemptAt: string | null;
  receipt: Record<string, unknown> | null; error: string | null;
}
export interface PublishingEvent { id: string; actor: string; event: string; detail: unknown; createdAt: string }
export interface PublishingDetail {
  topic: PublishingTopic; drafts: PublishingDraft[]; deliveries: PublishingDelivery[]; events: PublishingEvent[];
  schedule?: Array<{ draftId: string; version: number; scheduledAt: string | null; reason: string }>;
  editors?: Array<{ draftId: string; count: number }>;
  sources: Array<{ itemId: string; title: string; url: string; body: string; readAt: string | null }>;
  versions: Array<{ draft_id: string; version: number; reviews: unknown[]; approved_by: string | null; approved_at: string | null; content: Record<string, unknown> }>;
}
