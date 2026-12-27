/**
 * Typed API client for the Knowledge Hub backend.
 * Base URL and token come from Vite env vars (VITE_* prefix).
 */

import axios, { type AxiosInstance } from 'axios';
import { isChatTurnEvent } from './athenaReplies';
import { requestTaskStatusChange, type TaskStatusMove } from './taskStatusChanges';
import type { Relationship, RelationshipScope } from '../types/entityRelationships';
import type { Design, DesignAsset, DesignDetail, DesignArtifact, DesignFeedback, DesignCollaboration, DesignProposal, DesignPackage, DesignPublication } from '../types/designs';
import type {
  ApiResponse,
  PaginatedList,
  ContentItemSummary,
  ChatRequest,
  ChatResponse,
  ChatTurnEvent,
  SessionTurnState,
  ChatOutputSummary,
  ChatOutput,
  ChatDecision,
  DecisionTracking,
  ChatScreen,
  ModelChoiceApi,
  ChatAlternate,
  UsedSourceApi,
  ChatMessage,
  ChatSessionSummary,
  AthenaPersona,
  ExportToThinkResponse,
  CreateTaskInput,
  PlanTask,
  CreateNoteInput,
  Note,
  NoteSummary,
  WriteActionProposal,
  AthenaMemory,
  MemoryScopeType,
} from '../types';
import { getApiToken } from './auth';
import type { AgentHandOffResult, AgentJob, ScriptVisualQueueResult, AssignmentNotice, AssignmentSummary } from '../types/agentJobs';
import type { NoteEditDeliveryResult, NoteInsightsView } from '../types/ai';
import type { TaskAssistanceDetail, TaskAssistanceProposal, TaskAssistanceStarted } from '../types/taskAssistance';
import { requireApiData } from './apiError';
import type { DecisionLinkCandidate, DecisionLinkInput, DecisionSemantics } from '../types/semanticDecision';
import { normaliseTask } from '../types/task';
import type { TaskPriority, AtRiskTask, DayCheckin, CheckinAction } from '../types/task';
import type { DiagramAsset, DiagramDocument, DiagramDrilldownLink, DiagramSnapshot } from '../features/diagram/diagramTypes';
import type { GitHubPublication, GitHubPushPayload } from '../notes/types';
import type {
  CreateUseCaseInput, DraftSpecResult, HandoffInput, HandoffResult, UseCase, UseCaseDetail, UseCasePatch, UseCaseSourceRef,
} from '../types/useCases';
import type { PodcastPrepSettings, PodcastPrepStatus } from '../types/podcastPrep';
import type { DiscoverPicksResponse } from '../types/discoverPicks';
import type { GoalsOverview, GoalMove, DateProposal, ProgressEntry, ProactiveAction, ProactiveOverview, DealDeskRow, DecisionAction, DecideItem, DecideAction } from '../types/goals';
import { requestCompletionNotifications } from '../chat/completionNotification';
import type { PodcastEpisode, ScriptCard } from '../types/podcastEpisodes';
import type { DraftSummary, TaskReviewSummary, WorkContent, WorkContentPatch } from '../types/workContent';
import type { LearningOverview, LearningQuestionView, LearningSession, LearningMessage, LearningTopicHistory } from '../types/learning';
import type { DiscoverFormat, DiscoverParking, ParkingSelection } from '../types/discover';
import type { WatchlistInput, Watchlist, WatchRun, WatchBaselineVersion, InterestWeight, WatchCompanyKnowledge } from '../types/watchlists';

export interface EveningReflectionStatus {
  date: string;
  dailyInsightsImported: boolean;
  meetingInProgress: boolean | null;
  diaryMeetings: Array<{ title: string; start: string; end: string }> | null;
  importedAt: string | null;
  plan: {
    tasks: Array<{ title: string; status: string; dueDate: string | null }>;
    meetings: Array<{ title: string; start: string; end: string }>;
    learning: string | null;
  } | null;
  previousReflection: { date: string; noteId: string; summary: string; truncated: boolean } | null;
  reflectionNoteId: string | null;
  /** The previous working day when it has Daily Insights but no saved reflection. Today's status only. */
  missedReflectionDate: string | null;
  /** Set while away mode is on; `until` is the return date. */
  away: { until: string } | null;
}
import type { BacklinkPage, EntityLinkTarget, EntityLinkType, NoteNameDecision, NoteNames } from '../notes/entityLinks';
import type { AgendaItem, Person, PersonInput } from '../types/people';
import type { Company, CompanyInput, CompanyPerson, PersonRelationships } from '../types/companies';

export { DISCOVER_FORMATS, type DiscoverFormat } from '../types/discover';

export interface SharedMemoryDraft {
  content: string;
  scopeType: MemoryScopeType;
  scopeValue: string;
  revision: number;
  sequence: number;
}

export interface MuralStatus {
  clientId: string; configured: boolean; connected: boolean; boardUrl: string; redirectUrl: string;
}
export interface MuralBoardOption {
  id: string; title: string; url: string; workspace: string; archived: boolean;
}
export interface MuralRoomOption { id: number; name: string; workspace: string }
export interface MuralList<T> { items: T[]; warnings: string[] }

export type ProjectRegisterKind = 'question' | 'risk' | 'issue';
export interface ProjectRegisterItem {
  id: string; projectId: string; kind: ProjectRegisterKind; title: string; detail: string;
  status: 'open' | 'resolved'; resolution: string; owner: string; dueDate: string | null; taskId: string | null;
  sourceType: 'manual' | 'chat_decision'; sourceId: string | null; createdAt: string; updatedAt: string; resolvedAt: string | null;
}

export interface ProjectRegisterPage { items: ProjectRegisterItem[]; total: number; limit: number; offset: number }

export type PacketSourceType = 'note' | 'output' | 'decision';
export interface PacketCandidate { sourceType: PacketSourceType; sourceId: string; label: string; identity: string; updatedAt: string | null }
export interface ReviewPacketItem {
  position: number; sourceType: PacketSourceType; sourceId: string; label: string; capturedIdentity: string;
  capturedContent: string; checked: boolean; state: 'current' | 'changed' | 'missing'; currentIdentity: string | null; href: string;
}
export interface ReviewPacketSummary { id: string; title: string; status: 'draft' | 'approved'; approvedAt: string | null; createdAt: string; itemCount: number }
export interface ReviewPacket {
  id: string; projectId: string; title: string; status: 'draft' | 'approved'; approvedAt: string | null; createdAt: string;
  items: ReviewPacketItem[]; staleCount: number;
}
export interface ProjectRegisterInput {
  kind?: ProjectRegisterKind; title?: string; detail?: string; status?: 'open' | 'resolved'; resolution?: string;
  owner?: string; dueDate?: string | null; taskId?: string | null;
}
export type CockpitSection<T> = { available: true; data: T; truncated: boolean; total: number } | { available: false; error: string };
export interface CockpitLink { label: string; href: string; at: string | null; meta?: string; sourceId?: string }
export interface ProjectCockpit {
  projectId: string; generatedAt: string;
  outcome: CockpitSection<{ goal: string; expectedOutputs: string[]; lifecycleState: string; targetEndDate: string | null }>;
  commitments: CockpitSection<CockpitLink[]>;
  blockers: CockpitSection<CockpitLink[]>;
  register: CockpitSection<{ open: number; resolved: number; openByKind: Record<ProjectRegisterKind, number> }>;
  decisions: CockpitSection<CockpitLink[]>;
  notes: CockpitSection<CockpitLink[]>;
  outputs: CockpitSection<CockpitLink[]>;
}

// Use relative base URL so all requests go through the Vite dev proxy.
const BASE_URL = import.meta.env['VITE_API_URL'] as string | undefined ?? '';
/** Backend origin ('' in dev, where Vite proxies /api and /auth). */
export const API_BASE_URL = BASE_URL;
const TOKEN = import.meta.env['VITE_API_TOKEN'] as string | undefined ?? '';

const TIMEOUT_MS = 8_000;
const AGENT_STREAM_SILENCE_MS = 45_000;
const AGENT_STREAM_CHECK_MS = 5_000;
// Blob upload + OCR polling on the backend can take up to ~40s; give image
// uploads a much longer client-side timeout than regular API calls.
const IMAGE_UPLOAD_TIMEOUT_MS = 60_000;
// AI chat turns can chain several tool calls (KG search, Library search, task
// writes) plus an LLM generation pass — this routinely exceeds the default
// 8s timeout, which was silently killing the request with no visible error.
// Kept just above the backend's own AI_CONVERSATION_TURN_BUDGET_MS (110s,
// see constants.ts) so a reasoning-model (gpt-5.4) turn that legitimately
// needs the full backend budget still gets a chance to finish before the
// client gives up on it.
const CHAT_TIMEOUT_MS = 120_000;
const DAILY_INSIGHTS_TIMEOUT_MS = 240_000;

function makeClient(baseURL: string, token: string): AxiosInstance {
  const client = axios.create({
    baseURL,
    timeout: TIMEOUT_MS,
    headers: {
      'Content-Type': 'application/json',
      ...(token !== '' && { Authorization: `Bearer ${token}` }),
    },
  });
  // Microsoft sign-in token (production) takes precedence over the static one.
  client.interceptors.request.use(async (config) => {
    const signedIn = await getApiToken();
    if (signedIn !== '') config.headers.set('Authorization', `Bearer ${signedIn}`);
    return config;
  });
  client.interceptors.response.use(response => {
    const method = response.config.method?.toLowerCase();
    const path = response.config.url ?? '';
    if (method && ['post', 'put', 'patch', 'delete'].includes(method)
      && response.data?.success === true
      && /^\/api\/(?:notes|tasks|canvases|designs|use-cases|taxonomy|people|companies|projects|sparks|documents|discover|ai|build|semantic)(?:\/|$)/.test(path)
      && !/\/(?:link-suggestions|link-preview|search|preview)(?:\/|$)/.test(path)
      && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('athena-graph-changed'));
    }
    return response;
  });
  return client;
}

/** Voice Live relay: the WebSocket URL and the token sent as its first message. */
export async function voiceLiveConnection(mode: 'conversation' | 'dictation' | 'speak'): Promise<{ url: string; token: string }> {
  const origin = BASE_URL !== '' ? BASE_URL : window.location.origin;
  const url = new URL(`/api/voice/live?mode=${mode}`, origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  const signedIn = await getApiToken();
  return { url: url.toString(), token: signedIn !== '' ? signedIn : TOKEN };
}

export class ChatStreamAccessError extends Error {
  constructor(status: number) {
    super(status === 401 ? 'Sign in again and reopen this chat to check the result.' : 'I couldn’t access this chat. Check that you’re signed in with the right account.');
  }
}

/**
 * Reads a chat turn's live events (server-sent events over fetch, so the
 * sign-in header can be sent). Resolves when the stream ends; the caller
 * decides whether to reconnect.
 */
export async function readChatTurnEvents(
  turnId: string,
  onEvent: (e: ChatTurnEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const signedIn = await getApiToken();
  const auth = signedIn !== '' ? signedIn : TOKEN;
  signal.throwIfAborted();
  const stream = new AbortController();
  const stop = (): void => stream.abort();
  signal.addEventListener('abort', stop, { once: true });
  // Like specialist jobs, turns have a heartbeat even when the model is silent.
  let heard = Date.now();
  const watchdog = window.setInterval(() => { if (Date.now() - heard > AGENT_STREAM_SILENCE_MS) stop(); }, AGENT_STREAM_CHECK_MS);
  try {
    const response = await fetch(`${BASE_URL}/api/ai/chat/turns/${turnId}/events`, {
      headers: auth !== '' ? { Authorization: `Bearer ${auth}` } : {},
      signal: stream.signal,
    });
    if (response.status === 401 || response.status === 403) throw new ChatStreamAccessError(response.status);
    if (!response.ok || response.body === null) throw new Error(`Turn events failed: ${response.status.toString()}`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      heard = Date.now();
      buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n');
      let sep: number;
      while ((sep = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
        if (!data) continue;
        const event: unknown = JSON.parse(data);
        if (!isChatTurnEvent(event)) throw new Error('Invalid chat stream event');
        onEvent(event);
        if (event.type === 'done' || event.type === 'error' || event.type === 'gone') return;
      }
    }
  } finally {
    window.clearInterval(watchdog);
    signal.removeEventListener('abort', stop);
    stop();
  }
}

export interface NoteVersionSummary {
  id: string; revision: number; writing_updated_at: string; created_at: string;
  reason: 'automatic' | 'before_athena' | 'before_athena_task' | 'before_restore' | 'before_github'; restored_from: string | null;
  /** What a background Athena task changed straight after this version. */
  audit?: {
    request: string; at: string;
    edits: Array<{ summary: string; outcome: 'applied' | 'skipped'; reason?: string }>;
  } | null;
}
export interface NoteVersion extends NoteVersionSummary {
  writing: { title: string; contentType: string; contentJson: string };
}

export interface TimelineQuery {
  order?: 'asc' | 'desc';
  rangeStart?: string;
  rangeEnd?: string;
  since?: string; // Recent activity by source update time, excluding future events
  page?: number;
  pageSize?: number;
  source?: string;
  projectContext?: string;
  before?: string; // ISO date cursor for day-boundary pagination
}

export interface SearchQuery {
  q: string;
  page?: number;
  pageSize?: number;
}

export type HealthSection<T> = { available: true; data: T } | { available: false; message: string };
export interface HealthUsageTotals {
  calls: number; failures: number; measuredCalls: number; unmeasuredCalls: number;
  partialCalls?: number;
  promptTokens: number; cachedPromptTokens: number; completionTokens: number; reasoningCompletionTokens: number;
  totalTokens: number; avgLatencyMs: number | null;
}
export interface HealthWorkflowData {
  outcomes?: { ready: number; notRecorded: number; retryAttempts: number; withoutJobIdentity: number };
  attributedCalls: number; unattributedCalls: number; rowsTruncated: boolean;
  totals: { runs: number; completed: number; failed: number; unfinished: number; reviewBlocked: number; delivered: number };
  failureDiagnostics?: Array<{ source: string; feature: string; status: string; stage: string | null; code: string; occurrences: number }>;
  failureDiagnosticsTruncated?: boolean;
  runs: Array<{ id: string; feature: string; purpose: string; attempt: number; status: string; outcome: string | null;
    startedAt: string; finishedAt: string | null; durationMs: number | null; calls: number; tokens: number | null; unmeasuredCalls: number }>;
  stages: Array<{ runId: string; stage: string; calls: number; tokens: number | null; failures: number; partialCalls?: number; durationMs: number }>;
}
export interface HealthTurnMeasurements {
  firstRecordedAt: string | null; retentionDays: number;
  accepted: number; finished: number; captureComplete: number; missingTraces: number; incompleteCaptures: number;
  unfinished: number; signalsMeasured: number; uiObserved: number; contextObserved: number; pageContentSupplied: number;
  sourceReadTurns: number; partialReadTurns: number; unavailableReadTurns: number; noObservedSourceTurns: number;
  repliesSaved: number; failed: number; interrupted: number; completedAfterErrors: number;
  transportRetries: number; modelErrors: number; toolErrors: number; correctness: 'unreviewed';
  actionReliability?: { measuredTurns: number; capabilityLoads: number; capabilityDenials: number; blockedCapabilities: number;
    receipts: number; warnings: number; contradictions: number; unconfirmedClaims: number };
  context?: HealthContextSizes;
  evaluated: { deterministic: number; deterministicFailed: number; model: number; human: { up: number; down: number }; unreviewed: number };
  daily: Array<{ day: string; accepted: number; complete: number; failed: number }>; note: string;
}
export type HealthContextLayer = 'core' | 'situational' | 'tools' | 'memory' | 'working' | 'history' | 'page';
export interface HealthContextSizes {
  measuredTurns: number; overBudgetTurns: number; incompleteTurns: number;
  whole: { medianTokens: number | null; p95Tokens: number | null };
  layers: Array<{ layer: HealthContextLayer; budget: number; medianTokens: number | null; p95Tokens: number | null; overBudgetTurns: number }>;
  documentReviewPageBudget: number;
  provider: { reportedTurns: number; medianEstimateTokens: number | null; medianPromptTokens: number | null; medianCachedTokens: number | null };
}
export interface HealthContextManifest {
  version: number; complete: boolean; enforced: boolean; documentReview: boolean;
  budgets: Partial<Record<HealthContextLayer, number>>;
  layers: Partial<Record<HealthContextLayer, { tokens: number; budget: number; over: boolean }>>;
  overBudget: HealthContextLayer[]; messageTokens: number; totalTokens: number;
  items: Array<{ layer: HealthContextLayer | 'message'; source: string; placement: string; round: number; detail?: string;
    count: number; chars: number; images: number; tokens: number }>;
  rounds: Array<{ round: number; messages: number; added: number; tools: number; schemaTokens: number; estimatedTokens: number;
    provider: { promptTokens: number; cachedTokens: number; completionTokens: number; reasoningTokens: number } | null }>;
}
export interface HealthGuidanceSectionChoice { entry: string; when: string; kept: boolean; preview: string }
export interface HealthStandingChoice {
  id: string; kind: string; section: 'rules' | 'memory' | 'preferences' | 'examples'; scope: string;
  kept: boolean; reason: string; preview: string; tokens: number;
}
/** Selection events of a turn; older turns lack the per-item lists. */
export type HealthSelectionEvent =
  | { sequence: number; kind: 'context.selection'; payload: { enabled: boolean; pageUnrelated?: boolean; pageWouldExclude?: boolean; pageExcluded?: boolean;
      workstreamUnrelated?: boolean; workstreamWouldExclude?: boolean; workstreamExcluded?: boolean;
      guidanceSections?: { kept: number; dropped: number; sections?: HealthGuidanceSectionChoice[] } } }
  | { sequence: number; kind: 'context.memory'; payload: { kept: number; withheld: number; budget: number; items?: HealthStandingChoice[] } }
  | { sequence: number; kind: 'context.tools'; payload: { budget: number; before: number; tokens: number; dropped: string[]; families: string[] | null } };
export interface HealthTraceContext {
  manifests: Array<{ sequence: number; manifest: HealthContextManifest }>;
  check: { criterion: string; verdict: 'pass' | 'fail' | 'uncertain'; reason: string; evidenceSequences: number[] };
  selection?: HealthSelectionEvent[];
}
export interface HealthTrace {
  id: string; session_id: string; environment: string; started_at: string; finished_at: string | null;
  status: string; capture_complete: boolean;
}
export interface HealthBlockedAction { trace_id: string; session_id: string; created_at: string; tool: string; reason: string }
export interface HealthSpan {
  id: string; parent_id: string | null; name: string; kind: string; started_at: string;
  finished_at: string | null; status: string; duration_ms: number | null; attributes: unknown;
}
export interface HealthEvaluation {
  id: string; method: 'deterministic' | 'model'; version: string; model: string | null; environment: string;
  status: string; created_at: string;
  report: { checks: Array<{ criterion: string; verdict: 'pass' | 'fail' | 'uncertain'; reason: string; evidenceSequences: number[] }>; note: string } | null;
}
export interface KnowledgeHealth {
  generatedAt: string;
  filters: { from: string; to: string; environment: 'prod' | 'dev'; feature: string | null; persona: string | null; deployment: string | null };
  windowStart: string;
  windowEnd: string;
  usage: HealthSection<{
    totals: HealthUsageTotals;
    rows: Array<HealthUsageTotals & { feature: string; persona: string | null; deployment: string }>;
    rowsTruncated: boolean;
    facets: { features: string[]; personas: string[]; deployments: string[] };
    firstRecordedAt: string | null;
  }>;
  syncRuns: HealthSection<{
    runs: Array<{ id: string; status: string; startedAt: string; finishedAt: string | null; environment?: string | null; sources: Array<{ source: string; indexed: number; errors: number;
      failures?: Array<{ target: string; code: string; action: string }> }> }>;
    jobs: Array<{ job: string; period: string; status: string; startedAt: string; finishedAt: string | null; environment?: string | null }>;
  }>;
  workflows?: HealthSection<HealthWorkflowData>;
  artifactOutcomes?: HealthSection<{
    generatedVersions: number; generatedTargets: number; editedVersions: number;
    decisions: Array<{ kind: string; targetType: string; events: number; targets: number; linkedEvents: number }>;
    rowsTruncated: boolean; note: string;
  }>;
  measurements?: HealthSection<HealthTurnMeasurements>;
  reliability?: HealthSection<{
    daily: Array<{ day: string; calls: number; failures: number; partialCalls?: number }>;
    features: Array<{ feature: string; calls: number; failures: number; partialCalls?: number }>;
  }>;
  index: HealthSection<{
    sources: Array<{ source: string; items: number; lastIndexedAt: string | null }>;
    scoring: { discoveredArticles: number; unscored: number };
  }>;
  /** Optional so an older server that lacks per-family coverage still renders. */
  families?: HealthSection<HealthFamilies>;
  retrievalQuality?: HealthSection<HealthRetrievalQuality>;
  /** Optional so an older server without engagement snapshots still renders. */
  engagement?: HealthSection<HealthEngagement>;
}
export interface HealthEngagementPost {
  deliveryId: string; url: string | null; publishedAt: string; source: string;
  metrics: { likes: number | null; reposts: number | null; replies: number | null; quotes: number | null } | null;
  unavailable: boolean; capturedAt: string | null; capturedEnvironment: string | null;
}
export interface HealthEngagement { posts: HealthEngagementPost[]; postsTruncated: boolean; note: string }
export interface HealthRetrievalQuality {
  auditedTurns: number; scopeMeasuredTurns: number; legacyUnattributedTurns: number;
  scopedTurns: number; blockedScopeTurns: number; temporalTurns: number; defaultWindowTurns: number;
  inheritedScopeTurns: number; deferredRecoveryTurns: number; foundNotRead: number; quoteWarningTurns: number; toolErrorTurns: number;
  documentReviews: number; documentReadChars: number; documentCheckpoints: number;
  budgetHitTurns: number; noRetrievalTurns: number;
  categories: Array<{ category: string; turns: number }>;
  legacyCategories: Array<{ category: string; turns: number }>;
  note: string;
}
export type HealthFamilyState = 'up-to-date' | 'partial' | 'unsupported-extraction' | 'not-configured' | 'temporarily-unavailable' | 'excluded';
export type HealthSemanticState = 'not-configured' | 'coverage-not-measured' | 'pending-work' | 'temporarily-unavailable' | 'up-to-date';
export interface HealthFamily {
  kind: string;
  availability: 'supported' | 'partial' | 'unavailable' | 'excluded';
  state: HealthFamilyState;
  capabilities: string[];
  entryPoint: string;
  reason: string;
  sources: string[];
  /** A null count is not measured, never zero. */
  counts: { eligible: number | null; indexed: number | null; pending: number | null; failed: number | null };
  extraction: { fullText: number; metadataOnly: number; atIngestionCap: number } | null;
  lastIndexedAt: string | null;
  lastSuccessfulSyncAt: string | null;
  errorCategories: Array<'sync-errors' | 'sync-run-failed'>;
}
export interface HealthFamilies {
  families: HealthFamily[];
  semantic: {
    state: HealthSemanticState; providerConfigured: boolean; message: string;
    work: { measured: boolean; pending: number | null; failed: number | null; done: number | null; oldestPendingAt?: string | null; oldestFailedAt?: string | null };
  };
  orchestrationEnabled: boolean;
  decisionTablesMeasured: boolean;
  lastSuccessfulSyncAt: string | null;
}
export interface KnowledgeHealthParams { from?: string; to?: string; environment?: 'prod' | 'dev'; feature?: string; persona?: string; deployment?: string }

export interface SourceStatus {
  source: string;
  lastSyncAt: string | null;
  itemCount: number;
  lastError: string | null;
  syncCadenceMinutes: number | null;
  status: 'ok' | 'error' | 'never-synced';
}

export interface ConnectionCredential {
  id: string;
  name: string;
  detail: string;
  helpUrl?: string;
  configured: boolean;
  /** Set when no dedicated key is saved and the named shared key is used instead. */
  usingFallback: string | null;
  updatedAt: string | null;
}

export type { IntegrationStatus } from '../../../knowledge-hub-backend/src/types/integrations';
export type { ActivityEntry, ApplicationActivity } from '../../../knowledge-hub-backend/src/types/activity';

export interface EmailAccountConnection {
  id: string;
  email: string;
  provider: 'Microsoft 365' | 'Outlook.com' | 'Gmail';
  status: 'configured' | 'not-connected';
  detail: string;
}

export type DocType = 'blog-draft' | 'spec' | 'newsletter' | 'readme' | 'doc';

export interface DocEntry {
  id: string;
  /** Database id — the document's knowledge-graph node id; absent for live GitHub listings. */
  contentItemId?: string;
  title: string;
  type: DocType;
  repo: string;
  path: string;
  sourceLabel: string;
  projectId: string;
  htmlUrl: string;
  size: number;
  tags: string[];
  taxonomyTagIds?: string[];
  /** Files indexed by Athena Desktop: where the file lives on the PC. */
  localPath?: string;
  deviceName?: string;
}

/** A Library document attached to a Think note. */
export interface NoteAttachment {
  contentItemId: string;
  title: string;
  filename: string | null;
  source: string;
  sizeBytes: number | null;
  chars: number;
  /** Whether the stored text is the whole document ('partial' = older upload cut at 50,000 characters). */
  textState: 'complete' | 'partial' | 'none';
  /** Original file (fresh signed link for uploads); null when no original is stored. */
  openUrl: string | null;
  attachedAt: string;
}

/** One file Athena Desktop has indexed from a PC. */
export interface LocalIndexEntry {
  localKey: string;
  localPath: string;
  localHash: string;
  contentItemId: string;
  blobPath: string | null;
}

export interface AllianceStatus {
  configured: boolean;
  connected: boolean;
  account: string | null;
  connectedAt: string | null;
  lastError: string | null;
  root: string;
  syncRunning: boolean;
  /** Sign-in allows saving files (needed for chat uploads to OneDrive). */
  fileWrite: boolean;
  sync: { lastSyncAt: string | null; fileCount: number; documentCount: number; lastError: string | null };
}

export interface DocumentContent {
  path: string;
  content: string;
  sha: string;
  /** True when GitHub was unreachable and this is the indexed (plain-text) copy. */
  fromIndex?: boolean;
}

export type DiscoverWorkflowState = 'to-review' | 'saved' | 'blog' | 'archived' | 'published' | 'shelved';
export type DiscoverFeedbackVote = 'up' | 'down' | null;

/** Workflow states for CFP items (separate from article workflow) */
export type CfpWorkflowState = 'to_review' | 'saved' | 'submitted' | 'archived';

export interface SyncRun {
  id: string;
  status: 'running' | 'succeeded' | 'partial' | 'failed' | 'interrupted';
  startedAt: string;
  finishedAt: string | null;
  results: { source: string; indexed: number; errors: number; durationMs: number }[];
}

export interface CfpItem {
  id: string;
  source: 'callingallpapers' | 'adatosystems';
  conferenceName: string;
  description: string | null;
  tags: string[];
  eventUri: string | null;
  cfpUri: string;
  cfpDeadline: string;
  eventStart: string | null;
  eventEnd: string | null;
  location: string | null;
  isVirtual: boolean;
  relevanceScore: number | null;
  relevanceReason: string | null;
  workflowState: CfpWorkflowState;
  discoveredAt: string;
}

export type ProjectColour =
  | 'blue' | 'cyan' | 'teal' | 'green' | 'lime' | 'yellow' | 'orange'
  | 'red' | 'magenta' | 'purple' | 'indigo' | 'warm-gray' | 'gray';
export type ProjectCategory = 'work' | 'personal' | 'side-hustle';
export type ProjectPriority = 'low' | 'medium' | 'high';
export type ProjectType = 'project' | 'opportunity' | 'offering' | 'bau' | 'aspiration' | 'exploration' | 'side-project';
export type ProjectLifecycleState = 'active' | 'paused' | 'completed' | 'archived';
export type ProjectImportance = 'critical' | 'high' | 'normal' | 'low';

export interface ProjectLink { label: string; url: string; }
export type OfferingRelation = 'sells' | 'related';
export interface ProjectCompanyRef { id: string; name: string }
export interface ProjectOfferingLink { offeringId: string; offeringName: string; relation: OfferingRelation }
export interface ProjectLinkedWork { id: string; name: string; projectType: ProjectType; relation: OfferingRelation }
/** Relation changes sent with a project create/update; omitted fields stay unchanged. */
export type ProjectWriteFields = Omit<Project, 'id' | 'createdAt' | 'updatedAt' | 'client' | 'partners' | 'offeringLink' | 'linkedProjects'>;

export interface ProjectRelationsInput {
  clientCompanyId?: string | null;
  partnerCompanyIds?: string[];
  offeringLink?: { offeringId: string; relation: OfferingRelation } | null;
}

export interface Project {
  id: string;
  name: string;
  colour: ProjectColour;
  /** Identity icon key (see src/identity/icons.tsx). */
  icon: string;
  /** The tag that stands for this project wherever tags appear. Read-only. */
  tagId?: string | null;
  /** Project group / parent (for example Work or Personal). Send null to ungroup. */
  groupId?: string | null;
  groupName?: string | null;
  category: ProjectCategory;
  priority: ProjectPriority;
  projectType: ProjectType;
  description: string;
  goal: string;
  role: string;
  ownership: string;
  lifecycleState: ProjectLifecycleState;
  startDate: string | null;
  targetEndDate: string | null;
  importance: ProjectImportance;
  expectedOutputs: string[];
  gitlabPaths: string[];
  githubRepos: string[];
  hasIcaDocumentCollection: boolean;
  icaDocumentCollectionName: string;
  icaDocumentCollectionId: string;
  links: ProjectLink[];
  /** Read-only relation data; change it with ProjectRelationsInput fields. */
  client?: ProjectCompanyRef | null;
  partners?: ProjectCompanyRef[];
  offeringLink?: ProjectOfferingLink | null;
  /** For offerings: the projects and opportunities that sell or relate to it. */
  linkedProjects?: ProjectLinkedWork[];
  createdAt: string;
  updatedAt: string;
}

export interface RepoTagMapping {
  id: string;
  tagId: string;
  tagName: string;
  tagColour: string | null;
  githubRepos: string[];
  gitlabPaths: string[];
  createdAt: string;
  updatedAt: string;
}

export interface TaxonomyTag {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  colour: string | null;
  role: 'filing' | 'concept';
  /** Set when this tag stands for a project. */
  projectId?: string | null;
  usageCount: number;
  children?: TaxonomyTag[];
}

export interface PendingSuggestion {
  id: string;
  suggestedName: string;
  suggestedCount: number;
  exampleContent: string[];
  status: 'pending' | 'accepted' | 'rejected' | 'merged';
  mergedToId: string | null;
  createdAt: string;
  likelyMatch?: { id: string; name: string } | null;
}

export interface Spark {
  sourceMessageId?: string;
  id: string;
  sourceId: string | null;
  sourceType: string | null;
  body: string;
  tags: string[];
  clusterId: string | null;
  createdAt: string;
  /** Title of the note / article the spark was captured from, when known. */
  sourceTitle: string | null;
  usedAt: string | null;
  usedType: SparkOutputType | null;
  usedRef: string | null;
  usedTitle: string | null;
}

export type PlanReviewAction = 'reschedule' | 'complete' | 'archive' | 'split';
export interface PlanReviewProposal {
  taskId: string;
  title: string;
  projectId: string;
  priority: TaskPriority;
  action: PlanReviewAction;
  reason: string;
  dueDate?: string;
  subtasks?: string[];
}
export interface PlanReview { proposals: PlanReviewProposal[]; source: 'athena' | 'rules'; reviewed: number }

export type SparkOutputType = 'note' | 'blog' | 'canvas' | 'project' | 'tasks';
export type SparkThemeStatus = 'active' | 'developed' | 'dismissed';

/** What a theme (or spark) became. */
export interface SparkOutput {
  type: SparkOutputType;
  ref: string;
  title: string;
  url?: string | null;
}

/** A Spark theme: a living cluster of related sparks that can grow and graduate. */
export interface SparkCluster {
  id: string;
  theme: string;
  status: SparkThemeStatus;
  sparkCount: number;
  /** True once the user has seen the theme on the Sparks page. */
  surfaced: boolean;
  dismissed: boolean;
  outputType: SparkOutputType | null;
  outputRef: string | null;
  outputTitle: string | null;
  outputUrl: string | null;
  developedAt: string | null;
  lastGrownAt: string | null;
  createdAt: string;
  updatedAt: string;
  newSinceDeveloped: number;
  sparks: Spark[];
}

export { MIN_THEME_SIZE } from './sparkConstants';

export interface ConnectionEdge {
  edgeId: string;
  edgeType: string;
  confidence: number;
  metadata: Record<string, unknown> | null;
  connectedNode: { id: string; refId: string; refType: string; title: string; url?: string | null };
  createdAt: string;
}

export type ConnectionsResponse = Record<string, ConnectionEdge[]>;

export interface GraphNode {
  id: string;
  refId: string;
  refType: string;
  title: string;
  tags: string[];
  createdAt: string;
  conceptParent: string | null;
  updatedAt?: string;
  projectIds?: string[];
  timestampBasis?: 'source' | 'index';
  url?: string | null;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  edgeType: string;
  confidence: number;
  metadata: Record<string, unknown> | null;
  createdAt?: string | null;
  origin?: 'explicit' | 'user_confirmed' | 'inferred';
}

export interface GraphResponse {
  rootId?: string | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats: {
    totalNodes: number;
    totalEdges: number;
    filteredNodes: number;
    filteredEdges: number;
    truncated: boolean;
  };
}

export type DiscoverSort = 'weighted' | 'editorial' | 'latest';

/** Counts behind the header tab badges. */
export interface NavAttention { think: number; discover: number; plan: number; build: number; jobs?: number }


export interface DiscoverItem {
  contentBasis?: 'description-only' | 'captions';
  relatedArticles?: Array<{ title: string; url: string }>;
  parking?: DiscoverParking;
  pickReasons?: string[];
  filteredReason?: string | null;
  id: string;
  sourceId: string;
  title: string;
  url: string | null;
  description: string | null;
  publisherSummaryOrigin?: 'feed' | 'seo';
  publishedAt: string;
  indexedAt: string;
  sourceTitle: string;
  workflowState: DiscoverWorkflowState;
  availableDestinations: DiscoverPublishingDestination[];
  relevanceScore: number | null;
  relevanceExplanation: string | null;
  /** Live weighted score used by the backend to order articles; may exceed 1. */
  rankScore?: number | null;
  rankFactors?: {
    editorial: number | null; recency: number | null; authority: number; articleType: number;
    project: number; halfLifeDays: number; computedAt: string;
    interests?: number; diversity?: number;
  };
  /** URL of the user's own blog post written about this article */
  publishedUrl: string | null;
  /** Taxonomy tag UUIDs from discover_item_tags */
  taxonomyTagIds: string[];
  /** AI-classified article type */
  articleType: string | null;
  /** Treatment plan: Full Blog Post, LinkedIn Standalone, Newsletter Candidate, Archive, Podcast */
  platform: string | null;
  /** 0-3 fit per publishing format. */
  formatFit: Record<DiscoverFormat, number>;
  /** Source type: Formal, Community, Case Study, Advertorial */
  sourceType: string | null;
  /** Spark flag indicating high value */
  spark: boolean | null;
  /** Reason for spark flag */
  sparkReason: string | null;
  feedbackVote?: DiscoverFeedbackVote;
  /** Composite relevance score 0-10 */
  compositeScore: number | null;
  /** Authority tier of the source, e.g. "Microsoft/GitHub Official" */
  sourceAuthorityTier?: string | null;
  /** 0 = not covered, 1 = same story from another angle, 2 = he has already made this argument */
  alreadyCovered?: number | null;
  /** Title of his own piece that covers it */
  coveredBy?: string | null;
  /** Vendor group of the feed it came from */
  sourceGroup?: string | null;
  /** When it was shelved */
  shelvedAt?: string | null;
  /** Why: 'low' = scored as not worth content, 'stale' = unactioned for its time in To Review */
  shelvedReason?: string | null;
  /** Live projects this article is useful to (fit 2 = directly, 1 = background), strongest first */
  projectFit?: DiscoverProjectFit[];
}

export type DiscoverPublishingDestination = 'blog' | 'linkedin' | 'bluesky';

export interface DiscoverProjectFit {
  projectId: string;
  name: string;
  fit: 1 | 2;
  why: string;
}

/** A feed or website Athena reads for article discovery. */
export interface DiscoveryFeed {
  id: string;
  title: string;
  feedUrl: string;
  groupName: string;
  isActive: boolean;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastNewCount: number;
  articlesFound: number;
  sourceKind: 'feed' | 'website';
  lastWarning: string | null;
}

export type NoteExtractionAction = 'spark' | 'task' | 'canvas' | 'note' | 'athena';
export interface NoteExtraction {
  id: string; quote: string; action: NoteExtractionAction;
  targetType: string | null; targetId: string | null; targetLabel: string; createdAt: string;
}

export interface SocialDraft {
  post: string;
  /** The critic's objection when it still stood after the author's rewrites; the draft is shown regardless. */
  reviewNote?: string;
  sourceUrl: string | null;
  sourceKind: 'email' | 'discovered-article';
  /** Whether the backend has a Bluesky app password configured. */
  blueskyConfigured?: boolean;
  /** Link to the Bluesky post when this article has already been posted. */
  blueskyPostUrl?: string | null;
  linkedinConfigured?: boolean;
  linkedinPostUrl?: string | null;
  linkedinPostStatus?: string | null;
}

export interface BlogDraft {
  title: string; excerpt: string; summary: string; content: string; keyTakeaways: string[]; categories: string[]; tags: string[];
  postType: 'article' | 'weekly' | 'newsletter' | 'podcast' | 'quick'; sourceUrl: string | null;
}

/** CMS draft fields parsed from a Blog draft note, ready for direct publishing. */
export interface NoteBlogPackage extends Omit<BlogDraft, 'sourceUrl'> {
  slug?: string;
  /** CMS fields the note did not supply. */
  missing: string[];
}

export interface BlogJobResult {
  workforceAssignmentId?: string;
  url: string;
  subjectId: string;
  draft: BlogDraft;
  verification: { verified: boolean; issues: string[]; warnings?: string[] };
  workflow?: {
    originalAvailable: boolean;
    remediationUsed: boolean;
    stages: Array<{ stage: string; result: unknown; at: string }>;
  };
  verifiedSignature?: string;
}

export interface BlogDeletionPreview { version: string; linkedRechecks: number }
export interface BlogDeletionReceipt { deletedJobIds: string[]; assignmentIds: string[] }

export class KnowledgeHubApi {
  async promptGuidance(id: string, vars: Readonly<Record<string, string>> = {}): Promise<{ text: string }> {
    const response = await this.client.post<ApiResponse<{ text: string }>>(`/api/prompt-guidance/${encodeURIComponent(id)}`, { vars });
    return requireApiData(response.data);
  }
  async jobs<T>(path = '', method: 'GET' | 'POST' | 'PUT' = 'GET', data?: unknown, timeoutMs = 120_000): Promise<T> {
    const response = await this.client.request<ApiResponse<T>>({ url: `/api/jobs${path}`, method, data, timeout: timeoutMs });
    return requireApiData(response.data);
  }
  async publishing<T>(path: string, method: 'GET' | 'POST' | 'PUT' = 'GET', data?: unknown): Promise<T> {
    const response = await this.client.request<ApiResponse<T>>({ url: `/api/publishing${path}`, method, data, timeout: 120_000 });
    return requireApiData(response.data);
  }
  async exportMuralDiagram(diagram: import('../types/mural').MuralDiagramExport): Promise<ApiResponse<{ boardUrl: string; objects: number; connectors: number }>> {
    return (await this.client.post<ApiResponse<{ boardUrl: string; objects: number; connectors: number }>>(
      '/api/integrations/mural/export-diagram', diagram, { timeout: 600_000 })).data;
  }
  async getMuralStatus(): Promise<ApiResponse<MuralStatus>> {
    return (await this.client.get<ApiResponse<MuralStatus>>('/api/integrations/mural')).data;
  }
  async getMuralBoards(): Promise<ApiResponse<MuralList<MuralBoardOption>>> {
    return (await this.client.get<ApiResponse<MuralList<MuralBoardOption>>>('/api/integrations/mural/boards?includeWarnings=1')).data;
  }
  async getMuralRooms(): Promise<ApiResponse<MuralList<MuralRoomOption>>> {
    return (await this.client.get<ApiResponse<MuralList<MuralRoomOption>>>('/api/integrations/mural/rooms?includeWarnings=1')).data;
  }
  async createMuralBoard(input: { roomId: number; title: string }): Promise<ApiResponse<MuralBoardOption>> {
    return (await this.client.post<ApiResponse<MuralBoardOption>>('/api/integrations/mural/boards', input)).data;
  }
  async getOwner(): Promise<ApiResponse<import('./useOwner').OwnerSummary>> {
    return (await this.client.get<ApiResponse<import('./useOwner').OwnerSummary>>('/api/owner')).data;
  }
  async getBrandPack(): Promise<ApiResponse<unknown>> {
    return (await this.client.get<ApiResponse<unknown>>('/api/brand-pack')).data;
  }
  async getShareEmailStatus(): Promise<ApiResponse<import('../types/shareEmail').ShareEmailStatus>> {
    return (await this.client.get<ApiResponse<import('../types/shareEmail').ShareEmailStatus>>('/api/integrations/share-email')).data;
  }
  async saveShareEmailConfig(input: { username: string; password: string; replyTo: string }): Promise<ApiResponse<import('../types/shareEmail').ShareEmailStatus>> {
    return (await this.client.put<ApiResponse<import('../types/shareEmail').ShareEmailStatus>>('/api/integrations/share-email', input)).data;
  }
  async verifyShareEmailConfig(): Promise<ApiResponse<{ verified: true }>> {
    return (await this.client.post<ApiResponse<{ verified: true }>>('/api/integrations/share-email/verify', {}, { timeout: 120_000 })).data;
  }
  async sendShareEmail(input: import('../types/shareEmail').ShareEmailInput): Promise<ApiResponse<import('../types/shareEmail').ShareEmailResult>> {
    return (await this.client.post<ApiResponse<import('../types/shareEmail').ShareEmailResult>>('/api/integrations/share-email/send', input, { timeout: 120_000 })).data;
  }
  async saveMuralConfig(input: { clientId: string; secret: string; boardUrl: string }): Promise<ApiResponse<MuralStatus>> {
    return (await this.client.put<ApiResponse<MuralStatus>>('/api/integrations/mural', input)).data;
  }
  async connectMural(): Promise<ApiResponse<{ url: string }>> {
    return (await this.client.post<ApiResponse<{ url: string }>>('/api/integrations/mural/connect')).data;
  }
  async finishMuralAuth(input: { code: string; state: string }): Promise<ApiResponse<{ connected: boolean }>> {
    return (await this.client.post<ApiResponse<{ connected: boolean }>>('/api/integrations/mural/callback', input, { timeout: 60_000 })).data;
  }
  async disconnectMural(): Promise<ApiResponse<{ connected: boolean }>> {
    return (await this.client.delete<ApiResponse<{ connected: boolean }>>('/api/integrations/mural/connection')).data;
  }
  async exportMuralImage(image: Blob, boardUrl: string, title: string): Promise<ApiResponse<{ boardUrl: string }>> {
    return (await this.client.post<ApiResponse<{ boardUrl: string }>>('/api/integrations/mural/export', image, {
      params: { boardUrl, title }, headers: { 'Content-Type': 'image/png' }, timeout: 150_000,
    })).data;
  }
  private readonly client: AxiosInstance;

  constructor(baseURL = BASE_URL) {
    this.client = makeClient(baseURL, TOKEN);
  }

  // ─── Timeline ────────────────────────────────────────────────────────────

  async getTimeline(
    query: TimelineQuery = {},
  ): Promise<ApiResponse<PaginatedList<ContentItemSummary>>> {
    const r = await this.client.get<
      ApiResponse<PaginatedList<ContentItemSummary>>
    >('/api/timeline', { params: query });
    return r.data;
  }

  // ─── Search ───────────────────────────────────────────────────────────────

  async getChatMentionTargets(q = ''): Promise<ApiResponse<import('../chat/mentions').ChatMentionTarget[]>> {
    return (await this.client.get<ApiResponse<import('../chat/mentions').ChatMentionTarget[]>>('/api/ai/mention-targets', { params: { q } })).data;
  }

  async getPeople(q = ''): Promise<ApiResponse<Person[]>> {
    return (await this.client.get<ApiResponse<Person[]>>('/api/people', { params: { q } })).data;
  }

  async getCompanies(q = ''): Promise<ApiResponse<Company[]>> {
    return (await this.client.get<ApiResponse<Company[]>>('/api/companies', { params: { q } })).data;
  }
  async getCompany(id: string): Promise<ApiResponse<Company>> {
    return (await this.client.get<ApiResponse<Company>>(`/api/companies/${encodeURIComponent(id)}`)).data;
  }
  async getCompanyPeople(id: string): Promise<ApiResponse<CompanyPerson[]>> {
    return (await this.client.get<ApiResponse<CompanyPerson[]>>(`/api/companies/${encodeURIComponent(id)}/people`)).data;
  }
  async saveCompany(input: CompanyInput, id?: string): Promise<ApiResponse<Company>> {
    return id
      ? (await this.client.put<ApiResponse<Company>>(`/api/companies/${encodeURIComponent(id)}`, input)).data
      : (await this.client.post<ApiResponse<Company>>('/api/companies', input)).data;
  }
  async getPersonRelationships(id: string): Promise<ApiResponse<PersonRelationships>> {
    return (await this.client.get<ApiResponse<PersonRelationships>>(`/api/people/${encodeURIComponent(id)}/relationships`)).data;
  }
  async savePersonRelationships(id: string, input: PersonRelationships): Promise<ApiResponse<PersonRelationships>> {
    return (await this.client.put<ApiResponse<PersonRelationships>>(`/api/people/${encodeURIComponent(id)}/relationships`, input)).data;
  }

  async getPerson(id: string): Promise<ApiResponse<Person>> {
    return (await this.client.get<ApiResponse<Person>>(`/api/people/${encodeURIComponent(id)}`)).data;
  }

  async savePerson(input: PersonInput, id?: string): Promise<ApiResponse<Person>> {
    return id
      ? (await this.client.put<ApiResponse<Person>>(`/api/people/${encodeURIComponent(id)}`, input)).data
      : (await this.client.post<ApiResponse<Person>>('/api/people', input)).data;
  }

  async importPeople(people: PersonInput[]): Promise<ApiResponse<{ created: number; updated: number }>> {
    return (await this.client.post<ApiResponse<{ created: number; updated: number }>>('/api/people/import', { people })).data;
  }

  async deletePerson(id: string): Promise<ApiResponse<{ deleted: boolean }>> {
    return (await this.client.delete<ApiResponse<{ deleted: boolean }>>(`/api/people/${encodeURIComponent(id)}`)).data;
  }

  /** A person's "To raise" list: open items, then the most recently raised. */
  async getPersonAgenda(id: string): Promise<ApiResponse<AgendaItem[]>> {
    return (await this.client.get<ApiResponse<AgendaItem[]>>(`/api/people/${encodeURIComponent(id)}/agenda`)).data;
  }
  async addPersonAgendaItem(id: string, text: string): Promise<ApiResponse<AgendaItem>> {
    return (await this.client.post<ApiResponse<AgendaItem>>(`/api/people/${encodeURIComponent(id)}/agenda`, { text })).data;
  }
  async setPersonAgendaItemRaised(id: string, itemId: string, raised: boolean): Promise<ApiResponse<AgendaItem>> {
    return (await this.client.patch<ApiResponse<AgendaItem>>(`/api/people/${encodeURIComponent(id)}/agenda/${encodeURIComponent(itemId)}`, { raised })).data;
  }
  async removePersonAgendaItem(id: string, itemId: string): Promise<ApiResponse<{ deleted: boolean }>> {
    return (await this.client.delete<ApiResponse<{ deleted: boolean }>>(`/api/people/${encodeURIComponent(id)}/agenda/${encodeURIComponent(itemId)}`)).data;
  }

  async getRelationships(source: RelationshipScope): Promise<ApiResponse<Relationship[]>> {
    return (await this.client.get<ApiResponse<Relationship[]>>(
      `/api/entity-relationships/${source.type}/${encodeURIComponent(source.id)}`, { params: { elementId: source.elementId } })).data;
  }

  async addRelationship(source: RelationshipScope, target: { type: string; id: string }): Promise<ApiResponse<Relationship[]>> {
    return (await this.client.post<ApiResponse<Relationship[]>>(
      `/api/entity-relationships/${source.type}/${encodeURIComponent(source.id)}`, target, { params: { elementId: source.elementId } })).data;
  }

  async removeRelationship(source: RelationshipScope, key: string): Promise<ApiResponse<Relationship[]>> {
    return (await this.client.delete<ApiResponse<Relationship[]>>(
      `/api/entity-relationships/${source.type}/${encodeURIComponent(source.id)}`, { params: { elementId: source.elementId, key } })).data;
  }

  async getLinkTargets(q = '', type?: EntityLinkType, id?: string, exclude?: string, signal?: AbortSignal): Promise<ApiResponse<EntityLinkTarget[]>> {
    const result = await this.client.get<ApiResponse<EntityLinkTarget[]>>('/api/notes/link-targets', { params: { q, type, id, exclude }, ...(signal && { signal }) });
    return result.data;
  }

  async suggestLinkTargets(text: string, exclude: string): Promise<ApiResponse<EntityLinkTarget[]>> {
    const result = await this.client.post<ApiResponse<EntityLinkTarget[]>>('/api/notes/link-suggestions', { text, exclude });
    return result.data;
  }

  async noteNames(id: string, retry: boolean): Promise<ApiResponse<NoteNames | null>> {
    return (await this.client.post<ApiResponse<NoteNames | null>>(`/api/notes/${encodeURIComponent(id)}/name-suggestions`, { retry })).data;
  }

  async decideNoteName(id: string, input: NoteNameDecision & { revision: number; signature: string }): Promise<ApiResponse<Note | null>> {
    return (await this.client.post<ApiResponse<Note | null>>(`/api/notes/${encodeURIComponent(id)}/name-suggestions/decide`, input)).data;
  }

  async getEntityBacklinks(type: EntityLinkType, id: string, page = 1): Promise<ApiResponse<BacklinkPage>> {
    const result = await this.client.get<ApiResponse<BacklinkPage>>('/api/notes/entity-backlinks', { params: { type, id, page } });
    return result.data;
  }

  async getLinkPreview(type: EntityLinkType, id: string): Promise<ApiResponse<{ summary: string; details: { label: string; value: string }[] }>> {
    const result = await this.client.get<ApiResponse<{ summary: string; details: { label: string; value: string }[] }>>('/api/notes/link-preview', { params: { type, id } });
    return result.data;
  }

  async getNoteBacklinks(id: string, page = 1): Promise<ApiResponse<BacklinkPage>> {
    const result = await this.client.get<ApiResponse<BacklinkPage>>(`/api/notes/${id}/backlinks`, { params: { page } });
    return result.data;
  }

  async getUnlinkedNoteMentions(id: string, page = 1): Promise<ApiResponse<BacklinkPage>> {
    return (await this.client.get<ApiResponse<BacklinkPage>>(`/api/notes/${encodeURIComponent(id)}/unlinked-mentions`, { params: { page } })).data;
  }

  async search(
    query: SearchQuery,
    signal?: AbortSignal,
  ): Promise<ApiResponse<PaginatedList<ContentItemSummary>>> {
    const r = await this.client.get<
      ApiResponse<PaginatedList<ContentItemSummary>>
    >('/api/search', { params: query, ...(signal && { signal }) });
    return r.data;
  }

  // ─── Sources ──────────────────────────────────────────────────────────────

  async getKnowledgeHealth(params: KnowledgeHealthParams): Promise<ApiResponse<KnowledgeHealth>> {
    const r = await this.client.get<ApiResponse<KnowledgeHealth>>('/api/health/knowledge', { params });
    return r.data;
  }

  async listHealthTraces(params: KnowledgeHealthParams, offset = 0): Promise<ApiResponse<{ items: HealthTrace[]; nextOffset: number | null }>> {
    return (await this.client.get<ApiResponse<{ items: HealthTrace[]; nextOffset: number | null }>>('/api/health/traces', { params: { ...params, offset } })).data;
  }
  async listHealthBlockedActions(params: KnowledgeHealthParams): Promise<ApiResponse<{ items: HealthBlockedAction[] }>> {
    return (await this.client.get<ApiResponse<{ items: HealthBlockedAction[] }>>('/api/health/blocked-actions', { params })).data;
  }
  async getHealthTraceSpans(trace: HealthTrace, offset = 0): Promise<ApiResponse<{ items: HealthSpan[]; nextOffset: number | null }>> {
    return (await this.client.get<ApiResponse<{ items: HealthSpan[]; nextOffset: number | null }>>(
      `/api/health/traces/${encodeURIComponent(trace.id)}/spans`, { params: { sessionId: trace.session_id, offset } })).data;
  }
  async getHealthTraceContext(trace: HealthTrace): Promise<ApiResponse<HealthTraceContext>> {
    return (await this.client.get<ApiResponse<HealthTraceContext>>(`/api/health/traces/${encodeURIComponent(trace.id)}/context`,
      { params: { sessionId: trace.session_id } })).data;
  }
  async getHealthTraceEvaluations(trace: HealthTrace): Promise<ApiResponse<HealthEvaluation[]>> {
    return (await this.client.get<ApiResponse<HealthEvaluation[]>>(`/api/health/traces/${encodeURIComponent(trace.id)}/evaluations`,
      { params: { sessionId: trace.session_id } })).data;
  }
  async evaluateHealthTrace(trace: HealthTrace, method: 'deterministic' | 'model', confirmModel = false): Promise<ApiResponse<HealthEvaluation>> {
    return (await this.client.post<ApiResponse<HealthEvaluation>>(`/api/health/traces/${encodeURIComponent(trace.id)}/evaluations`,
      { sessionId: trace.session_id, method, confirmModel }, { timeout: 150_000 })).data;
  }

  async getSources(): Promise<ApiResponse<SourceStatus[]>> {
    const r = await this.client.get<ApiResponse<SourceStatus[]>>('/api/sources');
    return r.data;
  }

  async getConnectionCredentials(): Promise<ApiResponse<ConnectionCredential[]>> {
    return (await this.client.get<ApiResponse<ConnectionCredential[]>>('/api/sources/credentials')).data;
  }

  async getIntegrations(): Promise<ApiResponse<import('../../../knowledge-hub-backend/src/types/integrations').IntegrationStatus[]>> {
    return (await this.client.get<ApiResponse<import('../../../knowledge-hub-backend/src/types/integrations').IntegrationStatus[]>>('/api/sources/integrations')).data;
  }

  async updateMcpEndpoint(id: string, endpoint: string, expectedEndpoint: string): Promise<ApiResponse<{ endpoint: string }>> {
    return (await this.client.put<ApiResponse<{ endpoint: string }>>(`/api/sources/integrations/${encodeURIComponent(id)}/mcp-endpoint`, { endpoint, expectedEndpoint })).data;
  }

  async getActivity(params: { page: number; pageSize: number; groups: string; excludeSources?: string }): Promise<ApiResponse<PaginatedList<import('../../../knowledge-hub-backend/src/types/activity').ActivityEntry>>> {
    return (await this.client.get<ApiResponse<PaginatedList<import('../../../knowledge-hub-backend/src/types/activity').ActivityEntry>>>('/api/timeline/activity', { params })).data;
  }

  async updateConnectionCredential(id: string, token: string): Promise<ApiResponse<{ verified: boolean }>> {
    return (await this.client.put<ApiResponse<{ verified: boolean }>>(`/api/sources/credentials/${encodeURIComponent(id)}`, { token })).data;
  }

  async getEmailAccountConnections(): Promise<ApiResponse<EmailAccountConnection[]>> {
    return (await this.client.get<ApiResponse<EmailAccountConnection[]>>('/api/sources/email-accounts')).data;
  }

  async triggerSync(): Promise<ApiResponse<SyncRun>> {
    const r = await this.client.post<ApiResponse<SyncRun>>('/api/sources/sync');
    return r.data;
  }
  async getSyncRun(id: string, signal?: AbortSignal): Promise<ApiResponse<SyncRun>> {
    const r = await this.client.get<ApiResponse<SyncRun>>(`/api/sources/runs/${encodeURIComponent(id)}`, signal === undefined ? {} : { signal });
    return r.data;
  }
  async getLatestSyncRun(): Promise<ApiResponse<SyncRun | null>> {
    const r = await this.client.get<ApiResponse<SyncRun | null>>('/api/sources/runs/latest');
    return r.data;
  }

  // ─── Notes (Change 002) ───────────────────────────────────────────────────

  async getNotes(
    page = 1,
    pageSize = 20,
  ): Promise<ApiResponse<PaginatedList<Note>>> {
    const r = await this.client.get<ApiResponse<PaginatedList<Note>>>(
      '/api/notes',
      { params: { page, pageSize } },
    );
    return r.data;
  }

  /** Lightweight note list for the Think sidebar: titles/previews only, no bodies. */
  async getNoteSummaries(page = 1, pageSize = 100, filters?: {
    q?: string; contentType?: string; excludeContentType?: string; projectId?: string; tagIds?: string; projectTagIds?: string;
    sort?: 'modified' | 'created' | 'title';
    status?: 'active' | 'archived';
    structure?: 'flat' | 'designs';
    excludeTaskEmails?: boolean;
  }): Promise<ApiResponse<PaginatedList<NoteSummary>>> {
    const r = await this.client.get<ApiResponse<PaginatedList<NoteSummary>>>(
      '/api/notes',
      { params: { page, pageSize, view: 'summary', ...filters } },
    );
    return r.data;
  }

  /** One note with its full body. */
  async getNote(id: string, status: 'active' | 'archived' = 'active'): Promise<ApiResponse<Note>> {
    const r = await this.client.get<ApiResponse<Note>>(`/api/notes/${encodeURIComponent(id)}`, { params: { status } });
    return r.data;
  }

  async setNoteEditorPresence(id: string, editorId: string, registrationId: string, open: boolean): Promise<ApiResponse<{ registered: boolean }>> {
    return (await this.client.post<ApiResponse<{ registered: boolean }>>(`/api/notes/${encodeURIComponent(id)}/editor-presence`, { editorId, registrationId, open })).data;
  }

  async prepareNoteEditorClose(id: string, editorId: string, registrationId: string): Promise<() => Promise<boolean>> {
    const signedIn = await getApiToken();
    const auth = signedIn !== '' ? signedIn : TOKEN;
    return async () => {
      try {
        const response = await fetch(`${BASE_URL}/api/notes/${encodeURIComponent(id)}/editor-presence`, {
        method: 'POST', keepalive: true,
        headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
        body: JSON.stringify({ editorId, registrationId, open: false }),
        });
        if (!response.ok) console.error('[Think] Could not close note editor presence:', response.status);
        return response.ok;
      } catch (error) {
        console.error('[Think] Could not close note editor presence:', error);
        return false;
      }
    };
  }

  async queueScriptVisuals(noteId: string, instruction: string, sectionId?: string): Promise<ApiResponse<ScriptVisualQueueResult>> {
    return (await this.client.post(`/api/notes/${encodeURIComponent(noteId)}/script-visuals/jobs`, { instruction, ...(sectionId ? { sectionId } : {}) })).data;
  }

  async listScriptVisualJobs(noteId: string): Promise<ApiResponse<AgentJob[]>> {
    return (await this.client.get('/api/agent-jobs', { params: { subjectType: 'script-visuals', subjectId: noteId, limit: 100 } })).data;
  }

  async searchNotePassages(q: string, signal?: AbortSignal, tagIds?: string): Promise<ApiResponse<{
    items: Array<{ id: string; kind: 'important' | 'followUp' | 'question' | 'risk' | 'issue'; label: string; text: string; noteId: string; noteTitle: string }>;
    hasMore: boolean;
  }>> {
    return (await this.client.get('/api/notes/passage-tags/search', { params: { q, ...(tagIds && { tagIds }) }, ...(signal && { signal }) })).data;
  }

  async getPassageFollowups(noteId: string): Promise<ApiResponse<Array<{
    tagId: string; taskId: string | null; state: 'pending' | 'created'; taskTitle: string | null;
  }>>> {
    return (await this.client.get(`/api/notes/${encodeURIComponent(noteId)}/passage-followups`)).data;
  }

  async savePassageFollowup(noteId: string, tagId: string, task?: { title: string; body: string; projectId: string; passageText: string }): Promise<ApiResponse<{
    taskId: string | null; state: 'pending' | 'created';
    assistanceStatus?: 'queued' | 'failed' | 'skipped';
  }>> {
    if (task) requestCompletionNotifications();
    return (await this.client.post(`/api/notes/${encodeURIComponent(noteId)}/passage-followups/${encodeURIComponent(tagId)}`, task ?? {})).data;
  }

  async draftPassageFollowup(noteId: string, tagId: string): Promise<ApiResponse<{
    title: string; body: string; projectId: string; passageText: string;
  }>> {
    return (await this.client.post(`/api/notes/${encodeURIComponent(noteId)}/passage-followups/${encodeURIComponent(tagId)}/draft`,
      {}, { timeout: CHAT_TIMEOUT_MS })).data;
  }

  async removePassageFollowup(noteId: string, tagId: string, deleteTask: boolean, expectedTaskId: string | null): Promise<ApiResponse<{ removed: boolean }>> {
    return (await this.client.delete(`/api/notes/${encodeURIComponent(noteId)}/passage-followups/${encodeURIComponent(tagId)}`, {
      params: { deleteTask, expectedTaskId: expectedTaskId ?? '' },
    })).data;
  }

  async restoreArchivedNote(id: string, expectedRevision: number): Promise<ApiResponse<{ note: Note; restored: boolean }>> {
    return (await this.client.post<ApiResponse<{ note: Note; restored: boolean }>>(`/api/notes/${encodeURIComponent(id)}/restore-archive`, { expectedRevision })).data;
  }

  async recoverNoteDraft(id: string, writing: { title: string; contentType: string; contentJson: string }, expectedRevision: number): Promise<ApiResponse<Note>> {
    return (await this.client.post<ApiResponse<Note>>(`/api/notes/${encodeURIComponent(id)}/recover-draft`, { writing, expectedRevision })).data;
  }

  async getNoteGitHub(id: string, check = false): Promise<ApiResponse<GitHubPublication | null>> {
    return (await this.client.get<ApiResponse<GitHubPublication | null>>(`/api/notes/${encodeURIComponent(id)}/github`, {
      params: { check }, timeout: 60_000,
    })).data;
  }

  async getNoteGitHubRepositories(page = 1): Promise<ApiResponse<{ items: { name: string; defaultBranch: string; private: boolean }[]; hasMore: boolean }>> {
    return (await this.client.get<ApiResponse<{ items: { name: string; defaultBranch: string; private: boolean }[]; hasMore: boolean }>>('/api/notes/github/repositories', { params: { page }, timeout: 60_000 })).data;
  }

  async getNoteGitHubFolders(repo: string, folder: string): Promise<ApiResponse<{ folders: string[]; branch: string }>> {
    return (await this.client.get<ApiResponse<{ folders: string[]; branch: string }>>('/api/notes/github/folders', { params: { repo, folder }, timeout: 60_000 })).data;
  }

  async publishNoteToGitHub(payload: GitHubPushPayload): Promise<ApiResponse<GitHubPublication>> {
    return (await this.client.post<ApiResponse<GitHubPublication>>(`/api/notes/${encodeURIComponent(payload.noteId)}/github`, payload, { timeout: 120_000 })).data;
  }

  async getNoteGitHubRemote(id: string): Promise<ApiResponse<{ sha: string | null; markdown: string | null }>> {
    return (await this.client.get<ApiResponse<{ sha: string | null; markdown: string | null }>>(`/api/notes/${encodeURIComponent(id)}/github/remote`, { timeout: 60_000 })).data;
  }

  async resolveNoteGitHub(id: string, choice: 'think' | 'github', remoteSha: string | null, expectedRevision: number): Promise<ApiResponse<GitHubPublication>> {
    return (await this.client.post<ApiResponse<GitHubPublication>>(`/api/notes/${encodeURIComponent(id)}/github/resolve`,
      { choice, remoteSha, expectedRevision }, { timeout: 120_000 })).data;
  }

  async createNote(input: CreateNoteInput): Promise<ApiResponse<Note>> {
    const r = await this.client.post<ApiResponse<Note>>('/api/notes', input);
    return r.data;
  }

  async importDemoPackage(input: { manifest: string; script: string; plan: string; projectId?: string }): Promise<ApiResponse<Note>> {
    return (await this.client.post<ApiResponse<Note>>('/api/notes/demo-package', input)).data;
  }

  async deleteNote(id: string): Promise<ApiResponse<void>> {
    const r = await this.client.delete<ApiResponse<void>>(`/api/notes/${id}`);
    return r.data;
  }

  async patchNote(id: string, content: string, projectId?: string | null, expectedRevision?: number, passageTagsSupported = false, author?: 'athena'): Promise<ApiResponse<Note>> {
    const body: Record<string, unknown> = { content, expectedRevision, passageTagsSupported };
    if (projectId !== undefined) body['projectId'] = projectId;
    if (author !== undefined) body['author'] = author;
    const r = await this.client.patch<ApiResponse<Note>>(`/api/notes/${id}`, body);
    return r.data;
  }

  async getNoteHistory(id: string): Promise<ApiResponse<NoteVersionSummary[]>> {
    return (await this.client.get<ApiResponse<NoteVersionSummary[]>>(`/api/notes/${encodeURIComponent(id)}/history`)).data;
  }

  async getNoteVersion(id: string, versionId: string): Promise<ApiResponse<NoteVersion>> {
    return (await this.client.get<ApiResponse<NoteVersion>>(`/api/notes/${encodeURIComponent(id)}/history/${encodeURIComponent(versionId)}`)).data;
  }

  async checkpointNote(id: string, content: string, expectedRevision: number): Promise<ApiResponse<Note>> {
    return (await this.client.post<ApiResponse<Note>>(`/api/notes/${encodeURIComponent(id)}/checkpoint`, { content, expectedRevision })).data;
  }

  async restoreNoteVersion(id: string, versionId: string, expectedRevision: number, content?: string): Promise<ApiResponse<Note>> {
    return (await this.client.post<ApiResponse<Note>>(`/api/notes/${encodeURIComponent(id)}/history/${encodeURIComponent(versionId)}/restore`, { expectedRevision, content })).data;
  }

  // ─── Images (Change 003) ──────────────────────────────────────────────────

  async uploadImage(
    file: File,
    caption?: string,
  ): Promise<ApiResponse<{ id: string; blobUrl: string }>> {
    // Backend expects a raw binary body (express.raw), not multipart/form-data.
    // The response returns as soon as the blob upload completes — OCR/vision
    // analysis run afterwards in the background on the server, so this is
    // fast even though the blob upload itself can still take a moment.
    const buffer = await file.arrayBuffer();
    const r = await this.client.post<
      ApiResponse<{ id: string; blobUrl: string }>
    >('/api/images', buffer, {
      headers: { 'Content-Type': file.type !== '' ? file.type : 'application/octet-stream' },
      params: caption !== undefined && caption !== '' ? { caption } : undefined,
      timeout: IMAGE_UPLOAD_TIMEOUT_MS,
    });
    return r.data;
  }

  /** Analyzes an ephemeral image for Athena without storing it in the image library. */
  async analyzeChatImage(
    file: File,
    question?: string,
    persona?: string,
  ): Promise<ApiResponse<{ analysis: string }>> {
    const buffer = await file.arrayBuffer();
    const r = await this.client.post<ApiResponse<{ analysis: string }>>(
      '/api/images/analyze-chat',
      buffer,
      {
        headers: { 'Content-Type': file.type },
        params: { ...(question?.trim() && { question: question.trim() }), ...(persona !== undefined && { persona }) },
        // Demo Designer's detailed screen read uses the slower reasoning model.
        timeout: persona === 'demo_designer' || persona === 'web_designer' ? 2 * IMAGE_UPLOAD_TIMEOUT_MS : IMAGE_UPLOAD_TIMEOUT_MS,
      },
    );
    return r.data;
  }

  /**
   * Look up stored vision analysis / OCR text for image blobs already embedded
   * in a note or canvas (matched by the blob name in each URL). Used to prime
   * Athena with what a pasted screenshot/diagram actually shows, instead of
   * just its filename.
   */
  async lookupImages(
    blobUrls: string[],
  ): Promise<ApiResponse<{ items: Array<{ id: string; position?: number; visionAnalysis?: string; ocrText?: string; caption?: string }> }>> {
    // The /api/images mount uses express.raw() for every content-type, so send
    // JSON as a raw buffer rather than relying on axios's default JSON headers.
    const r = await this.client.post<
      ApiResponse<{ items: Array<{ id: string; position?: number; visionAnalysis?: string; ocrText?: string; caption?: string }> }>
    >('/api/images/lookup', JSON.stringify({ blobUrls }), {
      headers: { 'Content-Type': 'application/json' },
    });
    return r.data;
  }

  // ─── AI Chat ──────────────────────────────────────────────────────────────

  /** Starts a chat turn that runs on the server in the background (see services/chatTurns.ts). */
  async startChatTurn(request: ChatRequest): Promise<ApiResponse<{ turnId: string; sessionId: string }>> {
    const r = await this.client.post<ApiResponse<{ turnId: string; sessionId: string }>>('/api/ai/chat/turns', request);
    return r.data;
  }

  /** Stops a running chat turn (the Stop button). */
  async cancelChatTurn(turnId: string): Promise<void> {
    const result = await this.client.post<ApiResponse<{ stopped: boolean }>>(`/api/ai/chat/turns/${turnId}/cancel`);
    if (!result.data.success || !result.data.data.stopped) throw new Error('Stopping this turn was not confirmed.');
  }

  /** A turn still running for this chat (to reattach to) or one interrupted by a restart. */
  async getSessionTurn(sessionId: string): Promise<ApiResponse<SessionTurnState>> {
    const r = await this.client.get<ApiResponse<SessionTurnState>>(`/api/ai/session/${sessionId}/turn`);
    return r.data;
  }

  async dismissSessionTurn(sessionId: string, turnId: string): Promise<void> {
    const r = await this.client.delete<ApiResponse<{ cleared: boolean }>>(`/api/ai/session/${sessionId}/turn`, { params: { turnId } });
    if (!r.data.success || r.data.data.cleared !== true) throw new Error('The interrupted request was not dismissed.');
  }

  async ackNoteFlush(turnId: string, flushId: string, saved: boolean): Promise<void> {
    const response = await this.client.post<ApiResponse<{ acknowledged: boolean }>>(
      `/api/ai/chat/turns/${encodeURIComponent(turnId)}/flushed`, { flushId, saved });
    if (!response.data.success || response.data.data.acknowledged !== true) {
      throw new Error('The turn is no longer waiting for this editor.');
    }
  }

  /** Background tasks still running in this chat. */
  async listSessionTasks(sessionId: string): Promise<ApiResponse<import('../types/ai').BackgroundChatTask[]>> {
    const r = await this.client.get<ApiResponse<import('../types/ai').BackgroundChatTask[]>>(`/api/ai/session/${sessionId}/tasks`);
    return r.data;
  }

  async listChatTurnTraces(sessionId: string, offset = 0): Promise<ApiResponse<import('../types/ai').ChatTurnTraceList>> {
    const r = await this.client.get<ApiResponse<import('../types/ai').ChatTurnTraceList>>(
      `/api/ai/sessions/${encodeURIComponent(sessionId)}/traces`, { params: { offset } });
    return r.data;
  }

  async readChatTurnTrace(sessionId: string, traceId: string, sequence = 1, offset = 0): Promise<ApiResponse<import('../types/ai').ChatTurnTraceEventPage>> {
    const r = await this.client.get<ApiResponse<import('../types/ai').ChatTurnTraceEventPage>>(
      `/api/ai/sessions/${encodeURIComponent(sessionId)}/traces/${encodeURIComponent(traceId)}/events`, { params: { sequence, offset } });
    return r.data;
  }

  // ─── Chat side panel: Outputs and Decisions ─────────────────────────────────

  async listChatOutputs(sessionId: string): Promise<ApiResponse<ChatOutputSummary[]>> {
    const r = await this.client.get<ApiResponse<ChatOutputSummary[]>>(`/api/ai/session/${sessionId}/outputs`);
    return r.data;
  }

  async getChatOutput(outputId: string): Promise<ApiResponse<ChatOutput>> {
    const r = await this.client.get<ApiResponse<ChatOutput>>(`/api/ai/outputs/${outputId}`);
    return r.data;
  }

  /** Saves the user's edit as a new version. */
  async addChatOutputVersion(outputId: string, content: string): Promise<ApiResponse<{ id: string; version: number }>> {
    const r = await this.client.post<ApiResponse<{ id: string; version: number }>>(`/api/ai/outputs/${outputId}/versions`, { content });
    return r.data;
  }

  async renameChatOutput(outputId: string, title: string): Promise<void> {
    await this.client.patch(`/api/ai/outputs/${outputId}`, { title });
  }

  async deleteChatOutput(outputId: string): Promise<void> {
    await this.client.delete(`/api/ai/outputs/${outputId}`);
  }

  async saveChatOutputToThink(outputId: string, version: number): Promise<ApiResponse<{ noteId: string; title: string; url: string }>> {
    const r = await this.client.post<ApiResponse<{ noteId: string; title: string; url: string }>>(`/api/ai/outputs/${outputId}/save-to-think`, { version });
    return r.data;
  }

  async getChatDecisions(sessionId: string): Promise<ApiResponse<{ tracking: DecisionTracking; decisions: ChatDecision[] }>> {
    const r = await this.client.get<ApiResponse<{ tracking: DecisionTracking; decisions: ChatDecision[] }>>(`/api/ai/session/${sessionId}/decisions`);
    return r.data;
  }

  async addChatDecision(sessionId: string, status: ChatDecision['status'], text: string): Promise<void> {
    await this.client.post(`/api/ai/session/${sessionId}/decisions`, { status, text });
  }

  async updateChatDecision(decisionId: string, patch: { status?: ChatDecision['status']; text?: string }): Promise<void> {
    await this.client.patch(`/api/ai/decisions/${decisionId}`, patch);
  }

  async deleteChatDecision(decisionId: string): Promise<void> {
    await this.client.delete(`/api/ai/decisions/${decisionId}`);
  }

  async setDecisionTracking(sessionId: string, enabled: boolean | null): Promise<void> {
    await this.client.put(`/api/ai/session/${sessionId}/decision-tracking`, { enabled });
  }

  async getDecisionSemantics(decisionId: string): Promise<DecisionSemantics> {
    const r = await this.client.get<ApiResponse<DecisionSemantics>>(`/api/semantic/decisions/${encodeURIComponent(decisionId)}/semantics`);
    return requireApiData(r.data);
  }

  async getDecisionLinkCandidates(decisionId: string, kind: 'task' | 'decision', q: string, limit = 10): Promise<DecisionLinkCandidate[]> {
    const r = await this.client.get<ApiResponse<{ items: DecisionLinkCandidate[] }>>(
      `/api/semantic/decisions/${encodeURIComponent(decisionId)}/candidates`, { params: { kind, q, limit } });
    return requireApiData(r.data).items;
  }

  async confirmDecisionAcceptance(decisionId: string): Promise<DecisionSemantics> {
    const r = await this.client.post<ApiResponse<DecisionSemantics>>(`/api/semantic/decisions/${encodeURIComponent(decisionId)}/accept`, { confirmed: true });
    return requireApiData(r.data);
  }

  async setDecisionReviewDate(decisionId: string, reviewDate: string | null): Promise<DecisionSemantics> {
    const r = await this.client.put<ApiResponse<DecisionSemantics>>(`/api/semantic/decisions/${encodeURIComponent(decisionId)}/review-date`, { reviewDate });
    return requireApiData(r.data);
  }

  async recordDecisionLink(decisionId: string, link: DecisionLinkInput): Promise<DecisionSemantics> {
    const r = await this.client.post<ApiResponse<DecisionSemantics>>(`/api/semantic/decisions/${encodeURIComponent(decisionId)}/links`, link);
    return requireApiData(r.data);
  }

  /** Stores a screenshot with a chat and reads it (a detailed read for Demo Designer). */
  async uploadChatScreen(sessionId: string, file: File, persona: string, question?: string): Promise<ApiResponse<{ screen: ChatScreen; reading: string }>> {
    const r = await this.client.post<ApiResponse<{ screen: ChatScreen; reading: string }>>(
      `/api/ai/session/${sessionId}/screens`,
      await file.arrayBuffer(),
      {
        headers: { 'Content-Type': file.type },
        params: { name: file.name.replace(/\.[a-z0-9]+$/i, ''), persona, ...(question?.trim() && { question: question.trim() }) },
        timeout: 2 * IMAGE_UPLOAD_TIMEOUT_MS,
      },
    );
    return r.data;
  }

  async listChatScreens(sessionId: string): Promise<ApiResponse<ChatScreen[]>> {
    const r = await this.client.get<ApiResponse<ChatScreen[]>>(`/api/ai/session/${sessionId}/screens`);
    return r.data;
  }

  /** The screenshot (or its marked-up copy) as a blob, fetched with sign-in. */
  async fetchChatScreenImage(screenId: string, annotated: boolean): Promise<Blob> {
    const r = await this.client.get<Blob>(`/api/ai/screens/${screenId}/image`, {
      params: annotated ? { annotated: 1 } : {}, responseType: 'blob', timeout: IMAGE_UPLOAD_TIMEOUT_MS,
    });
    return r.data;
  }

  async updateChatScreen(screenId: string, patch: { name?: string; inJourney?: boolean }): Promise<void> {
    await this.client.patch(`/api/ai/screens/${screenId}`, patch);
  }

  async reorderChatScreens(sessionId: string, ids: string[]): Promise<void> {
    await this.client.put(`/api/ai/session/${sessionId}/screens/order`, { ids });
  }

  async saveScreenAnnotation(screenId: string, png: Blob, note: string): Promise<void> {
    await this.client.put(`/api/ai/screens/${screenId}/annotation`, png, {
      headers: { 'Content-Type': 'image/png' }, params: { note }, timeout: IMAGE_UPLOAD_TIMEOUT_MS,
    });
  }

  async clearScreenAnnotation(screenId: string): Promise<void> {
    await this.client.delete(`/api/ai/screens/${screenId}/annotation`);
  }

  async deleteChatScreen(screenId: string): Promise<void> {
    await this.client.delete(`/api/ai/screens/${screenId}`);
  }

  // ─── Second opinions: "Ask another model" ──────────────────────────────────

  async listModelChoices(persona?: string): Promise<ApiResponse<ModelChoiceApi[]>> {
    const r = await this.client.get<ApiResponse<ModelChoiceApi[]>>('/api/ai/models', { params: persona !== undefined ? { persona } : undefined });
    return r.data;
  }

  /** Older servers assign the alternative's ID only after generation. */
  async askAnotherModel(sessionId: string, messageId: string, model: string): Promise<ApiResponse<{ turnId: string; alternateId?: string }>> {
    const r = await this.client.post<ApiResponse<{ turnId: string; alternateId?: string }>>(`/api/ai/session/${sessionId}/messages/${messageId}/alternates`, { model });
    return r.data;
  }

  async listAlternates(sessionId: string, turnId?: string): Promise<ApiResponse<ChatAlternate[]>> {
    const r = await this.client.get<ApiResponse<ChatAlternate[]>>(`/api/ai/session/${sessionId}/alternates`, { params: { turnId } });
    return r.data;
  }

  /** Makes an alternative the answer the chat continues from. */
  async useAlternate(alternateId: string): Promise<ApiResponse<{ messageId: string; content: string }>> {
    const r = await this.client.post<ApiResponse<{ messageId: string; content: string }>>(`/api/ai/alternates/${alternateId}/use`);
    return r.data;
  }

  // ─── "Don't use this" (per chat) ────────────────────────────────────────────

  async listExclusions(sessionId: string): Promise<ApiResponse<UsedSourceApi[]>> {
    const r = await this.client.get<ApiResponse<UsedSourceApi[]>>(`/api/ai/session/${sessionId}/exclusions`);
    return r.data;
  }

  async excludeSource(sessionId: string, source: UsedSourceApi): Promise<ApiResponse<UsedSourceApi[]>> {
    const r = await this.client.post<ApiResponse<UsedSourceApi[]>>(`/api/ai/session/${sessionId}/exclusions`, source);
    return r.data;
  }

  async includeSource(sessionId: string, sourceId: string): Promise<ApiResponse<UsedSourceApi[]>> {
    const r = await this.client.delete<ApiResponse<UsedSourceApi[]>>(`/api/ai/session/${sessionId}/exclusions/${sourceId}`);
    return r.data;
  }

  /** A table (rows of text) as an .xlsx download. */
  async exportXlsx(filename: string, sheets: Array<{ name: string; rows: string[][] }>): Promise<Blob> {
    const r = await this.client.post<Blob>('/api/ai/export/xlsx', { filename, sheets }, { responseType: 'blob', timeout: IMAGE_UPLOAD_TIMEOUT_MS });
    return r.data;
  }

  async chat(request: ChatRequest, signal?: AbortSignal): Promise<ApiResponse<ChatResponse>> {
    const r = await this.client.post<ApiResponse<ChatResponse>>(
      '/api/ai/chat',
      request,
      { timeout: CHAT_TIMEOUT_MS, ...(signal && { signal }) },
    );
    return r.data;
  }

  /** Full history can initialise a chat. A scoped recovery read never creates one. */
  async getSessionHistory(
    sessionId: string,
    turnId?: string,
  ): Promise<ApiResponse<{ sessionId: string; messages: ChatMessage[]; persona?: AthenaPersona; projectId: string | null; skillId: string | null }>> {
    const r = await this.client.get<ApiResponse<{ sessionId: string; messages: ChatMessage[]; persona?: AthenaPersona; projectId: string | null; skillId: string | null }>>(
      `/api/ai/session/${sessionId}/history`, turnId === undefined ? undefined : { params: { turnId } },
    );
    return r.data;
  }

  /** Lists past chat sessions for the sidebar, most recently active first — all chats, including Think-note ones. */
  async listChatSessions(): Promise<ApiResponse<{ sessions: ChatSessionSummary[] }>> {
    const r = await this.client.get<ApiResponse<{ sessions: ChatSessionSummary[] }>>('/api/ai/sessions');
    return r.data;
  }

  /** Deletes a chat session and its messages. */
  async deleteChatSession(sessionId: string): Promise<ApiResponse<{ deleted: true }>> {
    const r = await this.client.delete<ApiResponse<{ deleted: true }>>(`/api/ai/session/${sessionId}`);
    return r.data;
  }

  /** All of Athena's memories (instructions, examples, profile, suggestions). */
  async listMemories(): Promise<ApiResponse<{ memories: AthenaMemory[]; categorySchemaVersion?: number }>> {
    const r = await this.client.get<ApiResponse<{ memories: AthenaMemory[]; categorySchemaVersion?: number }>>('/api/memories');
    return r.data;
  }

  async memorySafeguards(): Promise<ApiResponse<{ safeguards: Array<{ id: string; name: string; description: string }> }>> {
    const r = await this.client.get<ApiResponse<{ safeguards: Array<{ id: string; name: string; description: string }> }>>('/api/memories/safeguards');
    return r.data;
  }

  async listAgents(): Promise<ApiResponse<import('../types/agents').AgentProfilesResponse>> {
    const r = await this.client.get<ApiResponse<import('../types/agents').AgentProfilesResponse>>('/api/agent-jobs/agents');
    return r.data;
  }

  async skillCatalogue(): Promise<ApiResponse<{ skills: import('../types/skills').Skill[] }>> {
    const r = await this.client.get<ApiResponse<{ skills: import('../types/skills').Skill[] }>>('/api/agent-jobs/skills');
    return r.data;
  }

  async createSkill(id: string, config: import('../types/skills').SkillConfig): Promise<ApiResponse<import('../types/skills').Skill>> {
    const r = await this.client.post<ApiResponse<import('../types/skills').Skill>>('/api/agent-jobs/skills', { id, config });
    return r.data;
  }

  async createMemory(input: { content: string; kind?: 'memory' | 'instruction' | 'rule'; scopeType: MemoryScopeType; scopeValue?: string | null }): Promise<ApiResponse<AthenaMemory>> {
    const r = await this.client.post<ApiResponse<AthenaMemory>>('/api/memories', input);
    return r.data;
  }

  async memoryEditingStatus(): Promise<ApiResponse<{ active: boolean }>> {
    const r = await this.client.get<ApiResponse<{ active: boolean }>>('/api/memories/editing-status');
    return r.data;
  }

  async sharedMemoryDrafts(): Promise<ApiResponse<{ drafts: Array<{ memoryId: string; draft: SharedMemoryDraft }> }>> {
    const r = await this.client.get<ApiResponse<{ drafts: Array<{ memoryId: string; draft: SharedMemoryDraft }> }>>('/api/memories/drafts');
    return r.data;
  }

  async acquireMemoryEdit(id: string, takeover = false): Promise<ApiResponse<{ token: string; draft: SharedMemoryDraft | null }>> {
    const r = await this.client.post<ApiResponse<{ token: string; draft: SharedMemoryDraft | null }>>(`/api/memories/${id}/edit-lease`, { takeover });
    return r.data;
  }

  async saveMemoryDraft(id: string, token: string, draft: SharedMemoryDraft): Promise<ApiResponse<{ saved: true }>> {
    const r = await this.client.put<ApiResponse<{ saved: true }>>(`/api/memories/${id}/draft`, { token, draft });
    return r.data;
  }

  async discardMemoryDraft(id: string, token: string, sequence: number): Promise<ApiResponse<{ discarded: true }>> {
    const r = await this.client.delete<ApiResponse<{ discarded: true }>>(`/api/memories/${id}/draft`, { data: { token, sequence } });
    return r.data;
  }

  async renewMemoryEdit(token: string): Promise<ApiResponse<{ renewed: true }>> {
    const r = await this.client.put<ApiResponse<{ renewed: true }>>(`/api/memories/edit-lease/${token}`);
    return r.data;
  }

  async releaseMemoryEdit(token: string): Promise<ApiResponse<{ released: true }>> {
    const r = await this.client.delete<ApiResponse<{ released: true }>>(`/api/memories/edit-lease/${token}`);
    return r.data;
  }

  async updateMemory(id: string, patch: Partial<Pick<AthenaMemory, 'content' | 'scopeType' | 'scopeValue' | 'status' | 'kind'>> & { revision: number; editLease?: string; draftSequence?: number }): Promise<ApiResponse<AthenaMemory>> {
    const r = await this.client.patch<ApiResponse<AthenaMemory>>(`/api/memories/${id}`, patch);
    return r.data;
  }

  async deleteMemory(id: string, revision: number): Promise<ApiResponse<{ deleted: true }>> {
    const r = await this.client.delete<ApiResponse<{ deleted: true }>>(`/api/memories/${id}`, { params: { revision } });
    return r.data;
  }

  /** 👍 saves the reply as an example; 👎 + note returns a suggested instruction. */
  async sendReplyFeedback(input: { sessionId: string | null; rating: 'up' | 'down'; comment?: string; replyContent: string; persona?: string }): Promise<ApiResponse<{ memory: AthenaMemory | null }>> {
    const r = await this.client.post<ApiResponse<{ memory: AthenaMemory | null }>>('/api/memories/feedback', input);
    return r.data;
  }

  /** Renames a chat (locks the title against automatic re-titling). */
  async renameChatSession(sessionId: string, title: string): Promise<ApiResponse<{ sessionId: string; title: string }>> {
    const r = await this.client.patch<ApiResponse<{ sessionId: string; title: string }>>(
      `/api/ai/session/${sessionId}/title`, { title },
    );
    return r.data;
  }

  /** Pins or unpins a chat in the sidebar. */
  async setChatSessionPinned(sessionId: string, pinned: boolean): Promise<ApiResponse<{ sessionId: string; pinned: boolean }>> {
    const r = await this.client.patch<ApiResponse<{ sessionId: string; pinned: boolean }>>(
      `/api/ai/session/${sessionId}/pinned`, { pinned },
    );
    return r.data;
  }

  /** Full-text search across all chat titles and message text; returns matching ids and summaries. */
  async searchChatSessions(query: string, signal?: AbortSignal): Promise<ApiResponse<{ ids: string[]; sessions?: ChatSessionSummary[] }>> {
    const r = await this.client.get<ApiResponse<{ ids: string[]; sessions?: ChatSessionSummary[] }>>('/api/ai/sessions/search', { params: { q: query }, ...(signal && { signal }) });
    return r.data;
  }

  /** Looks up the chat session already linked to a Think note, if any — used by the embedded Athena panel to restore the right conversation when the user switches notes. */
  async getSessionIdForNote(noteId: string): Promise<ApiResponse<{ sessionId: string | null }>> {
    const r = await this.client.get<ApiResponse<{ sessionId: string | null }>>(
      `/api/ai/sessions/note/${encodeURIComponent(noteId)}`,
    );
    return r.data;
  }

  /** The chat linked to a task, project, Discover item or email ('<type>:<id>'), if any — one conversation per item in the floating chat. */
  async getSessionIdForItem(itemKey: string): Promise<ApiResponse<{ sessionId: string | null }>> {
    const r = await this.client.get<ApiResponse<{ sessionId: string | null }>>(
      `/api/ai/sessions/item/${encodeURIComponent(itemKey)}`,
    );
    return r.data;
  }

  /** Generates an on-demand summary of a note's content, shown when a note has no chat started yet. */
  async summarizeNote(title: string, content: string): Promise<ApiResponse<{ summary: string }>> {
    const r = await this.client.post<ApiResponse<{ summary: string }>>(
      '/api/ai/summarize-note',
      { title, content },
      { timeout: CHAT_TIMEOUT_MS },
    );
    return r.data;
  }

  /** Cached moment-of-work insights for the note's saved version; starts one background check when none exists. Safe to poll. */
  async ensureNoteInsights(noteId: string): Promise<ApiResponse<NoteInsightsView>> {
    const r = await this.client.post<ApiResponse<NoteInsightsView>>(
      `/api/notes/${encodeURIComponent(noteId)}/insights`,
    );
    return r.data;
  }

  /** Tells Athena what the live editor actually did with the edits attached to one of her replies. */
  async recordNoteEditReceipt(messageId: string, receipt: NoteEditDeliveryResult): Promise<void> {
    const result = await this.client.put<ApiResponse<{ stored: boolean }>>(
      `/api/ai/messages/${encodeURIComponent(messageId)}/note-edit-receipt`, receipt);
    if (!result.data.success || result.data.data.stored !== true) throw new Error('The editor receipt could not be recorded.');
  }

  /** Hides one insight chip for that note version. */
  async dismissNoteInsight(noteId: string, signature: string, findingId: string): Promise<ApiResponse<NoteInsightsView>> {
    const r = await this.client.post<ApiResponse<NoteInsightsView>>(
      `/api/notes/${encodeURIComponent(noteId)}/insights/dismiss`,
      { signature, findingId },
    );
    return r.data;
  }

  /** Switches a session's persona (e.g. "general" <-> "brainstorming"). */
  async setSessionPersona(
    sessionId: string,
    persona: AthenaPersona,
  ): Promise<ApiResponse<{ sessionId: string; persona: AthenaPersona }>> {
    const r = await this.client.patch<ApiResponse<{ sessionId: string; persona: AthenaPersona }>>(
      `/api/ai/session/${sessionId}/persona`,
      { persona },
    );
    return r.data;
  }

  async setSessionSkill(sessionId: string, skillId: string | null): Promise<ApiResponse<{ sessionId: string; skillId: string | null }>> {
    const r = await this.client.patch<ApiResponse<{ sessionId: string; skillId: string | null }>>(
      `/api/ai/session/${sessionId}/skill`, { skillId });
    return r.data;
  }

  /** Assigns or clears the project associated with a chat session. */
  async setSessionProject(
    sessionId: string,
    projectId: string | null,
  ): Promise<ApiResponse<{ sessionId: string; projectId: string | null }>> {
    const r = await this.client.patch<ApiResponse<{ sessionId: string; projectId: string | null }>>(
      `/api/ai/session/${sessionId}/project`,
      { projectId },
    );
    return r.data;
  }

  /** Formats a session's conversation into a note and saves it to Think, returning a deep link. */
  /** A structured first draft of a spec note from the conversation (title + Markdown). */
  async draftSpecFromSession(sessionId: string): Promise<ApiResponse<{ title: string; markdown: string }>> {
    return (await this.client.post<ApiResponse<{ title: string; markdown: string }>>(`/api/ai/session/${sessionId}/spec-draft`, {}, { timeout: 2 * CHAT_TIMEOUT_MS })).data;
  }

  /** Moves the chat in alongside a note: Think shows this conversation for that note. */
  async linkSessionToNote(sessionId: string, noteId: string, title: string): Promise<ApiResponse<{ linkedTasks: number }>> {
    return (await this.client.post<ApiResponse<{ linkedTasks: number }>>(`/api/ai/session/${sessionId}/link-note`, { noteId, title })).data;
  }

  async exportSessionToThink(sessionId: string): Promise<ApiResponse<ExportToThinkResponse>> {
    const r = await this.client.post<ApiResponse<ExportToThinkResponse>>(
      `/api/ai/session/${sessionId}/export-to-think`,
      {},
      { timeout: CHAT_TIMEOUT_MS },
    );
    return r.data;
  }

  async endSession(
    sessionId: string,
  ): Promise<ApiResponse<{ summary: string }>> {
    const r = await this.client.post<ApiResponse<{ summary: string }>>(
      `/api/ai/session/${sessionId}/end`,
    );
    return r.data;
  }

  async confirmAction(
    proposalId: string,
  ): Promise<ApiResponse<WriteActionProposal>> {
    const r = await this.client.post<ApiResponse<WriteActionProposal>>(
      `/api/ai/actions/${proposalId}/confirm`,
    );
    return r.data;
  }

  async cancelAction(
    proposalId: string,
  ): Promise<ApiResponse<WriteActionProposal>> {
    const r = await this.client.post<ApiResponse<WriteActionProposal>>(
      `/api/ai/actions/${proposalId}/cancel`,
    );
    return r.data;
  }

  // ─── Taxonomy ─────────────────────────────────────────────────────────────

  async getTaxonomy(): Promise<ApiResponse<TaxonomyTag[]>> {
    const r = await this.client.get<ApiResponse<TaxonomyTag[]>>('/api/taxonomy');
    return r.data;
  }

  async createTag(input: { name: string; parentId?: string | null; colour?: string | null }): Promise<ApiResponse<TaxonomyTag>> {
    const r = await this.client.post<ApiResponse<TaxonomyTag>>('/api/taxonomy', input);
    return r.data;
  }

  async updateTag(id: string, input: { name?: string; colour?: string | null }): Promise<ApiResponse<{ id: string }>> {
    const r = await this.client.patch<ApiResponse<{ id: string }>>(`/api/taxonomy/${id}`, input);
    return r.data;
  }

  async deleteTag(id: string): Promise<ApiResponse<void>> {
    const r = await this.client.delete<ApiResponse<void>>(`/api/taxonomy/${id}`);
    return r.data;
  }

  async suggestTagSplit(id: string): Promise<ApiResponse<{ suggestions: string[] }>> {
    const r = await this.client.post<ApiResponse<{ suggestions: string[] }>>(`/api/tag-suggestions/${id}/split`, {});
    return r.data;
  }

  async getPendingTags(): Promise<ApiResponse<Array<{ suggestion: string; item_id: string; item_title: string }>>> {
    const r = await this.client.get<ApiResponse<Array<{ suggestion: string; item_id: string; item_title: string }>>>('/api/taxonomy/pending');
    return r.data;
  }

  async dismissPendingTag(suggestion: string): Promise<ApiResponse<void>> {
    const r = await this.client.post<ApiResponse<void>>('/api/taxonomy/pending/dismiss', { suggestion });
    return r.data;
  }

  async getTagSuggestions(all = false): Promise<ApiResponse<PendingSuggestion[]>> {
    const r = await this.client.get<ApiResponse<PendingSuggestion[]>>('/api/tag-suggestions', { params: all ? { all: 1 } : {} });
    return r.data;
  }

  async getTagSuggestionCounts(): Promise<ApiResponse<{ strong: number; weak: number }>> {
    const r = await this.client.get<ApiResponse<{ strong: number; weak: number }>>('/api/tag-suggestions/counts');
    return r.data;
  }

  async acceptTagSuggestion(id: string, parentId: string | null): Promise<ApiResponse<void>> {
    const r = await this.client.post<ApiResponse<void>>(`/api/tag-suggestions/${id}/accept`, { parentId });
    return r.data;
  }

  async rejectTagSuggestion(id: string): Promise<ApiResponse<void>> {
    const r = await this.client.post<ApiResponse<void>>(`/api/tag-suggestions/${id}/reject`, {});
    return r.data;
  }

  async rejectAllTagSuggestions(): Promise<ApiResponse<{ rejected: number }>> {
    const r = await this.client.post<ApiResponse<{ rejected: number }>>('/api/tag-suggestions/reject-all', {});
    return r.data;
  }

  async mergeTagSuggestion(id: string, mergeToId: string): Promise<ApiResponse<void>> {
    const r = await this.client.post<ApiResponse<void>>(`/api/tag-suggestions/${id}/merge`, { mergeToId });
    return r.data;
  }

  async getHealthReport(): Promise<ApiResponse<{ content: string; generatedAt: string | null }>> {
    const r = await this.client.get<ApiResponse<{ content: string; generatedAt: string | null }>>('/api/tag-suggestions/health');
    return r.data;
  }

  async triggerRetag(all = false): Promise<ApiResponse<{ queued: number; message: string }>> {
    const r = await this.client.post<ApiResponse<{ queued: number; message: string }>>(
      `/api/taxonomy/retag${all ? '?all=true' : ''}`,
      {},
    );
    return r.data;
  }

  async getRetagStatus(): Promise<ApiResponse<{ done: number; total: number; running: boolean; completedAt: string | null }>> {
    const r = await this.client.get<ApiResponse<{ done: number; total: number; running: boolean; completedAt: string | null }>>('/api/taxonomy/retag/status');
    return r.data;
  }

  async triggerDocRetag(extraRepos: string[] = []): Promise<ApiResponse<{ queued: number; message: string }>> {
    const r = await this.client.post<ApiResponse<{ queued: number; message: string }>>('/api/documents/retag', { repos: extraRepos });
    return r.data;
  }

  async getDocRetagStatus(): Promise<ApiResponse<{ done: number; total: number; running: boolean; completedAt: string | null }>> {
    const r = await this.client.get<ApiResponse<{ done: number; total: number; running: boolean; completedAt: string | null }>>('/api/documents/retag/status');
    return r.data;
  }

  async getNoteTags(noteId: string): Promise<ApiResponse<TaxonomyTag[]>> {
    const r = await this.client.get<ApiResponse<TaxonomyTag[]>>(`/api/notes/${noteId}/tags`);
    return r.data;
  }

  async retagNote(noteId: string): Promise<ApiResponse<{ applied: number; skipped?: string }>> {
    const r = await this.client.post<ApiResponse<{ applied: number; skipped?: string }>>(`/api/notes/${noteId}/tags/retag`, {});
    return r.data;
  }

  async setNoteTags(noteId: string, tagIds: string[], expectedTagIds: string[]): Promise<ApiResponse<unknown>> {
    const r = await this.client.put<ApiResponse<unknown>>(`/api/notes/${noteId}/tags`, { tagIds, expectedTagIds });
    return r.data;
  }

  // ─── Note attachments (links to Library documents) ───────────────────────

  async getNoteAttachments(noteId: string): Promise<ApiResponse<NoteAttachment[]>> {
    const r = await this.client.get<ApiResponse<NoteAttachment[]>>(`/api/notes/${noteId}/documents`);
    return r.data;
  }

  async attachNoteDocument(noteId: string, contentItemId: string): Promise<ApiResponse<NoteAttachment[]>> {
    const r = await this.client.post<ApiResponse<NoteAttachment[]>>(`/api/notes/${noteId}/documents`, { contentItemId });
    return r.data;
  }

  /** Uploads a file into the note's workstream in the Library and attaches it to the note. */
  async uploadNoteAttachment(noteId: string, file: File, onProgress?: (percent: number) => void): Promise<ApiResponse<{ contentItemId: string; documents: NoteAttachment[] }>> {
    const formData = new FormData();
    formData.append('file', file);
    const r = await this.client.post<ApiResponse<{ contentItemId: string; documents: NoteAttachment[] }>>(`/api/notes/${noteId}/documents/upload`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: IMAGE_UPLOAD_TIMEOUT_MS,
      onUploadProgress: (evt) => {
        if (!onProgress || !evt.total) return;
        onProgress(Math.round((evt.loaded / evt.total) * 100));
      },
    });
    return r.data;
  }

  /** Removes the link only; the document stays in the Library. */
  async detachNoteDocument(noteId: string, contentItemId: string): Promise<ApiResponse<{ removed: boolean; documents: NoteAttachment[] }>> {
    const r = await this.client.delete<ApiResponse<{ removed: boolean; documents: NoteAttachment[] }>>(`/api/notes/${noteId}/documents/${contentItemId}`);
    return r.data;
  }

  // ─── Tasks ────────────────────────────────────────────────────────────────

  async getTasks(params?: { status?: string; projectId?: string }): Promise<ApiResponse<PaginatedList<PlanTask>>> {
    const r = await this.client.get<ApiResponse<PaginatedList<PlanTask>>>('/api/tasks', { params });
    if (r.data.success && Array.isArray(r.data.data?.items)) {
      return { ...r.data, data: { ...r.data.data, items: r.data.data.items.map(normaliseTask) } };
    }
    return r.data;
  }

  async createTask(input: CreateTaskInput): Promise<ApiResponse<PlanTask & { assistanceStatus?: 'queued' | 'failed' | 'skipped' }>> {
    requestCompletionNotifications();
    const r = await this.client.post<ApiResponse<PlanTask & { assistanceStatus?: 'queued' | 'failed' | 'skipped' }>>('/api/tasks', input);
    return r.data;
  }

  async updateTask(id: string, input: Record<string, unknown>): Promise<ApiResponse<PlanTask>> {
    if (typeof input.status === 'string' && input.statusChangeNote === undefined) {
      const current = await this.getTaskStatusSnapshot(id);
      if (current.status !== input.status) {
        let saved: ApiResponse<PlanTask> | undefined;
        await requestTaskStatusChange([{ taskId: id, title: current.title, from: current.status, to: input.status }],
          async note => {
            const response = await this.updateTask(id, { ...input, statusChangeNote: note, expectedStatus: current.status });
            if (!response.success) throw new Error(response.error.message);
            saved = response;
          });
        if (!saved) throw new Error('The status change was not saved.');
        return saved;
      }
    }
    if (input.status !== undefined && input.status !== 'inbox' && input.status !== 'completed') requestCompletionNotifications();
    const r = await this.client.patch<ApiResponse<PlanTask>>(`/api/tasks/${id}`, input);
    return r.data.success && r.data.data ? { ...r.data, data: normaliseTask(r.data.data) } : r.data;
  }

  async getTaskStatusSnapshot(id: string): Promise<PlanTask> {
    const response = (await this.client.get<ApiResponse<PlanTask>>(`/api/tasks/${encodeURIComponent(id)}`)).data;
    if (!response.success) throw new Error(response.error.message);
    return normaliseTask(response.data);
  }

  async reviewTaskStatusChanges(changes: Array<{ taskId: string; status: string; reason?: string; waitingOn?: string; expectedStatus?: string }>): Promise<void> {
    const moves: TaskStatusMove[] = [];
    for (const change of changes) {
      const task = await this.getTaskStatusSnapshot(change.taskId);
      if (change.expectedStatus !== undefined && task.status !== change.expectedStatus) throw new Error('The task status changed since Athena proposed the move. Review the current task.');
      if (task.status !== change.status) moves.push({ taskId: task.id, title: task.title, from: task.status, to: change.status });
    }
    if (!moves.length) return;
    const applied = new Set<string>();
    await requestTaskStatusChange(moves, async note => {
      try {
        for (const move of moves) {
          if (applied.has(move.taskId)) continue;
          const change = changes.find(item => item.taskId === move.taskId);
          const response = await this.updateTask(move.taskId, { status: move.to, expectedStatus: move.from, statusChangeNote: note,
            ...(change?.waitingOn !== undefined ? { waitingOn: change.waitingOn } : {}),
            ...(change?.reason ? { statusProposedBy: 'athena' } : {}) });
          if (!response.success) throw new Error(response.error.message);
          applied.add(move.taskId);
        }
      } catch (error) {
        if (!applied.size) throw error;
        throw new Error(`${applied.size} task(s) saved. Remaining moves were not saved; retry submits only those remaining. ${error instanceof Error ? error.message : String(error)}`);
      }
    }, changes.map(change => change.reason ?? '').filter(Boolean).join('\n\n'));
  }

  async reviewPlan(today: string): Promise<ApiResponse<PlanReview>> {
    const r = await this.client.post<ApiResponse<PlanReview>>('/api/tasks/review', { today }, { timeout: CHAT_TIMEOUT_MS });
    return r.data;
  }

  async getAtRiskTasks(): Promise<ApiResponse<AtRiskTask[]>> {
    const r = await this.client.get<ApiResponse<AtRiskTask[]>>('/api/tasks/at-risk');
    return r.data;
  }

  async getDayCheckin(): Promise<ApiResponse<DayCheckin>> {
    const r = await this.client.get<ApiResponse<DayCheckin>>('/api/tasks/checkin');
    return r.data;
  }

  async saveDayCheckin(today: string, status: 'completed' | 'skipped', settled: Array<{ taskId: string; action: CheckinAction }> = []): Promise<ApiResponse<{ day: string; status: string }>> {
    const r = await this.client.post<ApiResponse<{ day: string; status: string }>>('/api/tasks/checkin', { today, status, settled });
    return r.data;
  }

  /** Removes a task from Plan without deleting it (used to dismiss Inbox suggestions). */
  async archiveTask(id: string): Promise<ApiResponse<unknown>> {
    const r = await this.client.post<ApiResponse<unknown>>(`/api/tasks/${id}/archive`);
    return r.data;
  }

  async deleteTask(id: string): Promise<ApiResponse<unknown>> {
    const r = await this.client.delete<ApiResponse<unknown>>(`/api/tasks/${id}`);
    return r.data;
  }

  async getTaskNotes(taskId: string): Promise<ApiResponse<unknown>> {
    const r = await this.client.get<ApiResponse<unknown>>(`/api/tasks/${taskId}/notes`);
    return r.data;
  }

  async addTaskNote(taskId: string, body: string): Promise<ApiResponse<unknown>> {
    const r = await this.client.post<ApiResponse<unknown>>(`/api/tasks/${taskId}/notes`, { body });
    return r.data;
  }

  async getTaskLinks(taskId: string): Promise<ApiResponse<unknown>> {
    const r = await this.client.get<ApiResponse<unknown>>(`/api/tasks/${taskId}/links`);
    return r.data;
  }

  async addTaskLink(taskId: string, link: { targetType: string; targetId: string; targetTitle: string; targetUrl?: string }): Promise<ApiResponse<unknown>> {
    const r = await this.client.post<ApiResponse<unknown>>(`/api/tasks/${taskId}/links`, link);
    return r.data;
  }

  async removeTaskLink(taskId: string, linkId: string): Promise<ApiResponse<unknown>> {
    const r = await this.client.delete<ApiResponse<unknown>>(`/api/tasks/${taskId}/links/${linkId}`);
    return r.data;
  }

  async importTasks(content: string, type: string): Promise<ApiResponse<unknown>> {
    const r = await this.client.post<ApiResponse<unknown>>('/api/tasks/import', { content, type });
    return r.data;
  }

  // ─── Projects ─────────────────────────────────────────────────────────────

  async getProjects(): Promise<ApiResponse<Project[]>> {
    const r = await this.client.get<ApiResponse<Project[]>>('/api/projects');
    return r.data;
  }

  async getProjectGroups(): Promise<ApiResponse<{ id: string; name: string }[]>> {
    const r = await this.client.get<ApiResponse<{ id: string; name: string }[]>>('/api/projects/groups');
    return r.data;
  }

  async createProject(input: ProjectWriteFields & ProjectRelationsInput & { id?: string }): Promise<ApiResponse<Project>> {
    const r = await this.client.post<ApiResponse<Project>>('/api/projects', input);
    return r.data;
  }

  async updateProject(id: string, input: Partial<ProjectWriteFields> & ProjectRelationsInput): Promise<ApiResponse<Project>> {
    const r = await this.client.patch<ApiResponse<Project>>(`/api/projects/${id}`, input);
    return r.data;
  }

  async deleteProject(id: string): Promise<ApiResponse<void>> {
    const r = await this.client.delete<ApiResponse<void>>(`/api/projects/${id}`);
    return r.data;
  }

  async getProjectCockpit(id: string): Promise<ApiResponse<ProjectCockpit>> {
    const r = await this.client.get<ApiResponse<ProjectCockpit>>(`/api/projects/${encodeURIComponent(id)}/cockpit`);
    return r.data;
  }
  async downloadDeliverable(id: string, format: 'docx' | 'pptx', revision: number, noteRevision: number): Promise<{ blob: Blob; filename: string }> {
    const response = await this.client.post<Blob>(`/api/work-content/${encodeURIComponent(id)}/download`,
      { format, revision, noteRevision }, { responseType: 'blob', timeout: IMAGE_UPLOAD_TIMEOUT_MS }).catch(async (error: unknown) => {
      if (axios.isAxiosError(error) && error.response?.data instanceof Blob
        && error.response.data.type.includes('json')) {
        error.response.data = JSON.parse(await error.response.data.text()) as unknown;
      }
      throw error;
    });
    const disposition = String(response.headers['content-disposition'] ?? '');
    const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    if (!encoded) throw new Error('The generated download did not include a file name.');
    return { blob: response.data, filename: decodeURIComponent(encoded) };
  }
  async getProgressReviews(id: string, offset = 0): Promise<ApiResponse<import('../types/progressReview').ProgressReviewPage>> {
    return (await this.client.get<ApiResponse<import('../types/progressReview').ProgressReviewPage>>(
      `/api/projects/${encodeURIComponent(id)}/progress-reviews`, { params: { offset } })).data;
  }
  async getProgressReview(id: string, reviewId: string): Promise<ApiResponse<import('../types/progressReview').ProgressReview>> {
    return (await this.client.get<ApiResponse<import('../types/progressReview').ProgressReview>>(
      `/api/projects/${encodeURIComponent(id)}/progress-reviews/${encodeURIComponent(reviewId)}`)).data;
  }
  async generateProgressReview(id: string, requestId: string): Promise<ApiResponse<import('../types/progressReview').ProgressReview>> {
    return (await this.client.post<ApiResponse<import('../types/progressReview').ProgressReview>>(
      `/api/projects/${encodeURIComponent(id)}/progress-reviews`, { requestId }, { timeout: CHAT_TIMEOUT_MS })).data;
  }
  /** Drafts a status update into Plan › Drafts (unsent) with its task: one workstream, or the whole week when no id is given. */
  async draftStatusUpdate(projectId: string | null, recipient: string): Promise<ApiResponse<import('../types/workContext').StatusUpdateResult>> {
    return (await this.client.post<ApiResponse<import('../types/workContext').StatusUpdateResult>>(
      projectId === null ? '/api/today/goals/status-update' : `/api/projects/${encodeURIComponent(projectId)}/status-update`,
      recipient.trim() ? { recipient: recipient.trim() } : {}, { timeout: CHAT_TIMEOUT_MS })).data;
  }
  /** Every open risk, issue and question across live workstreams. */
  async getOpenRegister(): Promise<ApiResponse<import('../types/workContext').OpenRegister>> {
    return (await this.client.get<ApiResponse<import('../types/workContext').OpenRegister>>('/api/today/register')).data;
  }
  async getAway(): Promise<ApiResponse<import('../types/workContext').AwayStatus>> {
    return (await this.client.get<ApiResponse<import('../types/workContext').AwayStatus>>('/api/today/away')).data;
  }
  async setAway(until: string, from?: string): Promise<ApiResponse<import('../types/workContext').AwayStatus>> {
    return (await this.client.put<ApiResponse<import('../types/workContext').AwayStatus>>('/api/today/away', { until, ...(from ? { from } : {}) })).data;
  }
  async endAway(): Promise<ApiResponse<import('../types/workContext').AwayStatus>> {
    return (await this.client.delete<ApiResponse<import('../types/workContext').AwayStatus>>('/api/today/away')).data;
  }
  /** Which of these calendar entries have a recorded outcome note: event id → note id. */
  async getMeetingOutcomes(eventIds: readonly string[]): Promise<ApiResponse<Record<string, string>>> {
    return (await this.client.get<ApiResponse<Record<string, string>>>('/api/timeline/meeting-outcomes', { params: { ids: eventIds.join(',') } })).data;
  }
  async getProjectChanges(id: string, since: string): Promise<ApiResponse<import('../types/workContext').ProjectChanges>> {
    return (await this.client.get<ApiResponse<import('../types/workContext').ProjectChanges>>(
      `/api/projects/${encodeURIComponent(id)}/changes`, { params: { since } })).data;
  }
  async prepareMeeting(id: string, projectId?: string): Promise<ApiResponse<import('../types/workContext').MeetingPreparation>> {
    return (await this.client.get<ApiResponse<import('../types/workContext').MeetingPreparation>>(
      `/api/timeline/${encodeURIComponent(id)}/preparation`, { params: { projectId } })).data;
  }

  async getProjectRegister(id: string, params: { status?: string; kind?: string; limit?: number; offset?: number }): Promise<ApiResponse<ProjectRegisterPage>> {
    const r = await this.client.get<ApiResponse<ProjectRegisterPage>>(`/api/projects/${encodeURIComponent(id)}/register`, { params });
    return r.data;
  }

  async createProjectRegisterItem(id: string, input: ProjectRegisterInput): Promise<ApiResponse<ProjectRegisterItem>> {
    const r = await this.client.post<ApiResponse<ProjectRegisterItem>>(`/api/projects/${encodeURIComponent(id)}/register`, input);
    return r.data;
  }

  async updateProjectRegisterItem(id: string, itemId: string, input: ProjectRegisterInput): Promise<ApiResponse<ProjectRegisterItem>> {
    const r = await this.client.patch<ApiResponse<ProjectRegisterItem>>(`/api/projects/${encodeURIComponent(id)}/register/${encodeURIComponent(itemId)}`, input);
    return r.data;
  }

  async deleteProjectRegisterItem(id: string, itemId: string): Promise<void> {
    await this.client.delete(`/api/projects/${encodeURIComponent(id)}/register/${encodeURIComponent(itemId)}`);
  }

  async promoteProjectDecision(id: string, decisionId: string, kind: ProjectRegisterKind): Promise<ApiResponse<{ item: ProjectRegisterItem; created: boolean }>> {
    const r = await this.client.post<ApiResponse<{ item: ProjectRegisterItem; created: boolean }>>(`/api/projects/${encodeURIComponent(id)}/register/promote`, { decisionId, kind });
    return r.data;
  }

  // ─── Review packets ───────────────────────────────────────────────────────

  async getPacketCandidates(id: string): Promise<ApiResponse<{ items: PacketCandidate[]; limitPerType: number }>> {
    const r = await this.client.get<ApiResponse<{ items: PacketCandidate[]; limitPerType: number }>>(`/api/projects/${encodeURIComponent(id)}/packet-candidates`);
    return r.data;
  }

  async getReviewPackets(id: string): Promise<ApiResponse<ReviewPacketSummary[]>> {
    const r = await this.client.get<ApiResponse<ReviewPacketSummary[]>>(`/api/projects/${encodeURIComponent(id)}/packets`);
    return r.data;
  }

  async getReviewPacket(id: string, packetId: string): Promise<ApiResponse<ReviewPacket>> {
    const r = await this.client.get<ApiResponse<ReviewPacket>>(`/api/projects/${encodeURIComponent(id)}/packets/${encodeURIComponent(packetId)}`);
    return r.data;
  }

  async createReviewPacket(id: string, input: { title: string; items: Array<{ sourceType: PacketSourceType; sourceId: string }> }): Promise<ApiResponse<ReviewPacket>> {
    const r = await this.client.post<ApiResponse<ReviewPacket>>(`/api/projects/${encodeURIComponent(id)}/packets`, input);
    return r.data;
  }

  async setReviewPacketItemChecked(id: string, packetId: string, position: number, checked: boolean): Promise<ApiResponse<ReviewPacket>> {
    const r = await this.client.patch<ApiResponse<ReviewPacket>>(`/api/projects/${encodeURIComponent(id)}/packets/${encodeURIComponent(packetId)}/items/${position}`, { checked });
    return r.data;
  }

  async approveReviewPacket(id: string, packetId: string, acknowledgeStale: boolean): Promise<ApiResponse<ReviewPacket>> {
    const r = await this.client.post<ApiResponse<ReviewPacket>>(`/api/projects/${encodeURIComponent(id)}/packets/${encodeURIComponent(packetId)}/approve`, { acknowledgeStale });
    return r.data;
  }

  async exportReviewPacket(id: string, packetId: string): Promise<ApiResponse<{ filename: string; markdown: string }>> {
    const r = await this.client.get<ApiResponse<{ filename: string; markdown: string }>>(`/api/projects/${encodeURIComponent(id)}/packets/${encodeURIComponent(packetId)}/export`);
    return r.data;
  }

  async deleteReviewPacket(id: string, packetId: string): Promise<void> {
    await this.client.delete(`/api/projects/${encodeURIComponent(id)}/packets/${encodeURIComponent(packetId)}`);
  }

  // ─── Repo-Tag Mappings ────────────────────────────────────────────────────

  async getRepoMappings(): Promise<ApiResponse<RepoTagMapping[]>> {
    const r = await this.client.get<ApiResponse<RepoTagMapping[]>>('/api/repo-mappings');
    return r.data;
  }

  async createRepoMapping(input: { tagId: string; githubRepos: string[]; gitlabPaths: string[] }): Promise<ApiResponse<RepoTagMapping>> {
    const r = await this.client.post<ApiResponse<RepoTagMapping>>('/api/repo-mappings', input);
    return r.data;
  }

  async updateRepoMapping(id: string, input: { tagId?: string; githubRepos?: string[]; gitlabPaths?: string[] }): Promise<ApiResponse<RepoTagMapping>> {
    const r = await this.client.patch<ApiResponse<RepoTagMapping>>(`/api/repo-mappings/${id}`, input);
    return r.data;
  }

  async deleteRepoMapping(id: string): Promise<ApiResponse<void>> {
    const r = await this.client.delete<ApiResponse<void>>(`/api/repo-mappings/${id}`);
    return r.data;
  }

  // ─── Tags (Change 007) ────────────────────────────────────────────────────

  // ─── Work calendar manual import (Change 004) ──────────────────────────────

  async importIbmCalendar(events: unknown[]): Promise<ApiResponse<{ imported: number }>> {
    const r = await this.client.post<ApiResponse<{ imported: number }>>(
      '/api/capture/ibm-calendar',
      { events },
    );
    return r.data;
  }

  // ─── Documents library ───────────────────────────────────────────────────

  async getDocumentLibrary(
    extraRepos: string[] = [],
    repoLabels: Record<string, string> = {},
  ): Promise<ApiResponse<DocEntry[]>> {    const params: Record<string, unknown> = {};
    if (extraRepos.length > 0) params['repos'] = extraRepos;
    if (Object.keys(repoLabels).length > 0) params['repoLabels'] = JSON.stringify(repoLabels);
    const r = await this.client.get<ApiResponse<DocEntry[]>>('/api/documents/library', { params });
    return r.data;
  }

  /** OneDrive (work tenant) connection + sync status. */
  async getAllianceStatus(): Promise<ApiResponse<AllianceStatus>> {
    const r = await this.client.get<ApiResponse<AllianceStatus>>('/api/integrations/alliance/status');
    return r.data;
  }

  /** Starts a OneDrive sync in the background. */
  async syncOneDrive(): Promise<ApiResponse<{ started: boolean }>> {
    const r = await this.client.post<ApiResponse<{ started: boolean }>>('/api/integrations/alliance/sync');
    return r.data;
  }

  async getDocumentContent(repo: string, path: string): Promise<ApiResponse<DocumentContent>> {
    const r = await this.client.get<ApiResponse<DocumentContent>>('/api/documents/content', { params: { repo, path } });
    return r.data;
  }

  async setDocumentTags(docId: string, tagIds: string[]): Promise<ApiResponse<string[]>> {
    const r = await this.client.put<ApiResponse<string[]>>('/api/documents/tags', { docId, tagIds });
    return r.data;
  }

  /**
   * Uploads a Word/Excel/PowerPoint/PDF/Markdown/text file: extracts plain
   * text, stores the original file in Azure Blob Storage, and persists it as
   * a searchable `user-upload` content item (visible in the Documents
   * library). Returns the extracted text too, so the caller can inject it as
   * immediate chat context without a second round trip.
   */
  async uploadDocument(
    file: File,
    projectId = 'personal',
    title?: string,
    projectName?: string,
    onProgress?: (percent: number) => void,
    /** Chat to link a spreadsheet to (for the calculator). */
    chatSessionId?: string,
  ): Promise<ApiResponse<{ contentItemId: string; filename: string; text: string; truncated: boolean; blobUrl: string; projectId: string; projectName: string }>> {
    const formData = new FormData();
    formData.append('file', file);
    if (chatSessionId !== undefined) formData.append('sessionId', chatSessionId);
    formData.append('projectId', projectId);
    if (projectName !== undefined && projectName.trim() !== '') formData.append('projectName', projectName.trim());
    if (title !== undefined && title.trim() !== '') formData.append('title', title.trim());
    const r = await this.client.post<
      ApiResponse<{ contentItemId: string; filename: string; text: string; truncated: boolean; blobUrl: string; projectId: string; projectName: string }>
    >('/api/documents/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: IMAGE_UPLOAD_TIMEOUT_MS,
      onUploadProgress: (evt) => {
        if (!onProgress || !evt.total) return;
        onProgress(Math.round((evt.loaded / evt.total) * 100));
      },
    });
    return r.data;
  }

  /**
   * Save a document attached in chat to OneDrive (Athena/Chat uploads/<Project>/)
   * and index it. A failed response is returned rather than thrown, so the
   * caller can see ONEDRIVE_UNAVAILABLE and fall back to the Documents library.
   */
  async uploadChatDocument(
    file: File,
    projectId: string,
    projectName: string | undefined,
    onProgress?: (percent: number) => void,
    chatSessionId?: string,
  ): Promise<ApiResponse<{ contentItemId: string; filename: string; text: string; truncated: boolean; url: string; path: string; projectId: string; projectName: string; warning?: string }>> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('projectId', projectId);
    if (projectName !== undefined && projectName.trim() !== '') formData.append('projectName', projectName.trim());
    if (chatSessionId !== undefined) formData.append('sessionId', chatSessionId);
    try {
      const r = await this.client.post('/api/documents/chat-upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        // Text extraction (including slide and PDF visuals) happens before the response.
        timeout: 3 * IMAGE_UPLOAD_TIMEOUT_MS,
        onUploadProgress: (evt) => {
          if (!onProgress || !evt.total) return;
          onProgress(Math.round((evt.loaded / evt.total) * 100));
        },
      });
      return r.data;
    } catch (error: unknown) {
      const data = (error as { response?: { data?: unknown } }).response?.data;
      if (data !== null && typeof data === 'object' && 'success' in data) return data as ApiResponse<never>;
      throw error;
    }
  }

  // ─── Athena Desktop: local folders ───────────────────────────────────────

  /** What has been indexed from one PC's folders. */
  async getLocalIndex(deviceId: string): Promise<ApiResponse<LocalIndexEntry[]>> {
    return (await this.client.get<ApiResponse<LocalIndexEntry[]>>('/api/documents/local-index', { params: { deviceId } })).data;
  }

  async captureDailyInsights(input: { filename: string; text: string; sourcePath: string; sourceModifiedAt: string }): Promise<ApiResponse<{
    status: 'queued'; jobId: string; date: string;
  } | {
    status: 'completed'; result: {
      date: string; knowledgeDate: string; tasksCreated: number; tasksUpdated: number;
      tasksPreserved: number; meetings: number; warnings: string[]; unchanged: boolean;
    };
  }>> {
    return (await this.client.post<ApiResponse<{
      status: 'queued'; jobId: string; date: string;
    } | {
      status: 'completed'; result: {
        date: string; knowledgeDate: string; tasksCreated: number; tasksUpdated: number;
        tasksPreserved: number; meetings: number; warnings: string[]; unchanged: boolean;
      };
    }>>('/api/capture/daily-insights', input, { timeout: DAILY_INSIGHTS_TIMEOUT_MS })).data;
  }

  /** Indexes (or re-indexes) one file from a folder on this PC; unchanged files are skipped by the server. */
  async uploadLocalDocument(
    file: File,
    local: { localKey: string; localPath: string; localHash: string; deviceName: string },
  ): Promise<ApiResponse<{ contentItemId: string; filename: string; unchanged?: true }>> {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('projectId', 'personal');
    formData.append('localKey', local.localKey);
    formData.append('localPath', local.localPath);
    formData.append('localHash', local.localHash);
    formData.append('deviceName', local.deviceName);
    return (await this.client.post<ApiResponse<{ contentItemId: string; filename: string; unchanged?: true }>>(
      '/api/documents/upload', formData,
      { headers: { 'Content-Type': 'multipart/form-data' }, timeout: IMAGE_UPLOAD_TIMEOUT_MS },
    )).data;
  }

  /** Removes indexed copies of files deleted on the PC or in folders no longer used. */
  async removeLocalDocuments(localKeys: string[]): Promise<ApiResponse<{ removed: number }>> {
    return (await this.client.post<ApiResponse<{ removed: number }>>('/api/documents/local-index/remove', { localKeys })).data;
  }

  // ─── Discover ─────────────────────────────────────────────────────────────
  async getWatchlists(): Promise<ApiResponse<Watchlist[]>> {
    return (await this.client.get<ApiResponse<Watchlist[]>>('/api/discover/watchlists')).data;
  }
  async saveWatchlist(config: WatchlistInput, existing?: { id: string; revision: number; editToken?: string; draftSequence?: number },
    creationToken?: string, newEdit?: { editToken: string; draftSequence: number }): Promise<ApiResponse<Watchlist>> {
    return existing
      ? (await this.client.put<ApiResponse<Watchlist>>(`/api/discover/watchlists/${existing.id}`, { ...config, revision: existing.revision,
        editToken: existing.editToken, draftSequence: existing.draftSequence })).data
      : (await this.client.post<ApiResponse<Watchlist>>('/api/discover/watchlists', { ...config, creationToken, ...newEdit })).data;
  }
  async acquireNewWatchlistEdit(creationToken: string, takeover = false): Promise<ApiResponse<{ token: string; creationToken: string; draft: unknown; sequence: number }>> {
    return (await this.client.post<ApiResponse<{ token: string; creationToken: string; draft: unknown; sequence: number }>>('/api/discover/watchlist-new/edit', { creationToken, takeover })).data;
  }
  async acquireWatchlistEdit(id: string, takeover = false): Promise<ApiResponse<{ token: string; draft: unknown; revision: number; sequence: number }>> {
    return (await this.client.post<ApiResponse<{ token: string; draft: unknown; revision: number; sequence: number }>>(`/api/discover/watchlists/${id}/edit`, { takeover })).data;
  }
  async renewWatchlistEdit(id: string, token: string): Promise<ApiResponse<{ renewed: boolean }>> {
    return (await this.client.put<ApiResponse<{ renewed: boolean }>>(id === 'new' ? '/api/discover/watchlist-new/edit' : `/api/discover/watchlists/${id}/edit`, { token })).data;
  }
  async saveWatchlistDraft(id: string, token: string, draft: unknown, revision: number, sequence: number, creationToken?: string): Promise<ApiResponse<{ saved: boolean }>> {
    return (await this.client.put<ApiResponse<{ saved: boolean }>>(id === 'new' ? '/api/discover/watchlist-new/draft' : `/api/discover/watchlists/${id}/draft`, { token, draft, revision, sequence, creationToken })).data;
  }
  async discardWatchlistDraft(id: string, token: string, sequence: number): Promise<ApiResponse<{ discarded: boolean }>> {
    return (await this.client.post<ApiResponse<{ discarded: boolean }>>(id === 'new' ? '/api/discover/watchlist-new/draft/discard' : `/api/discover/watchlists/${id}/draft/discard`, { token, sequence })).data;
  }
  async releaseWatchlistEdit(id: string, token: string): Promise<ApiResponse<{ released: boolean }>> {
    return (await this.client.post<ApiResponse<{ released: boolean }>>(id === 'new' ? '/api/discover/watchlist-new/edit/release' : `/api/discover/watchlists/${id}/edit/release`, { token })).data;
  }
  async getWatchlistRuns(id: string, page = 1): Promise<ApiResponse<WatchRun[]>> {
    return (await this.client.get<ApiResponse<WatchRun[]>>(`/api/discover/watchlists/${id}/runs`, { params: { page } })).data;
  }
  async getWatchlistBaselines(id: string): Promise<ApiResponse<WatchBaselineVersion[]>> {
    return (await this.client.get<ApiResponse<WatchBaselineVersion[]>>(`/api/discover/watchlists/${id}/baselines`)).data;
  }
  async getWatchlistCompanies(id: string): Promise<ApiResponse<WatchCompanyKnowledge[]>> {
    return (await this.client.get<ApiResponse<WatchCompanyKnowledge[]>>(`/api/discover/watchlists/${id}/companies`)).data;
  }
  async runWatchlist(id: string): Promise<ApiResponse<WatchRun>> {
    return (await this.client.post<ApiResponse<WatchRun>>(`/api/discover/watchlists/${id}/run`, {}, { timeout: 2 * CHAT_TIMEOUT_MS })).data;
  }
  async getDiscoverInterests(): Promise<ApiResponse<InterestWeight[]>> {
    return (await this.client.get<ApiResponse<InterestWeight[]>>('/api/discover/interests')).data;
  }
  async saveDiscoverInterest(weight: InterestWeight): Promise<ApiResponse<InterestWeight[]>> {
    return (await this.client.put<ApiResponse<InterestWeight[]>>('/api/discover/interests', weight)).data;
  }
  async getFilteredDiscover(page = 1): Promise<ApiResponse<{ items: DiscoverItem[]; total: number }>> {
    return (await this.client.get<ApiResponse<{ items: DiscoverItem[]; total: number }>>('/api/discover', { params: { filtered: true, pageSize: 100, page } })).data;
  }

  async createLinkedInDraft(id: string, format: 'linkedin' | 'short' = 'linkedin'): Promise<ApiResponse<SocialDraft>> {
    return (await this.client.post<ApiResponse<SocialDraft>>(
      `/api/discover/${id}/linkedin-draft`,
      { format },
      { timeout: CHAT_TIMEOUT_MS },
    )).data;
  }

  async getDiscoverPublishingAvailability(id: string): Promise<ApiResponse<DiscoverPublishingDestination[]>> {
    return (await this.client.get<ApiResponse<DiscoverPublishingDestination[]>>(`/api/discover/${encodeURIComponent(id)}/publishing-availability`)).data;
  }

  /** Publishes the reviewed short post and original link to Bluesky; the article moves to Published. */
  async postDiscoverToBluesky(id: string, post: string): Promise<ApiResponse<{ uri: string; url: string }>> {
    return (await this.client.post<ApiResponse<{ uri: string; url: string }>>(`/api/discover/${id}/bluesky-post`, { post }, { timeout: CHAT_TIMEOUT_MS })).data;
  }

  async getLinkedInAccount(): Promise<ApiResponse<{ id: string; name: string }>> {
    return (await this.client.get<ApiResponse<{ id: string; name: string }>>('/api/discover/linkedin-account')).data;
  }

  async postDiscoverToLinkedIn(id: string, post: string, memberId: string): Promise<ApiResponse<{ urn: string; url: string; warning?: string }>> {
    return (await this.client.post<ApiResponse<{ urn: string; url: string; warning?: string }>>(
      `/api/discover/${id}/linkedin-post`, { post, memberId, confirmed: true }, { timeout: CHAT_TIMEOUT_MS },
    )).data;
  }

  async listNoteExtractions(noteId: string): Promise<ApiResponse<NoteExtraction[]>> {
    return (await this.client.get<ApiResponse<NoteExtraction[]>>(`/api/notes/${noteId}/extractions`)).data;
  }

  async addNoteExtraction(noteId: string, input: Pick<NoteExtraction, 'quote' | 'action'> & Partial<Pick<NoteExtraction, 'targetType' | 'targetId' | 'targetLabel'>>): Promise<ApiResponse<NoteExtraction>> {
    return (await this.client.post<ApiResponse<NoteExtraction>>(`/api/notes/${noteId}/extractions`, input)).data;
  }

  async deleteNoteExtraction(noteId: string, extractionId: string): Promise<ApiResponse<void>> {
    return (await this.client.delete<ApiResponse<void>>(`/api/notes/${noteId}/extractions/${extractionId}`)).data;
  }

  async getBlogCategories(): Promise<ApiResponse<string[]>> {
    return (await this.client.get<ApiResponse<string[]>>('/api/discover/blog-categories')).data;
  }

  async publishBlogPost(id: string, post: Omit<BlogDraft, 'sourceUrl'> & { status: 'draft' | 'published'; jobId: string; publishWithOpenFindings?: boolean }): Promise<ApiResponse<{ editUrl: string | null; url: string | null; status: 'draft' | 'published' }>> {
    return (await this.client.post<ApiResponse<{ editUrl: string | null; url: string | null; status: 'draft' | 'published' }>>(`/api/discover/${id}/blog-publish`, post, { timeout: CHAT_TIMEOUT_MS })).data;
  }

  async getNoteBlogPackage(noteId: string): Promise<ApiResponse<NoteBlogPackage>> {
    return (await this.client.get<ApiResponse<NoteBlogPackage>>(`/api/notes/${noteId}/blog-package`, { timeout: CHAT_TIMEOUT_MS })).data;
  }

  async getNoteBlogPublication(noteId: string): Promise<ApiResponse<{ published: boolean; url: string | null; runId: string | null }>> {
    return (await this.client.get<ApiResponse<{ published: boolean; url: string | null; runId: string | null }>>(`/api/notes/${encodeURIComponent(noteId)}/blog-publication`)).data;
  }

  async publishNoteBlogPost(noteId: string, post: Omit<BlogDraft, 'sourceUrl'> & { slug?: string; status: 'draft' | 'published' }): Promise<ApiResponse<{ editUrl: string | null; url: string | null; status: 'draft' | 'published' }>> {
    return (await this.client.post<ApiResponse<{ editUrl: string | null; url: string | null; status: 'draft' | 'published' }>>(`/api/notes/${noteId}/blog-publish`, post, { timeout: CHAT_TIMEOUT_MS })).data;
  }

  async getDiscoverFeed(
    state: DiscoverWorkflowState = 'to-review',
    source?: string,
    page = 1,
    pageSize = 50,
    title?: string,
    sort: DiscoverSort = 'weighted',
    format?: DiscoverFormat,
  ): Promise<ApiResponse<{ items: DiscoverItem[]; total: number; page: number; pageSize: number }>> {
    const r = await this.client.get<ApiResponse<{ items: DiscoverItem[]; total: number; page: number; pageSize: number }>>(
      '/api/discover',
      { params: { state, source, page, pageSize, title, sort, format } },
    );
    return r.data;
  }

  /** One Discover article by id, whatever its state or ranking; null when it no longer exists. */
  async getDiscoverItem(id: string): Promise<ApiResponse<DiscoverItem | null>> {
    const r = await this.client.get<ApiResponse<{ items: DiscoverItem[] }>>('/api/discover', { params: { id, pageSize: 1 } });
    return r.data.success ? { success: true, data: r.data.data.items[0] ?? null } : r.data;
  }

  async getDiscoverPublisherSummary(id: string): Promise<ApiResponse<{ text: string | null; origin: 'feed' | 'seo' }>> {
    return (await this.client.get<ApiResponse<{ text: string | null; origin: 'feed' | 'seo' }>>(
      `/api/discover/${encodeURIComponent(id)}/publisher-summary`, { timeout: CHAT_TIMEOUT_MS },
    )).data;
  }

  async getDiscoverSources(state?: string): Promise<ApiResponse<Array<{ title: string; count: number }>>> {
    const r = await this.client.get<ApiResponse<Array<{ title: string; count: number }>>>('/api/discover/sources', {
      params: state ? { state } : undefined,
    });
    return r.data;
  }

  async getDiscoverParkingLot(page = 1, pageSize = 25, title?: string): Promise<ApiResponse<{ items: DiscoverItem[]; total: number; page: number; pageSize: number }>> {
    return (await this.client.get<ApiResponse<{ items: DiscoverItem[]; total: number; page: number; pageSize: number }>>(
      '/api/discover/parking-lot', { params: { page, pageSize, title } },
    )).data;
  }

  async getDiscoverParking(id: string): Promise<ApiResponse<DiscoverParking | null>> {
    return (await this.client.get<ApiResponse<DiscoverParking | null>>(`/api/discover/${id}/parking`)).data;
  }

  async saveDiscoverParking(id: string, selection: ParkingSelection): Promise<ApiResponse<DiscoverParking>> {
    return (await this.client.put<ApiResponse<DiscoverParking>>(`/api/discover/${id}/parking`, selection)).data;
  }

  async removeDiscoverParking(id: string): Promise<ApiResponse<null>> {
    return (await this.client.delete<ApiResponse<null>>(`/api/discover/${id}/parking`)).data;
  }

  async listDiscoveryFeeds(): Promise<ApiResponse<DiscoveryFeed[]>> {
    return (await this.client.get<ApiResponse<DiscoveryFeed[]>>('/api/discover/feeds')).data;
  }

  async addDiscoveryVideo(url: string): Promise<ApiResponse<{ id: string; title: string; isNew: boolean }>> {
    try {
      return (await this.client.post<ApiResponse<{ id: string; title: string; isNew: boolean }>>('/api/discover/videos', { url }, { timeout: 60_000 })).data;
    } catch (err) {
      const body = (err as { response?: { data?: ApiResponse<never> } }).response?.data;
      if (body !== undefined) return body;
      throw err;
    }
  }

  /** Adds a feed; the server checks the address first and says if it isn't a working feed. */
  async addDiscoveryFeed(feed: { title: string; feedUrl: string; groupName: string }): Promise<ApiResponse<DiscoveryFeed & { itemsInFeed: number }>> {
    try {
      return (await this.client.post<ApiResponse<DiscoveryFeed & { itemsInFeed: number }>>('/api/discover/feeds', feed, { timeout: 60_000 })).data;
    } catch (err) {
      const body = (err as { response?: { data?: ApiResponse<never> } }).response?.data;
      if (body !== undefined) return body;
      throw err;
    }
  }

  async updateDiscoveryFeed(id: string, patch: { isActive?: boolean; title?: string; groupName?: string }): Promise<ApiResponse<DiscoveryFeed>> {
    return (await this.client.patch<ApiResponse<DiscoveryFeed>>(`/api/discover/feeds/${id}`, patch)).data;
  }

  async deleteDiscoveryFeed(id: string): Promise<ApiResponse<unknown>> {
    return (await this.client.delete<ApiResponse<unknown>>(`/api/discover/feeds/${id}`)).data;
  }

  async checkDiscoveryFeeds(): Promise<ApiResponse<{ started: boolean }>> {
    return (await this.client.post<ApiResponse<{ started: boolean }>>('/api/discover/feeds/check')).data;
  }

  async updateDiscoverWorkflow(id: string, state: DiscoverWorkflowState): Promise<ApiResponse<unknown>> {
    const r = await this.client.patch<ApiResponse<unknown>>(`/api/discover/${id}/workflow`, { state });
    return r.data;
  }

  async setDiscoverFeedback(id: string, vote: DiscoverFeedbackVote): Promise<ApiResponse<{ feedbackVote: DiscoverFeedbackVote; workflowState: DiscoverWorkflowState }>> {
    const r = await this.client.put<ApiResponse<{ feedbackVote: DiscoverFeedbackVote; workflowState: DiscoverWorkflowState }>>(`/api/discover/${id}/feedback`, { vote });
    return r.data;
  }

  async updateDiscoverPublishedUrl(id: string, publishedUrl: string | null): Promise<ApiResponse<unknown>> {
    const r = await this.client.patch<ApiResponse<unknown>>(`/api/discover/${id}/published-url`, { publishedUrl });
    return r.data;
  }

  // ─── CFPs ─────────────────────────────────────────────────────────────────

  async getCfpItems(
    workflowState: CfpWorkflowState = 'to_review',
    limit = 50,
    offset = 0,
  ): Promise<ApiResponse<CfpItem[]>> {
    const r = await this.client.get<ApiResponse<CfpItem[]>>('/api/cfps', {
      params: { workflow_state: workflowState, limit, offset },
    });
    return r.data;
  }

  async updateCfpState(id: string, state: CfpWorkflowState): Promise<ApiResponse<unknown>> {
    const r = await this.client.put<ApiResponse<unknown>>(`/api/cfps/${id}/state`, { state });
    return r.data;
  }

  async triggerCfpSync(): Promise<ApiResponse<{ indexed: number; errors: number }>> {
    const r = await this.client.post<ApiResponse<{ indexed: number; errors: number }>>('/api/cfps/sync');
    return r.data;
  }

  // ─── Sparks ──────────────────────────────────────────────────────────────

  async createArticleSpark(sourceId: string, tags: string[] = []): Promise<ApiResponse<Spark>> {
    return (await this.client.post<ApiResponse<Spark>>('/api/sparks/from-article',
      { source_id: sourceId, tags }, { timeout: CHAT_TIMEOUT_MS })).data;
  }

  async createSpark(input: {
    body: string;
    tags?: string[];
    source_id?: string | null;
    source_type?: string | null;
  }): Promise<ApiResponse<Spark>> {
    const r = await this.client.post<ApiResponse<Spark>>('/api/sparks', input);
    return r.data;
  }

  async listSparks(params?: {
    id?: string;
    source_id?: string;
    source_type?: string;
    cluster_id?: string;
    attached?: boolean;
    clustered?: boolean;
    q?: string;
    limit?: number;
    offset?: number;
  }): Promise<ApiResponse<Spark[]>> {
    const r = await this.client.get<ApiResponse<Spark[]>>('/api/sparks', { params });
    return r.data;
  }

  /** Edits a spark: body text, theme (null = loose), or what it was used in (null = clear). */
  async updateSpark(id: string, patch: { body?: string; expected_body?: string; cluster_id?: string | null; used?: SparkOutput | null }): Promise<ApiResponse<Spark>> {
    return (await this.client.patch<ApiResponse<Spark>>(`/api/sparks/${id}`, patch)).data;
  }

  /** Sparks captured from, or connected to, a note / article. */
  async listRelatedSparks(refId: string, refType: string): Promise<ApiResponse<Array<Spark & { relation: 'captured' | 'connected' }>>> {
    return (await this.client.get<ApiResponse<Array<Spark & { relation: 'captured' | 'connected' }>>>('/api/sparks/related', { params: { ref_id: refId, ref_type: refType } })).data;
  }

  async deleteSpark(id: string): Promise<ApiResponse<unknown>> {
    const r = await this.client.delete<ApiResponse<unknown>>(`/api/sparks/${id}`);
    return r.data;
  }

  // ─── Spark clusters ───────────────────────────────────────────────────────

  /** Lists themes with their sparks. `status` is comma separated (active,developed,dismissed). */
  async listSparkClusters(params?: {
    status?: string;
    surfaced?: boolean;
    dismissed?: boolean;
  }): Promise<ApiResponse<SparkCluster[]>> {
    const r = await this.client.get<ApiResponse<SparkCluster[]>>('/api/spark-clusters', { params });
    return r.data;
  }

  async updateSparkCluster(id: string, patch: {
    theme?: string;
    status?: SparkThemeStatus;
    dismissed?: boolean;
    surfaced?: boolean;
    output?: SparkOutput | null;
    markSparksUsed?: boolean;
  }): Promise<ApiResponse<SparkCluster>> {
    const r = await this.client.patch<ApiResponse<SparkCluster>>(`/api/spark-clusters/${id}`, patch);
    return r.data;
  }

  async createSparkTheme(theme: string, sparkIds: string[]): Promise<ApiResponse<SparkCluster>> {
    return (await this.client.post<ApiResponse<SparkCluster>>('/api/spark-clusters', { theme, sparkIds })).data;
  }

  async mergeSparkThemes(fromId: string, intoId: string): Promise<ApiResponse<SparkCluster>> {
    return (await this.client.post<ApiResponse<SparkCluster>>(`/api/spark-clusters/${fromId}/merge`, { intoId })).data;
  }

  /** Turns a theme into a structured note, a canvas or a project and records what it became. */
  async graduateSparkTheme(id: string, target: 'note' | 'canvas' | 'project' | 'tasks'): Promise<ApiResponse<{ theme: SparkCluster; output: SparkOutput }>> {
    return (await this.client.post<ApiResponse<{ theme: SparkCluster; output: SparkOutput }>>(`/api/spark-clusters/${id}/graduate`, { target }, { timeout: CHAT_TIMEOUT_MS })).data;
  }

  async publishSparkThemeBlogPost(id: string, post: Omit<BlogDraft, 'sourceUrl'> & { status: 'draft' | 'published'; jobId: string; publishWithOpenFindings?: boolean }): Promise<ApiResponse<{ editUrl: string | null; url: string | null; status: 'draft' | 'published' }>> {
    return (await this.client.post<ApiResponse<{ editUrl: string | null; url: string | null; status: 'draft' | 'published' }>>(`/api/spark-clusters/${id}/blog-publish`, post, { timeout: CHAT_TIMEOUT_MS })).data;
  }

  /** Returns count of themes (3+ sparks) the user hasn't seen yet. */
  async getNavAttention(discoverSince: string, today: string): Promise<ApiResponse<NavAttention>> {
    const r = await this.client.get<ApiResponse<NavAttention>>('/api/nav/attention', { params: { discoverSince, today } });
    return r.data;
  }

  async getUnsurfacedClusterCount(): Promise<ApiResponse<{ count: number }>> {
    const r = await this.client.get<ApiResponse<{ count: number }>>('/api/spark-clusters/unsurfaced-count');
    return r.data;
  }

  // ─── Connections ──────────────────────────────────────────────────────────

  async getConnections(refId: string, refType: string): Promise<ApiResponse<ConnectionsResponse>> {
    const r = await this.client.get<ApiResponse<ConnectionsResponse>>('/api/connections', {
      params: { ref_id: refId, ref_type: refType },
    });
    return r.data;
  }

  // ─── Certification Scores ─────────────────────────────────────────────────

  async postCertScore(payload: { cert_code: string; score: number; task_id?: string; notes?: string }): Promise<ApiResponse<Record<string, unknown>>> {
    const r = await this.client.post<ApiResponse<Record<string, unknown>>>('/api/cert-scores', payload);
    return r.data;
  }

  async getCertScores(certCode: string): Promise<ApiResponse<Record<string, unknown>[]>> {
    const r = await this.client.get<ApiResponse<Record<string, unknown>[]>>('/api/cert-scores', { params: { cert_code: certCode } });
    return r.data;
  }

  // ─── Graph ────────────────────────────────────────────────────────────────

  /** Fetches graph nodes and edges for the visualisation page. */
  async getGraph(params: {
    days?: number;
    seed?: string;
    depth?: number;
    edgeTypes?: string[];
    nodeTypes?: string[];
    includeInferred?: boolean;
  }): Promise<ApiResponse<GraphResponse>> {
    const p: Record<string, string> = {};
    if (params.days !== undefined) p['days'] = String(params.days);
    if (params.seed !== undefined) p['seed'] = params.seed;
    if (params.depth !== undefined) p['depth'] = String(params.depth);
    if (params.edgeTypes?.length) p['edge_types'] = params.edgeTypes.join(',');
    if (params.nodeTypes?.length) p['node_types'] = params.nodeTypes.join(',');
    if (params.includeInferred !== undefined) p['include_inferred'] = String(params.includeInferred);
    const r = await this.client.get<ApiResponse<GraphResponse>>('/api/graph', { params: p });
    return r.data;
  }

  /** Resolve a graph node by ref_id + ref_type. */
  async getGraphNodeByRef(refId: string, refType: string): Promise<ApiResponse<{ id: string; refId: string; refType: string; title: string; tags: string[] }>> {
    const r = await this.client.get<ApiResponse<{ id: string; refId: string; refType: string; title: string; tags: string[] }>>(
      '/api/connections/node-by-ref',
      { params: { ref_id: refId, ref_type: refType } },
    );
    return r.data;
  }

  // ── Morning briefing ────────────────────────────────────────────────────────

  async getProactive(): Promise<ApiResponse<ProactiveOverview>> {
    return (await this.client.get<ApiResponse<ProactiveOverview>>('/api/today/proactive')).data;
  }
  async proactiveAction(action: ProactiveAction, args: Record<string, unknown> = {}): Promise<ApiResponse<{ result: unknown; overview: ProactiveOverview }>> {
    return (await this.client.post<ApiResponse<{ result: unknown; overview: ProactiveOverview }>>(`/api/today/proactive/${action}`, args)).data;
  }
  async getDealStages(): Promise<ApiResponse<Record<string, DealDeskRow>>> {
    return (await this.client.get<ApiResponse<Record<string, DealDeskRow>>>('/api/notes/deal-stages')).data;
  }
  async setDealStage(noteId: string, stage: string, details: Record<string, unknown> = {}): Promise<ApiResponse<{ noteId: string; stage: string; previous: string | null }>> {
    return (await this.client.put<ApiResponse<{ noteId: string; stage: string; previous: string | null }>>(
      `/api/notes/${encodeURIComponent(noteId)}/deal-stage`, { stage, ...details })).data;
  }
  async getDecideQueue(): Promise<ApiResponse<DecideItem[]>> {
    return (await this.client.get<ApiResponse<DecideItem[]>>('/api/today/decide')).data;
  }
  async decideAction(action: DecideAction, args: { id: string; waitingOn?: string }): Promise<ApiResponse<unknown>> {
    return (await this.client.post<ApiResponse<unknown>>(`/api/today/decide/${action}`, args)).data;
  }
  async suggestWaitingOn(taskId: string): Promise<ApiResponse<{ suggestion: string | null }>> {
    return (await this.client.get<ApiResponse<{ suggestion: string | null }>>(`/api/today/decide/waiting-suggestion/${encodeURIComponent(taskId)}`)).data;
  }
  async getGoals(): Promise<ApiResponse<GoalsOverview>> {
    return (await this.client.get<ApiResponse<GoalsOverview>>('/api/today/goals')).data;
  }
  async recordGoalProgress(input: { measureId: string; count?: number; done?: boolean; note?: string; date?: string }): Promise<ApiResponse<ProgressEntry>> {
    return (await this.client.post<ApiResponse<ProgressEntry>>('/api/today/goals/progress', input)).data;
  }
  async runGoalReview(): Promise<ApiResponse<GoalsOverview>> {
    return (await this.client.post<ApiResponse<GoalsOverview>>('/api/today/goals/review', {})).data;
  }
  async decideGoalAdjustment(id: string, decision: 'accept' | 'dismiss'): Promise<ApiResponse<GoalsOverview>> {
    return (await this.client.post<ApiResponse<GoalsOverview>>(`/api/today/goals/adjustments/${encodeURIComponent(id)}/${decision}`, {})).data;
  }
  async linkToGoal(target: { projectId: string } | { taskId: string }, goalId: string): Promise<ApiResponse<GoalsOverview>> {
    return (await this.client.post<ApiResponse<GoalsOverview>>('/api/today/goals/links', { ...target, goalId })).data;
  }
  async setGoalMeasure(id: string, value: number | string): Promise<ApiResponse<GoalsOverview>> {
    return (await this.client.post<ApiResponse<GoalsOverview>>(`/api/today/goals/measures/${encodeURIComponent(id)}`, { value })).data;
  }
  async refreshGoals(which: 'brief' | 'scorecard'): Promise<ApiResponse<GoalsOverview>> {
    return (await this.client.post<ApiResponse<GoalsOverview>>(`/api/today/goals/${which}/refresh`, {})).data;
  }
  async decideGoalMove(id: string, decision: 'accept' | 'dismiss'): Promise<ApiResponse<GoalMove>> {
    return (await this.client.post<ApiResponse<GoalMove>>(`/api/today/goals/moves/${encodeURIComponent(id)}/${decision}`, {})).data;
  }
  async decideGoalDate(id: string, decision: 'accept' | 'dismiss'): Promise<ApiResponse<DateProposal>> {
    return (await this.client.post<ApiResponse<DateProposal>>(`/api/today/goals/dates/${encodeURIComponent(id)}/${decision}`, {})).data;
  }
  async applyGoalTidy(excluded: string[], decisionActions: Record<string, DecisionAction> = {}): Promise<ApiResponse<{ applied: number; skipped: number; batchId: string }>> {
    return (await this.client.post<ApiResponse<{ applied: number; skipped: number; batchId: string }>>('/api/today/goals/tidy/apply', { excluded, decisionActions })).data;
  }
  async undoGoalTidy(batchId: string): Promise<ApiResponse<{ restored: number; skipped: number }>> {
    return (await this.client.post<ApiResponse<{ restored: number; skipped: number }>>('/api/today/goals/tidy/undo', { batchId })).data;
  }

  async getDiscoverPicks(): Promise<ApiResponse<DiscoverPicksResponse>> {
    return (await this.client.get<ApiResponse<DiscoverPicksResponse>>('/api/today/discover-picks')).data;
  }

  async refreshDiscoverPicks(): Promise<ApiResponse<DiscoverPicksResponse>> {
    return (await this.client.post<ApiResponse<DiscoverPicksResponse>>('/api/today/discover-picks/refresh', {}, { timeout: 120_000 })).data;
  }

  async getPodcastPrep(): Promise<ApiResponse<PodcastPrepStatus>> {
    return (await this.client.get<ApiResponse<PodcastPrepStatus>>('/api/today/podcast-prep')).data;
  }

  async savePodcastPrepSettings(settings: PodcastPrepSettings): Promise<ApiResponse<PodcastPrepStatus>> {
    return (await this.client.post<ApiResponse<PodcastPrepStatus>>('/api/today/podcast-prep/settings', settings)).data;
  }

  async getEveningReflectionStatus(date?: string): Promise<ApiResponse<EveningReflectionStatus>> {
    return (await this.client.get<ApiResponse<EveningReflectionStatus>>('/api/today/evening-reflection/status',
      date === undefined ? undefined : { params: { date } })).data;
  }

  async generatePodcastPrep(): Promise<ApiResponse<PodcastPrepStatus>> {
    return (await this.client.post<ApiResponse<PodcastPrepStatus>>('/api/today/podcast-prep')).data;
  }

  async learningOverview(): Promise<ApiResponse<LearningOverview>> {
    return (await this.client.get<ApiResponse<LearningOverview>>('/api/learning')).data;
  }
  async learningTopicHistory(topic: string, offset: number): Promise<ApiResponse<LearningTopicHistory>> {
    return (await this.client.get<ApiResponse<LearningTopicHistory>>(`/api/learning/topics/${encodeURIComponent(topic)}/history`, { params: { offset } })).data;
  }
  async startLearning(): Promise<ApiResponse<{ id: string }>> {
    return (await this.client.post<ApiResponse<{ id: string }>>('/api/learning/sessions')).data;
  }
  async learningSession(id: string): Promise<ApiResponse<LearningSession>> {
    return (await this.client.get<ApiResponse<LearningSession>>(`/api/learning/sessions/${encodeURIComponent(id)}`)).data;
  }
  async learningJobs(id: string): Promise<ApiResponse<AgentJob[]>> {
    return (await this.client.get<ApiResponse<AgentJob[]>>(`/api/learning/sessions/${encodeURIComponent(id)}/jobs`)).data;
  }
  async prepareLearning(id: string): Promise<ApiResponse<AgentHandOffResult>> {
    return (await this.client.post<ApiResponse<AgentHandOffResult>>(`/api/learning/sessions/${encodeURIComponent(id)}/prepare`)).data;
  }
  async learningQuestion(id: string, position: number): Promise<ApiResponse<LearningQuestionView>> {
    return (await this.client.get<ApiResponse<LearningQuestionView>>(`/api/learning/sessions/${encodeURIComponent(id)}/items/${position}`, { timeout: 45_000 })).data;
  }
  async learningAnswer(id: string, position: number, chosen: number): Promise<ApiResponse<{ saved: boolean }>> {
    return (await this.client.post<ApiResponse<{ saved: boolean }>>(`/api/learning/sessions/${encodeURIComponent(id)}/items/${position}/answer`, { chosen }, { timeout: 45_000 })).data;
  }
  async learningSkip(id: string, position: number): Promise<ApiResponse<{ saved: boolean }>> {
    return (await this.client.post<ApiResponse<{ saved: boolean }>>(`/api/learning/sessions/${encodeURIComponent(id)}/items/${position}/skip`)).data;
  }
  async learningReport(id: string, position: number, reason: string): Promise<ApiResponse<{ saved: boolean }>> {
    return (await this.client.post<ApiResponse<{ saved: boolean }>>(`/api/learning/sessions/${encodeURIComponent(id)}/items/${position}/report`, { reason })).data;
  }
  async learningDiscuss(id: string, position: number, question: string): Promise<ApiResponse<LearningMessage>> {
    return (await this.client.post<ApiResponse<LearningMessage>>(`/api/learning/sessions/${encodeURIComponent(id)}/items/${position}/discuss`, { question }, { timeout: 180_000 })).data;
  }

  // ── Podcast episodes ────────────────────────────────────────────────────────

  async podcastEpisodeForRecording(recordingDate: string): Promise<ApiResponse<{ noteId: string | null }>> {
    return (await this.client.get<ApiResponse<{ noteId: string | null }>>(`/api/podcast-episodes/recording/${encodeURIComponent(recordingDate)}`)).data;
  }
  async getPodcastEpisode(id: string): Promise<ApiResponse<PodcastEpisode>> {
    return (await this.client.get<ApiResponse<PodcastEpisode>>(`/api/podcast-episodes/${encodeURIComponent(id)}`)).data;
  }

  async getDrafts(): Promise<ApiResponse<DraftSummary[]>> {
    return (await this.client.get<ApiResponse<DraftSummary[]>>('/api/work-content/drafts')).data;
  }
  async getTaskReview(): Promise<ApiResponse<TaskReviewSummary | null>> {
    return (await this.client.get<ApiResponse<TaskReviewSummary | null>>('/api/today/task-review')).data;
  }
  async getWorkContent(id: string): Promise<ApiResponse<WorkContent>> {
    return (await this.client.get<ApiResponse<WorkContent>>(`/api/work-content/${encodeURIComponent(id)}`)).data;
  }
  async saveWorkContent(id: string, patch: WorkContentPatch, revision: number, noteRevision: number): Promise<ApiResponse<WorkContent>> {
    return (await this.client.put<ApiResponse<WorkContent>>(`/api/work-content/${encodeURIComponent(id)}`, { ...patch, revision, noteRevision })).data;
  }
  async copyEmailDraft(id: string): Promise<ApiResponse<{ text: string }>> {
    return (await this.client.get<ApiResponse<{ text: string }>>(`/api/work-content/${encodeURIComponent(id)}/email-copy`)).data;
  }
  async markEmailSent(id: string, revision: number, noteRevision: number): Promise<ApiResponse<WorkContent>> {
    return (await this.client.post<ApiResponse<WorkContent>>(`/api/work-content/${encodeURIComponent(id)}/sent`, { revision, noteRevision, confirmed: true })).data;
  }
  async confirmEmailWaiting(id: string, revision: number, taskUpdatedAt: string | null): Promise<ApiResponse<WorkContent>> {
    const work = await this.getWorkContent(id);
    if (!work.success) throw new Error(work.error.message);
    if (!work.data.taskId) throw new Error('This draft has no linked task.');
    const task = await this.getTaskStatusSnapshot(work.data.taskId);
    const save = async (note?: string): Promise<ApiResponse<WorkContent>> =>
      (await this.client.post<ApiResponse<WorkContent>>(`/api/work-content/${encodeURIComponent(id)}/waiting`,
        { revision, taskUpdatedAt, confirmed: true, expectedStatus: task.status, statusChangeNote: note })).data;
    if (task.status === 'waiting') return save();
    let result: ApiResponse<WorkContent> | undefined;
    await requestTaskStatusChange([{ taskId: task.id, title: task.title, from: task.status, to: 'waiting' }], async note => {
      const saved = await save(note);
      if (!saved.success) throw new Error(saved.error.message);
      result = saved;
    }, `Waiting on ${work.data.to} after sending the linked email.`);
    if (!result) throw new Error('The waiting-on change was not saved.');
    return result;
  }
  async ensurePodcastPrepDocument(id: string): Promise<ApiResponse<PodcastEpisode>> {
    return (await this.client.post<ApiResponse<PodcastEpisode>>(`/api/podcast-episodes/${encodeURIComponent(id)}/prep/document`)).data;
  }
  async ensurePodcastScriptDocument(id: string): Promise<ApiResponse<PodcastEpisode>> {
    return (await this.client.post<ApiResponse<PodcastEpisode>>(`/api/podcast-episodes/${encodeURIComponent(id)}/script/document`)).data;
  }
  async savePodcastScript(id: string, intro: string, cards: ScriptCard[], revision: number): Promise<ApiResponse<PodcastEpisode>> {
    return (await this.client.put<ApiResponse<PodcastEpisode>>(`/api/podcast-episodes/${encodeURIComponent(id)}/script`, { intro, cards, revision })).data;
  }
  async draftPodcastScript(id: string, revision: number, confirmed: boolean): Promise<ApiResponse<AgentHandOffResult>> {
    return (await this.client.post<ApiResponse<AgentHandOffResult>>(`/api/podcast-episodes/${encodeURIComponent(id)}/script/draft`, { revision, confirmed })).data;
  }
  async listPodcastScriptJobs(subjectId: string): Promise<ApiResponse<AgentJob[]>> {
    return (await this.client.get<ApiResponse<AgentJob[]>>('/api/agent-jobs', { params: { subjectType: 'podcast-episode', subjectId, limit: 10 } })).data;
  }
  async uploadPodcastTranscript(id: string, file: File, revision: number): Promise<ApiResponse<PodcastEpisode & { teaserPreparationError?: string }>> {
    const formData = new FormData();
    formData.append('revision', String(revision));
    formData.append('file', file);
    return (await this.client.post<ApiResponse<PodcastEpisode & { teaserPreparationError?: string }>>(`/api/podcast-episodes/${encodeURIComponent(id)}/transcript`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' }, timeout: IMAGE_UPLOAD_TIMEOUT_MS,
    })).data;
  }
  async preparePodcastRecordingTeaser(id: string, revision: number): Promise<ApiResponse<AgentHandOffResult>> {
    return (await this.client.post<ApiResponse<AgentHandOffResult>>(`/api/podcast-episodes/${encodeURIComponent(id)}/recording-teaser/prepare`, { revision })).data;
  }
  async startPodcastShowNotes(id: string): Promise<ApiResponse<PodcastEpisode>> {
    return (await this.client.post<ApiResponse<PodcastEpisode>>(`/api/podcast-episodes/${encodeURIComponent(id)}/show-notes/session`)).data;
  }
  async createPodcastShowNotes(id: string, revision: number): Promise<ApiResponse<AgentHandOffResult>> {
    return (await this.client.post<ApiResponse<AgentHandOffResult>>(`/api/podcast-episodes/${encodeURIComponent(id)}/show-notes/create`, { revision })).data;
  }
  async savePodcastShowNotes(id: string, revision: number): Promise<ApiResponse<PodcastEpisode>> {
    return (await this.client.post<ApiResponse<PodcastEpisode>>(`/api/podcast-episodes/${encodeURIComponent(id)}/show-notes`, { revision })).data;
  }

  /** Today's morning briefing (null before 09:00 UK time, or if not made yet). */
  async getMorningBriefing(): Promise<ApiResponse<MorningBriefingApi | null>> {
    const r = await this.client.get<ApiResponse<MorningBriefingApi | null>>('/api/today/briefing');
    return r.data;
  }

  /** Makes (or remakes) today's briefing now. */
  async generateMorningBriefing(): Promise<ApiResponse<MorningBriefingApi>> {
    const r = await this.client.post<ApiResponse<MorningBriefingApi>>('/api/today/briefing', {}, { timeout: CHAT_TIMEOUT_MS });
    return r.data;
  }

  // ── Mind maps (Think → Canvas) ──────────────────────────────────────────────

  async listCanvases(noteId?: string): Promise<ApiResponse<CanvasSummaryApi[]>> {
    const r = await this.client.get<ApiResponse<CanvasSummaryApi[]>>('/api/canvases', { params: noteId !== undefined ? { noteId } : {} });
    return r.data;
  }

  async listDeletedCanvases(): Promise<ApiResponse<CanvasSummaryApi[]>> {
    return (await this.client.get<ApiResponse<CanvasSummaryApi[]>>('/api/canvases/recycle-bin')).data;
  }

  async createCanvas(input: { title?: string; rootLabel?: string; noteId?: string; project?: string; canvasType?: 'brainstorm' | 'diagram' } = {}): Promise<ApiResponse<CanvasFullApi>> {
    const r = await this.client.post<ApiResponse<CanvasFullApi>>('/api/canvases', input);
    return r.data;
  }

  async getCanvas(id: string): Promise<ApiResponse<CanvasFullApi>> {
    const r = await this.client.get<ApiResponse<CanvasFullApi>>(`/api/canvases/${id}`);
    return r.data;
  }

  async getDiagram(id: string): Promise<ApiResponse<DiagramSnapshot>> {
    return (await this.client.get<ApiResponse<DiagramSnapshot>>(`/api/canvases/${id}/diagram`)).data;
  }

  async listDiagramDrilldowns(id: string): Promise<ApiResponse<DiagramDrilldownLink[]>> {
    return (await this.client.get<ApiResponse<DiagramDrilldownLink[]>>(`/api/canvases/${id}/drilldowns`)).data;
  }

  async openDiagramDrilldown(id: string, nodeId: string, revision: number): Promise<ApiResponse<DiagramDrilldownLink>> {
    return (await this.client.post<ApiResponse<DiagramDrilldownLink>>(
      `/api/canvases/${id}/elements/${nodeId}/drilldown`, { revision })).data;
  }

  async saveDiagram(id: string, revision: number, document: DiagramDocument): Promise<ApiResponse<DiagramSnapshot>> {
    return (await this.client.put<ApiResponse<DiagramSnapshot>>(`/api/canvases/${id}/diagram`, { revision, document })).data;
  }

  /** Imports a draw.io or Visio file as new diagrams, one per page. */
  async importDiagramFile(file: File): Promise<ApiResponse<Array<{ id: string; title: string; pages: string[]; shapes: number; connectors: number; notes: string[] }>>> {
    return (await this.client.post<ApiResponse<Array<{ id: string; title: string; pages: string[]; shapes: number; connectors: number; notes: string[] }>>>(
      `/api/canvases/import?name=${encodeURIComponent(file.name)}`, file, { headers: { 'Content-Type': 'application/octet-stream' }, timeout: 120_000 })).data;
  }

  /** Tidies a page (or the given shapes) server-side with Ariadne's layout engine; nothing is saved. */
  async tidyDiagram(id: string, body: { document: DiagramDocument; nodeIds?: string[]; look?: 'process' | 'agentic' | 'architecture'; restyle: boolean }): Promise<ApiResponse<{ document: DiagramDocument }>> {
    return (await this.client.post<ApiResponse<{ document: DiagramDocument }>>(`/api/canvases/${id}/diagram/tidy`, body)).data;
  }

  /** Re-applies changes Athena proposed to the stored diagram (nothing is saved). */
  async previewDiagramChanges(id: string, revision: number, changes: Array<Record<string, unknown>>): Promise<ApiResponse<{ revision: number; document: DiagramDocument; title?: string }>> {
    return (await this.client.post<ApiResponse<{ revision: number; document: DiagramDocument; title?: string }>>(`/api/canvases/${id}/diagram/changes`, { revision, changes })).data;
  }

  async uploadDiagramAsset(id: string, file: Blob, name: string): Promise<ApiResponse<DiagramAsset>> {
    return (await this.client.post<ApiResponse<DiagramAsset>>(`/api/canvases/${id}/assets`, file, {
      headers: { 'Content-Type': file.type }, params: { name }, timeout: IMAGE_UPLOAD_TIMEOUT_MS,
    })).data;
  }

  async getDiagramAsset(id: string, assetId: string): Promise<Blob> {
    return (await this.client.get<Blob>(`/api/canvases/${id}/assets/${assetId}`, { responseType: 'blob' })).data;
  }

  /** Saved shapes and templates, plus exemplar diagrams offered as templates. */
  async listDiagramLibrary(kind?: DiagramLibraryKind): Promise<ApiResponse<DiagramLibraryItem[]>> {
    return (await this.client.get<ApiResponse<DiagramLibraryItem[]>>('/api/diagram-library', { params: kind !== undefined ? { kind } : {} })).data;
  }

  async saveDiagramLibraryItem(item: { kind: DiagramLibraryKind; name: string; description?: string; canvasId: string; document: DiagramDocument }): Promise<ApiResponse<DiagramLibraryItem>> {
    return (await this.client.post<ApiResponse<DiagramLibraryItem>>('/api/diagram-library', item)).data;
  }

  async updateDiagramLibraryItem(id: string, changes: { name?: string; description?: string }): Promise<ApiResponse<DiagramLibraryItem>> {
    return (await this.client.patch<ApiResponse<DiagramLibraryItem>>(`/api/diagram-library/${encodeURIComponent(id)}`, changes)).data;
  }

  async deleteDiagramLibraryItem(id: string): Promise<void> {
    await this.client.delete(`/api/diagram-library/${encodeURIComponent(id)}`);
  }

  /** A fresh copy of a library item for a diagram; its images are copied into that diagram. */
  async instantiateDiagramLibraryItem(item: string, canvasId: string): Promise<ApiResponse<{ item: DiagramLibraryItem; document: DiagramDocument }>> {
    return (await this.client.post<ApiResponse<{ item: DiagramLibraryItem; document: DiagramDocument }>>('/api/diagram-library/instantiate', { item, canvasId })).data;
  }

  async getImageFile(id: string): Promise<Blob> {
    return (await this.client.get<Blob>(`/api/images/${encodeURIComponent(id)}/file`, { responseType: 'blob' })).data;
  }

  /** Where a stored image lives, for placing a generated picture in a note. */
  async getImage(id: string): Promise<ApiResponse<{ id: string; blobUrl: string; caption: string }>> {
    return (await this.client.get<ApiResponse<{ id: string; blobUrl: string; caption: string }>>(`/api/images/${encodeURIComponent(id)}`)).data;
  }

  async getPodcastArtworkSource(noteId: string, postId: string): Promise<Blob> {
    return (await this.client.get<Blob>(`/api/publishing/podcasts/${encodeURIComponent(noteId)}/posts/${encodeURIComponent(postId)}/image/source`,
      { responseType: 'blob' })).data;
  }

  async updateCanvas(id: string, patch: { title?: string; description?: string; project?: string | null; usedInProjectIds?: string[]; tagIds?: string[]; viewport?: object; brainstormSettings?: BrainstormSettings; expectedMetadata?: { title: string; description: string; project: string; usedInProjectIds: string[]; tagIds: string[] } }): Promise<ApiResponse<CanvasSummaryApi>> {
    const r = await this.client.patch<ApiResponse<CanvasSummaryApi>>(`/api/canvases/${id}`, patch);
    return r.data;
  }

  async deleteCanvas(id: string): Promise<void> {
    await this.client.delete(`/api/canvases/${id}`);
  }

  async restoreCanvas(id: string): Promise<ApiResponse<{ canvas: CanvasSummaryApi; restored: boolean }>> {
    return (await this.client.post<ApiResponse<{ canvas: CanvasSummaryApi; restored: boolean }>>(`/api/canvases/${id}/restore`)).data;
  }

  async permanentlyDeleteCanvas(id: string): Promise<void> {
    await this.client.delete(`/api/canvases/${id}/permanent`);
  }

  /** Applies changes to a map (all-or-nothing); returns the updated map. */
  async applyCanvasOps(id: string, ops: MapOp[], expectedUpdatedAt?: string): Promise<ApiResponse<CanvasFullApi>> {
    const r = await this.client.post<ApiResponse<CanvasFullApi>>(`/api/canvases/${id}/ops`, { ops, expectedUpdatedAt });
    return r.data;
  }

  /** Adds an item to a canvas as a card ("Send to Canvas"); it's placed automatically when the canvas opens. */
  async addToCanvas(id: string, item: { label: string; body?: string; url?: string; refType?: string; refId?: string }): Promise<ApiResponse<CanvasFullApi>> {
    const refType = MAP_REF_TYPES.find((t) => t === item.refType);
    return this.applyCanvasOps(id, [{
      op: 'add', id: crypto.randomUUID(), label: item.label,
      ...(item.body !== undefined && { body: item.body }),
      ...(item.url !== undefined && { url: item.url }),
      ...(refType !== undefined && item.refId !== undefined && { refType, refId: item.refId }),
    }]);
  }

  /** The full content behind a card (Preview tab). */
  async getCanvasCardContent(id: string, nodeId: string): Promise<ApiResponse<CanvasCardContentApi>> {
    const r = await this.client.get<ApiResponse<CanvasCardContentApi>>(`/api/canvases/${id}/nodes/${nodeId}/content`, { timeout: CHAT_TIMEOUT_MS });
    return r.data;
  }

  async linkCanvasNote(id: string, noteId: string): Promise<ApiResponse<CanvasFullApi>> {
    const r = await this.client.post<ApiResponse<CanvasFullApi>>(`/api/canvases/${id}/notes`, { noteId });
    return r.data;
  }

  async unlinkCanvasNote(id: string, noteId: string): Promise<ApiResponse<CanvasFullApi>> {
    const r = await this.client.delete<ApiResponse<CanvasFullApi>>(`/api/canvases/${id}/notes/${noteId}`);
    return r.data;
  }

  /** Link a note to one diagram shape, connector or footnote. */
  async linkElementNote(id: string, elementId: string, noteId: string): Promise<ApiResponse<CanvasFullApi>> {
    const r = await this.client.post<ApiResponse<CanvasFullApi>>(`/api/canvases/${id}/elements/${elementId}/notes`, { noteId });
    return r.data;
  }

  async unlinkElementNote(id: string, elementId: string, noteId: string): Promise<ApiResponse<CanvasFullApi>> {
    const r = await this.client.delete<ApiResponse<CanvasFullApi>>(`/api/canvases/${id}/elements/${elementId}/notes/${encodeURIComponent(noteId)}`);
    return r.data;
  }

  async listDiagramVersions(id: string): Promise<ApiResponse<DiagramVersionSummaryApi[]>> {
    const r = await this.client.get<ApiResponse<DiagramVersionSummaryApi[]>>(`/api/canvases/${id}/versions`);
    return r.data;
  }

  /** Saves the last saved document (not unsaved edits) as a named version. */
  async createDiagramVersion(id: string, name: string): Promise<ApiResponse<DiagramVersionSummaryApi>> {
    const r = await this.client.post<ApiResponse<DiagramVersionSummaryApi>>(`/api/canvases/${id}/versions`, { name });
    return r.data;
  }

  async getDiagramVersion(id: string, versionId: string): Promise<ApiResponse<DiagramVersionApi>> {
    const r = await this.client.get<ApiResponse<DiagramVersionApi>>(`/api/canvases/${id}/versions/${versionId}`);
    return r.data;
  }

  async deleteDiagramVersion(id: string, versionId: string): Promise<void> {
    await this.client.delete(`/api/canvases/${id}/versions/${versionId}`);
  }

  /** Related content for an idea; its current text is sent so unsaved edits count. */
  async getCanvasSuggestions(id: string, idea: { nodeId?: string; label?: string; body?: string; contextLabels?: string } = {}): Promise<ApiResponse<MapSuggestionApi[]>> {
    const r = await this.client.get<ApiResponse<MapSuggestionApi[]>>(`/api/canvases/${id}/suggestions`, {
      params: idea, timeout: CHAT_TIMEOUT_MS,
    });
    return r.data;
  }

  /** A card and its connections as a new note (pinned to the canvas), or added to `noteId`. */
  async canvasBranchToNote(id: string, nodeId: string, noteId?: string): Promise<ApiResponse<{ noteId: string; created: boolean }>> {
    const r = await this.client.post<ApiResponse<{ noteId: string; created: boolean }>>(
      `/api/canvases/${id}/nodes/${nodeId}/to-note`, noteId !== undefined ? { noteId } : {});
    return r.data;
  }

  async getCanvasMarkdown(id: string): Promise<ApiResponse<{ markdown: string }>> {
    const r = await this.client.get<ApiResponse<{ markdown: string }>>(`/api/canvases/${id}/markdown`);
    return r.data;
  }

  // ─── Today dashboard ───────────────────────────────────────────────────────

  /** Fetches mapped GitHub commits/PRs for the Today card. */
  async getTodayGitHubActivity(): Promise<ApiResponse<TodayGitHubActivityResponse>> {
    const r = await this.client.get<ApiResponse<TodayGitHubActivityResponse>>('/api/today/github-activity');
    return r.data;
  }

  /** Fetches repo mapping config (connected repos + filing tags + current mappings). */
  async getRepoProjectMappingConfig(): Promise<ApiResponse<RepoProjectMappingConfig>> {
    const r = await this.client.get<ApiResponse<RepoProjectMappingConfig>>('/api/repo-project-mappings/config');
    return r.data;
  }

  /** Upserts one repo->project tag mapping row. Null projectTagId removes mapping. */
  async saveRepoProjectMapping(
    repoFullName: string,
    projectTagId: string | null,
  ): Promise<ApiResponse<{ repoFullName: string; projectTagId: string | null }>> {
    const r = await this.client.put<ApiResponse<{ repoFullName: string; projectTagId: string | null }>>(
      '/api/repo-project-mappings',
      { repoFullName, projectTagId },
    );
    return r.data;
  }

  // ─── Use cases (evidence → spec → handoff) ────────────────────────────────

  async listUseCases(): Promise<ApiResponse<UseCase[]>> {
    return (await this.client.get<ApiResponse<UseCase[]>>('/api/use-cases')).data;
  }

  async getUseCase(id: string): Promise<ApiResponse<UseCaseDetail>> {
    return (await this.client.get<ApiResponse<UseCaseDetail>>(`/api/use-cases/${encodeURIComponent(id)}`)).data;
  }

  async createUseCase(input: CreateUseCaseInput): Promise<ApiResponse<UseCaseDetail>> {
    return (await this.client.post<ApiResponse<UseCaseDetail>>('/api/use-cases', input)).data;
  }

  async updateUseCase(id: string, patch: UseCasePatch): Promise<ApiResponse<UseCaseDetail>> {
    return (await this.client.patch<ApiResponse<UseCaseDetail>>(`/api/use-cases/${encodeURIComponent(id)}`, patch)).data;
  }

  async deleteUseCase(id: string): Promise<void> {
    await this.client.delete(`/api/use-cases/${encodeURIComponent(id)}`);
  }

  async addUseCaseSources(id: string, sources: UseCaseSourceRef[]): Promise<ApiResponse<UseCaseDetail>> {
    return (await this.client.post<ApiResponse<UseCaseDetail>>(`/api/use-cases/${encodeURIComponent(id)}/sources`, { sources })).data;
  }

  async removeUseCaseSource(id: string, ref: UseCaseSourceRef): Promise<ApiResponse<UseCaseDetail>> {
    return (await this.client.delete<ApiResponse<UseCaseDetail>>(
      `/api/use-cases/${encodeURIComponent(id)}/sources/${ref.sourceType}/${encodeURIComponent(ref.sourceId)}`)).data;
  }

  async addUseCaseLink(id: string, url: string, title?: string): Promise<ApiResponse<UseCaseDetail>> {
    return (await this.client.post<ApiResponse<UseCaseDetail>>(`/api/use-cases/${encodeURIComponent(id)}/links`, { url, title })).data;
  }

  async removeUseCaseLink(id: string, linkId: string): Promise<ApiResponse<UseCaseDetail>> {
    return (await this.client.delete<ApiResponse<UseCaseDetail>>(
      `/api/use-cases/${encodeURIComponent(id)}/links/${encodeURIComponent(linkId)}`)).data;
  }

  /** Drafting runs a long model call; allow it the same budget as the backend. */
  async draftUseCaseSpec(id: string, replace = false): Promise<ApiResponse<DraftSpecResult>> {
    return (await this.client.post<ApiResponse<DraftSpecResult>>(
      `/api/use-cases/${encodeURIComponent(id)}/draft-spec`, { replace }, { timeout: 300_000 })).data;
  }

  async handoffUseCase(id: string, input: HandoffInput): Promise<ApiResponse<HandoffResult>> {
    return (await this.client.post<ApiResponse<HandoffResult>>(
      `/api/use-cases/${encodeURIComponent(id)}/handoff`, input, { timeout: 120_000 })).data;
  }

  async reviewDocument(input: { document: string; selection: string; instruction: string; matchMode: 'text' | 'markdown' }): Promise<ApiResponse<{ find: string; replacement: string; summary: string }>> {
    return (await this.client.post<ApiResponse<{ find: string; replacement: string; summary: string }>>(
      '/api/ai/document-review', input, { timeout: 120_000 })).data;
  }

  async listDesigns(): Promise<ApiResponse<{ items: Design[]; hasMore: boolean }>> {
    return (await this.client.get<ApiResponse<{ items: Design[]; hasMore: boolean }>>('/api/designs')).data;
  }
  async getDesign(id: string): Promise<ApiResponse<DesignDetail>> {
    return (await this.client.get<ApiResponse<DesignDetail>>(`/api/designs/${encodeURIComponent(id)}`)).data;
  }
  async getDesignBuilds(id: string): Promise<ApiResponse<import('../types/designs').DesignBuildSummary[]>> {
    return (await this.client.get<ApiResponse<import('../types/designs').DesignBuildSummary[]>>(`/api/designs/${encodeURIComponent(id)}/builds`)).data;
  }
  async getImagineCreation(id: string): Promise<ApiResponse<import('../types/designs').ImagineCreationView>> {
    return (await this.client.get<ApiResponse<import('../types/designs').ImagineCreationView>>(`/api/designs/${encodeURIComponent(id)}/imagine-blueprint`)).data;
  }
  async connectImagine(id: string, idToken: string): Promise<void> {
    await this.client.post(`/api/designs/${encodeURIComponent(id)}/imagine-connection`, { idToken }, { timeout: 60_000 });
  }
  async prepareImagineCreation(id: string, expectedRevision: number): Promise<ApiResponse<import('../types/designs').ImagineCreationView>> {
    return (await this.client.post<ApiResponse<import('../types/designs').ImagineCreationView>>(`/api/designs/${encodeURIComponent(id)}/imagine-blueprint/prepare`,
      { expectedRevision }, { timeout: 600_000 })).data;
  }
  async createImagineBlueprint(id: string, expectedRevision: number, binding: string): Promise<ApiResponse<import('../types/designs').ImagineCreationView>> {
    return (await this.client.post<ApiResponse<import('../types/designs').ImagineCreationView>>(`/api/designs/${encodeURIComponent(id)}/imagine-blueprint`,
      { expectedRevision, binding, confirmed: true }, { timeout: 600_000 })).data;
  }
  async getDesignAcceptance(id: string): Promise<ApiResponse<import('../types/designs').DesignAcceptance>> {
    return (await this.client.get<ApiResponse<import('../types/designs').DesignAcceptance>>(`/api/designs/${encodeURIComponent(id)}/acceptance`)).data;
  }
  async setDesignAcceptanceSource(id: string, url: string, expectedRevision: number): Promise<ApiResponse<DesignDetail>> {
    return (await this.client.post<ApiResponse<DesignDetail>>(`/api/designs/${encodeURIComponent(id)}/acceptance-source`, { url, expectedRevision })).data;
  }
  async buildDesignPackage(id: string, packageId: string, publicationId: string): Promise<ApiResponse<BuildSpec>> {
    return (await this.client.post<ApiResponse<BuildSpec>>(`/api/designs/${encodeURIComponent(id)}/packages/${encodeURIComponent(packageId)}/build`, { publicationId })).data;
  }
  async createDesignSection(id: string, role: 'use_case' | 'spec' | 'architecture' | 'diagram', expectedRevision: number): Promise<ApiResponse<DesignDetail>> {
    return (await this.client.post<ApiResponse<DesignDetail>>(`/api/designs/${encodeURIComponent(id)}/sections`, { role, expectedRevision })).data;
  }
  async designMembership(type: 'note' | 'canvas', sourceId: string): Promise<ApiResponse<Array<{ id: string; parentNoteId: string; title: string; role: string }>>> {
    return (await this.client.get<ApiResponse<Array<{ id: string; parentNoteId: string; title: string; role: string }>>>('/api/designs/membership', { params: { type, sourceId } })).data;
  }
  async selectDesignAsset(id: string, role: string, sourceId: string, expectedRevision: number): Promise<ApiResponse<DesignDetail>> {
    return (await this.client.post<ApiResponse<DesignDetail>>(`/api/designs/${encodeURIComponent(id)}/selection`, { role, sourceId, expectedRevision })).data;
  }
  async setDesignSpecificationType(id: string, specificationType: 'standard' | 'imagine', expectedRevision: number): Promise<ApiResponse<DesignDetail>> {
    return (await this.client.post<ApiResponse<DesignDetail>>(`/api/designs/${encodeURIComponent(id)}/specification-type`, { specificationType, expectedRevision })).data;
  }
  async setDesignImagineDemo(id: string, imagineDemo: boolean, expectedRevision: number): Promise<ApiResponse<DesignDetail>> {
    return (await this.client.post<ApiResponse<DesignDetail>>(`/api/designs/${encodeURIComponent(id)}/imagine-demo`, { imagineDemo, expectedRevision })).data;
  }
  async getImagineHarness(id: string): Promise<ApiResponse<import('../types/designs').ImagineHarnessView>> {
    return (await this.client.get<ApiResponse<import('../types/designs').ImagineHarnessView>>(`/api/designs/${encodeURIComponent(id)}/imagine-harness`, { timeout: 60_000 })).data;
  }
  async approveImagineSpec(id: string, input: { expectedRevision: number; expectedSpecRevision: number; assessmentId: string }): Promise<ApiResponse<import('../types/designs').ImagineHarnessView>> {
    return (await this.client.post<ApiResponse<import('../types/designs').ImagineHarnessView>>(`/api/designs/${encodeURIComponent(id)}/imagine-harness/approve-spec`, input)).data;
  }
  async checkImagineWorkforce(id: string): Promise<ApiResponse<import('../types/designs').ImagineHarnessView>> {
    return (await this.client.post<ApiResponse<import('../types/designs').ImagineHarnessView>>(`/api/designs/${encodeURIComponent(id)}/imagine-harness/check-workforce`)).data;
  }
  async designCollaboration(id: string): Promise<ApiResponse<DesignCollaboration>> {
    return (await this.client.get<ApiResponse<DesignCollaboration>>(`/api/designs/${encodeURIComponent(id)}/collaboration`)).data;
  }
  async checkDesignConsistency(id: string, requestedChange?: string): Promise<ApiResponse<import('../types/designs').DesignConsistencyReport>> {
    return (await this.client.post<ApiResponse<import('../types/designs').DesignConsistencyReport>>(
      `/api/designs/${encodeURIComponent(id)}/consistency`, { requestedChange }, { timeout: 150_000 })).data;
  }
  async getDesignReadiness(id: string, offset = 0, status: 'open' | 'resolved' = 'open'): Promise<ApiResponse<import('../types/designs').DesignReadiness>> {
    return (await this.client.get<ApiResponse<import('../types/designs').DesignReadiness>>(
      `/api/designs/${encodeURIComponent(id)}/readiness`, { params: { offset, status } })).data;
  }
  async resolveDesignReadinessRepair(id: string, proposalId: string, accept: boolean): Promise<ApiResponse<{ noteIds: string[] }>> {
    return (await this.client.post<ApiResponse<{ noteIds: string[] }>>(
      `/api/designs/${encodeURIComponent(id)}/readiness/repairs/${encodeURIComponent(proposalId)}/resolve`, { accept })).data;
  }
  async generateDesignArtifact(id: string, instruction: string, onProgress?: (message: string) => void): Promise<ApiResponse<DesignArtifact>> {
    if (onProgress) {
      const signedIn = await getApiToken();
      const auth = signedIn !== '' ? signedIn : TOKEN;
      const response = await fetch(`${BASE_URL}/api/designs/${encodeURIComponent(id)}/artifacts`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream',
          ...(auth !== '' ? { Authorization: `Bearer ${auth}` } : {}) },
        body: JSON.stringify({ instruction }), signal: AbortSignal.timeout(600_000),
      });
      if (!response.ok || !response.body) throw new Error(`Could not start visual generation (${response.status}). Your documents are unchanged.`);
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      // The page enforces its own deadline: a dropped proxy connection can leave read() pending even after the fetch signal fires.
      const deadline = Date.now() + 300_000;
      const read = async (): Promise<ReadableStreamReadResult<Uint8Array>> => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          return await Promise.race([reader.read(), new Promise<never>((_, reject) => {
            timer = setTimeout(() => { reject(new Error('Lost the visual-generation connection before completion. Reopen HTML to check whether the visual was saved before retrying.')); }, Math.max(0, deadline - Date.now()));
          })]);
        } finally { clearTimeout(timer); }
      };
      try {
        for (;;) {
          const { done, value } = await read();
          if (done) throw new Error('Lost the visual-generation connection before completion. Reopen HTML to check whether the visual was saved before retrying.');
          buffer += decoder.decode(value, { stream: true });
          let separator: number;
          while ((separator = buffer.indexOf('\n\n')) !== -1) {
            const block = buffer.slice(0, separator); buffer = buffer.slice(separator + 2);
            const data = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
            if (!data) continue;
            const event = JSON.parse(data) as { type: string; message?: string; data?: DesignArtifact };
            if (event.type === 'progress' && typeof event.message === 'string') onProgress(event.message);
            else if (event.type === 'error') throw new Error(event.message ?? 'Visual generation failed.');
            else if (event.type === 'done' && event.data) return { success: true, data: event.data };
          }
        }
      } finally { void reader.cancel().catch(() => undefined); }
    }
    return (await this.client.post<ApiResponse<DesignArtifact>>(`/api/designs/${encodeURIComponent(id)}/artifacts`, { instruction }, { timeout: 600_000 })).data;
  }
  async queueDesignFeedback(id: string, input: { requestId: string; artifactId: string; elementId: string; selection: string; instruction: string }): Promise<ApiResponse<DesignFeedback>> {
    return (await this.client.post<ApiResponse<DesignFeedback>>(`/api/designs/${encodeURIComponent(id)}/feedback`, input)).data;
  }
  async proposeDesignFeedback(id: string): Promise<ApiResponse<DesignProposal>> {
    return (await this.client.post<ApiResponse<DesignProposal>>(`/api/designs/${encodeURIComponent(id)}/proposals`, {}, { timeout: 300_000 })).data;
  }
  async applyDesignFeedback(id: string): Promise<ApiResponse<{ noteIds: string[]; remaining: number }>> {
    return (await this.client.post<ApiResponse<{ noteIds: string[]; remaining: number }>>(`/api/designs/${encodeURIComponent(id)}/apply`, {}, { timeout: 300_000 })).data;
  }
  async handOffToSpecialist(specialist: string, subjectId: string, input: Record<string, unknown> = {}, confirmed = false): Promise<ApiResponse<AgentHandOffResult>> {
    return (await this.client.post<ApiResponse<AgentHandOffResult>>('/api/agent-jobs', { specialist, subjectId, input, confirmed })).data;
  }
  async getTaskAssistance(id: string): Promise<ApiResponse<TaskAssistanceDetail>> {
    return (await this.client.get<ApiResponse<TaskAssistanceDetail>>(`/api/task-assistance/${encodeURIComponent(id)}`)).data;
  }
  async assessTaskAssistance(id: string, direction: string): Promise<ApiResponse<TaskAssistanceProposal>> {
    return (await this.client.post<ApiResponse<TaskAssistanceProposal>>(`/api/task-assistance/${encodeURIComponent(id)}/assess`, { direction }, { timeout: CHAT_TIMEOUT_MS })).data;
  }
  async approveTaskAssistance(id: string, proposalId: string): Promise<ApiResponse<TaskAssistanceStarted>> {
    return (await this.client.post<ApiResponse<TaskAssistanceStarted>>(`/api/task-assistance/${encodeURIComponent(id)}/approve`, { proposalId })).data;
  }
  async copyTaskAssistanceEmail(id: string, proposalId: string): Promise<ApiResponse<{ text: string }>> {
    return (await this.client.get<ApiResponse<{ text: string }>>(`/api/task-assistance/${encodeURIComponent(id)}/email/${encodeURIComponent(proposalId)}`)).data;
  }
  async getAgentJob(id: string): Promise<ApiResponse<AgentJob>> {
    return (await this.client.get<ApiResponse<AgentJob>>(`/api/agent-jobs/${encodeURIComponent(id)}`)).data;
  }
  async setBlogEditorPresence(id: string, editorId: string, open: boolean): Promise<ApiResponse<{ registered: boolean }>> {
    return (await this.client.post<ApiResponse<{ registered: boolean }>>(`/api/agent-jobs/${encodeURIComponent(id)}/blog-editor-presence`, { editorId, open })).data;
  }
  async previewBlogDeletion(id: string, draftSignature: string): Promise<ApiResponse<BlogDeletionPreview>> {
    return (await this.client.post<ApiResponse<BlogDeletionPreview>>(`/api/agent-jobs/${encodeURIComponent(id)}/blog-delete-preview`, { draftSignature })).data;
  }
  async deleteBlogDraft(id: string, version: string, editorId: string): Promise<ApiResponse<BlogDeletionReceipt>> {
    return (await this.client.post<ApiResponse<BlogDeletionReceipt>>(`/api/agent-jobs/${encodeURIComponent(id)}/blog-delete`, { version, editorId })).data;
  }
  async recheckBlogJob(id: string, post: Omit<BlogDraft, 'sourceUrl'>): Promise<ApiResponse<AgentJob>> {
    return (await this.client.post<ApiResponse<AgentJob>>(`/api/agent-jobs/${encodeURIComponent(id)}/blog-recheck`, post, { timeout: CHAT_TIMEOUT_MS })).data;
  }
  async recheckWorkforceBlog(id: string, post: Omit<BlogDraft, 'sourceUrl'>, requestId: string): Promise<ApiResponse<{ assignment: AssignmentSummary; existing: boolean }>> {
    return (await this.client.post<ApiResponse<{ assignment: AssignmentSummary; existing: boolean }>>(`/api/agent-jobs/${encodeURIComponent(id)}/workforce-blog-recheck`, { post, requestId })).data;
  }
  async beginWorkforceBlogEdit(id: string, draftSignature: string, requestId: string, purpose: 'edit' | 'regenerate' | 'publish' = 'edit'): Promise<ApiResponse<{ assignmentId: string; changedBeforeEditing: boolean }>> {
    return (await this.client.post<ApiResponse<{ assignmentId: string; changedBeforeEditing: boolean }>>(`/api/agent-jobs/${encodeURIComponent(id)}/blog-edit-start`, { draftSignature, requestId, purpose })).data;
  }
  async acknowledgeAgentJob(id: string): Promise<void> {
    await this.client.post(`/api/agent-jobs/${encodeURIComponent(id)}/ack`, {});
  }
  async listDesignAgentJobs(subjectId: string): Promise<ApiResponse<AgentJob[]>> {
    return (await this.client.get<ApiResponse<AgentJob[]>>('/api/agent-jobs', { params: { subjectType: 'design', subjectId, limit: 10 } })).data;
  }
  async listRecentAgentJobs(): Promise<ApiResponse<AgentJob[]>> {
    return (await this.client.get<ApiResponse<AgentJob[]>>('/api/agent-jobs', { params: { limit: 30 } })).data;
  }
  async listWorkforceAssignments(): Promise<ApiResponse<AssignmentSummary[]>> {
    return (await this.client.get<ApiResponse<AssignmentSummary[]>>('/api/agent-jobs/assignments')).data;
  }
  async getWorkforceAssignment(id: string): Promise<ApiResponse<AssignmentSummary>> {
    return (await this.client.get<ApiResponse<AssignmentSummary>>(`/api/agent-jobs/assignments/${encodeURIComponent(id)}`)).data;
  }
  async workforceCapabilities(): Promise<ApiResponse<{ manualBlog: boolean }>> {
    return (await this.client.get<ApiResponse<{ manualBlog: boolean }>>('/api/agent-jobs/workforce-capabilities')).data;
  }
  async createContentDraft(subjectId: string, length: 'short' | 'long', requestId: string): Promise<ApiResponse<{ assignment: AssignmentSummary; existing: boolean }>> {
    return (await this.client.post<ApiResponse<{ assignment: AssignmentSummary; existing: boolean }>>('/api/agent-jobs/assignments/content-draft/start', { destination: 'blog', subjectId, length, requestId })).data;
  }
  async listWorkforceNotices(): Promise<ApiResponse<AssignmentNotice[]>> {
    return (await this.client.get<ApiResponse<AssignmentNotice[]>>('/api/agent-jobs/assignment-notices')).data;
  }
  async acknowledgeWorkforceNotice(eventId: string): Promise<ApiResponse<{ acknowledged: boolean }>> {
    return (await this.client.post<ApiResponse<{ acknowledged: boolean }>>(`/api/agent-jobs/assignment-notices/${encodeURIComponent(eventId)}/ack`, {})).data;
  }
  async cancelWorkforceAssignment(id: string, revision: number): Promise<ApiResponse<AssignmentSummary>> {
    return (await this.client.post<ApiResponse<AssignmentSummary>>(`/api/agent-jobs/assignments/${encodeURIComponent(id)}/cancel`, { revision })).data;
  }
  async resumeWorkforceAssignment(id: string, revision: number, requestId: string): Promise<ApiResponse<AssignmentSummary>> {
    return (await this.client.post<ApiResponse<AssignmentSummary>>(`/api/agent-jobs/assignments/${encodeURIComponent(id)}/resume`, { revision, requestId })).data;
  }
  /** Streams every live specialist job, then each change, until the signal aborts or the connection drops. */
  async streamAgentJobs(onJob: (job: AgentJob) => void, signal: AbortSignal): Promise<void> {
    const signedIn = await getApiToken();
    const auth = signedIn !== '' ? signedIn : TOKEN;
    // The server sends a heartbeat every 15s; a silent stream (sleep, proxy, network change) is dropped so the caller reconnects.
    const stream = new AbortController();
    const stop = (): void => { stream.abort(); };
    signal.addEventListener('abort', stop, { once: true });
    let heard = Date.now();
    const watchdog = window.setInterval(() => { if (Date.now() - heard > AGENT_STREAM_SILENCE_MS) stream.abort(); }, AGENT_STREAM_CHECK_MS);
    try {
      await this.readAgentJobStream(auth, onJob, stream.signal, () => { heard = Date.now(); });
    } finally {
      window.clearInterval(watchdog);
      signal.removeEventListener('abort', stop);
    }
  }
  private async readAgentJobStream(auth: string, onJob: (job: AgentJob) => void, signal: AbortSignal, onActivity: () => void): Promise<void> {
    const response = await fetch(`${BASE_URL}/api/agent-jobs/stream`, {
      headers: { Accept: 'text/event-stream', ...(auth !== '' ? { Authorization: `Bearer ${auth}` } : {}) }, signal,
    });
    if (!response.ok || !response.body) throw new Error(`Could not follow specialist jobs (${response.status}).`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        onActivity();
        buffer += decoder.decode(value, { stream: true });
        let separator: number;
        while ((separator = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, separator); buffer = buffer.slice(separator + 2);
          const data = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
          if (!data) continue;
          const event = JSON.parse(data) as { type: string; job?: AgentJob };
          if (event.type === 'job' && event.job) onJob(event.job);
        }
      }
    } finally { void reader.cancel().catch(() => undefined); }
  }
  async writeDesignSpec(id: string, replace = false): Promise<ApiResponse<{ noteId: string; architectureNoteId: string | null; title: string; created: boolean }>> {
    return (await this.client.post<ApiResponse<{ noteId: string; architectureNoteId: string | null; title: string; created: boolean }>>(`/api/designs/${encodeURIComponent(id)}/spec`, { replace }, { timeout: 300_000 })).data;
  }
  async editDesignFeedback(id: string, feedbackId: string, instruction: string): Promise<ApiResponse<DesignFeedback>> {
    return (await this.client.patch<ApiResponse<DesignFeedback>>(`/api/designs/${encodeURIComponent(id)}/feedback/${encodeURIComponent(feedbackId)}`, { instruction })).data;
  }
  async discardDesignFeedback(id: string, feedbackId: string): Promise<ApiResponse<{ discarded: true }>> {
    return (await this.client.delete<ApiResponse<{ discarded: true }>>(`/api/designs/${encodeURIComponent(id)}/feedback/${encodeURIComponent(feedbackId)}`)).data;
  }
  async resolveDesignProposal(id: string, proposalId: string, accept: boolean): Promise<ApiResponse<{ noteIds: string[] }>> {
    return (await this.client.post<ApiResponse<{ noteIds: string[] }>>(`/api/designs/${encodeURIComponent(id)}/proposals/${encodeURIComponent(proposalId)}/resolve`, { accept })).data;
  }
  async createDesignPackage(id: string, input: { diagramId?: string; diagramRevision?: number; diagramSvg?: string }): Promise<ApiResponse<DesignPackage>> {
    return (await this.client.post<ApiResponse<DesignPackage>>(`/api/designs/${encodeURIComponent(id)}/packages`, input)).data;
  }
  async downloadDesignPackage(id: string, packageId: string): Promise<Blob> {
    return (await this.client.get<Blob>(`/api/designs/${encodeURIComponent(id)}/packages/${encodeURIComponent(packageId)}/download`, { responseType: 'blob' })).data;
  }
  async prepareDesignPublication(id: string, packageId: string, repo: string, folder: string): Promise<ApiResponse<DesignPublication>> {
    return (await this.client.post<ApiResponse<DesignPublication>>(`/api/designs/${encodeURIComponent(id)}/packages/${encodeURIComponent(packageId)}/prepare`, { repo, folder })).data;
  }
  async publishDesignPackage(id: string, packageId: string, publicationId: string): Promise<ApiResponse<{ commitUrl: string }>> {
    return (await this.client.post<ApiResponse<{ commitUrl: string }>>(`/api/designs/${encodeURIComponent(id)}/packages/${encodeURIComponent(packageId)}/publish`, { publicationId, confirmed: true }, { timeout: 120_000 })).data;
  }
  async searchDesignAssets(q: string, sourceType?: 'note' | 'canvas'): Promise<ApiResponse<DesignAsset[]>> {
    return (await this.client.get<ApiResponse<DesignAsset[]>>('/api/designs/assets/search', { params: { q, sourceType } })).data;
  }
  async linkDesignAsset(id: string, asset: Pick<DesignAsset, 'sourceType' | 'sourceId' | 'role'>, remove = false): Promise<ApiResponse<DesignDetail>> {
    const url = `/api/designs/${encodeURIComponent(id)}/assets`;
    return remove ? (await this.client.delete<ApiResponse<DesignDetail>>(url, { data: asset })).data
      : (await this.client.post<ApiResponse<DesignDetail>>(url, asset)).data;
  }

  // ─── Build pipeline (spec → tasks → cloud coding agents) ─────────────────

  async listBuildSpecs(): Promise<ApiResponse<BuildSpecSummary[]>> {
    const r = await this.client.get<ApiResponse<BuildSpecSummary[]>>('/api/build/specs');
    return r.data;
  }

  async getBuildSpec(id: string): Promise<ApiResponse<BuildSpecWithTasks>> {
    const r = await this.client.get<ApiResponse<BuildSpecWithTasks>>(`/api/build/specs/${id}`);
    return r.data;
  }

  async createBuildSpec(input: { title: string; repo: string; specMarkdown?: string; baseBranch?: string; maxParallel?: number; autoMerge?: boolean; useWorkBranch?: boolean }): Promise<ApiResponse<BuildSpecWithTasks>> {
    const r = await this.client.post<ApiResponse<BuildSpecWithTasks>>('/api/build/specs', input);
    return r.data;
  }

  async createBuildSpecFromNote(input: { noteId: string; repo: string; baseBranch?: string }): Promise<ApiResponse<BuildSpecWithTasks>> {
    const r = await this.client.post<ApiResponse<BuildSpecWithTasks>>('/api/build/specs/from-note', input);
    return r.data;
  }

  async createBuildSpecFromOutput(input: { outputId: string; repo: string; baseBranch?: string }): Promise<ApiResponse<BuildSpecWithTasks>> {
    const r = await this.client.post<ApiResponse<BuildSpecWithTasks>>('/api/build/specs/from-output', input);
    return r.data;
  }

  async updateBuildSpec(id: string, patch: Partial<Pick<BuildSpec, 'title' | 'specMarkdown' | 'repo' | 'baseBranch' | 'maxParallel' | 'autoMerge' | 'useWorkBranch'>> & { expectedSpecMarkdown?: string }): Promise<ApiResponse<BuildSpecWithTasks>> {
    const r = await this.client.patch<ApiResponse<BuildSpecWithTasks>>(`/api/build/specs/${id}`, patch);
    return r.data;
  }

  async deleteBuildSpec(id: string): Promise<ApiResponse<{ id: string }>> {
    const r = await this.client.delete<ApiResponse<{ id: string }>>(`/api/build/specs/${id}`);
    return r.data;
  }

  /** start | pause | sync | decompose | merge-final (merge the integration branch into the target) */
  async buildSpecAction(id: string, action: 'decompose' | 'start' | 'pause' | 'sync' | 'merge-final'): Promise<ApiResponse<BuildSpecWithTasks>> {
    const r = await this.client.post<ApiResponse<BuildSpecWithTasks>>(`/api/build/specs/${id}/${action}`, {});
    return r.data;
  }

  async listBuildEvents(id: string): Promise<ApiResponse<BuildEvent[]>> {
    const r = await this.client.get<ApiResponse<BuildEvent[]>>(`/api/build/specs/${id}/events`);
    return r.data;
  }

  async updateBuildTask(id: string, patch: Partial<Pick<BuildTask, 'title' | 'bodyMarkdown' | 'agent' | 'dependsOn'>>): Promise<ApiResponse<BuildSpecWithTasks>> {
    const r = await this.client.patch<ApiResponse<BuildSpecWithTasks>>(`/api/build/tasks/${id}`, patch);
    return r.data;
  }

  async buildTaskAction(id: string, action: 'retry' | 'cancel' | 'merge'): Promise<ApiResponse<BuildSpecWithTasks>> {
    const r = await this.client.post<ApiResponse<BuildSpecWithTasks>>(`/api/build/tasks/${id}/${action}`, {});
    return r.data;
  }

  async listBuildAgents(repo: string): Promise<ApiResponse<BuildAgent[]>> {
    const r = await this.client.get<ApiResponse<BuildAgent[]>>('/api/build/agents', { params: { repo } });
    return r.data;
  }

  async listBuildBranches(repo: string): Promise<ApiResponse<{ defaultBranch: string; branches: string[] }>> {
    const r = await this.client.get<ApiResponse<{ defaultBranch: string; branches: string[] }>>('/api/build/branches', { params: { repo } });
    return r.data;
  }
}

export type BuildAgent = 'copilot' | 'claude';
export type BuildSpecStatus = 'draft' | 'decomposing' | 'decomposed' | 'running' | 'paused' | 'done' | 'failed';
export type BuildTaskStatus = 'pending' | 'dispatched' | 'pr_open' | 'awaiting_approval' | 'merged' | 'blocked' | 'failed' | 'cancelled';

export interface BuildSpec {
  id: string;
  projectId: string | null;
  noteId: string | null;
  chatOutputId: string | null;
  title: string;
  specMarkdown: string;
  repo: string;
  /** Target branch: the integration branch is cut from it and merged back into it. */
  baseBranch: string;
  useWorkBranch: boolean;
  /** build/<slug> integration branch the agents work on (set when the build starts). */
  workBranch: string | null;
  finalPrNumber: number | null;
  finalPrUrl: string | null;
  finalPrMergedAt: string | null;
  status: BuildSpecStatus;
  maxParallel: number;
  autoMerge: boolean;
  planNotes: string;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BuildTask {
  id: string;
  specId: string;
  seq: number;
  title: string;
  bodyMarkdown: string;
  agent: BuildAgent;
  agentReason: string;
  size: 'S' | 'M' | 'L';
  dependsOn: string[];
  status: BuildTaskStatus;
  issueNumber: number | null;
  issueUrl: string | null;
  prNumber: number | null;
  prUrl: string | null;
  fixAttempts: number;
  lastError: string | null;
  dispatchedAt: string | null;
  mergedAt: string | null;
  updatedAt: string;
}

export interface BuildEvent {
  id: string;
  taskId: string | null;
  kind: string;
  message: string;
  createdAt: string;
}

export interface BuildSpecWithTasks extends BuildSpec { tasks: BuildTask[] }
export interface BuildSpecSummary extends BuildSpec { taskCounts: Partial<Record<BuildTaskStatus, number>>; taskTotal: number }

/** Singleton instance — used by all React Query hooks. */
export const api = new KnowledgeHubApi();

/** Athena's morning briefing (also saved as a pinned Athena chat). */
export interface MorningBriefingApi {
  date: string;
  sessionId: string;
  markdown: string;
  generatedAt: string;
}

// ── Mind map API types ────────────────────────────────────────────────────────

export const MAP_REF_TYPES = ['discover_item', 'spark', 'note', 'content_item', 'ai_session'] as const;
export type MapRefType = typeof MAP_REF_TYPES[number];

export interface CanvasSummaryApi {
  id: string; title: string; description: string | null;
  canvasType: 'brainstorm' | 'diagram';
  parentCanvasId?: string | null;
  parentShapeLabel?: string | null;
  deletedAt?: string | null;
  project: string | null; createdAt: string; updatedAt: string;
  /** Diagrams: other projects/opportunities this is also used in. */
  usedInProjectIds?: string[];
  /** Taxonomy tag ids on the diagram. */
  tagIds?: string[];
  linkedNotes: Array<{ id: string; title: string }>;
  nodeCount: number;
  /** Only when listed for a note: the diagram shapes/connectors/footnotes that note is linked to. */
  linkedElements?: Array<{ elementId: string; label: string; footnote: number | null }>;
}

export interface DiagramElementNoteApi { elementId: string; noteId: string; title: string }
export interface DiagramVersionSummaryApi { id: string; name: string; revision: number; createdAt: string }
export interface DiagramVersionApi extends DiagramVersionSummaryApi { document: DiagramDocument }
export type DiagramLibraryKind = 'shape' | 'template';
export interface DiagramLibraryItem {
  id: string; kind: DiagramLibraryKind; name: string; description: string; source: 'saved' | 'exemplar';
  shapes: number; connectors: number; updatedAt: string; document?: DiagramDocument;
}

export interface CanvasCardStyle {
  fill?: string;
  stroke?: string;
  strokeStyle?: 'solid' | 'dashed' | 'dotted';
  strokeWidth?: number;
  textColor?: string;
  fontSize?: number;
}

export interface BranchDetails {
  boundary?: boolean;
  summary?: string;
  colour?: string;
  marker?: 'flag' | 'question' | 'done';
  priority?: 1 | 2 | 3;
}

/** A card on a canvas: content (refType/refId) or your own idea. `body` is your annotation. */
export interface CanvasNodeApi {
  topicOrder?: number;
  branch?: BranchDetails | null;
  id: string; canvasId: string; nodeType: string;
  refType: MapRefType | null; refId: string | null;
  label: string | null; body: string | null;
  url: string | null; tags: string[] | null;
  /** Brainstorm card type for idea cards; null means the default (topic for the centre card, otherwise idea). */
  cardType: string | null;
  footnote: string | null;
  /** The card's children are hidden. */
  collapsed: boolean;
  style?: CanvasCardStyle | null;
  x: number; y: number; placed: boolean;
  createdAt: string;
}

/** A typed connection between two cards. */
export interface CanvasEdgeApi {
  id: string; canvasId: string; sourceId: string; targetId: string;
  branchChildId: string | null;
  type: string; label: string | null; createdAt: string;
}

export interface CanvasCardContentApi {
  kind: string; title: string; text: string; url: string | null; date: string | null;
}

export interface BrainstormSettings {
  grid: boolean; snapToGrid: boolean; snapToShapes: boolean; gridSize: 5 | 10 | 20 | 40;
}

export interface CanvasFullApi extends CanvasSummaryApi {
  viewport: { x: number; y: number; zoom: number };
  brainstormSettings: BrainstormSettings;
  nodes: CanvasNodeApi[];
  edges: CanvasEdgeApi[];
  /** Diagram only: notes linked to individual shapes, connectors and footnotes. */
  elementNotes?: DiagramElementNoteApi[];
}

/** One change to a canvas (ids are client-generated UUIDs). */
export type MapOp =
  | { op: 'add'; id: string; label?: string; body?: string; nodeType?: string; refType?: MapRefType; refId?: string; url?: string;
      tags?: string[]; cardType?: string; footnote?: string; collapsed?: boolean; style?: CanvasCardStyle | null; branch?: BranchDetails | null; topicOrder?: number;
      x?: number; y?: number; connectTo?: { nodeId: string; edgeId: string; type?: string } }
  /** An empty cardType or footnote clears it. */
  | { op: 'update'; id: string; label?: string; body?: string; cardType?: string; footnote?: string; collapsed?: boolean; style?: CanvasCardStyle | null; branch?: BranchDetails | null }
  | { op: 'order'; ids: string[] }
  | { op: 'position'; id: string; x: number; y: number }
  | { op: 'delete'; id: string }
  | { op: 'link'; id: string; sourceId: string; targetId: string; type?: string; label?: string; branchChildId?: string }
  | { op: 'reparent'; id: string; edgeId: string; previousParentId: string | null; parentId: string }
  | { op: 'update_link'; id: string; type?: string; label?: string }
  | { op: 'unlink'; id: string };

export interface MapSuggestionApi {
  kind: 'note' | 'document' | 'meeting' | 'post' | 'article' | 'chat';
  refType: MapRefType;
  refId: string;
  title: string;
  excerpt: string;
  date: string | null;
  url: string | null;
  via: 'search' | 'graph';
}

// ── Today dashboard API types ─────────────────────────────────────────────────

/** A single mapped GitHub activity item returned by GET /api/today/github-activity. */
export interface GitHubActivityItem {
  id: string;
  source: string;
  title: string;
  summary: string | null;
  published_at: string;
  url: string | null;
  metadata: Record<string, unknown> | null;
  repo_full_name: string;
  project_tag_id: string;
  project_tag_name: string;
}

/** Today GitHub activity API envelope payload. */
export interface TodayGitHubActivityResponse {
  hasMappings: boolean;
  items: GitHubActivityItem[];
}

/** Connected repository source row for repo mapping settings. */
export interface ConnectedRepo {
  repoFullName: string;
  provider: 'github' | 'gitlab';
}

/** Existing repo->project mapping row from settings config endpoint. */
export interface RepoProjectMapping {
  repoFullName: string;
  projectTagId: string;
  projectTagName: string;
  updatedAt: string;
}

/** Repo mapping settings bootstrap payload. */
export interface RepoProjectMappingConfig {
  repos: ConnectedRepo[];
  filingTags: Array<{ id: string; name: string; parentName: string | null }>;
  mappings: RepoProjectMapping[];
}
