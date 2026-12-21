import type { Pool } from 'pg';
import type { LlmToolDefinition } from './foundryClient.js';
import { getEpisode, saveScript } from '../podcasts/podcastEpisodeStore.js';
import { requiredPodcastGuidance } from '../podcasts/podcastGuidance.js';
import { listAgentJobs } from '../agents/engine.js';
import { ConflictError, ValidationError } from '../types/errors.js';
import { spokenScriptText } from '../podcasts/scriptAnnotations.js';
import { coHostList, ownerHostName } from '../podcasts/podcastHosts.js';
import { getPodcastCampaign, saveRecordingTeaserCopy, savePodcastImageSpec, replacePodcastYoutubeLink, PODCAST_CAMPAIGN_WRITER_SUBJECT } from '../publishing/podcastCampaignStore.js';
import { readNoteRecord } from '../services/noteRecords.js';

const MAX_READ_CHARS = 32_000;
// Recorded transcripts run to about 56K characters, so one page normally covers the whole recording.
const MAX_TRANSCRIPT_READ_CHARS = 64_000;
const MAX_CAMPAIGN_READ_CHARS = 128_000;
const MAX_CAMPAIGN_READ_POSTS = 10;
const MAX_CHANGES = 30;
const SECONDS_PER_MINUTE = 60;
const FAST_SPEAKING_WORDS_PER_MINUTE = 160;
const SLOW_SPEAKING_WORDS_PER_MINUTE = 130;
const MIN_EDIT_FIELDS = 2;
const words = (value: string): number => spokenScriptText(value).trim().match(/\S+/g)?.length ?? 0;
const readingTime = (count: number): { minSeconds: number; maxSeconds: number } => ({
  minSeconds: Math.ceil(count * SECONDS_PER_MINUTE / FAST_SPEAKING_WORDS_PER_MINUTE),
  maxSeconds: Math.ceil(count * SECONDS_PER_MINUTE / SLOW_SPEAKING_WORDS_PER_MINUTE),
});

export interface PodcastTurnState {
  readRevision?: number;
  readCardIds: Set<string>;
  /** The transcript version read in this turn; continuation pages must come from the same upload. */
  readTranscriptAt?: string;
  changed: boolean;
  readTeaserRevision?: number;
  readCampaignNoteId?: string;
  readCampaignRevision?: number;
  readCampaignPostIds?: Set<string>;
  readPublishingTopicId?: string;
  readBlueskyReplyId?: string;
  readBlueskyReplyVersion?: number;
  readBlueskyHashtagRevision?: number;
  publishingChanged?: boolean;
}

export const PODCAST_CHAT_TOOLS: LlmToolDefinition[] = [
  { type: 'function', function: {
    name: 'replace_podcast_youtube_link',
    description: 'Replace an explicitly user-requested re-uploaded YouTube URL throughout an undelivered campaign. Read the campaign first. Preserves authored copy apart from the URL, images and dates; clears approval and queues independent review. Never approves or publishes. Refuses published or in-flight campaigns.',
    parameters: { type: 'object', additionalProperties: false, properties: {
      expectedRevision: { type: 'integer' }, previous: { type: 'string' }, replacement: { type: 'string' },
    }, required: ['expectedRevision', 'previous', 'replacement'] },
  } },
  { type: 'function', function: {
    name: 'update_podcast_campaign_image',
    description: 'Persist an explicitly requested edit to one draft podcast image from saved source text, regenerating only that PNG/SVG with the approved template. Read its campaign first. Preserves copy, dates, other images and approval boundaries. Quotes and presenter attribution must match the same source passage. Does not publish.',
    parameters: { type: 'object', additionalProperties: false, properties: {
      kind: { type: 'string', enum: ['teaser', 'campaign'] }, expectedRevision: { type: 'integer' }, postId: { type: 'string' },
      headline: { type: 'string' }, quote: { type: 'string' }, speaker: { type: 'string' }, timestamp: { type: 'string' },
    }, required: ['kind', 'expectedRevision', 'postId'] },
  } },
  { type: 'function', function: {
    name: 'read_podcast_campaign',
    description: 'Read actual saved recording-teaser or Show Notes campaign copy, dates, approvals, receipts and worker state for this episode. Does not regenerate, approve or publish. Full posts are paged without truncation; continue with nextOffset. Read the teaser before editing it.',
    parameters: { type: 'object', additionalProperties: false, properties: {
      kind: { type: 'string', enum: ['teaser', 'campaign'] }, offset: { type: 'integer', minimum: 0 },
    }, required: ['kind'] },
  } },
  { type: 'function', function: {
    name: 'update_podcast_recording_teaser',
    description: 'Persist an explicitly requested targeted edit to one recording-teaser draft using its exact post ID and read revision. Preserves the other post, date, approvals and all later campaign copy. No episode URLs. Never approves, regenerates or publishes; the saved edit appears in Campaign.',
    parameters: { type: 'object', additionalProperties: false, properties: {
      expectedRevision: { type: 'integer' }, postId: { type: 'string' }, copy: { type: 'string' },
    }, required: ['expectedRevision', 'postId', 'copy'] },
  } },
  { type: 'function', function: {
    name: 'read_podcast_script',
    description: 'Read this Podcast episode’s saved script and worker status. Legacy scripts return intro and topic cards with card IDs and duration estimates; use nextOffset or cardId. Linked Script documents return their actual BlockNote JSON in character-offset chunks; concatenate content in order and follow nextOffset. The episode revision guards the read, and noteRevision identifies the linked note version. The parent note body is not the script.',
    parameters: { type: 'object', additionalProperties: false, properties: {
      offset: { type: 'integer', minimum: 0, description: 'Card offset for legacy scripts; character offset for linked documents.' },
      cardId: { type: 'string', description: 'Legacy scripts only: exact card ID from the overview.' },
    } },
  } },
  { type: 'function', function: {
    name: 'read_podcast_transcript',
    description: 'Read this Podcast episode’s uploaded recording transcript: what was actually said on the recording, as opposed to the planned script. Plain text in character-offset pages; concatenate them in order and follow nextOffset until it is null before judging the whole recording. Returns available:false when no transcript has been uploaded. Read-only.',
    parameters: { type: 'object', additionalProperties: false, properties: {
      offset: { type: 'integer', minimum: 0, description: 'Character offset; start at 0 and continue with nextOffset.' },
    } },
  } },
  { type: 'function', function: {
    name: 'update_podcast_script',
    description: 'Directly save explicitly requested edits to this episode’s intro or existing card fields. Read the script first. Preserves untouched cards, fields, order, IDs, heading levels and delivery annotations; uses normal editor validation and revision checks. Use Markdown # script title, ## chapter and ### section for editor-only headings excluded from autocue, not bold/colour as a hiding convention. Text beneath headings remains spoken. Colours use [colour=teal|yellow|pink]text[/colour], or colour=plain to clear emphasis. [pause] and [beat] are non-spoken visual reminders, never scroll commands. Does not redraft the episode or edit the parent note. Never use without a user request to change the script.',
    parameters: { type: 'object', additionalProperties: false, properties: {
      expectedRevision: { type: 'integer' },
      intro: { type: 'string', description: 'Complete updated intro, only when requested. Omit to preserve it.' },
      cards: { type: 'array', maxItems: MAX_CHANGES, items: {
        type: 'object', additionalProperties: false, properties: {
          id: { type: 'string' }, title: { type: 'string' }, synopsis: { type: 'string' },
          bullets: { type: 'array', items: { type: 'string' } },
        }, required: ['id'],
      } },
    }, required: ['expectedRevision'] },
  } },
];

export async function executePodcastTool(db: Pool, name: string, owner: string, args: Record<string, unknown>,
  access: { excludedIds?: ReadonlySet<string>; exclusionsFailed?: boolean; strictProjectId?: string | null; signal?: AbortSignal | undefined },
  state?: PodcastTurnState): Promise<unknown> {
  access.signal?.throwIfAborted();
  if (access.exclusionsFailed || access.excludedIds?.has(owner)) throw new ValidationError('This episode is unavailable in the current conversation scope.');
  if (access.strictProjectId) {
    const allowed = await db.query("SELECT id FROM notes WHERE id=$1 AND project_id=$2 AND status='active'", [owner, access.strictProjectId]);
    if (!allowed.rowCount) throw new ValidationError('This episode is outside the enforced workstream scope.');
  }
  const episode = await getEpisode(db, owner);
  const jobs = await listAgentJobs(db, { subjectType: 'podcast-episode', subjectId: owner, limit: 10 });
  if (name === 'replace_podcast_youtube_link') {
    const noteId = episode.showNotesNoteId;
    if (!noteId || !state || state.readCampaignNoteId !== noteId || state.readCampaignRevision !== args.expectedRevision) {
      throw new ConflictError('Read the current campaign before replacing its YouTube URL.', 'PODCAST_CONFLICT');
    }
    if (access.excludedIds?.has(noteId)) throw new ValidationError('The campaign is excluded from this conversation.');
    const saved = await replacePodcastYoutubeLink(db, noteId, args.expectedRevision, args.previous, args.replacement, `chat:${owner}`);
    state.changed = true;
    state.readCampaignRevision = saved.revision;
    return saved;
  }
  if (name === 'read_podcast_campaign') {
    if (args.kind !== 'teaser' && args.kind !== 'campaign') throw new ValidationError('Choose teaser or campaign.');
    const noteId = args.kind === 'teaser' ? owner : episode.showNotesNoteId;
    if (!noteId) return { available: false, reason: 'This episode has no saved Show Notes campaign yet.' };
    if (access.excludedIds?.has(noteId)) throw new ValidationError('This campaign is excluded from the current conversation.');
    const campaign = await getPodcastCampaign(db, noteId);
    const offset = args.offset ?? 0;
    if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > (campaign.plan?.posts.length ?? 0)) throw new ValidationError('Use a valid post offset.');
    const posts = [];
    let size = 0;
    for (const post of (campaign.plan?.posts ?? []).slice(offset)) {
      const length = JSON.stringify(post).length;
      if (size + length > MAX_CAMPAIGN_READ_CHARS || posts.length >= MAX_CAMPAIGN_READ_POSTS) break;
      posts.push(post); size += length;
    }
    if (!posts.length && offset < (campaign.plan?.posts.length ?? 0)) throw new ValidationError('This post exceeds the full-content read limit; no partial content was supplied.');
    if (state && args.kind === 'teaser') state.readTeaserRevision = campaign.revision;
    if (state) {
      if (state.readCampaignNoteId !== noteId || state.readCampaignRevision !== campaign.revision) state.readCampaignPostIds = new Set();
      state.readCampaignNoteId = noteId; state.readCampaignRevision = campaign.revision;
      for (const post of posts) state.readCampaignPostIds?.add(post.id);
    }
    return { ...campaign, plan: campaign.plan ? { ...campaign.plan, posts } : null,
      totalPosts: campaign.plan?.posts.length ?? 0,
      nextOffset: offset + posts.length < (campaign.plan?.posts.length ?? 0) ? offset + posts.length : null,
      workers: [...jobs.filter(job => job.specialist === 'podcast-recording-teaser-writer'),
        ...args.kind === 'campaign' ? await listAgentJobs(db, { subjectType: PODCAST_CAMPAIGN_WRITER_SUBJECT, subjectId: noteId, limit: 5 }) : [],
        ...await listAgentJobs(db, { subjectType: 'podcast-campaign', subjectId: noteId, limit: 5 })].map(job => ({
        id: job.id, specialist: job.specialist, status: job.status, progress: job.progress.at(-1) ?? null, error: job.error,
      })) };
  }
  if (name === 'update_podcast_campaign_image') {
    const noteId = args.kind === 'teaser' ? owner : args.kind === 'campaign' ? episode.showNotesNoteId : null;
    if (!noteId || !state || state.readCampaignNoteId !== noteId || state.readCampaignRevision !== args.expectedRevision
      || typeof args.postId !== 'string' || !state.readCampaignPostIds?.has(args.postId)) {
      throw new ConflictError('Read the current campaign and image before editing it.', 'PODCAST_CONFLICT');
    }
    if (access.excludedIds?.has(noteId)) throw new ValidationError('The campaign is excluded from this conversation.');
    const campaign = await getPodcastCampaign(db, noteId);
    const spec = campaign.plan?.posts.find(post => post.id === args.postId)?.assetSpec;
    if (!spec) throw new ValidationError('The selected post has no editable image specification.');
    const patch: Partial<typeof spec> = {};
    for (const field of ['headline', 'quote', 'speaker', 'timestamp'] as const) {
      if (args[field] !== undefined) {
        if (typeof args[field] !== 'string') throw new ValidationError('Image text fields must be strings.');
        patch[field] = args[field];
      }
    }
    if (!Object.keys(patch).length) throw new ValidationError('Supply a requested image-text change.');
    const saved = await savePodcastImageSpec(db, noteId, args.expectedRevision, args.postId, { ...spec, ...patch }, 'athena');
    state.changed = true;
    delete state.readCampaignRevision;
    return { saved: true, noteId, revision: saved.revision, postId: args.postId,
      asset: saved.plan?.posts.find(post => post.id === args.postId)?.asset, review: saved.plan?.review, published: false };
  }
  if (name === 'update_podcast_recording_teaser') {
    if (!state || state.readTeaserRevision !== args.expectedRevision || typeof args.postId !== 'string') throw new ConflictError('Read the current recording teaser before editing it.', 'PODCAST_CONFLICT');
    const campaign = await saveRecordingTeaserCopy(db, owner, args.expectedRevision, args.postId, args.copy, 'athena');
    state.changed = true;
    delete state.readTeaserRevision;
    return { saved: true, noteId: owner, revision: campaign.revision, postId: args.postId, published: false,
      url: `/think?episode=${encodeURIComponent(owner)}&tab=campaign` };
  }
  if (name === 'read_podcast_transcript') {
    const transcript = episode.transcript ?? '';
    if (!transcript) return { noteId: owner, available: false, reason: 'No transcript has been uploaded for this episode.' };
    const offset = args['offset'] ?? 0;
    if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset >= transcript.length) {
      throw new ValidationError('Use a valid transcript offset.');
    }
    // Script edits also bump the episode revision, so the upload identifies the transcript version.
    const version = episode.transcriptUploadedAt ?? `${episode.transcriptFilename ?? ''}:${transcript.length}`;
    if (offset > 0 && state?.readTranscriptAt !== version) {
      throw new ConflictError('The transcript changed or was not read in this turn. Read it again from the beginning.', 'PODCAST_TRANSCRIPT_CONFLICT');
    }
    if (state) state.readTranscriptAt = version;
    const next = Math.min(offset + MAX_TRANSCRIPT_READ_CHARS, transcript.length);
    return { noteId: owner, available: true, filename: episode.transcriptFilename, uploadedAt: episode.transcriptUploadedAt,
      offset, text: transcript.slice(offset, next), nextOffset: next < transcript.length ? next : null, totalCharacters: transcript.length };
  }
  const job = jobs.find(item => item.specialist === 'podcast-script-writer' && ['queued', 'running'].includes(item.status));
  if (name === 'read_podcast_script') {
    if (episode.scriptNoteId) {
      if (access.excludedIds?.has(episode.scriptNoteId)) throw new ValidationError('The linked script is excluded from this conversation.');
      if (args['cardId'] !== undefined) throw new ValidationError('Card IDs are not available for a linked Script document.');
      const offset = args['offset'] ?? 0;
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) throw new ValidationError('Use a valid script offset.');
      const note = await readNoteRecord(db, episode.scriptNoteId, 'active');
      if (access.strictProjectId && note.projectId !== access.strictProjectId) throw new ValidationError('The linked script is outside the enforced workstream scope.');
      let document: unknown;
      try { document = JSON.parse(note.content); }
      catch { throw new ValidationError('The linked script could not be read. Its saved content was not changed.'); }
      if (!document || typeof document !== 'object' || Array.isArray(document)
        || !('contentType' in document) || document.contentType !== 'script'
        || !('contentJson' in document) || typeof document.contentJson !== 'string') {
        throw new ValidationError('The linked script could not be read. Its saved content was not changed.');
      }
      const content = document.contentJson;
      try {
        if (!Array.isArray(JSON.parse(content))) throw new Error('Expected blocks.');
      } catch { throw new ValidationError('The linked script content is invalid. Its saved content was not changed.'); }
      if (offset > content.length) throw new ValidationError('Use a valid script offset.');
      if (offset > 0 && state?.readRevision !== episode.revision) {
        throw new ConflictError('The script changed or was not read in this turn. Read it again from the beginning.', 'PODCAST_EPISODE_CONFLICT');
      }
      if ((await getEpisode(db, owner)).revision !== episode.revision) throw new ConflictError('The script changed while it was being read.', 'PODCAST_EPISODE_CONFLICT');
      if (state) { state.readRevision = episode.revision; state.readCardIds.clear(); }
      const next = Math.min(offset + MAX_READ_CHARS, content.length);
      return { noteId: owner, scriptNoteId: note.id, revision: episode.revision, noteRevision: note.revision,
        format: 'blocknote-json', offset, content: content.slice(offset, next), nextOffset: next < content.length ? next : null,
        totalCharacters: content.length, worker: job ? { id: job.id, status: job.status, progress: job.progress.at(-1) ?? null } : null,
        stages: { prepSessionId: episode.prepSessionId, transcriptAvailable: !!episode.transcript,
          showNotesSessionId: episode.showNotesSessionId, showNotesNoteId: episode.showNotesNoteId } };
    }
    const offset = args['offset'] ?? 0;
    if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > episode.scriptCards.length) {
      throw new ValidationError('Use a valid script card offset.');
    }
    const cardId = args['cardId'];
    if (cardId !== undefined && (typeof cardId !== 'string' || !episode.scriptCards.some(card => card.id === cardId))) {
      throw new ValidationError('Use an exact card ID from this episode.');
    }
    const start = cardId === undefined ? offset : episode.scriptCards.findIndex(card => card.id === cardId);
    const cards: typeof episode.scriptCards = [];
    let size = 0;
    for (const card of episode.scriptCards.slice(start)) {
      const length = JSON.stringify(card).length;
      if (size + length > MAX_READ_CHARS) break;
      cards.push(card); size += length;
      if (cardId !== undefined) break;
    }
    if (!cards.length && start < episode.scriptCards.length) {
      throw new ValidationError('This card exceeds the full-content read limit; no partial card was supplied.');
    }
    const instructions = await requiredPodcastGuidance(db, 'podcast-script-read-instructions',
      { owner: ownerHostName(), coHosts: coHostList('or'), topicOpening: await requiredPodcastGuidance(db, 'podcast-topic-opening') });
    const deliveryAnnotations = await requiredPodcastGuidance(db, 'podcast-script-read-annotations');
    const durationBasis = await requiredPodcastGuidance(db, 'podcast-script-duration-basis');
    if (state) {
      if (state.readRevision !== episode.revision) state.readCardIds.clear();
      state.readRevision = episode.revision;
      for (const card of cards) state.readCardIds.add(card.id);
    }
    const overview = episode.scriptCards.map(card => {
      const synopsisWords = words(card.synopsis);
      const supportingWords = card.bullets.reduce((sum, bullet) => sum + words(bullet), 0);
      return { id: card.id, title: card.title, synopsisWords, supportingWords,
        synopsisReadingTime: readingTime(synopsisWords), allWrittenMaterialReadingTime: readingTime(synopsisWords + supportingWords) };
    });
    const synopsisWords = overview.reduce((sum, card) => sum + card.synopsisWords, 0);
    const supportingWords = overview.reduce((sum, card) => sum + card.supportingWords, 0);
    return {
      noteId: owner, title: episode.title, revision: episode.revision, intro: episode.scriptIntro,
      introWords: words(episode.scriptIntro), introReadingTime: readingTime(words(episode.scriptIntro)),
      overview, cards, nextOffset: cardId === undefined && start + cards.length < episode.scriptCards.length ? start + cards.length : null,
      totalCards: episode.scriptCards.length,
      totals: { synopsisWords, supportingWords, synopsisReadingTime: readingTime(synopsisWords),
        allWrittenMaterialReadingTime: readingTime(synopsisWords + supportingWords) },
      durationBasis,
      worker: job ? { id: job.id, status: job.status, progress: job.progress.at(-1) ?? null } : null,
      latestJob: jobs[0] ? { status: jobs[0].status, error: jobs[0].error, summary: jobs[0].summary } : null,
      stages: { prepSessionId: episode.prepSessionId, transcriptAvailable: !!episode.transcript,
        showNotesSessionId: episode.showNotesSessionId, showNotesNoteId: episode.showNotesNoteId },
      instructions, deliveryAnnotations,
    };
  }
  if (name !== 'update_podcast_script') throw new ValidationError('Unknown Podcast script operation.');
  if (episode.scriptNoteId) throw new ConflictError('This episode uses a linked Script document; the legacy script fields were not changed.', 'PODCAST_SCRIPT_DOCUMENT');
  if (!state || state.readRevision !== episode.revision || args['expectedRevision'] !== episode.revision) {
    throw new ConflictError('Read the current episode script before editing it. Your saved script is unchanged.', 'PODCAST_EPISODE_CONFLICT');
  }
  if (job) throw new ConflictError('The script worker is still running. Wait for it to finish before editing.', 'PODCAST_SCRIPT_RUNNING');
  const changes = args['cards'] ?? [];
  if (!Array.isArray(changes) || changes.length > MAX_CHANGES || (args['intro'] === undefined && !changes.length)) {
    throw new ValidationError('Supply an intro change or targeted card field changes.');
  }
  const cards = episode.scriptCards.map(card => ({ ...card, bullets: [...card.bullets] }));
  const seen = new Set<string>();
  const inputs: unknown[] = changes;
  for (const raw of inputs) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ValidationError('Invalid script card edit.');
    const patch = raw as Record<string, unknown>;
    const id = patch['id'];
    const card = cards.find(card => card.id === id);
    if (!card || typeof id !== 'string' || seen.has(id) || !state.readCardIds.has(id)) {
      throw new ValidationError('Read each card before editing it; use its exact ID only once.');
    }
    if (Object.keys(patch).some(key => !['id', 'title', 'synopsis', 'bullets'].includes(key)) || Object.keys(patch).length < MIN_EDIT_FIELDS) {
      throw new ValidationError('Only title, synopsis and bullet field edits are supported.');
    }
    seen.add(id);
    for (const field of ['title', 'synopsis'] as const) {
      if (patch[field] !== undefined) {
        if (typeof patch[field] !== 'string') throw new ValidationError(`The ${field} must be text.`);
        card[field] = patch[field];
      }
    }
    if (patch['bullets'] !== undefined) {
      const bullets = patch['bullets'];
      if (!Array.isArray(bullets) || !bullets.every((bullet): bullet is string => typeof bullet === 'string')) {
        throw new ValidationError('Bullet points must be text.');
      }
      card.bullets = bullets;
    }
  }
  access.signal?.throwIfAborted();
  const next = await saveScript(db, owner, { revision: episode.revision, intro: args['intro'] ?? episode.scriptIntro, cards });
  state.changed = true;
  delete state.readRevision;
  state.readCardIds.clear();
  return { saved: true, noteId: owner, revision: next.revision, updatedCardIds: [...seen], introUpdated: args['intro'] !== undefined,
    url: `/think?episode=${encodeURIComponent(owner)}&tab=script`,
    note: 'Saved to the episode’s Script editor. No Apply action is required. Untouched cards, fields and order were preserved.' };
}
