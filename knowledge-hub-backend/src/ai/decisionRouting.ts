import { env } from '../config/env.js';
import { getDb } from '../db/db.js';
import type { Pool } from 'pg';
import type { ChatPageContext, ConversationMessage } from '../types/aiContext.js';
import { deferredTurnTraceRecorder } from './turnTrace.js';
import { continuesConversation } from './dialoguePolicy.js';
import { ROUTING_PROMPTS, type RoutingPromptId } from './promptGuidance/routing.js';

const ROUTING_METRICS = { historyMessages: 4, percentScale: 100 };

/**
 * Microsoft Decision-1.1 predicts edit intent, long work and topic changes.
 * Capability family scores choose which families' entry readers and usage rules load,
 * highest score first within the tools budget (loadEntryReadersWithin).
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
  knowledge: 'routing-family-knowledge',
  library: 'routing-family-library',
  past_chats: 'routing-family-past-chats',
  diagrams: 'routing-family-diagrams',
  tasks: 'routing-family-tasks',
  calendar: 'routing-family-calendar',
  discover: 'routing-family-discover',
  web: 'routing-family-web',
  note_edit: 'routing-family-note-edit',
  design: 'routing-family-design',
  podcast: 'routing-family-podcast',
  publishing: 'routing-family-publishing',
  memory: 'routing-family-memory',
  handoff: 'routing-family-handoff',
  decisions: 'routing-family-decisions',
} as const satisfies Record<string, RoutingPromptId>;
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
  db?: Pool;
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
  /** True only when Decision-1.1 returned all valid edit-intent scores. */
  decided: boolean;
  /** The latest message, read with the conversation, explicitly asks for or approves a change to saved content. */
  authorisesEdit: boolean;
  /** The turn needs to change the open note or canvas, or create a note draft. */
  noteEdit: boolean;
  /** The authorised change replaces the whole text of the open item rather than part of it. */
  replacesWholeNote: boolean;
  /** Capability families predicted for this turn; absent when any family score was missing or invalid. */
  families?: RoutingFamily[];
  /** Every family's score, present with families; the tools budget leaves out the lowest-scored routed family first. */
  familyScores?: Record<RoutingFamily, number> | undefined;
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

type RoutingGuidance = Record<RoutingPromptId, string>;

async function loadRoutingGuidance(db: Pool): Promise<RoutingGuidance | undefined> {
  const ids = ROUTING_PROMPTS.map(item => item.id);
  const { rows } = await db.query<{ scope_value: RoutingPromptId; content: string }>(
    `SELECT scope_value, content FROM athena_memories
     WHERE kind='instruction' AND status='active' AND scope_type='feature' AND scope_value=ANY($1::text[])
     ORDER BY created_at, id`, [ids]);
  const guidance = new Map<RoutingPromptId, string>();
  for (const row of rows) guidance.set(row.scope_value, [guidance.get(row.scope_value), row.content].filter(Boolean).join('\n'));
  if (ids.some(id => !guidance.get(id)?.trim())) return undefined;
  return Object.fromEntries(ids.map(id => [id, guidance.get(id)!.trim()])) as RoutingGuidance;
}

function routingQuestions(guidance: RoutingGuidance): Record<string, unknown> {
  const questions: Record<string, unknown> = {};
  for (const [family, id] of Object.entries(ROUTING_FAMILIES)) {
    questions[`needs_${family}`] = {
      type: 'noul',
      instructions: guidance[id],
    };
  }
  questions['authorises_edit'] = {
    type: 'noul',
    instructions: guidance['routing-authorises-edit'],
    criteria: { true: guidance['routing-authorises-edit-true'], false: guidance['routing-authorises-edit-false'] },
  };
  questions['replaces_whole_note'] = {
    type: 'noul',
    instructions: guidance['routing-replaces-whole-note'],
    criteria: { true: guidance['routing-replaces-whole-note-true'], false: guidance['routing-replaces-whole-note-false'] },
  };
  questions['long_task'] = {
    type: 'noul',
    instructions: guidance['routing-long-task'],
    criteria: {
      true: guidance['routing-long-task-true'],
      false: guidance['routing-long-task-false'],
    },
  };
  questions['turn_mode'] = {
    type: 'choice',
    instructions: guidance['routing-turn-mode'],
    criteria: {
      answer: guidance['routing-mode-answer'],
      explore: guidance['routing-mode-explore'],
      deliver: guidance['routing-mode-deliver'],
      correction: guidance['routing-mode-correction'],
      follow_up: guidance['routing-mode-follow-up'],
    },
  };
  questions['topic_shift'] = {
    type: 'noul',
    instructions: guidance['routing-topic-shift'],
    criteria: {
      true: guidance['routing-topic-shift-true'],
      false: guidance['routing-topic-shift-false'],
    },
  };
  questions['editorial_exchange'] = {
    type: 'noul',
    instructions: guidance['routing-editorial-exchange'],
  };
  questions['page_unrelated'] = {
    type: 'noul',
    instructions: guidance['routing-page-unrelated'],
    criteria: {
      true: guidance['routing-page-unrelated-true'],
      false: guidance['routing-page-unrelated-false'],
    },
  };
  questions['workstream_unrelated'] = {
    type: 'noul',
    instructions: guidance['routing-workstream-unrelated'],
    criteria: {
      true: guidance['routing-workstream-unrelated-true'],
      false: guidance['routing-workstream-unrelated-false'],
    },
  };
  return questions;
}

interface DecisionAnswer { noul?: number; choice?: string; confidence?: number }

export function topicShiftInstruction(score: unknown, message: string, instruction: string): string {
  // A status check or a return to the brief is not a new topic just because the task changed.
  if (typeof score === 'number' && score < HIGH_CONFIDENCE_THRESHOLD && continuesConversation(message)) return '';
  return typeof score === 'number' && Number.isFinite(score) && score >= TOPIC_SHIFT_THRESHOLD && score <= 1
    ? instruction
    : '';
}

export function activeTopicHistory(history: ConversationMessage[], topicShift: string): ConversationMessage[] {
  return topicShift ? [] : history;
}

/**
 * Starts routing alongside context preparation. The result is recorded in the turn trace;
 * a topic-change decision starts a fresh active context without deleting saved messages.
 */
export async function startDecisionRouting(input: RoutingInput): Promise<RoutingPrediction> {
  const endpoint = env.DECISION1_ENDPOINT;
  const apiKey = env.DECISION1_API_KEY;
  if (!endpoint || !apiKey) return UNDECIDED;
  const record = deferredTurnTraceRecorder();
  const startedAt = Date.now();
  try {
    const guidance = await loadRoutingGuidance(input.db ?? getDb());
    if (!guidance) {
      console.warn('[routing] Decision-1.1 guidance is incomplete; routing is undecided.');
      await record?.('routing.decision', { version: ROUTING_VERSION, status: 'error', latencyMs: Date.now() - startedAt,
        reason: 'Routing guidance is incomplete.' });
      return UNDECIDED;
    }
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'api-key': apiKey },
      body: JSON.stringify({ model: env.DECISION1_DEPLOYMENT, state: routingState(input), questions: routingQuestions(guidance) }),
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
    const boundary = input.history.length ? topicShiftInstruction(topicShift, input.userMessage, guidance['routing-topic-shift-context']) : '';
    const pageScore = body.answers['page_unrelated']?.noul;
    const pageUnrelated = input.pageContext !== undefined && typeof pageScore === 'number'
      && Number.isFinite(pageScore) && pageScore >= HIGH_CONFIDENCE_THRESHOLD && pageScore <= 1;
    const workstreamScore = body.answers['workstream_unrelated']?.noul;
    const workstreamUnrelated = input.workstream !== undefined && typeof workstreamScore === 'number'
      && Number.isFinite(workstreamScore) && workstreamScore >= HIGH_CONFIDENCE_THRESHOLD && workstreamScore <= 1;
    const score = (key: string): number | undefined => {
      const value = body.answers?.[key]?.noul;
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : undefined;
    };
    const authorisesEdit = score('authorises_edit');
    const replacesWholeNote = score('replaces_whole_note');
    const noteEdit = score('needs_note_edit');
    const familyScores = (Object.keys(ROUTING_FAMILIES) as RoutingFamily[]).map(family => [family, score(`needs_${family}`)] as const);
    const predictedFamilies = familyScores.every(([, value]) => value !== undefined)
      ? familyScores.filter(([, value]) => value! >= PREDICT_THRESHOLD).map(([family]) => family) : undefined;
    const decided = authorisesEdit !== undefined && replacesWholeNote !== undefined && noteEdit !== undefined;
    if (!decided) console.warn('[routing] Decision-1.1 returned incomplete or invalid edit scores; edit routing is undecided.');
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
      pageUnrelated, workstreamUnrelated, decided,
      authorisesEdit: decided && authorisesEdit >= PREDICT_THRESHOLD,
      noteEdit: decided && noteEdit >= PREDICT_THRESHOLD,
      replacesWholeNote: decided && authorisesEdit >= PREDICT_THRESHOLD && replacesWholeNote >= PREDICT_THRESHOLD,
      ...(typeof editorial === 'number' && Number.isFinite(editorial) && { editorialExchange: editorial >= PREDICT_THRESHOLD }),
      ...(predictedFamilies && { families: predictedFamilies,
        familyScores: Object.fromEntries(familyScores) as Record<RoutingFamily, number> }),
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
