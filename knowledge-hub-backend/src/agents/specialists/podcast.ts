import { capturePrepHistory, draftScript, getEpisode, parsePrepHistorySnapshot, parseScriptBrief } from '../../podcasts/podcastEpisodeStore.js';
import { ValidationError } from '../../types/errors.js';
import { registerSpecialist } from '../registry.js';
import { createPodcastShowNotes } from '../../ai/podcastShowNotes.js';
import { prepareRecordingTeaser } from '../../publishing/podcastRecordingTeaser.js';
import { getPodcastCampaign, preparePodcastCampaign, PODCAST_CAMPAIGN_WRITER, PODCAST_CAMPAIGN_WRITER_SUBJECT } from '../../publishing/podcastCampaignStore.js';
import { runPodcastCreationReview } from '../../publishing/podcastCampaignReview.js';
import { parseNoteContent } from '../../utils/noteContent.js';
import { uuid } from '../../publishing/contracts.js';

registerSpecialist({
  id: 'podcast-publication-reviewer',
  name: 'Independent podcast publication reviewer',
  description: 'Inspects finished PNGs and exact saved posts against episode source using a different model from creation. Automatically corrects and rechecks flagged post content before approval. Does not publish.',
  subjectType: 'podcast-campaign',
  resolveSubject: async (db, id) => {
    const campaign = await getPodcastCampaign(db, id);
    if (!campaign.plan || campaign.state !== 'draft') throw new ValidationError('Independent review needs a saved draft campaign or teaser.');
    const parent = campaign.plan.recordingTease ? id : (await db.query<{ note_id: string }>('SELECT note_id FROM podcast_episodes WHERE show_notes_note_id=$1', [id])).rows[0]?.note_id;
    return { id, title: campaign.plan.title, url: parent ? `/think?episode=${encodeURIComponent(parent)}&tab=campaign` : `/think?noteId=${encodeURIComponent(id)}` };
  },
  parseInput: input => {
    if (typeof input.revision !== 'number' || !Number.isSafeInteger(input.revision) || input.revision < 1) throw new ValidationError('Independent review needs the saved campaign revision.');
    return { revision: input.revision };
  },
  run: async context => {
    await runPodcastCreationReview(context);
    return { data: { noteId: context.subjectId, revision: context.input.revision },
      summary: 'A separate model inspected the finished images and posts. This version passed independent review.' };
  },
});

registerSpecialist({
  id: 'podcast-recording-teaser-writer',
  name: 'Podcast recording teaser writer',
  description: 'Prepares the complete personal LinkedIn and Bluesky recording teaser immediately from the uploaded transcript, or uses its existing Show Notes copy. No episode URLs or full campaign generation. Saves a separate draft in Campaign for approval; never overwrites an existing teaser.',
  subjectType: 'podcast-episode',
  resolveSubject: async (db, id) => {
    const episode = await getEpisode(db, id);
    if (!episode.transcript) throw new ValidationError('Upload the transcript before preparing the teaser.');
    if ((await getPodcastCampaign(db, id)).plan) throw new ValidationError('The recording teaser already exists. Edit or approve it instead of regenerating it.');
    return { id, title: episode.title, url: `/think?episode=${encodeURIComponent(id)}&tab=campaign` };
  },
  parseInput: input => {
    if (typeof input.revision !== 'number' || !Number.isSafeInteger(input.revision)) throw new ValidationError('The current episode revision is required.');
    return { revision: input.revision };
  },
  run: async context => {
    const result = await prepareRecordingTeaser(context);
    return { data: { noteId: context.subjectId, url: `/think?episode=${encodeURIComponent(context.subjectId)}&tab=campaign` },
      summary: result.changed ? 'This job saved a recording teaser, but the campaign changed afterwards. The current version was preserved; review it in Campaign.'
        : result.review === 'pending' ? 'The recording teaser is saved in Campaign. Independent image/post review is queued; approve it once when ready to schedule.'
          : result.review === 'pass' ? 'The recording teaser is saved in Campaign and passed independent review; approve it when ready to schedule.'
            : 'The recording teaser is saved in Campaign, but independent review is not confirmed. Check its review status before scheduling.' };
  },
});

const campaignUrl = (parent: string | undefined, noteId: string): string =>
  parent ? `/think?episode=${encodeURIComponent(parent)}&tab=campaign` : `/think?noteId=${encodeURIComponent(noteId)}`;

registerSpecialist({
  id: PODCAST_CAMPAIGN_WRITER,
  name: 'Podcast campaign writer',
  description: 'Creates or refreshes the full launch campaign from the episode\'s saved Show Notes: launch, blog, LinkedIn and every weekday Bluesky post, with their images. Shortens an over-limit blog excerpt by removing words only, and writes any missing weekday Bluesky posts from the transcript with verbatim presenter quotes. Saves one draft for a single approval; never approves or publishes. Needs the campaign revision just read with read_podcast_campaign.',
  subjectType: PODCAST_CAMPAIGN_WRITER_SUBJECT,
  resolveSubject: async (db, raw) => {
    const id = uuid(raw);
    const episode = (await db.query<{ show_notes_note_id: string | null }>('SELECT show_notes_note_id FROM podcast_episodes WHERE note_id=$1', [id])).rows[0];
    if (episode && !episode.show_notes_note_id) throw new ValidationError('Create and save the Show Notes before creating the campaign.');
    const noteId = episode?.show_notes_note_id ?? id;
    const note = (await db.query<{ content: string }>("SELECT content FROM notes WHERE id=$1 AND status='active'", [noteId])).rows[0];
    const parsed = note ? parseNoteContent(note.content) : null;
    if (!parsed || parsed.contentType !== 'podcast-show-notes') {
      throw new ValidationError('The full podcast campaign is created from an episode\'s saved Show Notes.');
    }
    const parent = episode ? id : (await db.query<{ note_id: string }>('SELECT note_id FROM podcast_episodes WHERE show_notes_note_id=$1', [noteId])).rows[0]?.note_id;
    return { id: noteId, title: parsed.title ?? 'Podcast campaign', url: campaignUrl(parent, noteId) };
  },
  parseInput: input => {
    const revision = input['revision'];
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) {
      throw new ValidationError('Creating the campaign needs the saved campaign revision. Read the campaign first.');
    }
    return { revision, ...(input['window'] !== undefined ? { window: input['window'] } : {}) };
  },
  run: async context => {
    const saved = await preparePodcastCampaign(context.db, context.subjectId, context.input['revision'], PODCAST_CAMPAIGN_WRITER,
      context.input['window'], { progress: context.progress, signal: context.signal });
    const parent = (await context.db.query<{ note_id: string }>('SELECT note_id FROM podcast_episodes WHERE show_notes_note_id=$1', [context.subjectId])).rows[0]?.note_id;
    const posts = saved.plan?.posts ?? [];
    const generated = posts.filter(post => post.generatedFrom === 'transcript').length;
    const review = saved.plan?.review?.status === 'fail'
      ? 'Independent review could not start; retry the review from Campaign before scheduling.'
      : 'Independent review and any required copy corrections must finish before the campaign can be scheduled.';
    return { data: { noteId: context.subjectId, revision: saved.revision, posts: posts.length, transcriptBlueskyPosts: generated, url: campaignUrl(parent, context.subjectId) },
      summary: `The full campaign draft is saved in Campaign with ${posts.length} posts${generated ? `, including ${generated} weekday Bluesky posts written from the transcript` : ''}. ${review}` };
  },
});

registerSpecialist({
  id: 'podcast-script-writer',
  name: 'Podcast script writer',
  description: 'Drafts a Podcast episode script from its edited Prep document and supporting Prep conversation, including a light synopsis style pass. It does not read this chat: put the user\'s own direction for the draft (framing, emphasis, what to mention, earlier coverage the user refers to) in instruction, in their words, or it is lost. Requires the current episode revision and confirmation before replacing an existing script.',
  subjectType: 'podcast-episode',
  resolveSubject: async (db, id) => {
    const episode = await getEpisode(db, id);
    if (!episode.prepHasContent && !episode.prepSessionId) throw new ValidationError('This episode has no prep document to draft from.');
    return { id: episode.noteId, title: episode.title, url: `/think?episode=${encodeURIComponent(episode.noteId)}&tab=script` };
  },
  parseInput: input => {
    const revision = input['revision'];
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
      throw new ValidationError('The current episode revision is required to draft its script.');
    }
    const instruction = parseScriptBrief(input['instruction']);
    return { revision, ...(instruction ? { instruction } : {}), ...(input['prepHistorySnapshot'] !== undefined
      ? { prepHistorySnapshot: parsePrepHistorySnapshot(input['prepHistorySnapshot']) } : {}) };
  },
  captureInput: capturePrepHistory,
  requestIdentity: input => ({ revision: input['revision'] }),
  overwrites: async (db, id) => {
    const episode = await getEpisode(db, id);
    return !!episode.scriptIntro || episode.scriptCards.length > 0;
  },
  run: async ({ db, subjectId, input, progress, signal, jobId, attempt }) => {
    const { episode, recoveredChanged } = await draftScript(db, subjectId, input, { progress, signal, jobId, attempt });
    progress(recoveredChanged ? 'The saved episode changed later; preserving its current version' : 'Script saved to the episode');
    return {
      data: { noteId: episode.noteId, url: `/think?episode=${encodeURIComponent(episode.noteId)}&tab=script`, revision: episode.revision },
      summary: recoveredChanged
        ? 'This job saved the script, but the episode changed afterwards. The current version was preserved; review it in Script.'
        : 'The intro and topic cards are saved, including the light synopsis style pass.',
    };
  },
});

registerSpecialist({
  id: 'podcast-show-notes-writer',
  name: 'Podcast show-notes writer',
  description: 'Creates the complete show-notes package from an uploaded episode transcript, verifies reference links using episode prep, and saves it directly to the Show Notes tab. Does not publish or overwrite existing show notes.',
  subjectType: 'podcast-episode',
  resolveSubject: async (db, id) => {
    const episode = await getEpisode(db, id);
    if (!episode.transcript) throw new ValidationError('Upload the transcript before creating show notes.');
    if (episode.showNotesNoteId) throw new ValidationError('This episode already has show notes. Edit the existing document instead.');
    return { id: episode.noteId, title: episode.title, url: `/think?episode=${encodeURIComponent(episode.noteId)}&tab=show_notes` };
  },
  parseInput: input => {
    const revision = input['revision'];
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
      throw new ValidationError('The current episode revision is required to create show notes.');
    }
    return { revision, ...(input['prepHistorySnapshot'] !== undefined
      ? { prepHistorySnapshot: parsePrepHistorySnapshot(input['prepHistorySnapshot']) } : {}) };
  },
  captureInput: capturePrepHistory,
  requestIdentity: input => ({ revision: input['revision'] }),
  run: async context => {
    const episode = await createPodcastShowNotes(context.db, context.subjectId, Number(context.input['revision']), context,
      context.input['prepHistorySnapshot']);
    return { data: { noteId: episode.noteId, showNotesNoteId: episode.showNotesNoteId,
      url: `/think?episode=${encodeURIComponent(episode.noteId)}&tab=show_notes`, revision: episode.revision },
    summary: 'The show-notes package is saved in the episode, including copyable Spotify HTML and reference links or explicit verification limitations.' };
  },
});
