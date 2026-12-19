import type { Pool } from 'pg';
import { agentJobEvents, getAgentJob, handOff, workerPool } from '../agents/engine.js';
import { contentSignature, record } from '../agents/workforce/contracts.js';
import type { TrustedChatBlogAction } from '../agents/workforce/blogCommission.js';
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../types/errors.js';
import { parseWriting } from '../services/noteVersionService.js';
import { hasOpenNoteEditors, lockNotePresence } from '../services/noteEditorPresence.js';
import { transaction } from '../db/transaction.js';

export const RESEARCH_LIMITS = {
  instructionChars: 100_000, excludedIds: 1_000, sectionChars: 300, toolNameChars: 100,
  versionChars: 64, registrations: 1_000, minSections: 2, openingChars: 240, draftChars: 200_000,
  draftAttempts: 2, draftTokens: 14_000,
};

export const CHAT_RESEARCH_SPECIALIST = 'chat-researcher';
const MAX_TOPICS = 8;
export const MAX_CANDIDATES = 20;
export const SOURCES_PER_TOPIC = MAX_CANDIDATES;
export const MAX_SECTION_HEADINGS = 200;
export const MAX_REPORT_CHARS = 60_000;
const CHECKPOINT_VERSION = 3;
const MAX_URL_CHARS = 2_000;
const MAX_DOMAIN_CHARS = 253;
const MAX_SOURCE_DOMAINS = 3;
const MAX_TOPIC_TITLE_CHARS = 160;
const MAX_QUERY_CHARS = 500;
const MAX_RESEARCH_TITLE_CHARS = 200;
const MAX_OBJECTIVE_CHARS = 4_000;
const MAX_IDENTITY_CHARS = 200;
const MAX_REQUEST_CHARS = 20_000;
export const MAX_SOURCE_TITLE_CHARS = 500;
const MAX_DATE_CHARS = 80;
export const MAX_REFERENCE_CHARS = 100;
export const MAX_SYNTHESIS_CHARS = 6_000;
const MAX_EXCERPTS = 4;
const MAX_EXCERPT_CHARS = 600;
export const MAX_FAILURE_CHARS = 500;
export const MAX_CANDIDATE_TITLE_CHARS = 300;
export const MAX_CANDIDATE_EXCERPT_CHARS = 1_200;
export const MAX_REVIEW_REASON_CHARS = 2_000;
export const STRUCTURED_DRAFT_TYPES = new Set(['research', 'design', 'use-case', 'spec', 'architecture', 'podcast-episode', 'email-draft', 'deliverable-brief']);
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const INTERNAL_TOOLS = ['search_knowledge_base', 'search_library', 'read_knowledge_record',
  'get_project_details', 'search_diagrams', 'read_diagram', 'search_past_chats', 'read_past_chat',
  'search_knowledge_graph', 'traverse_relationships', 'read_record_relationships', 'read_project_progress_reviews',
  'list_tasks', 'read_task_activity', 'get_content_pipeline', 'read_output', 'list_memories',
  'read_agents', 'read_skills', 'read_integrations', 'read_activity', 'get_discover_sources',
  'get_discover_watchlist_records', 'read_discover_picks',
  'knowledge_count_tasks', 'knowledge_list_tasks', 'knowledge_list_changes', 'read_design_package',
  'read_design_blueprint', 'read_design_readiness', 'read_design_workflow', 'read_design_acceptance',
  'read_imagine_harness', 'read_imagine_blueprint_mapping'];
export const INTERNAL_EVIDENCE_TOOLS = new Set([...INTERNAL_TOOLS, 'search_ica']);

export interface ResearchTopic { title: string; query: string; allowedDomains?: string[] }
interface ResearchBrief {
  title: string; objective: string; compareInternally: boolean; topics: ResearchTopic[];
}
export interface ResearchInput extends ResearchBrief {
  ownerId: string; requestId: string; request: string;
  draft?: { noteId: string; instructions: string; excludedIds: string[] };
}
interface ResearchSource {
  url: string; title: string; readAt: string; reviewId: string; chars: number;
  byline?: string; publishedAt?: string;
  summary: string; excerpts: string[];
  coverage?: 'full' | 'selected';
  totalChars?: number;
  sections?: string[];
}
interface SourceFailure { url: string; reason: string }
export interface InternalResearchEvidence { tool: string; arguments: Record<string, unknown>; result: unknown }
export interface SearchCandidate { url: string; title: string; excerpt: string }
interface TopicFinding {
  title: string; summary: string; sources: ResearchSource[]; failures: SourceFailure[];
}
export interface ResearchCheckpoint {
  version: typeof CHECKPOINT_VERSION; signature: string; findings: TopicFinding[]; publicQueriesChecked: boolean;
  current?: { urls: string[]; next: number; sources: ResearchSource[]; failures: SourceFailure[];
    selection?: { version: string; indexes: number[] } };
  searchCandidates?: SearchCandidate[];
  /** Public-only candidate awaiting readiness review, never an approved report. */
  pendingReport?: { draft: string; revised: boolean; feedback?: string };
  draft?: string;
  timeoutContinuations?: number;
  internalEvidence?: InternalResearchEvidence[];
  internalDraft?: string;
  internalReason?: string;
  internalPasses?: number;
}

export function text(value: unknown, label: string, maximum: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) {
    throw new ValidationError(`${label} must be nonempty and at most ${maximum} characters.`);
  }
  return value.trim();
}

export function webUrl(value: unknown): string {
  const raw = text(value, 'Public source URL', MAX_URL_CHARS);
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new ValidationError('Research sources must be public HTTP(S) URLs without credentials.');
  }
  return url.href;
}

export function list<T>(value: unknown, maximum: number, parse: (item: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > maximum) throw new ValidationError('Invalid research batch.');
  return value.map(parse);
}

function domain(value: unknown): string {
  const host = text(value, 'Public source domain', MAX_DOMAIN_CHARS).toLowerCase();
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) {
    throw new ValidationError('Source domains must be hostnames without paths, ports or credentials.');
  }
  return host;
}

export function permittedSource(url: string, domains?: string[]): boolean {
  const host = new URL(url).hostname.toLowerCase();
  return !domains || domains.some(domain => host === domain || host.endsWith(`.${domain}`));
}

export function parseResearchBrief(value: unknown): ResearchBrief {
  const input = record(value, 'Research brief');
  if (typeof input['compareInternally'] !== 'boolean') throw new ValidationError('Specify whether internal comparison is required.');
  const topics = list(input['topics'], MAX_TOPICS, item => {
    const topic = record(item, 'Public research topic');
    const allowedDomains = topic['allowedDomains'] === undefined ? undefined : list(topic['allowedDomains'], MAX_SOURCE_DOMAINS, domain);
    if (allowedDomains && !allowedDomains.length) throw new ValidationError('Provide at least one source domain or omit the restriction.');
    return { title: text(topic['title'], 'Topic', MAX_TOPIC_TITLE_CHARS), query: text(topic['query'], 'Public search query', MAX_QUERY_CHARS),
      ...(allowedDomains ? { allowedDomains: [...new Set(allowedDomains)] } : {}) };
  });
  if (!topics.length || new Set(topics.map(topic => topic.query.toLowerCase())).size !== topics.length) {
    throw new ValidationError('Research needs one to eight distinct public topic queries.');
  }
  return { title: text(input['title'], 'Research title', MAX_RESEARCH_TITLE_CHARS),
    objective: text(input['objective'], 'Research objective', MAX_OBJECTIVE_CHARS), topics,
    compareInternally: input['compareInternally'] };
}

export function parseChatResearchInput(value: Record<string, unknown>): ResearchInput & Record<string, unknown> {
  const draft = value['draft'] === undefined ? undefined : record(value['draft'], 'Draft destination');
  const noteId = draft === undefined ? undefined : text(draft['noteId'], 'Draft note ID', MAX_REFERENCE_CHARS);
  if (noteId !== undefined && !UUID.test(noteId)) throw new ValidationError('A valid draft note ID is required.');
  return { ...parseResearchBrief(value), ownerId: text(value['ownerId'], 'Authenticated owner', MAX_IDENTITY_CHARS),
    requestId: text(value['requestId'], 'Research request identity', MAX_IDENTITY_CHARS),
    request: text(value['request'], 'Original research request', MAX_REQUEST_CHARS),
    ...(draft !== undefined && noteId !== undefined ? { draft: { noteId, instructions: text(draft['instructions'], 'Draft instructions', RESEARCH_LIMITS.instructionChars),
      excludedIds: list(draft['excludedIds'], RESEARCH_LIMITS.excludedIds, item => text(item, 'Excluded source ID', MAX_REFERENCE_CHARS)).sort() } } : {}) };
}

function source(value: unknown): ResearchSource {
  const item = record(value, 'Research source');
  const chars = item['chars'];
  if (typeof chars !== 'number' || !Number.isSafeInteger(chars) || chars <= 0) throw new ValidationError('Invalid source coverage.');
  const coverage = item['coverage'];
  const totalChars = item['totalChars'];
  if (coverage !== undefined && coverage !== 'full' && coverage !== 'selected') throw new ValidationError('Invalid source coverage scope.');
  if (totalChars !== undefined && (typeof totalChars !== 'number' || !Number.isSafeInteger(totalChars) || totalChars < chars)) {
    throw new ValidationError('Invalid source total coverage.');
  }
  const sections = item['sections'] === undefined ? undefined
    : list(item['sections'], MAX_SECTION_HEADINGS, item => text(item, 'Source section', RESEARCH_LIMITS.sectionChars));
  if (coverage === 'selected' && (totalChars === undefined || !sections?.length)) throw new ValidationError('Selected source coverage requires section details.');
  const publishedAt = item['publishedAt'] === undefined ? undefined : text(item['publishedAt'], 'Source publication date', MAX_DATE_CHARS);
  if (publishedAt && !Number.isFinite(Date.parse(publishedAt))) throw new ValidationError('Invalid source publication date.');
  return { url: webUrl(item['url']), title: text(item['title'], 'Source title', MAX_SOURCE_TITLE_CHARS),
    ...(item['byline'] !== undefined && { byline: text(item['byline'], 'Source byline', MAX_SOURCE_TITLE_CHARS) }),
    ...(publishedAt && { publishedAt }),
    readAt: text(item['readAt'], 'Source read date', MAX_DATE_CHARS), reviewId: text(item['reviewId'], 'Source review', MAX_REFERENCE_CHARS),
    chars, summary: text(item['summary'], 'Source synthesis', MAX_SYNTHESIS_CHARS),
    excerpts: list(item['excerpts'], MAX_EXCERPTS, item => text(item, 'Verified excerpt', MAX_EXCERPT_CHARS)),
    ...(coverage === undefined ? {} : { coverage }), ...(totalChars === undefined ? {} : { totalChars }),
    ...(sections === undefined ? {} : { sections }) };
}

function failure(value: unknown): SourceFailure {
  const item = record(value, 'Source failure');
  return { url: webUrl(item['url']), reason: text(item['reason'], 'Source failure reason', MAX_FAILURE_CHARS) };
}

export function parseResearchCheckpoint(value: unknown, input: ResearchInput): ResearchCheckpoint {
  const signature = contentSignature(input);
  if (value === undefined) return { version: CHECKPOINT_VERSION, signature, findings: [], publicQueriesChecked: false };
  const saved = { ...record(value, 'Research checkpoint') };
  if (saved['version'] !== CHECKPOINT_VERSION) throw new ConflictError('Iris source screening changed. Start a corrected research brief; earlier source-reading checkpoints remain saved.', 'RESEARCH_SCREENING_CHANGED');
  if (saved['signature'] !== signature) {
    throw new ConflictError('The research brief changed; its old evidence cannot be reused.', 'RESEARCH_BRIEF_CHANGED');
  }
  const findings = list(saved['findings'], input.topics.length, item => {
    const finding = record(item, 'Topic findings');
    const sources = list(finding['sources'], SOURCES_PER_TOPIC, source);
    if (!sources.length) throw new ValidationError('A research finding requires a successfully read source.');
    return { title: text(finding['title'], 'Topic title', MAX_TOPIC_TITLE_CHARS), summary: text(finding['summary'], 'Topic synthesis', MAX_SYNTHESIS_CHARS),
      sources, failures: list(finding['failures'], MAX_CANDIDATES, failure) };
  });
  if (findings.some((finding, index) => finding.title !== input.topics[index]?.title)) {
    throw new ValidationError('Research checkpoints do not match the commissioned topics.');
  }
  if (findings.some((finding, index) => finding.sources.some(source => !permittedSource(source.url, input.topics[index]?.allowedDomains)))) {
    throw new ValidationError('Saved sources do not satisfy the requested source domains.');
  }
  if (typeof saved['publicQueriesChecked'] !== 'boolean' || findings.length && !saved['publicQueriesChecked']) {
    throw new ValidationError('The public query boundary was not checked.');
  }
  const checkpoint: ResearchCheckpoint = { version: CHECKPOINT_VERSION, signature, findings, publicQueriesChecked: saved['publicQueriesChecked'] };
  // Earlier workers wrote a public-only report into the comparison fields before review.
  // Only the exact empty-evidence shape can be recovered, and it must still pass review.
  if (!input.compareInternally && saved['internalDraft'] !== undefined && saved['pendingReport'] === undefined
    && Array.isArray(saved['internalEvidence']) && saved['internalEvidence'].length === 0 && saved['internalPasses'] === 1) {
    if (saved['internalReason'] !== undefined) text(saved['internalReason'], 'Research review reason', MAX_REVIEW_REASON_CHARS);
    saved['pendingReport'] = { draft: saved['internalDraft'], revised: saved['internalReason'] !== undefined };
    delete saved['internalEvidence'];
    delete saved['internalDraft'];
    delete saved['internalPasses'];
    delete saved['internalReason'];
  }
  if (saved['pendingReport'] !== undefined) {
    const pending = record(saved['pendingReport'], 'Pending research report');
    if (input.compareInternally || findings.length !== input.topics.length || saved['current'] !== undefined
      || saved['searchCandidates'] !== undefined || saved['draft'] !== undefined || typeof pending['revised'] !== 'boolean'
      || pending['revised'] && pending['feedback'] !== undefined) {
      throw new ValidationError('Invalid public research report continuation.');
    }
    checkpoint.pendingReport = { draft: text(pending['draft'], 'Research report', MAX_REPORT_CHARS), revised: pending['revised'],
      ...(pending['feedback'] !== undefined && { feedback: text(pending['feedback'], 'Research review feedback', MAX_REVIEW_REASON_CHARS) }) };
  }
  if (saved['internalEvidence'] !== undefined) {
    if (!Array.isArray(saved['internalEvidence']) || !input.compareInternally) {
      throw new ValidationError('Invalid internal research continuation.');
    }
    checkpoint.internalEvidence = saved['internalEvidence'].map(value => {
      const item = record(value, 'Internal research evidence');
      const tool = text(item['tool'], 'Internal research tool', RESEARCH_LIMITS.toolNameChars);
      if (!INTERNAL_EVIDENCE_TOOLS.has(tool) || item['result'] === undefined) {
        throw new ValidationError('Invalid internal research evidence.');
      }
      return { tool, arguments: record(item['arguments'], 'Internal research arguments'), result: item['result'] };
    });
  }
  if (saved['internalDraft'] !== undefined) {
    if (!input.compareInternally) throw new ValidationError('Invalid internal research continuation.');
    checkpoint.internalDraft = text(saved['internalDraft'], 'Internal research draft', MAX_REPORT_CHARS);
  }
  if (saved['internalReason'] !== undefined) {
    if (!input.compareInternally) throw new ValidationError('Invalid internal research continuation.');
    checkpoint.internalReason = text(saved['internalReason'], 'Internal research continuation reason', MAX_REVIEW_REASON_CHARS);
  }
  if (saved['internalPasses'] !== undefined) {
    const passes = saved['internalPasses'];
    if (!input.compareInternally || typeof passes !== 'number' || !Number.isSafeInteger(passes) || passes < 0) {
      throw new ValidationError('Invalid internal research continuation count.');
    }
    checkpoint.internalPasses = passes;
  }
  if (checkpoint.internalReason !== undefined && checkpoint.internalDraft === undefined) {
    throw new ValidationError('Internal research feedback requires its saved draft.');
  }
  if (saved['timeoutContinuations'] !== undefined) {
    const count = saved['timeoutContinuations'];
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
      throw new ValidationError('Invalid research timeout continuation count.');
    }
    checkpoint.timeoutContinuations = count;
  }
  if (saved['current'] !== undefined) {
    const current = record(saved['current'], 'Current research batch');
    const urls = list(current['urls'], MAX_CANDIDATES, webUrl);
    if (urls.some(url => !permittedSource(url, input.topics[findings.length]?.allowedDomains))) {
      throw new ValidationError('Saved candidates do not satisfy the requested source domains.');
    }
    const next = current['next'];
    if (findings.length >= input.topics.length || typeof next !== 'number' || !Number.isSafeInteger(next) || next < 0 || next > urls.length) {
      throw new ValidationError('Invalid research continuation.');
    }
    const sources = list(current['sources'], SOURCES_PER_TOPIC, source);
    const failures = list(current['failures'], MAX_CANDIDATES, failure);
    if (!checkpoint.publicQueriesChecked || sources.length + failures.length !== next
      || [...sources, ...failures].some(item => !urls.slice(0, next).includes(item.url))) {
      throw new ValidationError('Source coverage does not match the saved research continuation.');
    }
    checkpoint.current = { urls, next, sources, failures };
    if (current['selection'] !== undefined) {
      const selection = record(current['selection'], 'Saved section selection');
      const version = text(selection['version'], 'Source version', RESEARCH_LIMITS.versionChars);
      if (!/^[a-f0-9]{64}$/.test(version) || next >= urls.length) throw new ValidationError('Invalid saved section selection.');
      const indexes = list(selection['indexes'], MAX_SECTION_HEADINGS, item => {
        if (typeof item !== 'number' || !Number.isSafeInteger(item) || item < 0 || item >= MAX_SECTION_HEADINGS) {
          throw new ValidationError('Invalid selected section index.');
        }
        return item;
      });
      if (new Set(indexes).size !== indexes.length) throw new ValidationError('Invalid selected sections.');
      checkpoint.current.selection = { version, indexes };
    }
  }
  if (saved['searchCandidates'] !== undefined) {
    if (!checkpoint.publicQueriesChecked || checkpoint.current || findings.length >= input.topics.length) {
      throw new ValidationError('Invalid saved research candidates.');
    }
    const candidates = list(saved['searchCandidates'], MAX_CANDIDATES, item => {
      const candidate = record(item, 'Saved research candidate');
      if (typeof candidate['title'] !== 'string' || candidate['title'].length > MAX_CANDIDATE_TITLE_CHARS
        || typeof candidate['excerpt'] !== 'string' || candidate['excerpt'].length > MAX_CANDIDATE_EXCERPT_CHARS) {
        throw new ValidationError('Invalid saved research candidate.');
      }
      return { url: webUrl(candidate['url']), title: candidate['title'], excerpt: candidate['excerpt'] };
    });
    if (!candidates.length || candidates.some(item => !permittedSource(item.url, input.topics[findings.length]?.allowedDomains))) {
      throw new ValidationError('Saved candidates do not satisfy the requested source domains.');
    }
    checkpoint.searchCandidates = candidates;
  }
  if (saved['draft'] !== undefined) {
    if (findings.length !== input.topics.length || checkpoint.current || checkpoint.searchCandidates) throw new ValidationError('Research has unfinished external batches.');
    checkpoint.draft = text(saved['draft'], 'Research report', MAX_REPORT_CHARS);
  }
  return checkpoint;
}

export function requireChatAction(turn: TrustedChatBlogAction): { ownerId: string; sessionId: string } {
  if (!turn.userId || !turn.sessionId || !UUID.test(turn.sessionId) || !turn.workforceRequestId || !turn.userMessage?.trim()
    || turn.readOnly !== false || turn.exclusionsFailed !== false || turn.excludedIds === undefined) {
    throw new ForbiddenError('Iris requires an authenticated, writable current chat with verified source exclusions.');
  }
  if (turn.strictProjectId !== null || turn.retrievalScope !== undefined) {
    throw new ForbiddenError('Chat research cannot widen an explicitly restricted retrieval scope. Keep this request in its scoped chat tools.');
  }
  return { ownerId: turn.userId, sessionId: turn.sessionId };
}

export async function commissionChatResearch(db: Pool, args: Record<string, unknown>, turn: TrustedChatBlogAction & {
  researchDraft?: { noteId: string; instructions: string } | undefined;
}): Promise<unknown> {
  const { ownerId, sessionId } = requireChatAction(turn);
  const action = args['researchAction'] ?? 'start';
  if (action === 'release_editors') {
    const id = text(args['jobId'], 'Research job ID', MAX_REFERENCE_CHARS);
    if (!UUID.test(id)) throw new ValidationError('A valid research job ID is required.');
    return transaction(db, async client => {
      const { rows } = await client.query<{ input: Record<string, unknown> }>(
        `SELECT input FROM agent_jobs WHERE id=$1 AND specialist=$2 AND conversation_id=$3
         AND worker_pool=$4 AND input->>'ownerId'=$5 AND assignment_id IS NULL
         AND status=ANY($6) FOR UPDATE`,
        [id, CHAT_RESEARCH_SPECIALIST, sessionId, workerPool(), ownerId, ['queued', 'running']]);
      if (!rows[0]) throw new NotFoundError('Active research job in this chat');
      const input = parseChatResearchInput(rows[0].input);
      if (!input.draft || rows[0].input['editorReleaseRequest'] === undefined) {
        throw new ConflictError('There is no pending editor confirmation for this draft.', 'EDITOR_CONFIRMATION_MISSING');
      }
      const request = record(rows[0].input['editorReleaseRequest'], 'Editor confirmation');
      const token = text(request['token'], 'Editor confirmation token', MAX_REFERENCE_CHARS);
      if (!UUID.test(token) || turn.userMessage?.trim() !== `I confirm all editors are saved and closed: ${token}`) {
        throw new ForbiddenError('The exact confirmation requested in this chat is required; no editors were released.');
      }
      const registrations = list(request['registrations'], RESEARCH_LIMITS.registrations, value => {
        const item = record(value, 'Editor registration');
        const editorId = text(item['editorId'], 'Editor identity', MAX_REFERENCE_CHARS);
        const registrationId = text(item['registrationId'], 'Editor registration', MAX_REFERENCE_CHARS);
        if (!UUID.test(editorId) || !UUID.test(registrationId)) throw new ValidationError('Invalid editor registration.');
        return { editorId, registrationId };
      });
      await lockNotePresence(client, input.draft.noteId);
      for (const registration of registrations) {
        await client.query(`DELETE FROM note_editor_presence
          WHERE note_id=$1 AND owner_id=$2 AND editor_id=$3 AND registration_id=$4`,
        [input.draft.noteId, ownerId, registration.editorId, registration.registrationId]);
      }
      const remaining = await hasOpenNoteEditors(client, input.draft.noteId);
      await client.query(`UPDATE agent_jobs SET input=input-'editorReleaseRequest',
        result=CASE WHEN status='queued' THEN result-'resumeAt' ELSE result END,updated_at=NOW() WHERE id=$1`, [id]);
      return { status: 'confirmed', jobId: id, waitingForOtherEditors: remaining,
        note: remaining ? 'Only the confirmed registrations were released. Another editor still blocks the update.'
          : 'The confirmed registrations were released. Athena will reread the saved draft before updating it.' };
    });
  }
  if (action === 'resume' || action === 'cancel') {
    const id = text(args['jobId'], 'Research job ID', MAX_REFERENCE_CHARS);
    if (!UUID.test(id)) throw new ValidationError('A valid research job ID is required.');
    const completedTopics = await transaction(db, async client => {
      const { rows } = await client.query<{ input: Record<string, unknown> }>(
        `SELECT input FROM agent_jobs WHERE id=$1 AND specialist=$2 AND conversation_id=$3
         AND worker_pool=$4 AND input->>'ownerId'=$5 AND assignment_id IS NULL FOR UPDATE`,
        [id, CHAT_RESEARCH_SPECIALIST, sessionId, workerPool(), ownerId]);
      if (!rows[0]) throw new NotFoundError('Research job in this chat');
      const input = parseChatResearchInput(rows[0].input);
      if (action === 'cancel' && rows[0].input['draftCompletion'] !== undefined) {
        throw new ConflictError('The draft has already been updated. The completed write cannot be cancelled.', 'RESEARCH_DRAFT_ALREADY_SAVED');
      }
      if (action === 'cancel' && !input.draft && (await client.query('SELECT id FROM notes WHERE id=$1', [id])).rowCount) {
        throw new ConflictError('The research result has already been saved. Open the result instead of cancelling completed work.', 'RESEARCH_ALREADY_SAVED');
      }
      const checkpoint = parseResearchCheckpoint(rows[0].input['researchCheckpoint'], input);
      if (action === 'resume') delete checkpoint.timeoutContinuations;
      if (action === 'resume' && checkpoint.current && !checkpoint.current.sources.length) {
        checkpoint.current.next = 0;
        checkpoint.current.failures = [];
        delete checkpoint.current.selection;
      }
      const changed = await client.query(
        `UPDATE agent_jobs SET status=$2,error=$3,finished_at=CASE WHEN $2='failed' THEN NOW() ELSE NULL END,
          acknowledged_at=NULL,lease_owner=NULL,lease_until=NULL,updated_at=NOW(),
          input=CASE WHEN $2='queued' THEN jsonb_set(input,'{researchCheckpoint}',$4::jsonb) ELSE input END,
          result=CASE WHEN $2='queued' THEN NULL ELSE result END
         WHERE id=$1 AND status=ANY($5) RETURNING id`,
        [id, action === 'resume' ? 'queued' : 'failed', action === 'cancel' ? 'Research cancelled by you; completed batches are retained.' : null,
          JSON.stringify(checkpoint), action === 'resume' ? ['failed'] : ['queued', 'running']]);
      if (!changed.rowCount) throw new ConflictError('The research job state changed. Read its current status before trying again.', 'RESEARCH_STATE_CHANGED');
      return checkpoint.findings.length;
    });
    const job = await getAgentJob(db, id, ownerId);
    agentJobEvents.emit('job', job);
    return { status: action === 'resume' ? 'resumed' : 'cancelled', jobId: id, completedTopics };
  }
  if (action !== 'start') throw new ValidationError('Unknown research action.');
  const brief = parseResearchBrief(args['researchBrief']);
  if (!turn.excludedIds) throw new ForbiddenError('Source exclusions could not be verified.');
  if (turn.researchDraft && typeof args['updateDraftAfterResearch'] !== 'boolean') {
    throw new ValidationError('Specify whether the requested research should also update the authorised working draft. No research was started.');
  }
  const draft = args['updateDraftAfterResearch'] === true && turn.researchDraft
    ? { ...turn.researchDraft, excludedIds: [...turn.excludedIds].sort() } : undefined;
  if (args['updateDraftAfterResearch'] === true && !draft) {
    throw new ForbiddenError('No authorised working draft is available for this request. No research was started.');
  }
  if (draft && turn.excludedIds?.has(draft.noteId)) throw new ForbiddenError('The working draft is excluded from this chat.');
  if (draft) {
    const target = await db.query<{ content: string }>("SELECT content FROM notes WHERE id=$1 AND status='active'", [draft.noteId]);
    if (!target.rows[0]) throw new NotFoundError('The working draft is unavailable. No research was started.');
    if (STRUCTURED_DRAFT_TYPES.has(parseWriting(target.rows[0].content).contentType)) {
      throw new ValidationError('The selected note is a research result or structured document, not a supported writing draft. No research was started.');
    }
  }
  const result = await handOff(db, { specialist: CHAT_RESEARCH_SPECIALIST, subjectId: sessionId,
    input: { ...brief, ownerId, requestId: contentSignature({ sessionId, brief, ...(draft ? { draft } : {}) }), request: turn.userMessage, ...(draft ? { draft } : {}) },
    requestedBy: 'chat', conversationId: sessionId });
  if (result.status === 'needs_confirmation') throw new ValidationError('Unexpected research overwrite request.');
  return { status: result.status === 'queued' ? 'started' : result.status, jobId: result.job.id,
    topics: brief.topics.map(topic => topic.title),
    note: draft ? 'Iris will save the research, then Athena will update the authorised draft after its editors save and close. A queued job is not a completed draft.'
      : 'Iris is researching public sources in saved topic batches before Athena performs any requested internal comparison. The result will be a new Think note, linked from this chat and Background work. Use this job ID to read status, cancel, or resume retained work.' };
}
