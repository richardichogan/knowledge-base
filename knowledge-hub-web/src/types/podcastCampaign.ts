import type { PublishingDelivery } from './publishing';

export type EpisodePlatform = 'youtube' | 'spotify' | 'apple';
export type EpisodeLinks = Record<EpisodePlatform, string>;
export interface PodcastPost {
  id: string; destination: 'blog' | 'linkedin' | 'bluesky'; label: string; scheduledAt: string | null;
  copy: string; platform: EpisodePlatform | null; url: string | null;
  sourceCopy?: string;
  /** Bluesky weekday post written from the transcript because the Show Notes lacked it. */
  generatedFrom?: 'transcript';
  /** The authored blog excerpt before it was shortened to the excerpt limit. */
  excerptTrimmedFrom?: string;
  blog: { title: string; content: string; summary: string; slug?: string; excerpt: string } | null;
  asset?: { imageId: string; url: string; width: number; height: number; alt: string; sourceHash: string; contentHash: string };
  assetSpec?: { kind: 'quote' | 'launch' | 'teaser' | 'fuller'; headline: string; quote: string | null; speaker: string | null; timestamp: string | null; episodeNumber: number | null };
}
export interface PodcastCampaignDetail {
  noteId: string; revision: number; links: EpisodeLinks;
  plan: {
    title: string; notes: string[]; excluded: string[]; posts: PodcastPost[];
    accounts: Record<PodcastPost['destination'], string>; linkedinName: string;
    window?: { from: string; to: string } | null; followUp?: boolean;
    recordingTease?: boolean; resumeRequired?: boolean; transcriptUploadedAt?: string | null;
    assetsRequired?: boolean;
    reviewRequired?: boolean;
    sequenceRequired?: boolean;
    review?: {
      status: 'pending' | 'pass' | 'fail'; fingerprint: string; reviewer: string | null; checkedAt: string | null;
      findings: Array<{ postId: string | null; message: string }>;
    };
  } | null;
  sourceRevision: number | null; state: 'draft' | 'approved' | 'paused'; approvedAt: string | null;
  error: string | null; deliveries: Array<PublishingDelivery & { identity: string }>;
  /** Problems that make a send impossible. */
  issues: string[];
  /** Independent-review findings that must be resolved before approval. */
  reviewIssues: string[];
  sourceChanged: boolean; automaticDelivery: boolean;
  /** The latest background Create job for this campaign. */
  creation: { jobId: string; status: 'queued' | 'running' | 'done' | 'failed'; progress: string[]; error: string | null; createdAt: string } | null;
  /** The episode whose Campaign tab shows this campaign. */
  episodeNoteId: string | null;
}
