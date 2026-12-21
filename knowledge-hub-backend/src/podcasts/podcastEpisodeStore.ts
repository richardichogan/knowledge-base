import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { lockAgentAttempt } from '../agents/attempt.js';
import { transaction, transactionWithEffects } from '../db/transaction.js';
import * as mammoth from 'mammoth';
import type { LlmJsonSchema } from '../ai/foundryClient.js';
import { getSessionHistory } from '../ai/chatSessionStore.js';
import { getOutputsForThink } from '../ai/thinkOutputExport.js';
import { lockShowNotesSnapshot, type ChatOutputSummary } from '../ai/chatOutputs.js';
import { findBlogTropes } from '../ai/styleCheck.js';
import { textToBlocks } from '../ai/markdownToNoteBlocks.js';
import { createStructuredDraft } from '../agents/workforce/contentDraft.js';
import { promptGuidance } from '../ai/operationalGuidance.js';
import { createNoteRecord, insertNoteRecord } from '../services/noteRecords.js';
import { scheduleNoteIndexing } from '../services/noteIndexing.js';
import { scheduleGitHubPublish } from '../services/noteGitHubService.js';
import { recordAiAuthoredNote } from '../ai/aiLedger.js';
import { blockContentSpans, parseNoteContent } from '../utils/noteContent.js';
import { writeNoteInTransaction } from '../services/noteVersionService.js';
import { renderNoteAsText } from '../services/noteTextService.js';
import { ConflictError, NotFoundError, ValidationError } from '../types/errors.js';
import { scriptAnnotationRuns } from './scriptAnnotations.js';
import { env } from '../config/env.js';
import { getExcludedSources } from '../ai/contextUsage.js';
import { scrubExcludedHistory } from '../services/knowledge/historyScrub.js';
import { coHostList, ownerHostName } from './podcastHosts.js';
import { readScriptReceipt, saveScriptReceipt } from './podcastScriptReceipt.js';
import { requiredPodcastGuidance } from './podcastGuidance.js';
import { podcastScriptBlocks } from './podcastScriptDocument.js';

export const SHOW_NAME = 'Cloudy with a Chance of Insights';
const MAX_CARDS = 30;
const MAX_CARD_ID = 64;
const MAX_CARD_TITLE = 200;
const MAX_SYNOPSIS = 6000;
const MAX_INTRO = 4000;
const MAX_BULLETS = 40;
const MAX_BULLET = 500;
const MAX_TRANSCRIPT_CHARS = 400_000;
const MAX_PREP_CHARS = 60_000;
const MAX_SCRIPT_BRIEF = 4000;
/** The owner's own direction for one draft, passed by Athena when they ask for a script or a regeneration. */
export function parseScriptBrief(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > MAX_SCRIPT_BRIEF) {
    throw new ValidationError(`The script brief must be text of at most ${MAX_SCRIPT_BRIEF} characters.`);
  }
  return value.trim() || undefined;
}
const DRAFT_TOKENS = 10000;
const MAX_TITLE = 200;
const conflict = (): ConflictError => new ConflictError('This episode changed elsewhere. Reload it before continuing.', 'PODCAST_EPISODE_CONFLICT');

export interface ScriptCard { id: string; title: string; synopsis: string; bullets: string[] }
export interface PodcastEpisode {
  noteId: string; title: string; episodeNumber: number | null; recordingDate: string | null;
  prepSessionId: string | null; prepHasContent: boolean; scriptIntro: string; scriptCards: ScriptCard[];
  scriptNoteId: string | null;
  transcript: string | null; transcriptFilename: string | null; transcriptUploadedAt: string | null;
  showNotesSessionId: string | null; showNotesNoteId: string | null; revision: number;
}
interface Row {
  note_id: string; content: string; project_id: string | null; episode_number: number | null; recording_date: string | null;
  prep_session_id: string | null; script_intro: string; script_cards: unknown; script_note_id: string | null; transcript: string | null;
  transcript_filename: string | null; transcript_uploaded_at: Date | null; show_notes_session_id: string | null;
  show_notes_note_id: string | null; revision: number; prep_document_initialized?: boolean; script_document_initialized?: boolean;
}
const SELECT = `SELECT e.note_id::text, n.content, n.project_id, e.episode_number, to_char(e.recording_date,'YYYY-MM-DD') AS recording_date,
  e.prep_session_id::text, e.script_intro, e.script_cards, e.script_note_id::text, e.transcript, e.transcript_filename, e.transcript_uploaded_at,
  e.show_notes_session_id::text, e.show_notes_note_id::text, e.revision,e.prep_document_initialized,e.script_document_initialized
  FROM podcast_episodes e JOIN notes n ON n.id=e.note_id AND n.status='active'`;

const text = (value: unknown, field: string, max: number): string => {
  if (typeof value !== 'string' || value.length > max) throw new ValidationError(`${field} must contain up to ${max} characters.`);
  return value.trim();
};

export function parseCards(value: unknown): ScriptCard[] {
  if (!Array.isArray(value) || value.length > MAX_CARDS) throw new ValidationError(`The script holds up to ${MAX_CARDS} cards.`);
  return value.map((raw: unknown, index) => {
    if (!raw || typeof raw !== 'object') throw new ValidationError(`Card ${index + 1} is invalid.`);
    const card = raw as Record<string, unknown>;
    const bullets = card['bullets'];
    if (!Array.isArray(bullets) || bullets.length > MAX_BULLETS) throw new ValidationError(`Card ${index + 1} holds up to ${MAX_BULLETS} bullet points.`);
    const id = card['id'];
    return {
      id: typeof id === 'string' && id.trim() ? id.trim().slice(0, MAX_CARD_ID) : randomUUID(),
      title: text(card['title'], `Card ${index + 1} title`, MAX_CARD_TITLE),
      synopsis: text(card['synopsis'], `Card ${index + 1} synopsis`, MAX_SYNOPSIS),
      bullets: bullets.map((b: unknown) => text(b, `Card ${index + 1} bullet`, MAX_BULLET)),
    };
  });
}

const storedCards = (value: unknown): ScriptCard[] => { try { return parseCards(value); } catch { return []; } };
const noteTitle = (content: string): string => parseNoteContent(content).title ?? 'Untitled';
const view = (r: Row): PodcastEpisode => ({
  noteId: r.note_id, title: noteTitle(r.content), episodeNumber: r.episode_number, recordingDate: r.recording_date,
  prepSessionId: r.prep_session_id, prepHasContent: parseNoteContent(r.content).blocks.some(block =>
    blockContentSpans(block).some(span => span.text?.trim()) || !!block.children?.length),
  scriptIntro: r.script_intro, scriptCards: storedCards(r.script_cards),
  scriptNoteId: r.script_document_initialized ? r.script_note_id : null,
  transcript: r.transcript, transcriptFilename: r.transcript_filename, transcriptUploadedAt: r.transcript_uploaded_at?.toISOString() ?? null,
  showNotesSessionId: r.show_notes_session_id, showNotesNoteId: r.show_notes_note_id, revision: r.revision,
});

async function row(db: Pool, noteId: string): Promise<Row> {
  const found = await db.query<Row>(`${SELECT} WHERE e.note_id=$1`, [noteId]);
  if (found.rows[0]) return found.rows[0];
  const note = await db.query<{ content: string }>("SELECT content FROM notes WHERE id=$1 AND status='active'", [noteId]);
  if (!note.rows[0] || parseNoteContent(note.rows[0].content).contentType !== 'podcast-episode') throw new NotFoundError('Podcast episode not found');
  await db.query('INSERT INTO podcast_episodes(note_id) VALUES($1) ON CONFLICT(note_id) DO NOTHING', [noteId]);
  const created = await db.query<Row>(`${SELECT} WHERE e.note_id=$1`, [noteId]);
  if (!created.rows[0]) throw new NotFoundError('Podcast episode not found');
  return created.rows[0];
}

export async function getEpisode(db: Pool, noteId: string): Promise<PodcastEpisode> { return view(await row(db, noteId)); }

interface PrepHistorySnapshot {
  sessionId: string | null;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export function parsePrepHistorySnapshot(value: unknown): PrepHistorySnapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('The podcast Prep snapshot is invalid.');
  const snapshot = value as Record<string, unknown>;
  if ((snapshot['sessionId'] !== null && typeof snapshot['sessionId'] !== 'string') || !Array.isArray(snapshot['messages'])) {
    throw new ValidationError('The podcast Prep snapshot is invalid.');
  }
  const messages = snapshot['messages'].map((value: unknown): PrepHistorySnapshot['messages'][number] => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('The podcast Prep snapshot is invalid.');
    const message = value as Record<string, unknown>;
    if ((message['role'] !== 'user' && message['role'] !== 'assistant') || typeof message['content'] !== 'string') {
      throw new ValidationError('The podcast Prep snapshot is invalid.');
    }
    return { role: message['role'], content: message['content'] };
  });
  return { sessionId: snapshot['sessionId'], messages };
}

export async function capturePrepHistory(db: Pool, noteId: string, input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const revision = input['revision'];
  // A brief given with the request travels with it; the snapshot below never contains the chat it was given in.
  const brief = input['instruction'] === undefined ? {} : { instruction: input['instruction'] };
  if (!env.ATHENA_CONTEXT_SELECTION) return { revision, ...brief };
  const episode = await getEpisode(db, noteId);
  if (revision !== episode.revision) throw conflict();
  const history = episode.prepSessionId ? await getSessionHistory(db, episode.prepSessionId) : [];
  const excluded = episode.prepSessionId
    ? new Set((await getExcludedSources(db, episode.prepSessionId)).map(source => source.id)) : new Set<string>();
  const selected = scrubExcludedHistory(history, excluded);
  return { revision, ...brief, prepHistorySnapshot: {
    sessionId: episode.prepSessionId,
    messages: selected.map(({ role, content }) => ({ role, content })),
  } };
}

export async function readPrepHistory(
  db: Pool, sessionId: string | null, snapshot: unknown,
): Promise<Array<{ role: 'user' | 'assistant'; content: string }>> {
  const captured = snapshot === undefined
    ? { sessionId, messages: sessionId ? await getSessionHistory(db, sessionId) : [] }
    : parsePrepHistorySnapshot(snapshot);
  if (captured.sessionId !== sessionId) throw conflict();
  const excluded = sessionId ? new Set((await getExcludedSources(db, sessionId)).map(source => source.id)) : new Set<string>();
  return scrubExcludedHistory(captured.messages, excluded);
}

/** Seeds the episode's own note body once; never replaces an existing Prep document. */
export async function ensurePrepDocument(db: Pool, noteId: string): Promise<void> {
  const current = await row(db, noteId);
  if (!current.prep_session_id || current.prep_document_initialized) return;
  const history = await getSessionHistory(db, current.prep_session_id);
  const brief = history.find(message => message.role === 'assistant' && message.content.trim());
  if (!brief) throw new ValidationError('The saved prep brief is unavailable. The episode has not been changed.');
  await transactionWithEffects(db, async ({ client, afterCommit }) => {
    const result = await client.query<{ content: string; revision: number }>(
      "SELECT content,revision FROM notes WHERE id=$1 AND status='active' FOR UPDATE", [noteId]);
    const note = result.rows[0];
    if (!note) throw new NotFoundError('Podcast episode not found');
    const initialized = await client.query<{ prep_document_initialized: boolean; prep_session_id: string | null }>(
      'SELECT prep_document_initialized,prep_session_id FROM podcast_episodes WHERE note_id=$1 FOR UPDATE', [noteId]);
    if (initialized.rows[0]?.prep_document_initialized) return;
    if (initialized.rows[0]?.prep_session_id !== current.prep_session_id) throw conflict();
    const parsed = parseNoteContent(note.content);
    if (parsed.contentType !== 'podcast-episode') throw conflict();
    // BlockNote may have saved an empty paragraph; other block types are user content.
    const empty = parsed.blocks.every(block => block.type === 'paragraph'
      && !block.children?.length && (!Array.isArray(block.content) || block.content.length === 0));
    if (empty) {
      const wrapper: unknown = JSON.parse(note.content);
      if (!wrapper || typeof wrapper !== 'object' || Array.isArray(wrapper)) throw conflict();
      const saved = await writeNoteInTransaction(client, noteId, {
        content: JSON.stringify({ ...wrapper, contentJson: JSON.stringify(textToBlocks(brief.content)) }),
        expectedRevision: note.revision,
      });
      afterCommit.push(() => scheduleNoteIndexing(db, saved.note));
    }
    const updated = await client.query('UPDATE podcast_episodes SET prep_document_initialized=TRUE WHERE note_id=$1', [noteId]);
    if (updated.rowCount !== 1) throw conflict();
  });
}

/** Attach a Script document once without replacing either legacy data or an older linked note. */
export async function ensureScriptDocument(db: Pool, noteId: string): Promise<string> {
  return transactionWithEffects(db, async pending => {
    const result = await pending.client.query<{
      script_note_id: string | null; script_document_initialized: boolean; script_intro: string; script_cards: unknown;
      content: string; project_id: string | null;
    }>(`SELECT e.script_note_id::text,e.script_document_initialized,e.script_intro,e.script_cards,n.content,n.project_id
      FROM podcast_episodes e JOIN notes n ON n.id=e.note_id AND n.status='active'
      WHERE e.note_id=$1 FOR UPDATE OF e`, [noteId]);
    const episode = result.rows[0];
    if (!episode) throw new NotFoundError('Podcast episode not found');
    if (episode.script_document_initialized) {
      if (!episode.script_note_id) throw new ConflictError('The linked podcast script is missing. The episode was not changed.', 'PODCAST_SCRIPT_MISSING');
      const saved = await pending.client.query<{ content: string }>("SELECT content FROM notes WHERE id=$1 AND status='active'", [episode.script_note_id]);
      if (!saved.rows[0] || parseNoteContent(saved.rows[0].content).contentType !== 'script') {
        throw new ConflictError('The linked podcast script is unavailable. The episode was not changed.', 'PODCAST_SCRIPT_MISSING');
      }
      return episode.script_note_id;
    }
    if (episode.script_note_id) {
      throw new ConflictError('This episode already has an older linked script. Both copies were preserved; reconcile them before migrating.', 'PODCAST_SCRIPT_RECONCILIATION');
    }
    const blocks = podcastScriptBlocks(episode.script_intro, parseCards(episode.script_cards));
    // Automatic mention conversion would discard emphasis on matching legacy text.
    const { note } = await insertNoteRecord(db, {
      content: JSON.stringify({ title: `${noteTitle(episode.content)}: Script`, contentType: 'script',
        contentJson: JSON.stringify(blocks), automaticNamedLinks: true, namedLinkVersion: 1 }),
      ...(episode.project_id ? { projectId: episode.project_id } : {}),
    }, { pending, linkNames: false });
    const updated = await pending.client.query(`UPDATE podcast_episodes SET script_note_id=$2,script_document_initialized=TRUE,
      revision=revision+1,updated_at=NOW() WHERE note_id=$1 AND script_note_id IS NULL AND NOT script_document_initialized`,
    [noteId, note.id]);
    if (updated.rowCount !== 1) throw conflict();
    return note.id;
  });
}

function requireRevision(current: Row, revision: unknown): void {
  if (revision !== current.revision) throw conflict();
}

export function episodeTitle(number: number, title: string): string { return `${SHOW_NAME}: Episode ${number}: ${title}`; }

/** The next number follows the highest episode named in Think (Show Notes or Podcast notes). */
export async function nextEpisodeNumber(db: Pick<Pool, 'query'>): Promise<number> {
  const { rows } = await db.query<{ n: number | null }>(`SELECT GREATEST(
    (SELECT MAX(episode_number) FROM podcast_episodes),
    (SELECT MAX((substring(note_list_metadata(content)->>'title' from 'Episode\\s+(\\d+)'))::int) FROM notes
      WHERE status='active' AND note_list_metadata(content)->>'contentType' IN ('podcast-show-notes','podcast-episode'))) AS n`);
  return (rows[0]?.n ?? 0) + 1;
}

async function showProjectId(db: Pick<Pool, 'query'>): Promise<string | null> {
  const { rows } = await db.query<{ project_id: string | null }>(`SELECT project_id FROM notes WHERE status='active' AND project_id IS NOT NULL
    AND note_list_metadata(content)->>'contentType' IN ('podcast-show-notes','podcast-episode') ORDER BY created_at DESC LIMIT 1`);
  return rows[0]?.project_id ?? null;
}

/** Creates the recording's episode once its prep brief is ready. Idempotent per recording date. */
export async function ensureEpisodeForPrep(db: Pool, recordingDate: string, prepSessionId: string, leadTopic: string | null): Promise<string> {
  const noteId = await transactionWithEffects(db, async pending => {
    const { client } = pending;
    // Different recording dates still share the same episode number sequence.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('podcast-episode-number'))");
    const existing = await client.query<{ note_id: string }>(
      `UPDATE podcast_episodes SET prep_session_id=COALESCE(prep_session_id,$2),updated_at=NOW()
       WHERE recording_date=$1 RETURNING note_id`, [recordingDate, prepSessionId]);
    if (existing.rows[0]) return existing.rows[0].note_id;
    const number = await nextEpisodeNumber(client);
    const title = episodeTitle(number, (leadTopic?.trim() || `Recording ${recordingDate}`).slice(0, MAX_TITLE));
    const projectId = await showProjectId(client);
    const note = await createNoteRecord(db, {
      content: JSON.stringify({ title, contentType: 'podcast-episode', contentJson: '[]' }),
      ...(projectId ? { projectId } : {}),
    }, pending);
    const linked = await client.query(
      `UPDATE podcast_episodes SET recording_date=$2,episode_number=$3,prep_session_id=$4,updated_at=NOW()
       WHERE note_id=$1 AND recording_date IS NULL`, [note.id, recordingDate, number, prepSessionId]);
    if (linked.rowCount !== 1) throw conflict();
    return note.id;
  });
  await ensurePrepDocument(db, noteId);
  return noteId;
}

interface ScriptWorker {
  jobId: string; attempt: number; signal: AbortSignal; progress: (message: string) => void;
}

/** Replace an explicitly redrafted linked script and record its worker receipt atomically. */
export async function saveScriptDocumentDraft(
  db: Pool, current: Pick<Row, 'note_id' | 'revision' | 'script_note_id'>, intro: string, cards: ScriptCard[], worker?: ScriptWorker,
): Promise<PodcastEpisode> {
  const scriptId = current.script_note_id;
  if (!scriptId) throw new ConflictError('The linked podcast script is missing. The episode was not changed.', 'PODCAST_SCRIPT_MISSING');
  const blocks = podcastScriptBlocks(intro, cards);
  worker?.signal.throwIfAborted();
  await transactionWithEffects(db, async ({ client, afterCommit }) => {
    await lockAgentAttempt(client);
    // Note writes lock the note before the episode revision trigger locks its parent.
    const note = (await client.query<{ content: string; revision: number }>(
      "SELECT content,revision FROM notes WHERE id=$1 AND status='active' FOR UPDATE", [scriptId])).rows[0];
    if (!note || parseNoteContent(note.content).contentType !== 'script') {
      throw new ConflictError('The linked podcast script is unavailable. The episode was not changed.', 'PODCAST_SCRIPT_MISSING');
    }
    const episode = (await client.query<{ revision: number; script_note_id: string | null; script_document_initialized: boolean }>(
      'SELECT revision,script_note_id::text,script_document_initialized FROM podcast_episodes WHERE note_id=$1 FOR UPDATE', [current.note_id])).rows[0];
    if (!episode || episode.revision !== current.revision || !episode.script_document_initialized || episode.script_note_id !== scriptId) throw conflict();
    const wrapper: unknown = JSON.parse(note.content);
    if (!wrapper || typeof wrapper !== 'object' || Array.isArray(wrapper)) throw conflict();
    const saved = await writeNoteInTransaction(client, scriptId, {
      content: JSON.stringify({ ...wrapper, contentJson: JSON.stringify(blocks) }),
      expectedRevision: note.revision, protectBefore: true,
    });
    const revised = (await client.query<{ revision: number }>('SELECT revision FROM podcast_episodes WHERE note_id=$1', [current.note_id])).rows[0];
    if (revised?.revision !== current.revision + 1) throw conflict();
    if (worker) await saveScriptReceipt(client, worker,
      { episodeId: current.note_id, expectedRevision: current.revision, savedRevision: revised.revision });
    await lockAgentAttempt(client);
    worker?.signal.throwIfAborted();
    afterCommit.push(() => {
      scheduleNoteIndexing(db, saved.note);
      recordAiAuthoredNote(db, scriptId, saved.note.content);
      if (saved.publish) scheduleGitHubPublish(db, scriptId);
    });
  });
  return getEpisode(db, current.note_id);
}

export async function saveScript(db: Pool, noteId: string, input: Record<string, unknown>, worker?: ScriptWorker): Promise<PodcastEpisode> {
  const current = await row(db, noteId);
  requireRevision(current, input['revision']);
  const intro = text(input['intro'] ?? '', 'The intro', MAX_INTRO);
  const cards = parseCards(input['cards']);
  try {
    scriptAnnotationRuns(intro);
    for (const card of cards) {
      scriptAnnotationRuns(card.synopsis);
      card.bullets.forEach(scriptAnnotationRuns);
    }
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new ValidationError(error.message);
  }
  worker?.signal.throwIfAborted();
  await transaction(db, async client => {
    await lockAgentAttempt(client);
    const updated = await client.query(`UPDATE podcast_episodes SET script_intro=$3,script_cards=$4,script_note_id=NULL,revision=revision+1,updated_at=NOW()
      WHERE note_id=$1 AND revision=$2 AND NOT script_document_initialized
      AND ($5::uuid IS NULL OR EXISTS (SELECT 1 FROM agent_jobs WHERE id=$5 AND status='running' AND attempts=$6 AND lease_until>clock_timestamp()))`,
    [noteId, current.revision, intro, JSON.stringify(cards), worker?.jobId ?? null, worker?.attempt ?? null]);
    if (!updated.rowCount) throw conflict();
    // Earlier episodes copied the script into a separate Autocue note; the Elgato presenter reads the episode directly.
    if (current.script_note_id) {
      await client.query("UPDATE notes SET status='archived',updated_at=NOW() WHERE id=$1 AND status='active'", [current.script_note_id]);
      await client.query("DELETE FROM content_items WHERE source='note' AND source_id=$1", [current.script_note_id]);
    }
    if (worker) await saveScriptReceipt(client, worker,
      { episodeId: noteId, expectedRevision: current.revision, savedRevision: current.revision + 1 });
    await lockAgentAttempt(client);
    worker?.signal.throwIfAborted();
  });
  return getEpisode(db, noteId);
}

async function draftContract(db: Pool, document: boolean, owner = ownerHostName(), coHosts = coHostList('or')): Promise<string> {
  const vars = { owner, coHosts, showName: SHOW_NAME };
  return requiredPodcastGuidance(db, document ? 'podcast-document-draft-contract' : 'podcast-script-draft-contract', { ...vars,
    briefPrecedence: await promptGuidance('podcast-script-brief-precedence', vars, db),
    cohostScope: await promptGuidance('podcast-script-cohost-scope', vars, db),
    cardSelection: await promptGuidance('podcast-script-card-selection', vars, db),
    topicOpening: await requiredPodcastGuidance(db, 'podcast-topic-opening'),
    language: await promptGuidance('podcast-script-language', vars, db),
  });
}
const draftInstructions = async (db: Pool, document: boolean): Promise<string> =>
  [await promptGuidance(document ? 'podcast-document-drafting' : 'podcast-script-drafting', {}, db),
    await draftContract(db, document)].filter(Boolean).join('\n');
const draftSchema: LlmJsonSchema = { name: 'podcast_script', schema: {
  type: 'object', additionalProperties: false, required: ['intro', 'cards'],
  properties: { intro: { type: 'string' }, cards: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['title', 'synopsis', 'bullets'],
    properties: { title: { type: 'string' }, synopsis: { type: 'string' }, bullets: { type: 'array', items: { type: 'string' } } } } } },
} };

const documentDraftSchema: LlmJsonSchema = { name: 'podcast_script_document', schema: {
  type: 'object', additionalProperties: false, required: ['intro', 'cards'],
  properties: { intro: { type: 'string' }, cards: { type: 'array', items: {
    type: 'object', additionalProperties: false, required: ['title', 'synopsis'],
    properties: { title: { type: 'string' }, synopsis: { type: 'string' } },
  } } },
} };

const synopsisRevisionSchema: LlmJsonSchema = { name: 'podcast_synopsis_revision', schema: {
  type: 'object', additionalProperties: false, required: ['synopses'],
  properties: { synopses: { type: 'array', items: {
    type: 'object', additionalProperties: false, required: ['id', 'synopsis'],
    properties: { id: { type: 'string' }, synopsis: { type: 'string' } },
  } } },
} };

// The article policy permits factual lists, ordinary comparisons and occasional rhetorical contrasts.
const synopsisTropes = (synopsis: string): string[] => findBlogTropes('article', '', '', '', synopsis);

const TITLE_DEPENDENT_OPENING = /\b(?:this one|here)\b|^(?:it|this|that|these|those)(?:['’]s|\s+(?:is|was|are|were|sounds|looks|feels|might|may|could|has|have))\b/i;
/** Reports an opening sentence that only makes sense to someone who can see the card title, which the presenter never shows. */
export function synopsisOpeningFinding(synopsis: string): string[] {
  const spoken = synopsis.split('\n').map(line => line.replace(/\[[^\]]*\]/g, '').trim()).find(line => line && !line.startsWith('#')) ?? '';
  const first = spoken.split(/(?<=[.!?])\s/)[0] ?? '';
  return TITLE_DEPENDENT_OPENING.test(first)
    ? [`The opening sentence ("${first.slice(0, OPENING_QUOTE_CHARS)}") does not announce the topic: it leans on a title the listener never hears.`] : [];
}
const OPENING_QUOTE_CHARS = 120;

async function refineSynopses(db: Pool, cards: ScriptCard[], signal?: AbortSignal): Promise<ScriptCard[]> {
  const flagged = cards.map(card => ({ id: card.id, title: card.title, synopsis: card.synopsis,
    findings: [...synopsisTropes(card.synopsis), ...synopsisOpeningFinding(card.synopsis)] }))
    .filter(card => card.findings.length > 0);
  if (!flagged.length) return cards;
  const output = await createStructuredDraft({ formats: ['podcast'], requirements: [await promptGuidance('podcast-synopsis-style-edit', {}, db),
    await promptGuidance('podcast-synopsis-trope-revision', {}, db),
    await requiredPodcastGuidance(db, 'podcast-synopsis-revision-contract',
      { topicOpening: await requiredPodcastGuidance(db, 'podcast-topic-opening'), maxSynopsis: MAX_SYNOPSIS })].filter(Boolean).join('\n'),
    evidence: { synopses: flagged }, tokens: DRAFT_TOKENS, schema: synopsisRevisionSchema, retryOutputLimit: true, signal });
  const revised = output['synopses'];
  if (!Array.isArray(revised) || revised.length !== flagged.length) {
    throw new ValidationError('Athena returned an incomplete synopsis style revision. Your saved script is unchanged; retry drafting.');
  }
  const expected = new Set(flagged.map(card => card.id));
  const replacements = new Map<string, string>();
  const revisions: unknown[] = revised;
  for (const item of revisions) {
    if (!item || typeof item !== 'object' || !('id' in item) || typeof item.id !== 'string'
      || !expected.has(item.id) || replacements.has(item.id) || !('synopsis' in item)) {
      throw new ValidationError('Athena returned an invalid synopsis style revision. Your saved script is unchanged; retry drafting.');
    }
    const synopsis = text(item.synopsis, 'The revised synopsis', MAX_SYNOPSIS);
    if (!synopsis.trim() || synopsisTropes(synopsis).length) {
      throw new ValidationError('Athena could not finish the light synopsis style pass. Your saved script is unchanged; retry drafting.');
    }
    replacements.set(item.id, synopsis);
  }
  return cards.map(card => {
    const synopsis = replacements.get(card.id);
    return synopsis === undefined ? card : { ...card, synopsis };
  });
}

export async function draftScript(db: Pool, noteId: string, input: Record<string, unknown>, worker?: ScriptWorker): Promise<{ episode: PodcastEpisode; recoveredChanged: boolean }> {
  worker?.signal.throwIfAborted();
  const receipt = worker ? await readScriptReceipt(db, worker, noteId, input['revision']) : null;
  if (receipt) {
    const saved = (await db.query<Row>(`${SELECT} WHERE e.note_id=$1`, [noteId])).rows[0];
    if (!saved) throw new ConflictError('This job saved the podcast script, but the episode is now unavailable. Nothing was regenerated.', 'PODCAST_RECEIPT_MISSING');
    return { episode: view(saved), recoveredChanged: saved.revision !== receipt.savedRevision };
  }
  worker?.progress('Reading the episode Prep document and supporting history');
  const current = await row(db, noteId);
  requireRevision(current, input['revision']);
  const prep = parseNoteContent(current.content);
  const hasPrepDocument = prep.blocks.some(block => block.type !== 'paragraph'
    || (Array.isArray(block.content) && block.content.length > 0) || !!block.children?.length);
  if (!current.prep_session_id && !hasPrepDocument) throw new ValidationError('This episode has no prep document to draft from.');
  const history = await readPrepHistory(db, current.prep_session_id, input['prepHistorySnapshot']);
  const conversation = history.map(m => `${m.role}: ${m.content}`).join('\n\n').slice(-MAX_PREP_CHARS);
  const prepDocument = hasPrepDocument ? (await renderNoteAsText(db, current.content)).slice(0, MAX_PREP_CHARS) : '';
  if (!prepDocument.trim() && (current.prep_document_initialized || !conversation.trim())) {
    throw new ValidationError('Prep is empty. Prepare the episode before drafting the script.');
  }
  const requestBrief = parseScriptBrief(input['instruction']);
  worker?.progress('Writing the intro and topic mini-scripts');
  const document = current.script_document_initialized === true;
  const output = await createStructuredDraft({ formats: ['podcast'], requirements: await draftInstructions(db, document),
    evidence: { episode: noteTitle(current.content), conversation, prepDocument, ...(requestBrief ? { requestBrief } : {}) },
    tokens: DRAFT_TOKENS, schema: document ? documentDraftSchema : draftSchema, retryOutputLimit: true, signal: worker?.signal });
  const drafted: unknown[] = Array.isArray(output['cards']) ? output['cards'] as unknown[] : [];
  const cards = parseCards(drafted.slice(0, MAX_CARDS).map((card: unknown) => {
    const c = (card && typeof card === 'object' ? card : {}) as Record<string, unknown>;
    const bullets: unknown[] = !document && Array.isArray(c['bullets']) ? c['bullets'] as unknown[] : [];
    return {
      title: String(c['title'] ?? '').slice(0, MAX_CARD_TITLE), synopsis: String(c['synopsis'] ?? '').slice(0, MAX_SYNOPSIS),
      bullets: bullets.slice(0, MAX_BULLETS).map(b => String(b).slice(0, MAX_BULLET)),
    };
  }));
  if (!cards.length) throw new ValidationError('Athena could not draft script cards from the prep. Your script is unchanged.');
  worker?.signal.throwIfAborted();
  worker?.progress('Checking synopses for AI tropes and lightly revising flagged text');
  const refined = await refineSynopses(db, cards, worker?.signal);
  worker?.signal.throwIfAborted();
  worker?.progress('Saving the script if the episode is unchanged');
  const intro = (typeof output['intro'] === 'string' ? output['intro'] : '').slice(0, MAX_INTRO);
  return { episode: current.script_document_initialized
    ? await saveScriptDocumentDraft(db, current, intro, refined, worker)
    : await saveScript(db, noteId, { revision: current.revision, intro, cards: refined }, worker),
    recoveredChanged: false };
}

const SRT_TIMING = /^\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}.*$/;
export function srtText(raw: string): string {
  return raw.replace(/\r/g, '').split(/\n{2,}/).map(block => block.split('\n')
    .filter(line => line.trim() && !/^\d+$/.test(line.trim()) && !SRT_TIMING.test(line.trim())).join(' ')).filter(Boolean).join('\n');
}

export async function saveTranscript(db: Pool, noteId: string, file: { originalname: string; buffer: Buffer } | undefined, revision: unknown): Promise<PodcastEpisode> {
  if (!file) throw new ValidationError('Choose a Riverside transcript file.');
  const current = await row(db, noteId);
  requireRevision(current, Number(revision));
  const name = file.originalname.slice(0, MAX_TITLE);
  const extension = name.toLowerCase().split('.').pop();
  let transcript: string;
  if (extension === 'txt') transcript = file.buffer.toString('utf8');
  else if (extension === 'srt') transcript = srtText(file.buffer.toString('utf8'));
  else if (extension === 'docx') transcript = (await mammoth.extractRawText({ buffer: file.buffer })).value;
  else throw new ValidationError('Upload the Riverside transcript as a .txt, .srt or .docx file.');
  transcript = transcript.replace(/^\uFEFF/, '').trim();
  if (!transcript) throw new ValidationError('The transcript file is empty.');
  if (transcript.length > MAX_TRANSCRIPT_CHARS) throw new ValidationError('The transcript is too long to use for Show Notes.');
  const updated = await db.query(`UPDATE podcast_episodes SET transcript=$3,transcript_filename=$4,transcript_uploaded_at=NOW(),
    revision=revision+1,updated_at=NOW() WHERE note_id=$1 AND revision=$2`, [noteId, current.revision, transcript, name]);
  if (!updated.rowCount) throw conflict();
  return getEpisode(db, noteId);
}

/** Opens the Show Notes conversation for the episode, using the existing Show Notes persona. */
export async function startShowNotes(db: Pool, noteId: string): Promise<PodcastEpisode> {
  const current = await row(db, noteId);
  if (!current.transcript) throw new ValidationError('Upload the transcript before drafting Show Notes.');
  if (current.show_notes_session_id) return view(current);
  const sessionId = randomUUID();
  await db.query(`INSERT INTO ai_chat_sessions(id,title,persona,project_id) VALUES($1,$2,'podcast_show_notes',$3) ON CONFLICT(id) DO NOTHING`,
    [sessionId, `Show Notes — ${noteTitle(current.content)}`.slice(0, MAX_TITLE), current.project_id]);
  await db.query(`UPDATE podcast_episodes SET show_notes_session_id=$2,revision=revision+1,updated_at=NOW()
    WHERE note_id=$1 AND show_notes_session_id IS NULL`, [noteId, sessionId]);
  return getEpisode(db, noteId);
}

/** Saves the Show Notes conversation's Outputs as the episode's Show Notes note. */
export async function saveShowNotes(db: Pool, noteId: string, input: Record<string, unknown>,
  generated?: { sessionId: string; expected: Pick<ChatOutputSummary, 'id' | 'version' | 'title'>[]; signal: AbortSignal }): Promise<PodcastEpisode> {
  const current = await row(db, noteId);
  requireRevision(current, input['revision']);
  if (current.show_notes_note_id) throw new ConflictError('This episode already has Show Notes.', 'PODCAST_SHOW_NOTES_EXISTS');
  const sessionId = generated?.sessionId ?? current.show_notes_session_id;
  if (!sessionId) throw new ValidationError('Draft the Show Notes first.');
  await transactionWithEffects(db, async pending => {
    const { client } = pending;
    await lockAgentAttempt(client);
    if (generated) {
      generated.signal.throwIfAborted();
      const episode = await client.query('SELECT note_id FROM podcast_episodes WHERE note_id=$1 AND revision=$2 FOR UPDATE', [noteId, current.revision]);
      if (!episode.rowCount) throw conflict();
      await lockShowNotesSnapshot(client, sessionId, generated.expected);
    }
    const outputs = await getOutputsForThink(client, sessionId, 'podcast_show_notes');
    if (!outputs) throw new ValidationError('Athena has not saved any Show Notes outputs yet. Ask her to draft them first.');
    const created = await createNoteRecord(db, {
      content: JSON.stringify({ title: noteTitle(current.content), contentType: 'podcast-show-notes', contentJson: JSON.stringify(textToBlocks(outputs.bodyMarkdown)) }),
      ...(current.project_id ? { projectId: current.project_id } : {}),
    }, pending);
    const updated = await client.query(`UPDATE podcast_episodes SET show_notes_note_id=$3,show_notes_session_id=$4,revision=revision+1,updated_at=NOW()
      WHERE note_id=$1 AND revision=$2 AND show_notes_note_id IS NULL`, [noteId, current.revision, created.id, sessionId]);
    if (!updated.rowCount) throw conflict();
    generated?.signal.throwIfAborted();
  });
  return getEpisode(db, noteId);
}

export async function episodeForRecording(db: Pool, recordingDate: string): Promise<string | null> {
  const { rows } = await db.query<{ note_id: string }>(`SELECT e.note_id::text FROM podcast_episodes e JOIN notes n ON n.id=e.note_id
    AND n.status='active' WHERE e.recording_date=$1`, [recordingDate]);
  return rows[0]?.note_id ?? null;
}
