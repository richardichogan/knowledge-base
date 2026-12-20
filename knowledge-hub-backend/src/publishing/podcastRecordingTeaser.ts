import type { Pool } from 'pg';
import { getEpisode, SHOW_NAME } from '../podcasts/podcastEpisodeStore.js';
import { promptGuidance } from '../ai/operationalGuidance.js';
import { getFoundryClient } from '../ai/foundryClient.js';
import { lockAgentAttempt } from '../agents/attempt.js';
import type { SpecialistContext } from '../agents/registry.js';
import { getLinkedInMember } from '../integrations/social/linkedin.js';
import { ConflictError, ValidationError } from '../types/errors.js';
import { noteMarkdown } from '../services/noteMarkdown.js';
import { requestEditorialJson } from './editorial.js';
import { createStructuredDraft } from '../agents/workforce/contentDraft.js';
import { destinationAccount } from './delivery.js';
import { event, transaction } from './store.js';
import { parsePodcastPlan, requirePodcastCreationReview } from './podcastCampaign.js';
import { queuePodcastCreationReview } from './podcastCampaignReview.js';
import { campaignColumns, getPodcastCampaign } from './podcastCampaignStore.js';
import { materialisePodcastSelections, podcastSelectionSchema, podcastSourceBlocks, podcastSelectionInstructions } from './podcastCampaignSource.js';
import { proposePodcastTimes, repairPodcastCopy } from './podcastCampaignPreparation.js';
import { generatePodcastAssets } from './podcastCampaignAssets.js';
import { object } from '../jobs/contracts.js';
import { requiredPodcastGuidance } from '../podcasts/podcastGuidance.js';
import { readTeaserReceipt, saveTeaserReceipt } from './podcastTeaserReceipt.js';

const SELECTION_TOKENS = 4000;
const TEASER_TOKENS = 2000;
const TEASER_POST_COUNT = 2;
const BLUESKY_TEASE_TOKENS = 800;
const BLUESKY_TEASE_LABEL = 'Post-recording tease (Bluesky, drafted from the LinkedIn teaser)';

function audienceTitle(title: string): string {
  return title.replace(/^Cloudy with a Chance of Insights:\s*(?:Episode \d+:\s*)?/, '');
}

/** Show Notes may carry no Bluesky tease; draft one from the saved LinkedIn teaser so the pair is complete and reviewable. */
async function withBlueskyTease(db: Pool, output: Record<string, unknown>, episodeTitle: string, signal: AbortSignal): Promise<Record<string, unknown>> {
  const posts = Array.isArray(output.posts) ? output.posts.map(post => object(post)) : [];
  const linkedin = posts.find(post => post.destination === 'linkedin');
  if (posts.some(post => post.destination === 'bluesky') || typeof linkedin?.copy !== 'string') return output;
  const draft = await createStructuredDraft({ formats: ['podcast', 'bluesky'], requirements: [await promptGuidance('podcast-teaser-bluesky-adaptation', { showName: SHOW_NAME }, db),
    await requiredPodcastGuidance(db, 'podcast-teaser-bluesky-contract',
      { direction: await promptGuidance('podcast-teaser-bluesky-direction', {}, db) })].filter(Boolean).join('\n'),
    evidence: { episodeTitle: audienceTitle(episodeTitle), linkedin: linkedin.copy }, tokens: BLUESKY_TEASE_TOKENS,
    schema: { name: 'podcast_bluesky_tease', schema: { type: 'object', additionalProperties: false, required: ['copy'], properties: { copy: { type: 'string' } } } },
    retryOutputLimit: true, signal });
  if (typeof draft.copy !== 'string' || !draft.copy.trim()) throw new ValidationError('The Bluesky tease could not be drafted from the LinkedIn teaser.');
  const notes: unknown[] = Array.isArray(output.notes) ? output.notes : [];
  if (!notes.every(note => typeof note === 'string')) throw new ValidationError('The recording teaser notes must be text.');
  return { ...output, notes: [...notes, 'The Show Notes have no Bluesky tease, so one was drafted from the LinkedIn teaser. Review it before approving.'],
    posts: [...posts, { destination: 'bluesky', label: BLUESKY_TEASE_LABEL, copy: draft.copy.trim(), scheduledAt: null, blog: null }] };
}

async function finishTeaser(db: Pool, episodeId: string, revision: number, signal: AbortSignal): Promise<{ changed: boolean; review: string | null }> {
  signal.throwIfAborted();
  const current = await getPodcastCampaign(db, episodeId);
  if (!current.plan || current.revision !== revision || current.state !== 'draft') return { changed: true, review: current.plan?.review?.status ?? null };
  signal.throwIfAborted();
  if (current.plan.review?.status === 'pending') await queuePodcastCreationReview(db, episodeId, revision);
  const saved = await getPodcastCampaign(db, episodeId);
  return { changed: saved.revision !== revision || !saved.plan || saved.state !== 'draft', review: saved.plan?.review?.status ?? null };
}

export async function prepareRecordingTeaser(context: SpecialistContext): Promise<{ changed: boolean; review: string | null }> {
  const { db, subjectId, input, signal, jobId, attempt, progress } = context;
  const receipt = await readTeaserReceipt(db, { jobId, attempt }, subjectId);
  if (receipt) return finishTeaser(db, subjectId, receipt.revision, signal);
  const episode = await getEpisode(db, subjectId);
  if (!episode.transcript) throw new ValidationError('Upload the transcript before preparing the recording teaser.');
  if (input.revision !== episode.revision) throw new ConflictError('The episode changed. Prepare the recording teaser from the current transcript.', 'PODCAST_CONFLICT');
  const current = await getPodcastCampaign(db, subjectId);
  const emptyDraft = current.state === 'draft' && current.plan?.posts.length === 0;
  if (current.plan && !emptyDraft) throw new ConflictError('A recording teaser already exists. Edit or approve it; it will not be regenerated.', 'PODCAST_CONFLICT');
  progress('Reading the recording-day copy or the uploaded transcript');
  const member = await getLinkedInMember();
  let output: Record<string, unknown>;
  if (episode.showNotesNoteId) {
    const note = (await db.query<{ content: string }>("SELECT content FROM notes WHERE id=$1 AND status='active'", [episode.showNotesNoteId])).rows[0];
    if (!note) throw new ValidationError('The saved Show Notes are unavailable; the teaser has not been regenerated.');
    const markdown = await noteMarkdown(note.content, episode.showNotesNoteId);
    const selection = await requestEditorialJson(getFoundryClient('discover-editorial'),
      `${await podcastSelectionInstructions(db)}\n${await requiredPodcastGuidance(db, 'podcast-teaser-selection-contract')}`,
      { blocks: podcastSourceBlocks(markdown).map((markdown, index) => ({ index, markdown })), now: new Date().toISOString() },
      SELECTION_TOKENS, podcastSelectionSchema, undefined, signal);
    output = await withBlueskyTease(db, materialisePodcastSelections(markdown, selection), episode.title, signal);
  } else {
    progress('Drafting the complete no-URL recording teaser from transcript evidence');
    output = await createStructuredDraft({ formats: ['podcast', 'linkedin', 'bluesky'],
      requirements: await requiredPodcastGuidance(db, 'podcast-teaser-transcript-contract', {
        scope: await promptGuidance('podcast-teaser-transcript-scope', { showName: SHOW_NAME }, db),
        direction: await promptGuidance('podcast-teaser-transcript-direction', {}, db),
        hashtag: await promptGuidance('podcast-teaser-linkedin-hashtag', {}, db),
      }),
      evidence: { title: episode.title, transcript: episode.transcript, recordingDate: episode.recordingDate }, tokens: TEASER_TOKENS,
      schema: { name: 'podcast_recording_teaser', schema: {
        type: 'object', additionalProperties: false, required: ['title', 'notes', 'excluded', 'posts'],
        properties: {
          title: { type: 'string' }, notes: { type: 'array', items: { type: 'string' } },
          excluded: { type: 'array', items: { type: 'string' } },
          posts: { type: 'array', minItems: 2, maxItems: 2, items: {
            type: 'object', additionalProperties: false, required: ['destination', 'label', 'copy', 'scheduledAt', 'blog'],
            properties: { destination: { type: 'string', enum: ['linkedin', 'bluesky'] }, label: { type: 'string' },
              copy: { type: 'string' }, scheduledAt: { type: 'null' }, blog: { type: 'null' } },
          } },
        },
      } }, retryOutputLimit: true, signal });
  }
  const links = { youtube: '', spotify: '', apple: '' };
  if (!Array.isArray(output.posts)) throw new ValidationError('The recording teaser selection did not contain posts.');
  const recordingTime = new Date().toISOString();
  output.posts = output.posts.map(value => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('Invalid recording teaser post.');
    return { ...object(value), scheduledAt: recordingTime, asset: {
      kind: 'teaser', headline: audienceTitle(episode.title), quote: null, speaker: null, timestamp: null,
    } };
  });
  const plan = parsePodcastPlan(output, links, {
    blog: destinationAccount('blog'), linkedin: member.id, bluesky: destinationAccount('bluesky'),
  }, member.name, { recordingTease: true, authored: true, episodeNumber: episode.episodeNumber });
  if (plan.posts.length !== TEASER_POST_COUNT || new Set(plan.posts.map(post => post.destination)).size !== TEASER_POST_COUNT) {
    throw new ValidationError('The recording teaser must include one personal LinkedIn post and one Bluesky post.');
  }
  for (const post of plan.posts) post.assetSpec ??= {
    kind: 'teaser', headline: audienceTitle(episode.title),
    quote: null, speaker: null, timestamp: null, episodeNumber: episode.episodeNumber,
  };
  progress('Creating the recording-teaser image assets for review');
  await repairPodcastCopy({ ...plan, posts: plan.posts.filter(post => post.destination === 'bluesky') },
    null, links, undefined, false, signal);
  await generatePodcastAssets(db, plan, signal);
  plan.assetsRequired = true;
  plan.transcriptUploadedAt = episode.transcriptUploadedAt;
  proposePodcastTimes(plan);
  requirePodcastCreationReview(plan);
  signal.throwIfAborted();
  progress('Saving the separate teaser for approval');
  const revision = await transaction(db, async client => {
    await lockAgentAttempt(client);
    const fresh = (await client.query<{ revision: number }>('SELECT revision FROM podcast_episodes WHERE note_id=$1 FOR SHARE', [subjectId])).rows[0];
    if (fresh?.revision !== episode.revision) throw new ConflictError('The episode changed during teaser preparation. No draft was replaced.', 'PODCAST_CONFLICT');
    const job = await client.query("SELECT id FROM agent_jobs WHERE id=$1 AND status='running' AND attempts=$2 AND lease_until>clock_timestamp() FOR SHARE", [jobId, attempt]);
    if (!job.rowCount) throw new ConflictError('The teaser worker no longer owns this attempt.', 'PODCAST_CONFLICT');
    await client.query(`INSERT INTO podcast_campaigns(note_id,links) VALUES($1,$2) ON CONFLICT DO NOTHING`, [subjectId, JSON.stringify(links)]);
    const locked = (await client.query<{ revision: number; plan: { posts?: unknown[] } | null; state: string }>(`SELECT ${campaignColumns} FROM podcast_campaigns WHERE note_id=$1 FOR UPDATE`, [subjectId])).rows[0];
    const replaceable = !locked?.plan || (locked.state === 'draft' && !locked.plan.posts?.length);
    if (!replaceable || locked?.revision !== (current.revision || 1)) throw new ConflictError('The recording teaser changed elsewhere. No draft was replaced.', 'PODCAST_CONFLICT');
    const updated = await client.query<{ revision: number }>(`UPDATE podcast_campaigns SET plan=$2,source_revision=$3,revision=revision+1,state='draft',error=NULL,updated_at=NOW()
      WHERE note_id=$1 RETURNING revision`, [subjectId, JSON.stringify(plan), episode.revision]);
    if (!updated.rows[0]) throw new ConflictError('The teaser could not be saved.', 'PODCAST_CONFLICT');
    await event(client, null, 'podcast-recording-teaser-writer', 'podcast-recording-teaser-prepared', { noteId: subjectId, posts: plan.posts.length });
    await saveTeaserReceipt(client, { jobId, attempt }, { episodeId: subjectId, revision: updated.rows[0].revision });
    signal.throwIfAborted();
    return updated.rows[0].revision;
  });
  return finishTeaser(db, subjectId, revision, signal);
}
