import type { Pool } from 'pg';
import { env } from '../config/env.js';
import { NotFoundError, ValidationError } from '../types/errors.js';
import { parseNoteContent } from '../utils/noteContent.js';
import { listAgentJobs } from '../agents/engine.js';
import { deliveryColumns, feeds } from './store.js';
import type { Delivery } from './contracts.js';
import { episodeLinksFromNote, podcastPlanIssues, podcastReviewIssues, type PodcastCampaign,
  type PodcastCampaignDetail, type PodcastPlan, type ScheduledPodcastPost } from './podcastCampaign.js';

type Db = Pick<Pool, 'query'>;

export const PODCAST_CAMPAIGN_WRITER = 'podcast-campaign-writer';
export const PODCAST_CAMPAIGN_WRITER_SUBJECT = 'podcast-show-notes';
const RECENT_CREATION_JOBS = 5;
export const campaignColumns = `note_id AS "noteId",revision,links,plan,source_revision AS "sourceRevision",
  state,approved_at::text AS "approvedAt",error`;
interface EpisodeNote { content: string; revision: number; recordingTease?: boolean; transcriptUploadedAt?: string | null }
export async function episodeNote(db: Db, noteId: string): Promise<EpisodeNote> {
  const note = (await db.query<EpisodeNote>("SELECT content,revision FROM notes WHERE id=$1 AND status='active'", [noteId])).rows[0];
  if (!note) throw new NotFoundError('Show Notes');
  const type = parseNoteContent(note.content).contentType;
  if (type === 'podcast-episode') {
    const episode = await db.query<{ revision: number; transcript_uploaded_at: Date | null }>('SELECT revision,transcript_uploaded_at FROM podcast_episodes WHERE note_id=$1', [noteId]);
    if (!episode.rows[0]) throw new NotFoundError('Podcast episode');
    return { ...note, revision: episode.rows[0].revision, recordingTease: true,
      transcriptUploadedAt: episode.rows[0].transcript_uploaded_at?.toISOString() ?? null };
  }
  if (type !== 'podcast-show-notes') throw new ValidationError('Podcast campaigns belong to Podcast show notes or an episode recording teaser.');
  return note;
}
export async function campaignDeliveries(db: Db, noteId: string): Promise<Delivery[]> {
  return (await db.query<Delivery>(`SELECT ${deliveryColumns} FROM publishing_deliveries
    WHERE identity LIKE $1 ORDER BY attempted_at`, [`podcast:${noteId}:%`])).rows;
}
export async function listPodcastSchedule(db: Pool, includeDrafts = false): Promise<ScheduledPodcastPost[]> {
  const campaigns = (await db.query<PodcastCampaign>(`SELECT ${campaignColumns} FROM podcast_campaigns
    WHERE ${includeDrafts ? `(approved_at IS NOT NULL OR COALESCE(
      (SELECT MAX(e.created_at) FROM publishing_events e
        WHERE e.event IN ('podcast-campaign-prepared','podcast-recording-teaser-prepared')
          AND e.detail->>'noteId'=podcast_campaigns.note_id::text),created_at)>=NOW()-INTERVAL '7 days') AND `
      : "state IN ('approved','paused') AND approved_at IS NOT NULL AND "}plan IS NOT NULL ORDER BY approved_at`)).rows;
  if (!campaigns.length) return [];
  const settings = await feeds(db);
  const history = (await db.query<Delivery>(`SELECT ${deliveryColumns} FROM publishing_deliveries
    WHERE identity LIKE ANY($1::text[])`, [campaigns.map(campaign => `podcast:${campaign.noteId}:%`)])).rows;
  return campaigns.flatMap(campaign => (campaign.plan?.posts ?? []).flatMap(post => {
    const identity = `podcast:${campaign.noteId}:${post.id}`;
    const delivery = history.find(item => item.identity === identity);
    if (delivery?.status === 'sent') return [];
    const feed = settings.find(item => item.id === (post.destination === 'bluesky' ? 'bluesky' : 'blog-linkedin'));
    if (!feed) throw new ValidationError('Publishing feed settings are missing.');
    const paused = campaign.state === 'paused' || campaign.plan!.resumeRequired === true;
    return [{
      draftId: identity, noteId: campaign.noteId, title: campaign.plan!.title, label: post.label,
      destination: post.destination, version: campaign.revision, scheduledAt: post.scheduledAt,
      timezone: 'Europe/London', paused: !feed.enabled || paused,
      campaignPaused: paused, deliveryStatus: delivery?.status ?? null,
      ...(includeDrafts && { origin: campaign.plan!.recordingTease ? 'Podcast recording teaser' : 'Podcast campaign',
        approved: campaign.approvedAt !== null && (campaign.state === 'approved' || campaign.state === 'paused'),
        status: delivery?.status ?? (paused ? 'Paused' : campaign.state === 'draft' ? 'Draft' : 'Scheduled'),
        sources: [{ id: campaign.noteId, title: campaign.plan!.recordingTease ? 'Episode transcript' : 'Show Notes', url: null }] }),
      reason: delivery?.error || campaign.error || (paused
        ? 'Campaign paused. Open the campaign to resume delivery.'
        : campaign.state === 'draft' ? 'Draft campaign; approve it once to schedule its posts.'
        : !feed.enabled ? 'Posting automation is off for this destination.'
          : 'Approved podcast campaign. Posts publish independently of other scheduled content, publishing windows and daily limits.'),
      copy: [post.copy, post.url].filter(Boolean).join('\n\n'), blog: post.blog,
      ...(includeDrafts && post.asset && { asset: post.asset }),
    }];
  })).sort((a, b) => (a.scheduledAt ?? 'z').localeCompare(b.scheduledAt ?? 'z'));
}
export async function getPodcastCampaign(db: Pool, noteId: string): Promise<PodcastCampaignDetail> {
  const note = await episodeNote(db, noteId);
  const saved = (await db.query<PodcastCampaign>(`SELECT ${campaignColumns} FROM podcast_campaigns WHERE note_id=$1`, [noteId])).rows[0];
  const campaign: PodcastCampaign = saved ?? {
    noteId, revision: 0, links: episodeLinksFromNote(note.content), plan: null, sourceRevision: null,
    state: 'draft', approvedAt: null, error: null,
  };
  const sourceChanged = campaign.sourceRevision !== null && (note.recordingTease
    ? campaign.plan?.transcriptUploadedAt !== note.transcriptUploadedAt : campaign.sourceRevision !== note.revision);
  const draft = campaign.state === 'draft';
  const issues = draft
    ? podcastPlanIssues(campaign.plan, new Date(), false, await recordingTeaserForSequence(db, noteId, campaign.plan)) : [];
  const reviewIssues = draft ? podcastReviewIssues(campaign.plan) : [];
  const job = note.recordingTease ? undefined : (await listAgentJobs(db, { subjectType: PODCAST_CAMPAIGN_WRITER_SUBJECT, subjectId: noteId, limit: RECENT_CREATION_JOBS }))
    .find(job => job.specialist === PODCAST_CAMPAIGN_WRITER);
  const episodeNoteId = note.recordingTease ? noteId
    : (await db.query<{ note_id: string }>('SELECT note_id FROM podcast_episodes WHERE show_notes_note_id=$1', [noteId])).rows[0]?.note_id ?? null;
  return { ...campaign, deliveries: await campaignDeliveries(db, noteId), issues, reviewIssues, sourceChanged,
    automaticDelivery: env.NODE_ENV === 'production' && !env.isDevelopment,
    creation: job ? { jobId: job.id, status: job.status, progress: job.progress, error: job.error, createdAt: job.createdAt } : null,
    episodeNoteId };
}
export async function recordingTeaserForSequence(db: Db, noteId: string, plan: PodcastPlan | null): Promise<PodcastPlan | null> {
  if (!plan?.sequenceRequired || plan.recordingTease) return null;
  return (await db.query<{ plan: PodcastPlan | null }>(`SELECT c.plan FROM podcast_episodes e
    JOIN podcast_campaigns c ON c.note_id=e.note_id WHERE e.show_notes_note_id=$1`, [noteId])).rows[0]?.plan ?? null;
}
