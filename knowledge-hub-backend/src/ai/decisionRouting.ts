import { env } from '../config/env.js';
import type { ChatPageContext, ConversationMessage } from '../types/aiContext.js';
import { deferredTurnTraceRecorder } from './turnTrace.js';
import { continuesConversation } from './dialoguePolicy.js';

const ROUTING_METRICS = { historyMessages: 4, percentScale: 100 };

/**
 * Microsoft Decision-1.1 routes each turn: it decides whether the user has authorised an edit,
 * whether that edit replaces the whole open note, long work and topic changes.
 * Capability family scores are recorded for review only.
 */
const ROUTING_VERSION = 'decision-1.1-v6';
// Normally answers in under a second; a stalled call falls back to the defaults rather than delaying the reply.
const TIMEOUT_MS = 2_500;
const PREDICT_THRESHOLD = 0.5;
/** Confidence above which a turn is moved to the background straight away. */
const LONG_TASK_THRESHOLD = 0.7;
const TOPIC_SHIFT_THRESHOLD = 0.5;
const HIGH_CONFIDENCE_THRESHOLD = 0.9;
const MESSAGE_CHARS = 1_500;
const HISTORY_CHARS = 500;

export const ROUTING_FAMILIES = {
  knowledge: 'Search or read saved notes, records, tags and their relationships',
  library: 'Search uploaded library documents such as PDFs, decks and specs',
  past_chats: 'Search or read earlier Athena conversations',
  diagrams: 'Find, read, create or change diagrams',
  tasks: 'Read or change Plan tasks, work items, progress reviews or deliverables',
  calendar: 'Read today\'s schedule, meetings or email',
  discover: 'Discover feeds, sources, watchlists, articles and digests',
  web: 'Fetch a web page or search the internet',
  note_edit: 'Change the open note or canvas, or create a new note draft or spark',
  design: 'Design packages, use cases, specifications, build specs or readiness',
  podcast: 'Podcast scripts, campaigns or episode material',
  publishing: 'Publishing feeds, scheduled jobs or automation',
  memory: 'Save or forget a standing instruction or preference',
  handoff: 'Hand the job to a background specialist agent instead of doing it inside this chat answer: combining, consolidating or reviewing many documents, deep multi-source research, or long writing that cannot be finished within one answer; not needed for a quick lookup or a single short document',
  decisions: 'Look up the decisions and assumptions recorded in the Decisions area; not needed when a decision is merely discussed or being drafted in the open note',
} as const;
export type RoutingFamily = keyof typeof ROUTING_FAMILIES;

const FAMILY_RULES: Array<[RoutingFamily, RegExp]> = [
  ['handoff', /^hand_off_to_specialist$|^check_specialist_jobs$|^check_workforce_assignments$/],
  ['podcast', /podcast/],
  ['publishing', /publish|scheduled_jobs/],
  ['discover', /discover|digest|watchlist/],
  ['design', /design|use_case|build_spec|demo_specification|readiness/],
  ['diagrams', /diagram/],
  ['decisions', /decision/],
  ['memory', /^(?:remember|forget_memory)$/],
  ['past_chats', /past_chat/],
  ['library', /library/],
  ['calendar', /schedule|calendar|meeting|email/],
  ['web', /^fetch_web_page$|tavily|web_search|microsoft_docs/],
  ['note_edit', /propose_note_edit|read_note_layout|propose_map_changes|create_note_draft|update_note|create_spark|script_visuals|freeform_look|save_output/],
  ['tasks', /task|work_content|deliverable|progress_review|content_plan/],
  ['knowledge', /knowledge|note_tags|relationship|read_output/],
];

/** The capability family a tool belongs to; undefined for tools outside the predicted families. */
export function toolFamily(name: string): RoutingFamily | undefined {
  const lower = name.toLowerCase();
  return FAMILY_RULES.find(([, pattern]) => pattern.test(lower))?.[0];
}

interface RoutingInput {
  userMessage: string;
  history: ConversationMessage[];
  pageContext?: ChatPageContext | undefined;
  persona?: string | undefined;
  workstream?: { id: string; name: string } | undefined;
  /** Called when the turn looks like a long job, so it can run in the background at once. */
  onLongTask?: (() => void) | undefined;
}

export interface RoutingPrediction {
  topicShift: string;
  confidentTopicShift: boolean;
  confidentTopicContinuity: boolean;
  pageUnrelated: boolean;
  workstreamUnrelated: boolean;
  workstreamId?: string | undefined;
  workstreamName?: string | undefined;
  editorialExchange?: boolean;
  /** True only when Decision-1.1 answered; edit permissions then come from it rather than wording rules. */
  decided: boolean;
  /** The latest message, read with the conversation, explicitly asks for or approves a change to saved content. */
  authorisesEdit: boolean;
  /** The turn needs to change the open note or canvas, or create a note draft. */
  noteEdit: boolean;
  /** The authorised change replaces the whole text of the open item rather than part of it. */
  replacesWholeNote: boolean;
}

const UNDECIDED: RoutingPrediction = { topicShift: '', confidentTopicShift: false, confidentTopicContinuity: false, pageUnrelated: false,
  workstreamUnrelated: false, decided: false, authorisesEdit: false, noteEdit: false, replacesWholeNote: false };

export function excludeUnrelatedWorkstream(
  enabled: boolean, prediction: RoutingPrediction, workstream: { id: string; name: string } | undefined, userMessage: string,
): boolean {
  if (!enabled || !prediction.workstreamUnrelated || !workstream || prediction.workstreamId !== workstream.id
    || prediction.workstreamName !== workstream.name) return false;
  const message = userMessage.toLocaleLowerCase();
  if (message.includes(workstream.id.toLocaleLowerCase())) return false;
  if (workstream.name.trim() && message.includes(workstream.name.trim().toLocaleLowerCase())) return false;
  return !/\b(this|that|these|those|it|its|they|them|their|we|our|here|current|open|selected|earlier|previous|above|again|project|workstream|workstreams|projects)\b/i.test(userMessage);
}

export function excludeUnrelatedPage(
  enabled: boolean, prediction: RoutingPrediction, page: ChatPageContext | undefined, userMessage: string, persona?: string,
  referencedSourceIds: readonly string[] = [], activeNoteId?: string,
): boolean {
  if (!enabled || !prediction.pageUnrelated || !page || persona === 'podcast_show_notes') return false;
  // Explicit attachments and selected diagram elements must remain available.
  if (page.type === 'screens' || page.type === 'comparison'
    || (page.type === 'document' && !page.id?.startsWith('doc:'))
    || page.images || page.selectedId || page.selectedIds?.nodes.length || page.selectedIds?.edges.length) return false;
  const message = userMessage.toLocaleLowerCase();
  const normalizeId = (id: string): string => id.replace(/^(?:doc:|map:)/i, '').toLocaleLowerCase();
  const references = new Set(referencedSourceIds.map(normalizeId));
  const pageIds = [page.id, page.conversationId, page.designId, page.workContentId, page.podcastEpisodeId,
    page.buildSpecId, page.useCaseId, activeNoteId].filter((id): id is string => !!id);
  if (pageIds.some(id => message.includes(id.toLocaleLowerCase()) || references.has(normalizeId(id)))) return false;
  if (page.title.trim() && message.includes(page.title.trim().toLocaleLowerCase())) return false;
  if (/\b(this|that|these|those|it|its|they|them|their|we|our|here|current|open|selected|earlier|previous|above|again|note|document|diagram|canvas|page|draft|episode|script|design|spec|change|edit|revise|rewrite|modify|update|fix|correct|apply|save)\b/i.test(userMessage)
    || /^(?:yes|yep|ok|okay|do it|go ahead)(?:,?\s+please)?[.!\s]*$/i.test(userMessage.trim())) return false;
  return true;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function routingState(input: RoutingInput): string {
  const recent = input.history.slice(-ROUTING_METRICS.historyMessages).map(message => ({ role: message.role, content: clip(message.content, HISTORY_CHARS) }));
  return JSON.stringify({
    latestUserMessage: clip(input.userMessage, MESSAGE_CHARS),
    recentConversation: recent,
    openItem: input.pageContext ? { type: input.pageContext.type, title: input.pageContext.title ?? null } : null,
    workstream: input.workstream ? { name: input.workstream.name } : null,
    persona: input.persona ?? 'general',
  });
}

function routingQuestions(): Record<string, unknown> {
  const questions: Record<string, unknown> = {};
  for (const [family, description] of Object.entries(ROUTING_FAMILIES)) {
    questions[`needs_${family}`] = {
      type: 'noul',
      instructions: `To answer or act on the latest user message, does the assistant need this capability: ${description}?`,
    };
  }
  questions['authorises_edit'] = {
    type: 'noul',
    instructions: 'Does the latest user message, read with the recent conversation, authorise creating or changing saved content?',
    criteria: { true: 'Explicitly asks for, or approves, a save, edit, creation or deletion', false: 'Discussion, a question, opinion or review only' },
  };
  questions['replaces_whole_note'] = {
    type: 'noul',
    instructions: 'Read with the recent conversation, does the latest user message ask for or approve replacing the whole text of the open item, for example rewriting it from start to finish or putting a draft from this chat in place of its content?',
    criteria: { true: 'The whole open item is to be rewritten, replaced or swapped for a new draft', false: 'Only part of it changes, nothing changes, or the draft is wanted in the chat only' },
  };
  questions['long_task'] = {
    type: 'noul',
    instructions: 'Will doing what the latest user message asks take the assistant more than about 20 seconds, so it is better done as a background task while the chat carries on?',
    criteria: {
      true: 'Several edits across a long note or document, reading or comparing several documents, research, restructuring, or long writing',
      false: 'A greeting, a quick question, a short answer, a single small edit or a lookup',
    },
  };
  questions['turn_mode'] = {
    type: 'choice',
    instructions: 'What kind of turn is the latest user message?',
    criteria: {
      answer: 'Asks a question to be answered',
      explore: 'Thinking aloud or asking for an opinion',
      deliver: 'Asks for a result to be produced or changed',
      correction: 'Corrects the assistant',
      follow_up: 'Answers the assistant\'s previous question',
    },
  };
  questions['topic_shift'] = {
    type: 'noul',
    instructions: 'Does the latest user message start a different subject or task from the recent conversation, rather than continuing, correcting, or returning to it?',
    criteria: {
      true: 'The current request clearly introduces a different subject or task; prior material is not its default scope',
      false: 'A follow-up, correction, clarification, explicit reference back, or an uncertain change of subject',
    },
  };
  questions['editorial_exchange'] = {
    type: 'noul',
    instructions: 'Is the user developing, challenging or revisiting an argument for a public audience, including an implicit editorial follow-up? Judge the exchange, not the persona. Exclude ordinary lookups, operations and formatting.',
  };
  questions['page_unrelated'] = {
    type: 'noul',
    instructions: 'Is the open item clearly unrelated to the latest request and its recent conversation, so its contents are not needed for this turn?',
    criteria: {
      true: 'The current request clearly concerns something else, and neither the request nor its follow-up refers to the open item.',
      false: 'The open item is relevant, might be a referent such as "this" or "it", or relevance is uncertain.',
    },
  };
  questions['workstream_unrelated'] = {
    type: 'noul',
    instructions: 'Is the assigned workstream clearly unrelated to the latest request and its recent conversation, so its background is not needed for this turn?',
    criteria: {
      true: 'The current request clearly concerns something else, and neither the request nor its follow-up refers to the workstream.',
      false: 'The workstream is relevant, might be a referent such as "this" or "it", or relevance is uncertain.',
    },
  };
  return questions;
}

interface DecisionAnswer { noul?: number; choice?: string; confidence?: number }

export function topicShiftInstruction(score: unknown, message = ''): string {
  // A status check or a return to the brief is not a new topic just because the task changed.
  if (typeof score === 'number' && score < HIGH_CONFIDENCE_THRESHOLD && continuesConversation(message)) return '';
  return typeof score === 'number' && Number.isFinite(score) && score >= TOPIC_SHIFT_THRESHOLD && score <= 1
    ? 'Decision-1.1 identified a new topic. Earlier conversation is outside the active context for this turn. Answer the latest request on its own terms; do not inherit an earlier task, deliverable, source selection or framing. Retrieve earlier exchanges with the past-chat tools only when the user explicitly refers back to them. The saved conversation has not been deleted.'
    : '';
}

export function activeTopicHistory(history: ConversationMessage[], topicShift: string): ConversationMessage[] {
  return topicShift ? [] : history;
}

/**
 * Starts routing alongside context preparation. The result is recorded in the turn trace and decides
 * edit permission; a topic-change decision starts a fresh active context without deleting saved messages.
 */
export async function startDecisionRouting(input: RoutingInput): Promise<RoutingPrediction> {
  const endpoint = env.DECISION1_ENDPOINT;
  const apiKey = env.DECISION1_API_KEY;
  if (!endpoint || !apiKey) return UNDECIDED;
  const record = deferredTurnTraceRecorder();
  const startedAt = Date.now();
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'api-key': apiKey },
      body: JSON.stringify({ model: env.DECISION1_DEPLOYMENT, state: routingState(input), questions: routingQuestions() }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await response.json().catch(() => null) as { model?: string; answers?: Record<string, DecisionAnswer>; usage?: unknown; error?: { message?: string } } | null;
    if (!response.ok || !body?.answers) {
      await record?.('routing.decision', { version: ROUTING_VERSION, status: 'error', latencyMs: Date.now() - startedAt,
        reason: body?.error?.message ?? `HTTP ${response.status}` });
      console.error('[routing] Decision-1.1 routing failed:', body?.error?.message ?? `HTTP ${response.status}`);
      return UNDECIDED;
    }
    const families = Object.fromEntries(Object.keys(ROUTING_FAMILIES)
      .map(family => [family, Number(body.answers?.[`needs_${family}`]?.noul ?? 0)]));
    const longTask = Number(body.answers['long_task']?.noul ?? 0);
    if (longTask >= LONG_TASK_THRESHOLD) input.onLongTask?.();
    const mode = body.answers['turn_mode'];
    const editorial = body.answers['editorial_exchange']?.noul;
    const topicShift = body.answers['topic_shift']?.noul;
    const boundary = input.history.length ? topicShiftInstruction(topicShift, input.userMessage) : '';
    const pageScore = body.answers['page_unrelated']?.noul;
    const pageUnrelated = input.pageContext !== undefined && typeof pageScore === 'number'
      && Number.isFinite(pageScore) && pageScore >= HIGH_CONFIDENCE_THRESHOLD && pageScore <= 1;
    const workstreamScore = body.answers['workstream_unrelated']?.noul;
    const workstreamUnrelated = input.workstream !== undefined && typeof workstreamScore === 'number'
      && Number.isFinite(workstreamScore) && workstreamScore >= HIGH_CONFIDENCE_THRESHOLD && workstreamScore <= 1;
    const score = (key: string): number => {
      const value = body.answers?.[key]?.noul;
      return typeof value === 'number' && Number.isFinite(value) ? value : 0;
    };
    const authorisesEdit = score('authorises_edit');
    const replacesWholeNote = score('replaces_whole_note');
    await record?.('routing.decision', {
      version: ROUTING_VERSION, model: body.model ?? env.DECISION1_DEPLOYMENT, status: 'ok', latencyMs: Date.now() - startedAt, threshold: PREDICT_THRESHOLD,
      topicShiftThreshold: TOPIC_SHIFT_THRESHOLD, topicChanged: !!boundary,
      families, authorisesEdit, replacesWholeNote, topicShift, pageUnrelated, pageScore, workstreamUnrelated, workstreamScore,
      longTask, turnMode: mode?.choice ?? null, turnModeConfidence: mode?.confidence ?? null, usage: body.usage ?? null,
    });
    return { topicShift: boundary,
      confidentTopicShift: input.history.length > 0 && typeof topicShift === 'number' && Number.isFinite(topicShift)
        && topicShift >= HIGH_CONFIDENCE_THRESHOLD && topicShift <= 1,
      confidentTopicContinuity: input.history.length > 0 && typeof topicShift === 'number' && Number.isFinite(topicShift)
        && topicShift >= 0 && topicShift <= 1 && 1 - topicShift >= HIGH_CONFIDENCE_THRESHOLD,
      pageUnrelated, workstreamUnrelated, decided: true,
      authorisesEdit: authorisesEdit >= PREDICT_THRESHOLD,
      noteEdit: (families['note_edit'] ?? 0) >= PREDICT_THRESHOLD,
      replacesWholeNote: authorisesEdit >= PREDICT_THRESHOLD && replacesWholeNote >= PREDICT_THRESHOLD,
      ...(typeof editorial === 'number' && Number.isFinite(editorial) && { editorialExchange: editorial >= PREDICT_THRESHOLD }),
      ...(input.workstream ? { workstreamId: input.workstream.id, workstreamName: input.workstream.name } : {}) };
  } catch (error) {
    if (record) await record('routing.decision', { version: ROUTING_VERSION, status: 'error', latencyMs: Date.now() - startedAt,
      reason: error instanceof Error ? error.message : String(error) }).catch(() => undefined);
    console.error('[routing] Decision-1.1 routing failed:', error);
    return UNDECIDED;
  }
}

interface ReviewEvent { sequence: number; kind: string; payload: unknown }
export interface DecisionRoutingCheck {
  criterion: 'decision_routing'; verdict: 'pass' | 'uncertain'; reason: string; evidenceSequences: number[];
}

/** Compares the recorded Decision-1.1 routing with the tools the main model actually called. */
export function reviewDecisionRouting(events: ReviewEvent[]): DecisionRoutingCheck {
  const object = (value: unknown): Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
  const decision = events.find(event => event.kind === 'routing.decision' || event.kind === 'routing.shadow');
  if (!decision) return { criterion: 'decision_routing', verdict: 'uncertain', evidenceSequences: [],
    reason: 'No Decision-1.1 routing was recorded for this turn (not configured, timed out before capture, or an older trace).' };
  const prediction = object(decision.payload);
  if (prediction.status !== 'ok') return { criterion: 'decision_routing', verdict: 'uncertain', evidenceSequences: [decision.sequence],
    reason: `Decision-1.1 routing failed: ${String(prediction.reason ?? 'unknown error')}.` };
  const threshold = typeof prediction.threshold === 'number' ? prediction.threshold : PREDICT_THRESHOLD;
  const scores = object(prediction.families);
  const predicted = new Set(Object.entries(scores).filter(([, p]) => typeof p === 'number' && p >= threshold).map(([family]) => family));
  const writeTools = new Set<string>();
  const called = new Set<string>();
  const evidence = [decision.sequence];
  for (const event of events) {
    const payload = object(event.payload);
    if (event.kind === 'capability.catalog' && Array.isArray(payload.capabilities)) {
      for (const capability of payload.capabilities.map(object)) if (capability.write === true && typeof capability.name === 'string') writeTools.add(capability.name);
    }
    if (event.kind === 'tool.result' && typeof payload.name === 'string' && payload.name !== 'load_tools') {
      called.add(payload.name);
      evidence.push(event.sequence);
    }
  }
  // Traces recorded before a family existed carry no score for it, so it cannot count as a miss.
  const actual = new Set<string>([...called].map(toolFamily).filter((family): family is RoutingFamily => family !== undefined && family in scores));
  const missed = [...actual].filter(family => !predicted.has(family));
  const extra = [...predicted].filter(family => !actual.has(family));
  const predictedEdit = typeof prediction.authorisesEdit === 'number' && prediction.authorisesEdit >= threshold;
  const actualEdit = [...called].some(name => writeTools.has(name));
  const percent = (value: unknown): string => typeof value === 'number' ? `${Math.round(value * ROUTING_METRICS.percentScale)}%` : 'n/a';
  const summary = `Decision-1.1 predicted [${[...predicted].join(', ') || 'none'}], edit ${percent(prediction.authorisesEdit)}, mode ${String(prediction.turnMode ?? 'n/a')}; `
    + `the main model used [${[...actual].join(', ') || 'none'}]${actualEdit ? ' including a write' : ', no write'}.`;
  const agrees = missed.length === 0 && extra.length === 0 && predictedEdit === actualEdit;
  return {
    criterion: 'decision_routing', verdict: agrees ? 'pass' : 'uncertain', evidenceSequences: evidence,
    reason: agrees ? `Decision-1.1 routing agreed. ${summary}`
      : `Decision-1.1 routing disagreed${missed.length ? `; missed ${missed.join(', ')}` : ''}${extra.length ? `; extra ${extra.join(', ')}` : ''}`
        + `${predictedEdit !== actualEdit ? `; edit ${predictedEdit ? 'predicted but not made' : 'made but not predicted'}` : ''}. ${summary} `
        + 'A disagreement is a review signal: either router may be wrong.',
  };
}
