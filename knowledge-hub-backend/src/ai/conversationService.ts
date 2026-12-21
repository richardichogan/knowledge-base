import { projectedNoteMarkdown, noteEditReceiptLine, noteEditRepairContext, scriptSectionReviewContext, type NoteEditProposal, type ReplacementSource, allowsStructuralNoteEdits, allowsFullNoteRewrite, allowsScriptSectionDeletion, fullRewriteAuthority, replacementSourceOf, derivedReplacementSourceOf, noteTitleLine, requestedOpinion } from './noteEdits.js';
import { noteInsightsContextBlock } from './noteInsights.js';
import { noteDocumentsContextBlock } from '../services/noteDocuments.js';
import { randomUUID } from 'node:crypto';
import { DESIGN_CHAT_TOOLS, DESIGN_READINESS_WRITE_TOOLS, type DesignTurnState } from './designTools.js';
import { PODCAST_CHAT_TOOLS, type PodcastTurnState } from './podcastTools.js';
import { WORK_WRITE_TOOLS, type WorkTurnState } from './workContentTools.js';
import { BUILD_CHAT_TOOLS, BUILD_READ_TOOLS, BUILD_WRITE_TOOLS, type BuildTurnState } from './buildTools.js';
import { USE_CASE_CHAT_TOOLS, USE_CASE_WRITE_TOOLS, type UseCaseTurnState } from './useCaseTools.js';
import type { TaskStatusProposal } from '../work/taskStatusChange.js';
import { getDesign } from '../designs/designStore.js';
import { WORKFORCE_DEFINITION_BOUNDARY } from '../designs/workforceDefinitionScope.js';
import { buildStandingInstructionsBlock } from './athenaMemory.js';
import { standingBudget } from './memorySelection.js';
import type { Pool } from 'pg';
import { getFoundryClient, AiStoppedError } from './foundryClient.js';
import { describeToolActivity } from './turnActivity.js';
import { ASSET_WRITE_TOOLS } from './assetTools.js';
import { CHIEF_OF_STAFF_WRITE_TOOLS } from './chiefOfStaffTools.js';
import { diagramReceipt, recordDiagramAction, unconfirmedDiagramClaim, previousDiagramReceipt, deniesDiagramSave, deniesEditingCapability, deniedWriteTools, type DiagramActionEvidence } from './diagramActionEvidence.js';
import type { ModelRoute } from './modelChoices.js';
import { spreadsheetsBlock } from './chatFiles.js';
import { getExcludedSources, filterExcluded, recordToolSources, recordToolEvidence, attachEvidence, type ContextUsed } from './contextUsage.js';
import { currentReadCollector, findReadRecordEntries, loadReadRecord, recordRead, type ReadContext } from './readRecord.js';
import { findUnreadPageItems, pageItems, unreadItemFacts, type ItemRead, type UnreadItem } from './unreadClaims.js';
import { parseRollingSummary, ROLLING_SUMMARY_SCHEMA, serializeRollingSummary, summariserInput, summaryFromModel, summaryLimits, USER_ONLY_SUMMARY_SCHEMA, verifyReadClaims } from './rollingSummary.js';
import { createLedger, ledgerCounts } from './knowledge/evidence.js';
import { recordTurnAudit, looksAbstained, type TurnAuditRow } from './knowledge/turnAudit.js';
import { RECORD_TOOLS } from './knowledge/toolRecords.js';
import { collectIds, resolveAnswer, stripUnseenIds } from './knowledge/citations.js';
import { BUDGET_LIMITS, TurnBudget, TRANSCRIPT_REVIEW_BUDGET, RESEARCH_TURN_BUDGET, DETERMINISTIC_TOOLS, budgetLimitation, finalizeEvidenceAnswer, isDeterministicResultComplete, isKnowledgeOrchestrationEnabled } from './knowledge/budgets.js';
import { STRUCTURED_MAX_PAGE } from '../services/knowledge/structuredQuery.js';
import { CONTEXT_LAYER_BUDGETS, ContextManifest, DOCUMENT_REVIEW_PAGE_BUDGET, contextTagger, currentContextManifest, withContextManifest, type ContextPart } from './contextManifest.js';
import { ToolResultBudget } from './toolResultBudget.js';

const DISCOVERY_TOOLS = new Set(['search_diagrams', 'search_knowledge_base', 'search_library', 'search_past_chats', 'search_knowledge_graph']);
const RETRIEVAL_TOOLS = new Set([...DISCOVERY_TOOLS, 'read_diagram', 'read_diagram_versions', 'read_past_chat',
  'read_output', 'traverse_relationships', 'read_record_relationships', 'read_knowledge_record', 'read_note_tags', ...STRUCTURED_TOOL_NAMES]);
const RESEARCH_RETRIEVAL_TOOLS = new Set([...RETRIEVAL_TOOLS, 'search_ica', 'get_project_details',
  'read_project_progress_reviews', 'list_tasks', 'read_task_activity', 'get_content_pipeline', 'list_memories',
  'read_agents', 'read_skills', 'read_integrations', 'read_activity', 'get_discover_sources',
  'get_discover_watchlist_records', 'read_discover_picks', 'read_design_package', 'read_design_blueprint',
  'read_design_readiness', 'read_design_workflow', 'read_design_acceptance', 'read_imagine_harness',
  'read_imagine_blueprint_mapping', 'read_open_register', 'read_people', 'read_open_company']);

function isRetrievalTool(name: string, researchMode = false): boolean {
  return (researchMode ? RESEARCH_RETRIEVAL_TOOLS : RETRIEVAL_TOOLS).has(name);
}
/**
 * Readers that return the same content when called again with the same arguments, so an earlier result can be
 * replaced by a placeholder once a turn's results are over budget (toolResultBudget.ts). Whole-document reads and
 * the structured readers below are kept by call instead: reading them again costs another reading-model pass.
 */
const RESTORABLE_TOOLS = new Set([...RESEARCH_RETRIEVAL_TOOLS, 'read_podcast_script', 'read_podcast_transcript',
  'read_script_visuals', 'read_note_layout', 'fetch_web_page', 'tavily_search']);
const RESTORABLE_SEARCHES = new Set([...DISCOVERY_TOOLS, 'search_ica', 'tavily_search']);
/** The share of the page budget tool results keep however large the page layer the turn started with. */
const MIN_TOOL_RESULT_PAGE_SHARE = 0.5;
const STRUCTURED_READING_TOOLS = new Set(['knowledge_list_tasks', 'knowledge_list_changes']);
import { STRUCTURED_TOOL_NAMES } from './knowledge/structuredTools.js';
import { buildOutputsBlock } from './chatOutputs.js';
import { listDecisionsState } from './chatDecisions.js';
import { buildScreensBlock } from './chatScreens.js';
import type { LlmMessage, LlmToolChoice } from './foundryClient.js';
import type { NoteEditTurnState, ToolImages } from './chatTools.js';
import { buildAiContext, assembleMessages, assembleSmallTalkMessages, loadChatGuidance, chatGuidanceText, chatGuidanceSections, filledChatGuidance, FULL_DOCUMENT_CHAR_THRESHOLD, type ChatGuidance, type PageSendOptions } from './contextBuilder.js';
import { HISTORY_BUDGET } from './historyBudget.js';
import { renderBlocksAsText } from '../services/noteTextService.js';
import type { Block } from '../utils/noteContent.js';
import type { ChatPromptId } from './promptGuidance/chat.js';
import { getToolDefinitions } from './chatToolDefinitions.js';
import { executeToolCall, loadNoteBlocks } from './chatTools.js';
import { CHAT_DRAFT_TOOL, ChatContentDrafts, chatDraftTool, draftDiscussion, draftSourceUrls, DraftSourceError, draftUserText, publicFormat, requestsPastChat, requestsPublicDraft, scriptPromotion } from './chatContentDraft.js';
import { chatFailureMessage, ChatToolFailures, draftClarification, draftFailureMessage, failedToolResult, pendingConfirmation, toolException, unconfirmedWrite } from './chatFailures.js';
import { editorialAgent } from '../agents/agentIdentity.js';
import { scrubExcludedHistory } from '../services/knowledge/historyScrub.js';
import { pageHasExcludedSource } from '../services/knowledge/pageExclusions.js';
import { AI_MAX_TOOL_ITERATIONS, AI_WRAP_UP_ROUND_MIN_MS, SHOW_NOTES_MAX_TOOL_ITERATIONS, AI_CHAT_MAX_TOKENS, AI_REASONING_MODEL_MAX_TOKENS, AI_CONVERSATION_TURN_BUDGET_MS, AI_MIN_TOOL_ROUND_BUDGET_MS, HTTP_STATUS } from '../config/constants.js';
import { env } from '../config/env.js';
import type { ConversationMessage } from '../types/aiContext.js';
import type { AiModel, BackgroundWorkContext, ChatPageContext } from '../types/aiContext.js';
import { ConflictError, KnowledgeHubError, ValidationError } from '../types/errors.js';
import { getNoteLinkedBriefHistory, getSessionProjectId } from './chatSessionStore.js';
import { ToolCatalog, ToolUsageGuidance, LOAD_TOOLS, loadEntryReadersWithin, routedTool } from './toolCatalog.js';
import { guidanceSelectionCounts, selectChatGuidance } from './guidanceConditions.js';
import { getSessionSkill } from './chatSessionStore.js';
import { listSkills } from './skills.js';
import { skillInstructions } from './skillConfig.js';
import { createRetrievalAudit, declaredRetrievalScope, RETRIEVAL_DICTIONARY, type RetrievalScope } from './knowledge/retrievalScope.js';
import { continuationInstruction, openFoundInstruction, unreadFoundCandidates, updatePendingRead, type PendingRead } from './knowledge/openFound.js';
import { DEFAULT_PAGE_CHARS, MAX_PAGE_CHARS } from '../services/knowledge/projections.js';
import { modelReadingSteps, readWholeDocument } from './knowledge/documentReading.js';
import { readDirectDocument } from './knowledge/directDocumentReading.js';
import { IMAGE_TOKENS, READING_BATCH_TOKENS, REVIEW_CONTEXT_RESERVE, remainingReviewTokens, textTokens } from './knowledge/reviewContext.js';
import type { KnowledgeAccess } from '../types/knowledge.js';
import { getCanvas } from '../services/canvasService.js';
import { buildPeopleContext } from '../services/peopleContext.js';
import { buildCanvasContext } from '../services/canvasContent.js';
import { findDiagramContext, DIAGRAM_READING_GUIDANCE } from '../services/diagramContext.js';
import type { MapChangeProposal } from './mapEdits.js';
import { LOCAL_FILE_TOOLS, localFilesPrompt, type LocalFileWriteProposal, type LocalFolder } from './localFiles.js';
import type { DemoBookends } from '../utils/demoBookends.js';
import type { ChatImage } from '../utils/chatImages.js';
import { visualGuidance, visualRequest } from './visualRequests.js';
import { ukClock } from '../sync/ukClock.js';
import { deferredTurnTraceRecorder, recordTurnTrace, setTraceProject, withTurnTrace, withTurnSpan } from './turnTrace.js';
import { guardArgumentLinks, guardLinks, linkBlockedMessage, linkFixNote, linkRepairInstruction, toolEvidence, type LinkFix } from './linkFinder.js';
import { activeTopicHistory, excludeUnrelatedPage, excludeUnrelatedWorkstream, startDecisionRouting, type RoutingPrediction } from './decisionRouting.js';
import { isDiscoverSourceRequest } from './discoveryContext.js';
import { readStructuredResult } from './knowledge/structuredReading.js';
import { type QualityVerdict, qualityFindingsText, reviewContentQuality, hasWrittenContent, scriptReviewFacts } from './contentQuality.js';
import { scriptSectionsProblem } from './chatDraftTools.js';
import { type ScriptDuration, describeDuration, parseScriptDuration, requestedScriptDuration, scriptTooShort } from './scriptLength.js';
import { acceptsChatOffer, additionalDraftWork, asksAboutFailedNoteEdit, asksForClarification, chatDraftNoteAction, commissionsSpokenScript, continuesChatDraft, dialogueRequestText, draftRequestedInChat, episodeStageSaved, exactWordRequest, excludesNewResearch, excludesTaskCreation, executionFollowThroughRepair, isConversationalTurn, meetsExactWordCount, requestsOpenNoteEdit, requestsScript, requestsTaskCreation, retryNoteRequest, requestsWrittenContent, unconfirmedNoteEditClaim, wordCount, workingDraftNoteId } from './dialoguePolicy.js';
import { hasRunningBackgroundJobs, hasBackgroundNoteEdit, type RunningTask } from './turnJobs.js';
import { buildWorkingState, loadReadRecordFact, type WorkingFacts } from './workingState.js';
import { effectiveOperationalGuidance, promptGuidance } from './operationalGuidance.js';
import { scriptKind, scriptKindShows, type ScriptSectionBlock } from '../utils/scriptSections.js';
import { coHostList, ownerHostName } from '../podcasts/podcastHosts.js';
import { getEpisode as getPodcastEpisode } from '../podcasts/podcastEpisodeStore.js';
import { latestArtifactIdentity } from '../designs/designArtifacts.js';

const RAG_USED_LIMIT = 10;
const TOOL_ERROR_LOG_CHARS = 400;
const NOTE_EDIT_MAX_FAILURES = 3;
const NOTE_EDIT_QUALITY_REVIEW_MAX_ATTEMPTS = 3;
const NOTE_EDIT_BLOCKER_CHARS = 500;
const MAX_ROUND_SCREENSHOTS = 6;
const NOTE_SUMMARY_MAX_TOKENS = 400;
const ROLLUP_MAX_TOKENS = 6_000;
const SESSION_SUMMARY_MAX_TOKENS = 1_000;
const EXPORT_MAX_TOKENS = 1_500;
const EXPORT_SEPARATOR = '---';
const TITLE_SOURCE_CHARS = 1_500;
const TITLE_MAX_TOKENS = 24;
const RESEARCH_READING_BATCH_TOKENS = 4_000;
const REVIEW_SUPPORTING_CHARS = 24_000;
const STRUCTURED_CHARS_PER_TOKEN = 2;
const RESEARCH_HISTORY_MESSAGES = 12;
const REVIEW_REPAIR_ROUNDS = 2;
const REVIEW_REPAIR_MIN_MS = AI_MIN_TOOL_ROUND_BUDGET_MS * REVIEW_REPAIR_ROUNDS;
const READ_ENVELOPE_CHARS = 4_000;
const JSON_CHAR_EXPANSION = 6;
const MIN_READ_PAGE_CHARS = 256;
const NOT_FOLLOWED_LIVE = (): void => { /* not followed live */ };

const READ_ONLY_REFUSAL = 'This request is read-only: it permits reading context and saving Outputs where allowed. The source note and other records cannot be changed.';

function parseToolArgs(argsJson: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(argsJson || '{}');
    return typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}


/** Live hooks for a background chat turn. */
export interface TurnHooks {
  /** Frontend build reported by the active browser, for diagnostics. */
  loadedWebBuild?: string;
  /** Already resolved by the chat route before historical references are loaded. */
  routing?: RoutingPrediction;
  referencedSourceIds?: readonly string[];
  referenceExclusionIds?: readonly string[];
  hasExplicitReferenceContext?: boolean;
  /** Skip external MCP discovery for isolated turns with a local tool allowlist. */
  externalTools?: boolean;
  onDelta?: (text: string) => void;
  /** The text streamed so far was a preamble to tool calls — clear it. */
  onReset?: () => void;
  onActivity?: (line: string) => void;
  /** Background workers can enforce approved external-query boundaries. */
  validateToolCall?: (name: string, args: Record<string, unknown>) => void;
  /** Evidence actually supplied to the model, after exclusions and context admission. */
  onToolResult?: (name: string, result: unknown, toolArgs?: Record<string, unknown>) => void;
  /** A bounded worker can require evidence before accepting the model's final answer. */
  beforeReply?: () => string | undefined;
  /** Background turns use an inactivity deadline while a checkpointed source read is making progress. */
  onReadingProgress?: (() => void) | undefined;
  signal?: AbortSignal;
  budgetMs?: number;
  /** A specific deployment for the reasoning slot ("Ask another model"; streaming turns only). */
  modelRoute?: ModelRoute;
  /** Only tools that read — for re-answering, so nothing is created twice. */
  readOnlyTools?: boolean;
  /** Background document workers may save Outputs but must not invoke unrelated mutations. */
  allowedWriteTools?: readonly string[];
  /** Phase-specific workers can separate research capabilities from delivery. */
  allowedTools?: readonly string[];
  /** Bounded workers can expose approved research schemas without a separate loading round. */
  initialTools?: readonly string[];
  maxToolRounds?: number;
  /** Staged research retains bounded derived memory instead of accumulating full internal originals. */
  checkpointSources?: boolean;
  /** Research-worker turns receive the larger retrieval budget and broad read-only research tools. */
  researchMode?: boolean;
  /** The read-only report worker owns its own evidence and readiness review before persistence. */
  researchReport?: boolean;
  /** Filled in with what the reply drew on (the "Used:" line). */
  contextUsed?: ContextUsed;
  /** Route persists this after the accepted reply has an assistant-message id. */
  onAudit?: (row: TurnAuditRow) => void;
  /** Spreadsheets loaded into the model's code tool (needs the Responses API route). */
  codeFiles?: { ids: string[]; names: string[] };
  /** Screenshots from this chat to show the model with this message (it sees the pictures, not just their reads). */
  screenImages?: Array<{ label: string; url: string }>;
  /** This view shows no Outputs panel: deliverables go in the reply, not save_output. */
  noOutputsPanel?: boolean;
  /** The reply will be read aloud (voice conversation or read-aloud is on). */
  spokenReply?: boolean;
  /** Saved documents resolved from explicit @mentions, independently of automatic retrieval. */
  referenceBlock?: string;
  /** How referenceBlock divides into context layers, for the turn's context manifest. */
  referenceParts?: readonly ContextPart[];
  /** Client-reported and in-process facts for the turn's working state (Background work toolbar, running tasks). */
  workingFacts?: { backgroundWork?: BackgroundWorkContext; runningTasks?: readonly RunningTask[] };
  /** Moves this turn to the background (it looks like a long job); the chat carries on. */
  promoteToBackground?: () => void;
  /** Registers where to record the turn moving to the background (timer fallback or predicted long task). */
  traceBackground?: (record: (event: { reason: 'timer' | 'predicted'; afterMs: number }) => void) => void;
  /** The note this turn's edits are for, so other turns wait before editing it. */
  onTargetNote?: (noteId: string) => void;
  onEditorialRewrite?: (noteId: string) => void;
  /** The background job running this turn. */
  turnId?: string;
}

/** The spoken-reply shape comes from editable guidance; the evidence boundary stays in code. */
function spokenReplyNote(guidance: ChatGuidance): string {
  return '## This reply will be spoken aloud (this governs its shape)\n' + [
    guidance['chat-spoken-reply']?.trim() ?? '',
    'Evidence rules are unchanged: never present something unverified as fact, and content ' +
      'the user needs to read (a requested draft, spec or list) can still be written normally.',
  ].filter(Boolean).join(' ');
}

const NO_OUTPUTS_PANEL_NOTE = [
  '## Where the user is reading this chat',
  'The user is in a compact Athena panel (Think, the floating chat, or their phone) that has NO Outputs panel, Decisions ' +
    'panel or Screens panel visible. For a deliverable the user has requested, ignore any instruction to save with save_output: put the ' +
    'deliverable (spec, stories, prompt, draft) in your reply itself, with prompts and code in a fenced code block ' +
    'so the user can copy them. Do not say you saved anything to Outputs. If an earlier deliverable is listed under ' +
    'Outputs below, the user cannot see it here — give them its content in the reply when the user needs it.',
  'Exception: when an editable Think note is open and the user asks to amend that note or save a revised/merged version of it, ' +
    'use propose_note_edit on that note, even if the user\'s wording mentions save_output. Do not leave requested note updates ' +
    'only in chat or claim editing is unavailable because Outputs is hidden. Preserve the existing editor and formatting.',
].join('\n');

/** Output budget for a turn that edits the open note: a long redraft must not be cut off. */
const NOTE_EDIT_MAX_TOKENS = 14_000;
const SCRIPT_REWRITE_MAX_ROUNDS = 18;

/** Tools that change something; left out when a turn must only read. */
const WRITE_TOOLS = new Set([...WORK_WRITE_TOOLS, ...BUILD_WRITE_TOOLS, ...USE_CASE_WRITE_TOOLS, ...DESIGN_READINESS_WRITE_TOOLS, 'apply_diagram_candidate', 'generate_project_progress_review', 'update_podcast_script', 'replace_podcast_youtube_link', 'save_design_documents', 'set_content_plan', 'create_task', 'update_task', 'create_note_draft', 'create_spark', 'propose_note_edit', 'propose_map_changes', 'propose_local_file_write', 'remember', 'update_memory', 'create_feature_guidance', 'forget_memory', 'save_output', 'manage_scheduled_jobs', 'manage_publishing_feeds', 'manage_goals', 'manage_proactive', 'manage_decide_queue', 'refresh_discover_picks', 'hand_off_to_specialist', 'import_meeting_list', 'create_design', 'create_image', ...ASSET_WRITE_TOOLS]);
WRITE_TOOLS.add('design_script_visuals');
WRITE_TOOLS.add('apply_script_visuals');
WRITE_TOOLS.add('set_script_demo');
WRITE_TOOLS.add('set_script_directions');
WRITE_TOOLS.add('update_freeform_look');
WRITE_TOOLS.add('publish_blog_note');
WRITE_TOOLS.add('update_podcast_recording_teaser');
WRITE_TOOLS.add('update_podcast_campaign_image');
WRITE_TOOLS.add('propose_watchlist_update');
WRITE_TOOLS.add('propose_shared_watchlist_draft_update');
for (const name of CHIEF_OF_STAFF_WRITE_TOOLS) WRITE_TOOLS.add(name);

/** Writes whose saved text can carry web links to people: every link in them is checked before saving. */
const LINK_UNCHECKED_WRITES = new Set(['propose_local_file_write', 'forget_memory', 'apply_diagram_candidate', 'manage_scheduled_jobs', 'manage_publishing_feeds', 'manage_goals', 'manage_proactive', 'manage_decide_queue', 'refresh_discover_picks', 'import_meeting_list', 'hand_off_to_specialist']);
const QUALITY_REVIEWED_SAVES = new Set(['create_note_draft', 'update_note', 'save_output']);
/** Arguments that choose where a reviewed save lands; a corrected retry inherits any it leaves out. */
const SAVE_DESTINATION_FIELDS = ['noteId', 'output_id', 'contentType', 'dailyReflectionDate', 'meetingEventId', 'projectId'] as const;
const BACKGROUND_WORK_TOOLS = new Set(['hand_off_to_specialist', 'design_script_visuals', 'create_weekly_microsoft_digest']);
const LINK_CHECKED_TOOLS = new Set([...WRITE_TOOLS].filter(name => !LINK_UNCHECKED_WRITES.has(name)));

function userLinkText(userMessage: string, history: ConversationMessage[]): string[] {
  return [userMessage, ...history.filter(m => m.role === 'user').map(m => m.content)];
}

/**
 * Last line of defence: whatever route produced the reply, no link reaches the
 * user unchecked. Links already verified in the turn are remembered, so this is cheap.
 */
async function finalLinkCheck(reply: string, userMessage: string, history: ConversationMessage[], hooks: TurnHooks | undefined): Promise<string> {
  const guard = await guardLinks(reply, { userText: userLinkText(userMessage, history), signal: hooks?.signal });
  if (guard.fixed.length === 0 && guard.unresolved.length === 0) return reply;
  await recordTurnTrace('links.final_check', { checked: guard.checked, fixed: guard.fixed, unresolved: guard.unresolved });
  hooks?.onReset?.();
  if (hooks?.contextUsed && (guard.unresolved.length || draftRequestedInChat(userMessage))) hooks.contextUsed.turnIncomplete = true;
  if (guard.unresolved.length > 0) return linkBlockedMessage(guard.unresolved);
  if (draftRequestedInChat(userMessage)) return 'A link needs correcting before the reviewed copy can be returned unchanged.';
  return `${guard.text}\n\n${linkFixNote(guard.fixed)}`;
}

function isStopped(hooks: TurnHooks): boolean {
  return hooks.signal?.aborted === true;
}

/**
 * Handles a single conversation turn.
 * Builds three-layer context, assembles message history, calls Azure AI Foundry.
 * Supports function calling — the model may request search_knowledge_base,
 * create_task, update_task, create_note_draft, or tool calls live from the
 * Microsoft Learn MCP server (microsoft_docs_search/microsoft_docs_fetch/etc.)
 * and Tavily MCP server (tavily-search/tavily-extract, real internet search —
 * distinct from fetch_web_page, which can only read an already-known URL),
 * which are executed here and fed back in a loop (capped at
 * AI_MAX_TOOL_ITERATIONS) until the model produces a final text reply.
 */
export async function handleConversationTurn(...args: Parameters<typeof conversationTurn>): Promise<string> {
  const [db, history, userMessage, model, persona, sessionId, pageContext, , toolContext, hooks] = args;
  const excluded = new Set(sessionId ? (await getExcludedSources(db, sessionId)).map(source => source.id) : []);
  if (hooks?.referenceExclusionIds && [...excluded].some(id => !hooks.referenceExclusionIds!.includes(id))) {
    throw new ConflictError('Source exclusions changed while context was loading. Retry the request under the current restrictions.', 'CHAT_EXCLUSIONS_CHANGED');
  }
  const safeHistory = scrubExcludedHistory(history, excluded);
  const excludedPage = await pageHasExcludedSource(db, pageContext, toolContext?.noteId, excluded);
  return withTurnTrace(db, sessionId, { message: userMessage, model, persona, pageContext: excludedPage ? undefined : pageContext,
    target: excludedPage ? undefined : { noteId: toolContext?.noteId, designOwner: toolContext?.designOwner, podcastOwner: toolContext?.podcastOwner },
    readOnly: hooks?.readOnlyTools === true }, hooks?.signal,
    async () => {
      // What each model call is sent, by context layer; saved with the trace even when the turn fails.
      const manifest = new ContextManifest();
      manifest.setEnforced(env.ATHENA_CONTEXT_SELECTION);
      try {
        const reply = await withContextManifest(manifest, () => conversationTurn(...args));
        const currentExcluded = new Set(sessionId ? (await getExcludedSources(db, sessionId)).map(source => source.id) : []);
        return await finalLinkCheck(reply, userMessage, scrubExcludedHistory(safeHistory, currentExcluded), hooks);
      } finally {
        await manifest.settled();
        if (manifest.modelCalls > 0) await recordTurnTrace('context.manifest', manifest.summary());
      }
    });
}

function isLightSmallTalk(userMessage: string, hooks: TurnHooks): boolean {
  return isConversationalTurn(userMessage)
    && hooks.beforeReply === undefined && hooks.allowedTools === undefined && hooks.allowedWriteTools === undefined
    && !hooks.screenImages?.length && !hooks.codeFiles?.ids.length;
}

/** Social turns get persona, standing instructions and recent history only: no tools, retrieval or page context. */
async function smallTalkTurn(
  db: Pool, history: ConversationMessage[], userMessage: string, model: AiModel,
  persona: string | undefined, sessionId: string | undefined, hooks: TurnHooks,
): Promise<string> {
  await recordTurnTrace('route.small_talk', { tools: 0, retrieval: false });
  const activeProjectId = sessionId !== undefined ? await getSessionProjectId(db, sessionId).catch(() => null) : null;
  const excluded = new Set(sessionId !== undefined
    ? (await getExcludedSources(db, sessionId)).map((s) => s.id)
    : []);
  const safeHistory = scrubExcludedHistory(history, excluded);
  const [standingBlock, rawGuidance] = await Promise.all([
    buildStandingInstructionsBlock(db, { persona, projectId: activeProjectId, includeExamples: false,
      selection: env.ATHENA_CONTEXT_SELECTION ? { budget: standingBudget(0), query: userMessage } : undefined }),
    loadChatGuidance(db),
  ]);
  // Small talk has no page, tools or retrieval, so only unconditioned and persona-conditioned guidance applies.
  const chatGuidance = selectChatGuidance(rawGuidance, env.ATHENA_CONTEXT_SELECTION ? { persona, families: new Set() } : undefined);
  const skills = await resolveSkillContext(db, persona, sessionId, false);
  hooks.signal?.throwIfAborted();
  const excludedHistoryNotice = excluded.size > 0
    ? 'Earlier assistant replies and the ordinary rolling summary were withheld because sources are excluded. Older user turns containing embedded documents may also be withheld when the message cannot be separated safely; do not assume you have seen them.' : '';
  const manifest = currentContextManifest();
  const tag = contextTagger(manifest);
  const separateWorking = env.ATHENA_CONTEXT_SELECTION;
  const workingState = buildWorkingState({ date: ukClock().day, loadedWebBuild: hooks.loadedWebBuild }, chatGuidance, manifest,
    separateWorking ? 'working' : 'system');
  const messages: LlmMessage[] = assembleSmallTalkMessages(safeHistory, userMessage, persona, [tag('memory', 'standing-instructions', standingBlock), tag('situational', 'persona-skills', skills), tag('history', 'withheld-history', excludedHistoryNotice), tag('situational', 'spoken-reply', hooks.spokenReply === true ? spokenReplyNote(chatGuidance) : '')].filter(Boolean).join('\n\n'), workingState, chatGuidance, manifest, separateWorking,
    { budget: env.ATHENA_CONTEXT_SELECTION ? HISTORY_BUDGET : undefined, chatId: sessionId })
    .map((m) => ({ role: m.role, content: m.content }) as LlmMessage);
  const client = getFoundryClient('chat').scoped({ persona, sessionId });
  const maxTokens = model === 'reasoning' ? AI_REASONING_MODEL_MAX_TOKENS : AI_CHAT_MAX_TOKENS;
  const timeoutMs = Math.max(hooks.budgetMs ?? AI_CONVERSATION_TURN_BUDGET_MS, AI_MIN_TOOL_ROUND_BUDGET_MS);
  const failures = new ChatToolFailures();
  manifest?.snapshotRound(messages, []);
  const response = hooks.onDelta !== undefined || hooks.modelRoute !== undefined
    ? await client.chatWithToolsStream(model, messages, [], maxTokens, 'auto', timeoutMs, hooks.onDelta ? failures.liveDeltas(hooks.onDelta) : NOT_FOLLOWED_LIVE, hooks.signal, hooks.modelRoute)
    : await client.chatWithTools(model, messages, [], maxTokens, 'auto', timeoutMs, hooks.signal);
  manifest?.recordUsage(response.usage);
  if (response.finishReason !== 'stop' || !response.content?.trim() || failures.exposesDiagnostic(response.content)) {
    hooks.onReset?.();
    if (hooks.contextUsed) hooks.contextUsed.turnIncomplete = true;
    return 'I didn’t receive a complete answer. Please try that message again.';
  }
  return response.content;
}

export async function resolveSkillContext(db: Pool, persona: string | undefined, sessionId: string | undefined, allowAutomatic: boolean): Promise<string> {
  const [skills, selectedId] = await Promise.all([listSkills(db), sessionId ? getSessionSkill(db, sessionId) : Promise.resolve(null)]);
  const selected = selectedId ? skills.find(skill => skill.id === selectedId) : undefined;
  if (selectedId && (!selected || selected.status !== 'active')) {
    throw new Error('The selected skill is unavailable or paused. Choose another skill before continuing.');
  }
  const personaSkills = !selectedId ? skills.filter(skill => skill.status === 'active' && skill.config.personaDefault && skill.config.persona === persona) : [];
  if (personaSkills.length > 1) throw new Error('More than one active default skill is configured for this persona. Update the Skills configuration before continuing.');
  const personaSkill = personaSkills[0];
  if (selected) return `## Active skill: ${selected.config.name}\n${skillInstructions(selected.config)}`;
  const sections = personaSkill ? [`## Active skill: ${personaSkill.config.name}\n${skillInstructions(personaSkill.config)}`] : [];
  const available = allowAutomatic ? skills.filter(skill => skill.status === 'active' && skill.config.automatic && skill.id !== personaSkill?.id) : [];
  if (available.length) sections.push(['## Available skills', 'When a skill is relevant to the request, use read_skills with its id to load its complete instructions before applying it. Do not invent skill content or activate a skill for an unrelated request.',
    ...available.map(skill => `- ${skill.id}: ${skill.config.description}`)].join('\n'));
  return sections.join('\n\n');
}

/** The script writing rules from feature guidance, plus the presentation playbook when the script has slides. */
async function scriptWritingRules(db: Pool, blocks?: ReadonlyArray<Record<string, unknown>>): Promise<string> {
  const presentation = blocks !== undefined && scriptKindShows(scriptKind(blocks as unknown as ScriptSectionBlock[])).presentation;
  const parts = await Promise.all((['script-advice', 'script-writing', ...(presentation ? ['presentation-script-playbook' as const] : [])] as const)
    .map(id => effectiveOperationalGuidance(db, id)));
  return parts.map(part => part.trim()).filter(Boolean).join('\n\n');
}

/** Whether a saved Think note is a Script. An unreadable note is treated as not one. */
async function isScriptNote(db: Pool, noteId: string): Promise<boolean> {
  try {
    const { rows } = await db.query<{ content: unknown }>('SELECT content FROM notes WHERE id::text = $1', [noteId]);
    const content = typeof rows[0]?.content === 'string' ? JSON.parse(rows[0].content) as unknown : rows[0]?.content;
    return (content as { contentType?: unknown } | null | undefined)?.contentType === 'script';
  } catch {
    return false;
  }
}

async function conversationTurn(
  db: Pool,
  history: ConversationMessage[],
  userMessage: string,
  model: AiModel = 'standard',
  persona?: string,
  sessionId?: string,
  pageContext?: ChatPageContext,
  /** Called with each tool name the model invokes — lets the caller report the reply's sources. */
  onToolCall?: (toolName: string) => void,
  /** Per-turn tool context: the open Think note, and a collector for proposed edits to it. */
  toolContext: {
    userId?: string | undefined;
    browserOrigin?: string | undefined;
    noteId?: string | undefined; designOwner?: string | undefined; designState?: DesignTurnState;
    podcastOwner?: string | undefined; podcastState?: PodcastTurnState;
    noteEdits?: NoteEditProposal[];
    allowStructuralNoteEdits?: boolean; allowFullNoteRewrite?: boolean; allowDeleteScriptSection?: boolean;
    /** The user's own words that permit replacing the whole open note, when a short follow-up stands on them. */
    rewriteAuthority?: string | undefined;
    replacementSource?: ((markdown: string) => ReplacementSource | undefined) | undefined;
    editorialRevision?: number;
    mapChanges?: MapChangeProposal[];
    scriptDuration?: ScriptDuration | null | undefined; scriptRewrite?: boolean | undefined;
    workState?: WorkTurnState | undefined;
    buildSpecId?: string | undefined; buildState?: BuildTurnState;
    useCaseId?: string | undefined; useCaseState?: UseCaseTurnState;
    taskStatusChanges?: TaskStatusProposal[];
    localFolders?: LocalFolder[]; localFileWrites?: LocalFileWriteProposal[];
    demoBookends?: DemoBookends[];
    chatImages?: ChatImage[];
    memoryTurn?: string;
    /** Waits for background tasks still changing the open note before new edits are proposed. */
    beforeNoteEdit?: () => Promise<boolean>;
  } = {},
  /** Live turn hooks (background turns): streamed text, activity lines, Stop, a longer time budget. */
  hooks: TurnHooks = {},
): Promise<string> {
  const recordDeferred = deferredTurnTraceRecorder();
  if (recordDeferred) hooks.traceBackground?.(event => { void recordDeferred('turn.background', event); });
  hooks.signal?.throwIfAborted();
  const editorialPersona = persona === 'blog_post' || persona === 'podcast_show_notes';
  if (isLightSmallTalk(userMessage, hooks) && !requestsPublicDraft(userMessage, history, editorialPersona)) return smallTalkTurn(db, history, userMessage, model, persona, sessionId, hooks);
  const routingExcluded = new Set(sessionId !== undefined
    ? (await getExcludedSources(db, sessionId)).map(source => source.id) : []);
  if (hooks.referenceExclusionIds && [...routingExcluded].some(id => !hooks.referenceExclusionIds!.includes(id))) {
    throw new ConflictError('Source exclusions changed while context was loading. Retry the request under the current restrictions.', 'CHAT_EXCLUSIONS_CHANGED');
  }
  history = scrubExcludedHistory(history, routingExcluded);
  let explicitlyExcludedPage = await pageHasExcludedSource(db, pageContext, toolContext.noteId, routingExcluded);
  await recordTurnTrace('context.resolved', { pageContext: explicitlyExcludedPage ? undefined : pageContext,
    target: explicitlyExcludedPage ? undefined : { noteId: toolContext.noteId, designOwner: toolContext.designOwner, podcastOwner: toolContext.podcastOwner },
    model, persona, readOnly: hooks.readOnlyTools === true });
  const routing = hooks.routing ?? await startDecisionRouting({ db, userMessage, history,
    pageContext: explicitlyExcludedPage ? undefined : pageContext, persona, onLongTask: hooks.promoteToBackground });
  const topicShift = routing.topicShift;
  const pageWouldExclude = excludeUnrelatedPage(true, routing, pageContext, userMessage, persona,
    hooks.referencedSourceIds, toolContext.noteId);
  let pageExcluded = explicitlyExcludedPage || env.ATHENA_CONTEXT_SELECTION && pageWouldExclude;
  history = activeTopicHistory(history, topicShift);
  const previous = history.at(-1);
  const failedEditStatus = previous?.incompleteDraft === 'not-queued' && asksAboutFailedNoteEdit(userMessage)
    && (!sessionId || !hasRunningBackgroundJobs(sessionId, hooks.turnId));
  if (previous?.role === 'assistant' && previous.incompleteDraft && (asksForClarification(userMessage) || failedEditStatus)) {
    hooks.signal?.throwIfAborted();
    await recordTurnTrace('draft.clarification', { retried: false });
    return draftClarification(previous.incompleteDraft);
  }
  const workforceRequestId = randomUUID();
  hooks.signal?.throwIfAborted();
  hooks.onActivity?.('Loading context');
  // A mind map open beside the chat (noteId "map:<id>"): Athena gets its outline and can propose changes.
  const mapId = toolContext.noteId?.startsWith('map:') === true ? toolContext.noteId.slice('map:'.length) : undefined;
  // Diagram structure is read separately; brainstorm mutation tools remain unavailable to diagrams.
  const openCanvas = mapId !== undefined ? await getCanvas(mapId).catch((err: unknown) => {
    console.error('[canvas] could not load open canvas:', err);
    return null;
  }) : null;
  const openMap = openCanvas !== null && openCanvas.canvasType === 'brainstorm' ? openCanvas : null;
  const openDiagram = openCanvas !== null && openCanvas.canvasType === 'diagram' ? openCanvas : null;
  const mapOutlineResult = openMap !== null && !pageExcluded
    ? await buildCanvasContext(db, openMap, userMessage, pageContext?.selectedId, routingExcluded).catch((err: unknown) => {
      console.error('[canvas] context failed:', err);
      return null;
    })
    : null;
  // Conditioned guidance (guidanceConditions.ts) is selected once for the turn from its page, persona and routing.
  const guidanceFamilies = routing.families && new Set<string>(routing.families);
  const chatGuidance = selectChatGuidance(await loadChatGuidance(db), env.ATHENA_CONTEXT_SELECTION ? {
    page: pageExcluded ? undefined : pageContext?.type, persona,
    families: guidanceFamilies, tools: (name: string) => routedTool(name, guidanceFamilies),
  } : undefined);
  const context = await withTurnSpan('context.build', 'context', () => buildAiContext(db, userMessage, history, sessionId, persona, routing, chatGuidance));
  hooks.signal?.throwIfAborted();
  // "Don't use this" items stay out of auto-retrieval and search results for this chat.
  const exclusionsFailed = false;
  const excluded = new Set(sessionId !== undefined
    ? (await getExcludedSources(db, sessionId)).map((s) => s.id)
    : []);
  if ([...excluded].some(id => !routingExcluded.has(id))) {
    throw new ConflictError('Source exclusions changed while context was loading. Retry the request under the current restrictions.', 'CHAT_EXCLUSIONS_CHANGED');
  }
  explicitlyExcludedPage ||= await pageHasExcludedSource(db, pageContext, toolContext.noteId, excluded);
  pageExcluded ||= explicitlyExcludedPage;
  const used = hooks.contextUsed;
  if (excluded.size > 0) context.ragItems = context.ragItems.filter((item) => !excluded.has(item.id));
  let strictProjectId: string | null = null;
  const activeProjectId = sessionId !== undefined ? await getSessionProjectId(db, sessionId) : null;
  const workstreamWouldExclude = excludeUnrelatedWorkstream(true, routing,
    activeProjectId && context.activeProjectName ? { id: activeProjectId, name: context.activeProjectName } : undefined, userMessage);
  await recordTurnTrace('context.selection', { enabled: env.ATHENA_CONTEXT_SELECTION, pageUnrelated: routing.pageUnrelated,
    pageWouldExclude, pageExcluded, workstreamUnrelated: routing.workstreamUnrelated, workstreamWouldExclude,
    workstreamExcluded: env.ATHENA_CONTEXT_SELECTION && workstreamWouldExclude, guidanceSections: guidanceSelectionCounts(chatGuidance) });
  await setTraceProject(activeProjectId);
  let diagramBlock = '';
  if (openDiagram !== null && pageContext !== undefined && !exclusionsFailed && !pageExcluded) {
    try {
      const result = await findDiagramContext(db, {
        diagramId: openDiagram.id,
        excludedIds: excluded,
        ...(pageContext?.selectedId !== undefined ? { selectedId: pageContext.selectedId } : {}),
      });
      const diagram = result.results.find(item => !excluded.has(item.id));
      diagramBlock = diagram === undefined
        ? 'The open diagram is excluded or unavailable. Do not infer its contents from its title.'
        : `${DIAGRAM_READING_GUIDANCE}\nSaved diagram in view (primary evidence; not unsaved editor changes):\n${JSON.stringify(diagram)}`;
    } catch (err) {
      console.error('[diagram] context failed:', err);
      diagramBlock = 'The open diagram could not be loaded. Tell the user; use read_diagram to retry, and do not claim to have seen its contents.';
    }
  }
  // Learned standing instructions + liked examples for this persona/project. With selection on, global preferences,
  // facts and liked replies are chosen by relevance within the memory budget the profile and workstreams leave.
  const previousUserMessage = [...history].reverse().find(m => m.role === 'user')?.content ?? '';
  const memoryBudget = standingBudget(textTokens(context.staticContext) + textTokens(context.projectContext));
  let memoryCounts: { kept: number; withheld: number } | undefined;
  const standingBlock = await buildStandingInstructionsBlock(db, {
    persona, projectId: activeProjectId, includeExamples: true,
    excludeProjectMemories: env.ATHENA_CONTEXT_SELECTION && workstreamWouldExclude,
    selection: env.ATHENA_CONTEXT_SELECTION ? {
      budget: memoryBudget,
      query: [userMessage, previousUserMessage, pageExcluded ? '' : `${pageContext?.type ?? ''} ${pageContext?.title ?? ''}`,
        ...(guidanceFamilies ?? [])].join('\n'),
      onSelected: counts => { memoryCounts = counts; },
    } : undefined,
  });
  if (memoryCounts !== undefined) await recordTurnTrace('context.memory', { ...memoryCounts, budget: memoryBudget });
  hooks.signal?.throwIfAborted();
  const mapBlock = pageExcluded ? '' : mapId !== undefined && openCanvas === null && pageContext?.type === 'canvas'
    ? `The open canvas (ID ${mapId}) could not be loaded. Tell the user and do not infer contents from its title. For a diagram, read_diagram can retry.`
    : openDiagram !== null && pageContext !== undefined ? [
    `## Diagram in view: "${openDiagram.title}"`,
    diagramBlock,
  ].join('\n') : mapOutlineResult === null ? '' : [
    '## Canvas in view (the user is working on this canvas: cards of related content joined by typed connections)',
    'Cards are shown with aliases in brackets (c1, c2 …), followed by the content behind each card. Treat this as the ' +
      'primary material for questions about the canvas, and cite cards by title. Use propose_map_changes to change it.',
    mapOutlineResult.text,
  ].join('\n');
  // The chat's Outputs and Decisions panels.
  const outputsBlock = sessionId !== undefined
    ? await buildOutputsBlock(db, sessionId).catch((err: unknown) => { console.error('[outputs] context failed:', err); return ''; })
    : '';
  const decisions = sessionId !== undefined
    ? await listDecisionsState(db, sessionId).catch((err: unknown) => { console.error('[decisions] context failed:', err); return undefined; })
    : undefined;
  const screensBlock = sessionId !== undefined
    ? await buildScreensBlock(db, sessionId).catch((err: unknown) => { console.error('[screens] context failed:', err); return ''; })
    : '';
  const priorDiagramSave = await previousDiagramReceipt(db, sessionId, openDiagram && !exclusionsFailed && excluded.size === 0 ? mapId : undefined)
    .catch((error: unknown) => { console.error('[diagram] Previous action evidence unavailable:', error); return null; });
  if (used !== undefined) {
    used.project = context.activeProjectName;
    used.instructions = (standingBlock.match(/^- /gm) ?? []).length;
    used.inView = pageExcluded ? null : pageContext?.title ?? null;
    used.auto = context.ragItems.slice(0, RAG_USED_LIMIT).map((item) => ({ id: item.id, kind: item.source === 'note' ? 'note' : 'item', title: item.title, url: item.url ?? null }));
    used.outputs = (outputsBlock.match(/^### /gm) ?? []).length;
    used.decisions = (decisions?.decided.length ?? 0) + (decisions?.open.length ?? 0);
    used.screens = (screensBlock.match(/^### /gm) ?? []).length;
  }
  const sheetsBlock = spreadsheetsBlock(hooks.codeFiles?.names ?? []);
  const peopleBlock = excluded.size ? '' : await buildPeopleContext(db, [userMessage]);
  const openCompanyId = !pageExcluded && !excluded.size && pageContext?.type === 'company' ? pageContext.id : undefined;
  const readContext: ReadContext = {
    noteId: toolContext.noteId, podcastOwner: toolContext.podcastOwner, designOwner: toolContext.designOwner,
    buildSpecId: toolContext.buildSpecId, useCaseId: toolContext.useCaseId, openCompanyId,
    openWatchlistId: pageContext?.type === 'watchlist' ? pageContext.id : undefined,
  };
  const localFolders = toolContext.localFolders ?? [];
  let retrievalScope: RetrievalScope | undefined;
  let declaredScopeKey: string | undefined;
  let documentReview = false;
  const retrievalAudit = createRetrievalAudit();
  const reviewBlock =
    '## Source reading\nInterpret the requested review depth from the conversation, not the document type or isolated words. Ask only if a consequential choice is unresolved. For a full review, request the actual sources with read_knowledge_record(fullDocument:true, purpose:the requested review). The server supplies complete original text when the combined context fits; only oversized evidence needs checkpointed synthesis. Request independent source reads together when their identities are known. Compare the supplied originals directly and answer the review; do not make a separate summarisation pass per retrieval page or reread a source already fully supplied in this turn. For a quick reaction use supplied material without inventing missing facts. Search previews are not a full document read. For an earlier discussion, search_past_chats and read_past_chat supply the original exchanges; a related note is not a substitute.' +
      (toolContext.noteId === undefined ? '' : ` Open record identity: ${JSON.stringify(toolContext.noteId)}. An open record is not automatically the subject of the request.`);
  const design = toolContext.designOwner ? await getDesign(db, toolContext.designOwner) : undefined;
  const designBlock = design ? `## Working Design package (server-resolved)
The conversation belongs to Design ${JSON.stringify(design.title)} (parent ${design.parentNoteId}), not an independent note.
Current persisted Imagine scope: ${design.imagineScope}.
${design.imagineScope === 'workforce-definition' ? `${WORKFORCE_DEFINITION_BOUNDARY}
For this scoped Design, the main stages are Use Case → Workforce Spec → Architecture → Diagram → Blueprint → Create Imagine Workforce Blueprint. This boundary overrides the full-demo stage guidance below. Software-build handoff is not permitted. Use read_design_workflow to distinguish missing review, required sign-in, partially saved member definitions, and a verified Imagine workforce. Keep normal user sign-in and human approval separate. Never claim destination records exist without read-back, fabricate a workforce URL, or treat a request to create a blueprint as permission to deploy.` : ''}
Active original: ${toolContext.noteId ?? 'none'}. Authoritative section links: ${JSON.stringify(design.selections)}.
A Design is a COMPOUND content type: each section has its own selected original and revision. A handwritten Design's parent writing is normally its Use case; preserve the actual saved role and ID reported by read_design_package, including older explicit Spec mappings. Never require a separate use-case link or duplicate that writing. Spec and Architecture have their own originals; Diagram is a linked native canvas. Work out which section the request concerns (the active original above is the default), read that section with read_design_package, and write it with save_design_documents using that section's own id and revision. Diagram changes go through the diagram tools or specialist hand-off, never through the document tools. Never use another section's content or the parent body as a fallback for a missing section.
Use read_design_package to read the current originals and revisions before work. Use save_design_documents when asked to revise/create/save sections; it updates those originals or atomically creates and links a genuinely missing section.
For Blueprint questions, read the actual saved visual with read_design_blueprint and follow its nextOffset chunks; package metadata is not the visual's content. For requested visual changes, queue_design_blueprint_feedback adds to the existing review queue only. Never claim the Blueprint changed until the user applies that queue. For Imagine demos, the Blueprint follows one concrete scenario through workers, human handoffs and record/state changes; it is not runtime execution evidence.
Imagine demo main stages are Use case → Spec → Architecture → Diagram → Blueprint → Build, inside the existing Design shell. The IMAGINE Spec writer also generates recommended Architecture using actual configured imagine-base documents at one immutable revision; both save together with revision guards and history. Existing Spec/Architecture replacement requires confirmation. Workforce remains an existing supporting document/action, not an extra main stage, and generation/contract approval boundaries remain unchanged. Repository acceptance tools remain available but are not an extra main stage. read_design_workflow retrieves real linked Build/harness state; read_design_acceptance retrieves repository-reported G0–G7 results at an exact report commit, with the candidate identity and full criteria in bounded chunks. Never treat a saved report as independent authentication of human acceptance, current live runtime state, candidate freshness or authorization for any external operation. Do not equate merged code or Build completion with acceptance. Only change the report source or create an already-published-package Build draft when asked; publication still requires the existing user confirmation.
Do not use generic draft creation, demo-specification generation, Outputs, chat-only deliverables, or edit the parent to stand in for a section. "Save in the Spec tab" means save the Spec original in this Design. Do not ask again for permission already given.
Use case = actors, goals, journey and outcomes; Spec = detailed behaviours, constraints and acceptance; Architecture = technical structure; Diagram = the linked native canvas. HTML is the shared interactive visual within Spec, not an extra document for every tab.
Separate Imagine demo flag: ${design.imagineDemo}. When enabled, Workforce is an additional tab holding its own editable Agent Workforce Design note, not Architecture or executable agents. Use read_imagine_harness for actual gates and freshness. The Spec writer generates then checks readiness and stops. Only the user's explicit Approve this spec action in Design properties unlocks imagine-workforce-designer; never infer or grant this approval yourself. Source edits invalidate it. Workforce generation stops for review, without Imagine writes, build or deployment. Use save_design_documents for targeted workforce edits, then check_imagine_workforce for design-contract checks. These are never runtime or UI acceptance evidence.
Call successful tools before claiming a save. There is no Apply preview for direct Design saves. Never invent a panel, button or link. On error report what failed and preserve writing; do not make disconnected substitutes.
Existing interactive-visual feedback still requires its explicit Accept/Discard workflow. Do not claim to regenerate a visual or mutate a diagram through the document tools.
IMAGINE specification readiness lives in the existing Spec tab. read_design_readiness retrieves saved revision-bound findings, coverage and freshness; follow its pagination rather than claiming unread findings were reviewed. check_design_readiness runs only on explicit request, never on an unrelated question. prepare_design_readiness_repair creates a finding-specific preview, NOT a save; only the user’s Spec-tab Apply can accept it. Do not bypass that boundary through save_design_documents. Synthetic fixtures require explicit user authorisation for the repair. Applying writing makes the assessment stale; recheck before claiming a finding was resolved. Readiness is not implementation success, phase acceptance, live consent or a blocked handoff.
Writing the whole spec from the use case, or generating the Blueprint, is specialist work: use hand_off_to_specialist (spec-writer or blueprint-designer) instead of writing it yourself. It runs in the background and reports back in this chat; do not wait for it or claim it has finished. Targeted edits to a section stay with save_design_documents.` : '';
  // One episode read serves the linked-script check, the transcript stage and the claim check below.
  const podcastEpisode = toolContext.podcastOwner ? await getPodcastEpisode(db, toolContext.podcastOwner).catch(() => null) : null;
  const transcriptAvailable = !!podcastEpisode?.transcript;
  const linkedScript = !!podcastEpisode && toolContext.noteId !== undefined && toolContext.noteId !== toolContext.podcastOwner
    && podcastEpisode.scriptNoteId === toolContext.noteId;
  const linkedScriptGuidance = linkedScript ? await effectiveOperationalGuidance(db, 'podcast-linked-script-chat') : '';
  const podcastBlock = toolContext.podcastOwner ? [
    '## Working Podcast episode (server-resolved)',
    `Episode identity: ${toolContext.podcastOwner}. Active stage: ${pageContext?.podcastTab ?? 'unspecified'}. Transcript uploaded: ${transcriptAvailable ? 'yes' : 'no'}.`,
    filledChatGuidance(chatGuidance, 'chat-podcast-episode', { coHosts: coHostList(), owner: ownerHostName() }),
    linkedScriptGuidance,
  ].filter(line => line !== '').join('\n') : '';
  const insightsBlock = !pageExcluded && toolContext.noteId !== undefined && (pageContext?.type === 'note' || pageContext?.type === 'document')
    ? await noteInsightsContextBlock(db, toolContext.noteId).catch((err: unknown) => { console.error('[note-insights] context failed:', err); return ''; })
    : '';
  const attachmentsBlock = !pageExcluded && toolContext.noteId !== undefined && (pageContext?.type === 'note' || pageContext?.type === 'document')
    ? await noteDocumentsContextBlock(db, toolContext.noteId, new Set([...excluded].map((id) => id.toLowerCase())))
      .catch((err: unknown) => {
        console.error('[note-documents] context failed:', err);
        return `## Documents attached to the open note\nThe attachment list could not be loaded (${err instanceof Error ? err.message : String(err)}). Say so if the user asks about attached documents; do not guess what is attached.`;
      })
    : '';
  hooks.signal?.throwIfAborted();
  const skillContext = await resolveSkillContext(db, persona, sessionId, hooks.allowedTools === undefined || hooks.allowedTools.includes('read_skills'));
  const pageIdentity = explicitlyExcludedPage
    ? '## Open item\nThe open item is excluded from this conversation. Its contents were not supplied; do not infer them or use it as a writing destination.'
    : pageExcluded && pageContext
    ? `## Open item\n${JSON.stringify({ type: pageContext.type, title: pageContext.title, id: pageContext.id ?? toolContext.noteId ?? null,
      conversationId: pageContext.conversationId, designId: pageContext.designId, designTab: pageContext.designTab,
      podcastEpisodeId: pageContext.podcastEpisodeId, podcastTab: pageContext.podcastTab, workContentId: pageContext.workContentId,
      buildSpecId: pageContext.buildSpecId, useCaseId: pageContext.useCaseId, revision: pageContext.revision,
      selectedId: pageContext.selectedId, selectedIds: pageContext.selectedIds, saveState: pageContext.saveState })}.
Its content was not supplied for this unrelated turn. Do not treat it as the subject or default writing destination. Its existing tools remain available when needed; retrieve actual content before making content-specific claims.`
    : '';
  const excludedHistoryNotice = excluded.size > 0 || routingExcluded.size > 0
    ? 'Earlier assistant replies and the ordinary rolling summary were withheld because sources are excluded. Older user turns containing embedded documents may also be withheld when the message cannot be separated safely; do not assume you have seen them.' : '';
  // Per-turn sections go after the stable instructions and capability catalogue (appended below), so the long
  // stable prefix can be served from the prompt cache; the spoken-reply note goes last, where it carries most weight.
  // With context selection on, the working state is its own message directly before the user's instead.
  const separateWorking = env.ATHENA_CONTEXT_SELECTION;
  const workingFacts: WorkingFacts = {
    date: ukClock().day,
    loadedWebBuild: hooks.loadedWebBuild,
    decisions,
    ...hooks.workingFacts,
    priorDiagramSave: pageExcluded ? null : priorDiagramSave,
    readRecord: separateWorking && sessionId !== undefined ? await loadReadRecordFact(db, sessionId) : undefined,
  };
  const manifest = currentContextManifest();
  const tag = contextTagger(manifest);
  const workingState = buildWorkingState(workingFacts, chatGuidance, manifest, separateWorking ? 'working' : 'system');
  const referenceBlock = hooks.referenceBlock ?? '';
  if (hooks.referenceParts !== undefined && hooks.referenceParts.map(part => part.text).join('\n\n') === referenceBlock) {
    for (const part of hooks.referenceParts) tag(part.layer, part.source, part.text);
  } else tag('page', 'supplied-reference', referenceBlock);
  const volatileExtras = [referenceBlock, separateWorking ? '' : workingState, tag('situational', 'spoken-reply', hooks.spokenReply === true ? spokenReplyNote(chatGuidance) : '')].filter((b) => b !== '').join('\n\n---\n\n');
  const systemExtras = [tag('tools', 'retrieval-contract', RETRIEVAL_DICTIONARY), tag('history', 'topic-change', topicShift), tag('situational', 'source-reading', reviewBlock), tag('situational', 'design', pageExcluded ? '' : designBlock), tag('situational', 'podcast', pageExcluded ? '' : podcastBlock), tag('page', 'withheld-item', pageIdentity), tag('situational', 'no-outputs', hooks.noOutputsPanel === true && !design && !toolContext.podcastOwner ? NO_OUTPUTS_PANEL_NOTE : ''), tag('memory', 'standing-instructions', standingBlock), tag('situational', 'persona-skills', skillContext), tag('page', 'people', peopleBlock), tag('page', 'canvas', mapBlock), tag('page', 'note-insights', insightsBlock), tag('page', 'attachments', attachmentsBlock), tag('page', 'outputs', outputsBlock), tag('page', 'screens', screensBlock), tag('page', 'spreadsheets', sheetsBlock), tag('situational', 'local-folders', localFilesPrompt(localFolders)), tag('history', 'withheld-history', excludedHistoryNotice)].filter((b) => b !== '').join('\n\n---\n\n');
  const safeHistory = scrubExcludedHistory(history, excluded);
  let scriptBrief: ConversationMessage[] = [];
  let writingHistory = safeHistory;
  // Linked brief turns are sent whole whatever the history budget leaves out.
  let pinnedHistory: ReadonlySet<ConversationMessage> = new Set();
  const noteOpen = toolContext.noteId !== undefined && toolContext.noteId !== '' && !toolContext.noteId.startsWith('doc:') && mapId === undefined;
  const openNote = !pageExcluded && noteOpen ? await loadNoteBlocks(db, toolContext.noteId ?? '', excluded) : null;
  const editorialType = !design && !toolContext.podcastOwner && pageContext?.type === 'note'
    && !pageContext.selectedId && !pageContext.selectedIds && (!pageContext.id || pageContext.id === toolContext.noteId)
    ? openNote?.editorialType : undefined;
  // A page that sent only the open note's title gets its saved text, so a review or an addition starts from what it says.
  const openNoteText = openNote && pageContext?.type === 'note' && !pageContext.detail?.trim()
    && (!pageContext.id || pageContext.id === toolContext.noteId)
    ? await renderBlocksAsText(db, openNote.blocks as Block[], openNote.script).catch((error: unknown) => {
      console.error('[chat] Open note text unavailable:', error instanceof Error ? error.message : error);
      return '';
    }) : '';
  const pageForPrompt = openNoteText.trim() && pageContext
    ? { ...pageContext, detail: `Content type: ${openNote?.script ? 'script' : openNote?.editorialType ?? 'note'}\n\nContent:\n${openNoteText}` }
    : pageContext;
  // Text over the full-document threshold is excerpted for the prompt, so only a complete copy counts as reading the note.
  const openNoteSupplied = pageForPrompt !== pageContext && (pageForPrompt?.detail?.length ?? Infinity) <= FULL_DOCUMENT_CHAR_THRESHOLD;
  // What was on screen when the user asked, so reviewers count figures taken from it as supported.
  const documentInView = !pageExcluded && pageForPrompt?.detail?.trim()
    ? { ...(pageForPrompt.type && { type: pageForPrompt.type }), ...(pageForPrompt.title && { title: pageForPrompt.title }), content: pageForPrompt.detail }
    : undefined;
  if (used !== undefined && pageForPrompt !== pageContext && toolContext.noteId) {
    used.openNoteSupplied = { id: toolContext.noteId, chars: openNoteText.length, complete: openNoteSupplied };
  }
  const retry = editorialType && toolContext.noteId ? retryNoteRequest(safeHistory, userMessage, toolContext.noteId) : undefined;
  const editRequest = retry ?? userMessage;
  const promotion = openNote?.script && !design && !toolContext.podcastOwner && !hooks.readOnlyTools
    && !toolContext.buildSpecId && !toolContext.useCaseId
    ? scriptPromotion(editRequest) : undefined;
  if (promotion && (pageContext?.selectedId || pageContext?.selectedIds || pageContext?.id && pageContext.id !== toolContext.noteId)) {
    if (hooks.contextUsed) hooks.contextUsed.turnIncomplete = true;
    return 'I couldn’t match the selection to the open Script. Nothing was drafted or changed.';
  }
  // "ok, do it" after an offer to show the text in chat accepts that offer, not a note change.
  const chatOfferAccepted = acceptsChatOffer(safeHistory, userMessage);
  // "Give me the actual message now" after asking for it in chat still wants it in chat.
  const chatDraftContinued = !draftRequestedInChat(editRequest) && continuesChatDraft(safeHistory, editRequest);
  const inChat = promotion?.example === true || draftRequestedInChat(editRequest) || chatDraftContinued || chatOfferAccepted;
  if (toolContext.noteId) {
    const authority = pageExcluded || inChat ? undefined : fullRewriteAuthority(safeHistory, userMessage, toolContext.noteId, editorialType);
    // Decision-1.1 decides edit permission, but an explicit whole-text instruction, an accepted whole-note offer or a
    // complaint repeating an earlier request also counts: Decision sees clipped turns, not the supplied text or draft.
    // Text the user asked to see in chat never replaces the note, whatever Decision answered.
    toolContext.allowFullNoteRewrite = !inChat && ((routing.decided && routing.replacesWholeNote)
      || allowsFullNoteRewrite(editRequest, editorialType) || authority !== undefined);
    // The words that approved the replacement brief its review, so superseded requests are not held against it.
    toolContext.rewriteAuthority = toolContext.allowFullNoteRewrite ? authority : undefined;
    toolContext.replacementSource = markdown => replacementSourceOf(markdown, safeHistory, userMessage)?.source;
    if (editorialType && openNote) toolContext.editorialRevision = openNote.revision;
    if (openNote?.script && !promotion && !excluded.has(toolContext.noteId.toLowerCase())) {
      // Exclusion scrubbing has already stripped viewing markers. Match those turns in storage first.
      const matchInStore = (excluded.size > 0 || routingExcluded.size > 0) && safeHistory.length > 0;
      const brief = await getNoteLinkedBriefHistory(db, toolContext.noteId,
        matchInStore ? undefined : sessionId, matchInStore ? [] : safeHistory);
      scriptBrief = scrubExcludedHistory(brief, new Set([...routingExcluded, ...excluded]));
      const recent = new Set(safeHistory.filter(turn => turn.role === 'user').map(turn => turn.content));
      const briefTurns = scriptBrief.filter(turn => !recent.has(turn.content));
      manifest?.labelHistory(briefTurns, 'script-brief');
      writingHistory = [...briefTurns, ...safeHistory];
      pinnedHistory = new Set(briefTurns);
      toolContext.scriptDuration = requestedScriptDuration(scriptBrief, userMessage);
      toolContext.scriptRewrite = parseScriptDuration(userMessage) !== null || toolContext.allowFullNoteRewrite;
    }
    toolContext.allowStructuralNoteEdits = toolContext.allowFullNoteRewrite
      || (routing.decided ? routing.authorisesEdit && routing.noteEdit : allowsStructuralNoteEdits(editRequest));
    toolContext.allowDeleteScriptSection = allowsScriptSectionDeletion(userMessage);
  }
  // Discover's source rules go only to turns about Discover; when routing did not decide, they are kept.
  const discoverRules = !routing.families || routing.families.includes('discover')
    || (!pageExcluded && pageContext?.type?.startsWith('discover') === true) || isDiscoverSourceRequest(userMessage, safeHistory);
  // Under context selection the document in view gets the page budget left by the page blocks sent above and the
  // screen images attached to the user's message.
  const images = hooks.screenImages ?? [];
  const imageLabels = images.map((img) => `[The screen "${img.label}" from this chat, attached so you can see it — judge its layout and visual design from the picture itself.]`);
  const pageFit: NonNullable<PageSendOptions['result']> = {};
  const pageOptions: PageSendOptions = env.ATHENA_CONTEXT_SELECTION ? {
    budget: CONTEXT_LAYER_BUDGETS.page,
    reserved: textTokens([referenceBlock, pageIdentity, peopleBlock, mapBlock, insightsBlock, attachmentsBlock, outputsBlock, screensBlock, sheetsBlock]
      .filter(block => block !== '').join('\n\n---\n\n')) + (images.length > 0 ? textTokens(imageLabels.join('\n')) : 0) + images.length * IMAGE_TOKENS,
    recordId: pageForPrompt?.id ?? (pageForPrompt?.type === 'note' && noteOpen ? toolContext.noteId : undefined),
    result: pageFit,
  } : {};
  const baseMessages = await assembleMessages(context, writingHistory, userMessage, persona, pageExcluded ? undefined : pageForPrompt,
    systemExtras, chatGuidance, discoverRules, manifest, separateWorking ? workingState : '',
    { budget: env.ATHENA_CONTEXT_SELECTION ? HISTORY_BUDGET : undefined, chatId: sessionId, pinned: pinnedHistory }, pageOptions);
  // The page layer as the turn starts; tool results get the page budget it leaves (see toolResultBudget below).
  const startPageTokens = (pageOptions.reserved ?? 0) + (pageFit.tokens ?? 0);
  // A shortened copy of the open note is not a read of it.
  const openNoteRead = openNoteSupplied && pageFit.shortened === undefined;
  if (pageFit.shortened !== undefined && used?.openNoteSupplied !== undefined) used.openNoteSupplied.complete = false;
  hooks.signal?.throwIfAborted();
  const messages: LlmMessage[] = baseMessages.map((m) => ({ role: m.role, content: m.content }) as LlmMessage);
  const lastUser = messages.map((m) => m.role).lastIndexOf('user');
  if (images.length > 0 && lastUser !== -1) {
    const text = messages[lastUser]!.content as string;
    manifest?.add('page', 'screen-images', imageLabels.join('\n'), 'user', { images: images.length });
    messages[lastUser] = {
      role: 'user',
      content: [
        { type: 'text', text },
        ...images.flatMap((img, index) => [
          { type: 'text' as const, text: imageLabels[index]! },
          { type: 'image_url' as const, image_url: { url: img.url, detail: 'high' as const } },
        ]),
      ],
    };
  }

  const client = getFoundryClient('chat').scoped({ persona, sessionId });
  hooks.onActivity?.('Loading tools');
  const publicDrafts = new ChatContentDrafts();
  // The Documents page sends a bounded preview, not an original. A supplied Show Notes transcript has no record ID.
  if (!pageExcluded && persona === 'podcast_show_notes' && pageContext?.type === 'document' && !pageContext.id && pageContext.detail) {
    publicDrafts.add('open', pageContext.detail);
  }
  const allTools = [...await getToolDefinitions({ script: !!openNote?.script, guidance: chatGuidance, external: hooks.externalTools !== false }),
    chatDraftTool(chatGuidance['chat-draft-tool']), ...(design ? DESIGN_CHAT_TOOLS : []),
    ...(toolContext.buildSpecId ? BUILD_CHAT_TOOLS : []),
    ...(toolContext.useCaseId ? USE_CASE_CHAT_TOOLS : []),
    ...(toolContext.podcastOwner ? PODCAST_CHAT_TOOLS : []), ...(localFolders.length > 0 ? LOCAL_FILE_TOOLS : [])];
  hooks.signal?.throwIfAborted();
  const researchReport = hooks.researchReport === true && hooks.readOnlyTools === true;
  const editorialRewrite = !!editorialType && toolContext.allowFullNoteRewrite === true;
  const discussionOnly = !researchReport && !promotion && !(routing.decided && routing.authorisesEdit)
    && toolContext.allowFullNoteRewrite !== true && !requestsOpenNoteEdit(safeHistory, editRequest) && draftDiscussion(editRequest, safeHistory);
  const chatWriting = !researchReport && !discussionOnly;
  const requestedWriting = chatWriting && !inChat && (!!promotion || editorialRewrite || requestsWrittenContent(editRequest));
  const reviewReply = chatWriting && requestsWrittenContent(editRequest, 'reply');
  const requestedNoteEdit = chatWriting && !inChat && !promotion && (editorialRewrite
    || routing.decided && routing.authorisesEdit && routing.noteEdit || requestsOpenNoteEdit(safeHistory, editRequest));
  const spokenScript = chatWriting && !promotion && !toolContext.podcastOwner && !design && commissionsSpokenScript(editRequest, safeHistory);
  const withheldWriting = (name: string): boolean => !chatWriting
    && [CHAT_DRAFT_TOOL, 'create_note_draft', 'update_note', 'save_output', 'publish_blog_note',
      'create_email_draft', 'update_email_draft', 'draft_status_update', 'update_podcast_script', 'update_podcast_recording_teaser'].includes(name);
  const permittedTools = (hooks.readOnlyTools === true ? allTools.filter((t) => !WRITE_TOOLS.has(t.function.name)) : allTools)
    .filter(t => !withheldWriting(t.function.name))
    .filter(t => t.function.name !== 'create_task' || !excludesTaskCreation(userMessage))
    .filter(t => !spokenScript || t.function.name !== CHAT_DRAFT_TOOL)
    .filter(t => !inChat || !reviewReply || !WRITE_TOOLS.has(t.function.name))
    .filter(t => !(chatOfferAccepted || chatDraftContinued) || !['propose_note_edit', 'create_note_draft', 'update_note', 'save_output', 'publish_blog_note'].includes(t.function.name))
    .filter(t => !promotion || !WRITE_TOOLS.has(t.function.name) || !inChat && t.function.name === 'create_note_draft')
    .filter(t => !explicitlyExcludedPage || ![
      ...DESIGN_CHAT_TOOLS.map(tool => tool.function.name), ...PODCAST_CHAT_TOOLS.map(tool => tool.function.name),
      ...BUILD_CHAT_TOOLS.map(tool => tool.function.name), ...USE_CASE_CHAT_TOOLS.map(tool => tool.function.name),
      'propose_note_edit', 'read_note_layout', 'read_script_visuals', 'design_script_visuals', 'apply_script_visuals', 'read_freeform_look', 'update_freeform_look',
      'propose_map_changes', 'read_open_watchlist_draft',
    ].includes(t.function.name))
    .filter(t => hooks.allowedTools === undefined || hooks.allowedTools.includes(t.function.name))
    .filter(t => hooks.allowedWriteTools === undefined || !WRITE_TOOLS.has(t.function.name) || hooks.allowedWriteTools.includes(t.function.name))
    .filter(t => !design || !(pageExcluded ? ['propose_note_edit', 'read_note_layout'] : ['create_note_draft', 'propose_note_edit', 'read_note_layout', 'update_note', 'save_output', 'create_design']).includes(t.function.name))
    .filter(t => !toolContext.podcastOwner || pageExcluded || !['create_note_draft', 'update_note', 'save_output'].includes(t.function.name))
    .filter((t) => hooks.noOutputsPanel !== true || t.function.name !== 'save_output')
    // A picture is delivered in the chat reply, so it is offered only where a reply can carry one.
    .filter((t) => t.function.name !== 'create_image' || toolContext.chatImages !== undefined)
    .filter((t) => !['propose_note_edit', 'read_note_layout'].includes(t.function.name) || noteOpen)
    .filter((t) => t.function.name !== 'read_open_watchlist_draft' || pageContext?.type === 'watchlist' && !!pageContext.watchlistDraft)
    .filter((t) => t.function.name !== 'read_open_company' || !!openCompanyId)
    .filter((t) => !['publish_blog_note', 'read_note_blog_publication'].includes(t.function.name) || noteOpen && !design && !toolContext.podcastOwner)
    .filter((t) => !['read_script_visuals', 'design_script_visuals', 'apply_script_visuals', 'read_freeform_look', 'update_freeform_look'].includes(t.function.name) || noteOpen && !design && (!toolContext.podcastOwner || linkedScript))
    .filter((t) => t.function.name !== 'propose_map_changes' || mapOutlineResult !== null);
  const catalog = new ToolCatalog(permittedTools);
  if (/\bhttps?:\/\//i.test(userMessage)) catalog.loadPermitted(['fetch_web_page']);
  const taskCommission = requestsTaskCreation(userMessage) && catalog.state('create_task') !== 'prohibited';
  if (taskCommission) catalog.loadPermitted(['create_task']);
  catalog.loadPermitted(['read_skills']);
  const initialTools = hooks.initialTools?.filter(name => catalog.state(name) !== 'prohibited');
  if (initialTools?.length) catalog.load(initialTools);
  if (hooks.allowedTools?.includes('save_output')) catalog.loadPermitted(['save_output']);
  const supportsScope = (name: string, scope = retrievalScope, projectId = strictProjectId): boolean => {
    const filtered = scope !== undefined && Object.keys(scope.filter).length > 0;
    if (!filtered && projectId === null) return true;
    if (name === LOAD_TOOLS || name === CHAT_DRAFT_TOOL || WRITE_TOOLS.has(name)) return true;
    if (name === 'search_knowledge_base' || name === 'read_knowledge_record' || name === 'read_note_tags') return true;
    if (name === 'fetch_web_page') return filtered && projectId === null;
    // Other readers do not enforce content filters. Structured queries and Design reads enforce project IDs only.
    return !filtered && (BUILD_READ_TOOLS.includes(name as typeof BUILD_READ_TOOLS[number]) || name === 'read_use_case'
      || STRUCTURED_TOOL_NAMES.has(name) || name === 'read_project_progress_reviews' || name === 'read_design_package' || name === 'read_design_blueprint' || name === 'read_design_workflow' || name === 'read_design_build' || name === 'read_design_acceptance' || name === 'read_podcast_script' || name === 'read_podcast_transcript' || name === 'read_work_content' || name === 'list_drafts');
  };
  // Restricted turns (allowedTools, read-only) may not permit these readers; preloading must never end the turn.
  if (design) catalog.loadPermitted(['read_design_package']);
  if (toolContext.podcastOwner) {
    catalog.loadPermitted(['read_podcast_script', 'read_podcast_campaign', ...(transcriptAvailable ? ['read_podcast_transcript'] : [])]);
  }
  if (openDiagram && permittedTools.some(tool => tool.function.name === 'hand_off_to_specialist')) catalog.load(['hand_off_to_specialist']);
  const contextCapabilities = catalog.loadPermitted([
    ...(openCompanyId ? ['read_open_company'] : []),
    ...(pageContext?.type === 'watchlist' && pageContext.watchlistDraft ? ['read_open_watchlist_draft'] : []),
    ...(pageContext?.type === 'watchlist' ? ['read_shared_watchlist_draft', 'propose_shared_watchlist_draft_update', 'propose_watchlist_update'] : []),
    ...(openDiagram ? ['update_diagram', 'set_diagram_projects', 'hand_off_to_specialist', 'check_specialist_jobs', 'apply_diagram_candidate'] : []),
    ...(noteOpen ? ['propose_note_edit', 'read_note_layout', 'read_note_blog_publication', 'read_script_visuals', 'design_script_visuals', 'apply_script_visuals', 'read_freeform_look', 'update_freeform_look', 'attach_document_to_note', 'detach_document_from_note'] : []),
    ...(mapOutlineResult ? ['propose_map_changes'] : []),
    ...(design ? ['save_design_documents'] : []),
    ...(toolContext.podcastOwner ? ['update_podcast_script'] : []),
    ...(toolContext.buildSpecId ? [...BUILD_READ_TOOLS, ...BUILD_WRITE_TOOLS] : []),
    ...(toolContext.useCaseId ? ['read_use_case', ...USE_CASE_WRITE_TOOLS] : []),
    // People, a meeting debrief and the evening reflection all lead to "raise this with them" and follow-up tasks.
    ...(pageContext?.type === 'person' || pageContext?.type === 'people' ? ['read_people', 'manage_person_agenda'] : []),
    ...(pageContext?.type === 'meeting debrief' ? ['create_note_draft', 'create_task', 'read_people', 'manage_person_agenda'] : []),
    ...(pageContext?.type === 'daily reflection' ? ['read_people', 'manage_person_agenda', 'create_task', 'create_note_draft'] : []),
    ...(pageContext?.type === 'open register' ? ['read_open_register'] : []),
  ]);
  // No note open: long-form writing goes into a Think note (create first, then update that note).
  const followUp = additionalDraftWork(editRequest);
  const chatDraftCandidate = promotion && !inChat ? { tool: 'create_note_draft' as const }
    : chatWriting && (!noteOpen || pageExcluded) && (!toolContext.noteId || pageExcluded)
    && (mapId === undefined || pageExcluded) && (!design || pageExcluded) && (!toolContext.podcastOwner || pageExcluded)
    ? chatDraftNoteAction(followUp.notes > 1 ? [] : safeHistory, userMessage) ?? (spokenScript && !inChat ? { tool: 'create_note_draft' as const } : null) : null;
  const chatDraft = chatDraftCandidate && permittedTools.some(tool => tool.function.name === chatDraftCandidate.tool) ? chatDraftCandidate : null;
  const savedDrafts = new Set<string>();
  const remainingFormats = followUp.pieces?.map(publicFormat);
  const repeatedFormat = followUp.repeatedPiece ? publicFormat(followUp.repeatedPiece) : undefined;
  let researchHandedOff = false;
  let continuedAfterSave = false;
  let remindedToDraft = false;
  const remainingDraftWork = (): boolean => savedDrafts.size > 0
    && (chatDraft?.tool === 'create_note_draft' && savedDrafts.size < followUp.notes || followUp.research && !researchHandedOff);
  if (chatDraft && followUp.research) catalog.loadPermitted(['hand_off_to_specialist']);
  // A script drafted with no note open follows the same rules as one written in an open Script note.
  const scriptDraft = chatDraft?.tool === 'create_note_draft' ? spokenScript
    : chatDraft?.tool === 'update_note' ? await isScriptNote(db, chatDraft.noteId) : false;
  const openScript = openNote?.script && !promotion ? await scriptWritingRules(db, openNote.blocks) : '';
  const explicitNewDraft = !!promotion || /\b(?:new|another|separate|second)\s+(?:note|document|draft|newsletter|blog|article|post|script)\b/i.test(editRequest);
  const requestsDraftUpdate = requestedWriting || requestedNoteEdit;
  let researchDraftId = requestsDraftUpdate && !explicitNewDraft
    ? noteOpen && !pageExcluded ? toolContext.noteId : chatDraft?.tool === 'update_note' ? chatDraft.noteId
      : requestedNoteEdit ? workingDraftNoteId(safeHistory) ?? undefined : undefined : undefined;
  const researchDraftInstructions = JSON.stringify({ history: safeHistory.slice(-RESEARCH_HISTORY_MESSAGES), request: editRequest });
  const publicCommission = chatWriting && !spokenScript && !design && !toolContext.buildSpecId && !toolContext.useCaseId
    && !(requestedNoteEdit && noteOpen && !pageExcluded)
    && (!!promotion || editorialRewrite || requestsPublicDraft(editRequest, safeHistory, editorialPersona || routing.editorialExchange === true));
  const isDraftHandoff = (args: Record<string, unknown>): boolean => args.specialist === 'blog-writer'
    || args.specialist === 'chat-researcher' && args.updateDraftAfterResearch === true
    || (args.specialist === 'podcast-script-writer' || args.specialist === 'podcast-show-notes-writer' || args.specialist === 'podcast-recording-teaser-writer'
      || args.specialist === 'podcast-campaign-writer')
      && (discussionOnly || !toolContext.podcastOwner || args.subjectId === toolContext.podcastOwner);
  const blogPage = !pageExcluded && pageContext?.id
    ? pageContext.type === 'discover item' || pageContext.type === 'email' ? { type: 'discover' as const, id: pageContext.id }
      : pageContext.type === 'spark' || pageContext.type === 'spark-theme' ? { type: pageContext.type, id: pageContext.id } as const : undefined
    : undefined;
  let draftFailure = '';
  let noteEditFailure = '';
  let draftFailureReason: NonNullable<ConversationMessage['incompleteDraft']> = 'other';
  let draftReceipt = '';
  const failures = new ChatToolFailures(() => !!sessionId && !!toolContext.noteId
    && hasBackgroundNoteEdit(sessionId, toolContext.noteId, hooks.turnId));
  const recoveryAttempts = new Set<string>();
  const draftSelection = blogPage ?? (!pageExcluded && noteOpen && toolContext.noteId ? { type: 'note', id: toolContext.noteId } : undefined);
  let diagnosticRepair = false;
  const canDraft = permittedTools.some(tool => tool.function.name === CHAT_DRAFT_TOOL);
  const succeededTools = new Set<string>();
  let originalSourceRead = false;
  const observeResult = (name: string, args: Record<string, unknown>, result: unknown): void => {
    if (failures.observe(name, result, WRITE_TOOLS.has(name), args) === 'read') {
      succeededTools.add(name);
      if (name === 'read_knowledge_record' || name === 'read_past_chat') originalSourceRead = true;
    }
    if (canDraft) publicDrafts.admit(name, args, result);
    hooks.onToolResult?.(name, result, args);
  };
  if (publicCommission && canDraft) {
    catalog.load([CHAT_DRAFT_TOOL]);
    if (editorialRewrite) catalog.loadPermitted(['read_knowledge_record', 'propose_note_edit']);
    if (promotion) catalog.loadPermitted(['read_knowledge_record']);
  }
  const checkDraftScope = async (): Promise<void> => {
    if (sessionId && (await getExcludedSources(db, sessionId)).some(source => !excluded.has(source.id))) {
      publicDrafts.clear();
      throw new ConflictError('The source exclusions changed; draft again using the current scope.', 'CHAT_EXCLUSIONS_CHANGED');
    }
    if (promotion && toolContext.noteId && (await loadNoteBlocks(db, toolContext.noteId, excluded))?.revision !== openNote?.revision) {
      publicDrafts.clear();
      throw new ConflictError('The source Script changed while preparing the post.', 'NOTE_REVISION_CHANGED');
    }
  };
  if (chatDraft) catalog.load([chatDraft.tool]);
  // The user asked for something to look at: have the drawing and picture schemas ready, so she makes it rather than describing it.
  const visual = visualRequest(userMessage);
  if (!discussionOnly) catalog.loadPermitted([...(visual.diagram ? ['hand_off_to_specialist'] : []), ...(visual.picture ? ['create_image'] : [])]);
  if (/^I confirm all editors are saved and closed: [0-9a-f-]{36}$/i.test(userMessage.trim())) {
    catalog.loadPermitted(['hand_off_to_specialist']);
  }
  const toolUsage = new ToolUsageGuidance(chatGuidance['chat-tool-usage']);
  const catalogueView = { ...(chatGuidance['chat-capability-catalogue'] && { guidance: chatGuidance['chat-capability-catalogue'] }) };
  // Entry readers load after everything the turn requires, so only they give way to the tools budget.
  // With context selection off every entry reader stays loaded, as before routing chose them.
  const toolsFit = env.ATHENA_CONTEXT_SELECTION
    ? loadEntryReadersWithin(catalog, toolUsage, routing.families, (trial, usageText) => textTokens([
      RETRIEVAL_DICTIONARY, trial.describe(catalogueView), ...(usageText === '' ? [] : ['## Tool usage rules', usageText]),
    ].join('\n')) + textTokens(JSON.stringify(trial.schemas().filter(tool => supportsScope(tool.function.name)))),
    CONTEXT_LAYER_BUDGETS.tools, routing.familyScores)
    : undefined;
  if (toolsFit === undefined) catalog.loadEntryReaders();
  else if (toolsFit.dropped.length > 0 || toolsFit.before > CONTEXT_LAYER_BUDGETS.tools) {
    await recordTurnTrace('context.tools', { budget: CONTEXT_LAYER_BUDGETS.tools, before: toolsFit.before, tokens: toolsFit.tokens,
      dropped: toolsFit.dropped, families: toolsFit.families === undefined ? null : [...toolsFit.families] });
  }
  const routedFamilies = toolsFit === undefined ? routing.families && new Set<string>(routing.families) : toolsFit.families;
  const initialToolUsage = toolUsage.initial(catalog, routedFamilies);
  await recordTurnTrace('capability.catalog', {
    capabilities: permittedTools.map(tool => ({ name: tool.function.name, state: catalog.state(tool.function.name), write: WRITE_TOOLS.has(tool.function.name) })),
    contextCapabilities, readOnly: hooks.readOnlyTools === true, describedFamilies: routing.families ?? null,
    toolUsageChars: initialToolUsage.length,
  });
  if (priorDiagramSave) await recordTurnTrace('action.prior', priorDiagramSave);
  const runtimeWording = chatGuidanceSections(chatGuidance, 'chat-runtime-capabilities');
  const when = (key: string): string[] => {
    const text = runtimeWording.get(key);
    return text === undefined ? [] : [text];
  };
  const runtimeHead = [
    '## Current chat runtime capabilities (authoritative for this turn)',
    ...when(''),
    ...(canDraft && chatGuidance['chat-public-draft'] ? [chatGuidance['chat-public-draft']] : []),
    ...(chatGuidance['chat-tool-recovery'] ? [chatGuidance['chat-tool-recovery']] : []),
    [`Persona: ${persona ?? 'general'}.`, ...when(hooks.readOnlyTools === true ? 'read-only' : 'actions')].join(' '),
    chatGuidance['chat-note-editing'],
    JSON.stringify({ noteEditing: permittedTools.some(tool => tool.function.name === 'propose_note_edit') ? 'available'
      : !noteOpen || pageExcluded || hooks.readOnlyTools === true ? 'unavailable'
      : inChat ? 'show-in-chat' : discussionOnly ? 'discussion' : 'elsewhere' }),
    chatGuidance['chat-draft-research'],
    ...when(permittedTools.some(tool => tool.function.name === 'propose_map_changes') ? 'canvas-preview' : 'no-canvas-preview'),
    researchReport ? '' : promotion
      ? [chatGuidance['chat-script-promotion'], JSON.stringify({ sourceNoteId: toolContext.noteId, format: promotion.format,
        destination: inChat ? 'chat' : 'create_note_draft' })].filter(Boolean).join('\n')
      : [chatGuidance['chat-writing-destination'],
        !discussionOnly && !inChat && toolContext.allowFullNoteRewrite && chatGuidance['chat-note-rewrite'],
        JSON.stringify({ writingDestination: inChat || discussionOnly && (!noteOpen || pageExcluded) ? 'chat' : discussionOnly ? undefined : chatDraft
          ?? (catalog.state('propose_note_edit') !== 'prohibited' ? { tool: 'propose_note_edit', noteId: toolContext.noteId } : undefined),
        ...((!noteOpen || pageExcluded) && { discussionOnly }), spokenScript, ...(chatDraft && { requestedDeliverables: followUp }),
        ...(editorialType && { editorialType, ...(editorialRewrite && { allowFullNoteRewrite: true }), retry }) })].filter(Boolean).join('\n'),
    ...(openScript ? [openScript]
      : scriptDraft || spokenScript ? [await scriptWritingRules(db)]
      : !promotion && requestsScript(userMessage) ? [await effectiveOperationalGuidance(db, 'script-advice')] : []),
    ...when(permittedTools.some(tool => tool.function.name === 'hand_off_to_specialist') ? 'diagram-handoff' : 'no-diagram-handoff'),
    ...when('save-reports'),
    visualGuidance({
      ariadne: permittedTools.some(tool => tool.function.name === 'hand_off_to_specialist'),
      createDiagram: permittedTools.some(tool => tool.function.name === 'create_diagram'),
      createImage: permittedTools.some(tool => tool.function.name === 'create_image'),
    }),
    ...when(design && !pageExcluded ? 'outputs-design' : hooks.noOutputsPanel === true ? 'outputs-hidden' : 'outputs'),
    ...when(localFolders.length > 0 ? 'local-folders' : 'no-local-folders'),
  ];
  const capabilityCatalogue = catalog.describe(catalogueView);
  const toolUsageRules = initialToolUsage === '' ? [] : ['## Tool usage rules', initialToolUsage];
  const runtimeTail = when('schemas');
  const runtimeCapabilities = [...runtimeHead, capabilityCatalogue, ...toolUsageRules, ...runtimeTail].join('\n');
  tag('situational', 'runtime-guidance', [...runtimeHead, ...runtimeTail].join('\n'));
  tag('tools', 'capability-catalogue', capabilityCatalogue);
  tag('tools', 'tool-usage', toolUsageRules.join('\n'));
  const systemMessage = messages.find(message => message.role === 'system');
  if (systemMessage !== undefined && typeof systemMessage.content === 'string') {
    systemMessage.content += `\n\n${runtimeCapabilities}${volatileExtras === '' ? '' : `\n\n---\n\n${volatileExtras}`}`;
  }
  if (used !== undefined) used.initialSize = {
    systemChars: typeof systemMessage?.content === 'string' ? systemMessage.content.length : 0,
    historyChars: baseMessages.slice(1, -1).filter(message => message.role !== 'system').reduce((total, message) => total + message.content.length, 0),
    turnChars: baseMessages.at(-1)?.content.length ?? 0,
    workingChars: separateWorking ? workingState.length : 0,
    toolSchemaChars: JSON.stringify(catalog.schemas()).length,
    outputsIndexChars: outputsBlock.length,
  };
  const requiredFirstTool = !pageExcluded && design && permittedTools.some(tool => tool.function.name === 'read_design_package')
    ? { type: 'function' as const, function: { name: 'read_design_package' } }
    : !pageExcluded && toolContext.podcastOwner && pageContext?.podcastTab === 'campaign' && permittedTools.some(tool => tool.function.name === 'read_podcast_campaign')
      ? { type: 'function' as const, function: { name: 'read_podcast_campaign' } }
    : !pageExcluded && toolContext.podcastOwner && transcriptAvailable && permittedTools.some(tool => tool.function.name === 'read_podcast_transcript')
      && (pageContext?.podcastTab === 'transcript' || /\btranscripts?\b/i.test(userMessage))
      ? { type: 'function' as const, function: { name: 'read_podcast_transcript' } }
    : !pageExcluded && toolContext.podcastOwner && permittedTools.some(tool => tool.function.name === 'read_podcast_script')
      ? { type: 'function' as const, function: { name: 'read_podcast_script' } }
    : undefined;
  let nextRoundTool: LlmToolChoice | undefined;

  // Reasoning-model turns that also call tools can take long enough,
  // round after round, that the frontend's own request timeout fires first
  // — leaving the user staring at a confusing client-side "timed out"
  // message while the backend is still (slowly) working. Track a wall-clock
  // budget across the whole loop so a round that can't realistically finish
  // in time is never started, and clamp each round's own request timeout to
  // whatever's left so we always have time to return a clear message.
  const turnStart = Date.now();
  const turnBudgetMs = hooks.budgetMs ?? AI_CONVERSATION_TURN_BUDGET_MS;
  // Knowledge orchestration (flagged): evidence ledger, retrieval budgets and citation validation. Off = previous path.
  const orchestrated = isKnowledgeOrchestrationEnabled();
  const ledger = orchestrated ? createLedger() : undefined;
  const budget = orchestrated
    ? new TurnBudget(hooks.signal, hooks.researchMode ? RESEARCH_TURN_BUDGET : {})
    : undefined;
  const recoveryBudget = budget ?? new TurnBudget(hooks.signal);
  let citationRepairs = 0;
  const FOUND_OPEN_RESERVE_ROUNDS = 2;
  let openedFound = false;
  let retrievalRan = false;
  let deterministicRan = false;
  let deterministicComplete = true;
  const incompleteQueries = new Set<string>();
  let activitySurveyNeedsSources = false;
  let activitySourceRepair = false;
  let toolErrorCount = 0;
  const diagramEvidence: DiagramActionEvidence = { saved: false, queued: false };
  let diagramClaimRepaired = false;
  let capabilityClaimRepaired = false;
  let actionDenialRepaired = false;
  let executionRepaired = false;
  let replyConstraintRepaired = false;
  let noteEditFailures = 0;
  let noteEditRejectedAfterQueue = false;
  let noteEditRetryable = false;
  let noteEditBlocker: string | undefined;
  let noteClaimRepaired = false;
  let unreadItemRepaired = false;
  // The open page's items with their own reader that a reply discusses without having read them (§11.8).
  const unreadPageItemsIn = async (reply: string): Promise<UnreadItem[]> => {
    const items = (await pageItems(reply, {
      podcast: toolContext.podcastOwner && podcastEpisode ? {
        owner: toolContext.podcastOwner, transcriptAvailable,
        scriptReadable: !linkedScript && (podcastEpisode.scriptNoteId !== null || podcastEpisode.scriptCards.length > 0 || podcastEpisode.scriptIntro.trim() !== ''),
        scriptNoteId: podcastEpisode.scriptNoteId, showNotesNoteId: podcastEpisode.showNotesNoteId,
      } : undefined,
      design: design ? { latestArtifact: () => latestArtifactIdentity(db, design.id) } : undefined,
      company: openCompanyId !== undefined && retrievalScope === undefined ? { id: openCompanyId, name: pageContext?.title } : undefined,
      excluded,
    })).filter(item => catalog.state(item.reader) !== 'prohibited' && supportsScope(item.reader));
    if (items.length === 0) return [];
    const collector = currentReadCollector();
    const turnReads: ItemRead[] = collector ? collector.observations()
      : items.filter(item => succeededTools.has(item.reader)).map(item => ({ kind: item.kind, id: item.id, completeness: 'partial' as const }));
    return findUnreadPageItems(db, sessionId, reply, items, turnReads);
  };
  // A reply the user set an exact length for is recounted mechanically, because the writer miscounts short pieces.
  const requiredWords = exactWordRequest(editRequest);
  let wordCountRepairs = 0;
  const calledTools = new Set<string>();
  const pendingReads = new Map<string, PendingRead>();
  let readingMs = 0;
  const failedDocumentReads = new Set<string>();
  // Show Notes saves seven deliverables in three batches after one round of link checks, so it gets more rounds.
  let maxRounds = hooks.maxToolRounds ?? (hooks.researchMode ? RESEARCH_TURN_BUDGET.maxModelRounds
    : persona === 'podcast_show_notes' ? SHOW_NOTES_MAX_TOOL_ITERATIONS : AI_MAX_TOOL_ITERATIONS);
  const minimumToolRounds = 2;
  const noteEditState: NoteEditTurnState = {
    readRequired: permittedTools.some(tool => ['read_knowledge_record', 'read_note_layout'].includes(tool.function.name)),
    ...(openNoteRead && { noteRead: true }),
  };
  const noteEditReceipt = (): string => {
    if (noteEditState.receipt?.trim() && !toolContext.noteEdits?.some(edit => edit.delivery === 'preview')) return noteEditState.receipt.trim();
    const edits = toolContext.noteEdits ?? [];
    const details = edits.map(edit => noteEditReceiptLine(edit, edit.heading));
    const preview = edits.length > 0 && edits.every(edit => edit.delivery === 'preview');
    return `${preview ? 'Prepared' : 'Queued'} ${String(edits.length)} edit${edits.length === 1 ? '' : 's'}${details.length ? `: ${details.join('; ')}` : ''}.${preview ? ' Nothing has been saved.' : ''}`;
  };
  const incomplete = (reason: string): string => {
    if (draftReceipt && savedDrafts.size && !reason.includes(draftReceipt)) reason = `${draftReceipt}\n\n${reason}`;
    if (used) {
      used.turnIncomplete = true;
      if (publicCommission || draftFailure) used.draftFailure = draftFailureReason;
    }
    hooks.onReset?.();
    if (!toolContext.noteEdits?.length) return reason;
    const queued = toolContext.noteEdits;
    if (noteEditState.scriptMarkdown !== undefined && queued.some(edit => edit.action === 'replace_all')) {
      // Follow-up patches address the discarded replacement, not the original script.
      queued.length = 0;
      return reason;
    }
    const lastReplacement = new Map<string, number>();
    queued.forEach((edit, index) => {
      if (edit.action === 'replace_section') lastReplacement.set(edit.sectionId ?? edit.heading ?? edit.summary, index);
    });
    const safe = queued.filter((edit, index) => edit.action !== 'replace_all' && edit.action !== 'delete_section'
      && (edit.action !== 'replace_section' || lastReplacement.get(edit.sectionId ?? edit.heading ?? edit.summary) === index));
    queued.splice(0, queued.length, ...safe);
    if (!safe.length) return reason;
    for (const edit of safe) edit.delivery = 'preview';
    const blocker = noteEditBlocker ? ` Specific blocker: ${noteEditBlocker}` : '';
    return `${reason}${blocker} I've left only the non-destructive, latest-per-section edits as a preview; the note was not changed.`;
  };
  const unfinished = (): string => incomplete(failures.report(draftFailure || 'I couldn’t finish the whole request. Check the results before repeating any action.'));
  // A full-length script is written a section per call, so it needs room for several writing rounds.
  if (toolContext.scriptDuration && toolContext.scriptRewrite && hooks.maxToolRounds === undefined) maxRounds = Math.max(maxRounds, SCRIPT_REWRITE_MAX_ROUNDS);
  let qualityReviews = 0;
  let qualityReviewedEdits = '';
  let qualityReviewPending = false;
  let lastQualityFindings: string[] = [];
  let lastReviewedScript: string | undefined;
  // Content she creates in the note is held to the user's brief: length first, then an independent review, fixed and re-reviewed until clean.
  const noteContentGate = async (round: number, finalRound: boolean): Promise<string | null> => {
    const edits = toolContext.noteEdits ?? [];
    if (!edits.length || !toolContext.noteId) return null;
    const roomLeft = (): boolean => !finalRound && round < maxRounds - 1
      && turnBudgetMs - (Date.now() - turnStart - readingMs) > REVIEW_REPAIR_MIN_MS;
    const length = noteEditState.scriptLength;
    const fullReview = toolContext.scriptRewrite || edits.some(edit => edit.action === 'replace_all');
    if (length && fullReview && scriptTooShort(length)) {
      await recordTurnTrace('action.script_too_short', { words: length.words, minWords: length.minWords, duration: length.duration });
      hooks.onReset?.();
      if (roomLeft()) {
        maxRounds = Math.max(maxRounds, round + 1 + REVIEW_REPAIR_ROUNDS);
        const lengthGuidance = await promptGuidance('script-length-completion', {
          words: length.words, minutes: length.minutes, duration: describeDuration(length.duration),
          minWords: length.minWords, targetWords: length.targetWords,
        }, db);
        if (!lengthGuidance.trim()) return incomplete("The script is shorter than requested, and its editable completion guidance is unavailable. I haven't put a short version into the note.");
        messages.push({ role: 'user', content: lengthGuidance });
        catalog.load(['propose_note_edit']);
        nextRoundTool = { type: 'function', function: { name: 'propose_note_edit' } };
        return 'continue';
      }
      return incomplete(`I only got the script to about ${length.minutes} minutes of the ${describeDuration(length.duration)} you asked for, so I haven't put a short version into the note.`);
    }
    // Repeating a rejected Script under a different edit summary is not a repair.
    const editFingerprint = noteEditState.scriptMarkdown === undefined ? JSON.stringify(edits)
      : JSON.stringify([fullReview, noteEditState.scriptMarkdown, fullReview ? [] : [...new Set(edits.map(edit => edit.sectionId ?? edit.heading))]]);
    if (qualityReviewedEdits === editFingerprint && !qualityReviewPending) return null;
    if (qualityReviewedEdits === editFingerprint && qualityReviewPending) {
      return incomplete(`I checked it against your brief and it still falls short on:\n\n${qualityFindingsText(lastQualityFindings)}\n\nI haven't put a version that misses your brief into the note.`);
    }
    if (!fullReview && !hasWrittenContent(edits.map(edit => edit.markdown ?? '').join('\n'))) return null;
    const saved = await loadNoteBlocks(db, toolContext.noteId, excluded);
    if (!saved || edits.some(edit => edit.expectedRevision !== saved.revision)) {
      return incomplete("I couldn't confirm the original note revision for review, so I haven't applied these edits.");
    }
    if (qualityReviews >= NOTE_EDIT_QUALITY_REVIEW_MAX_ATTEMPTS) {
      return incomplete("I couldn't complete another quality check within this turn, so I haven't put these edits into the note.");
    }
    qualityReviewedEdits = editFingerprint;
    hooks.onActivity?.('Checking it against your brief');
    // Supplied replacement text is judged against the turns that authorise it, not superseded requests from earlier in the chat.
    const replacement = edits.find(edit => edit.action === 'replace_all')?.markdown;
    // A replacement that reworded the supplied text instead of reproducing it is still judged against that text.
    const supplied = replacement ? replacementSourceOf(replacement, safeHistory, userMessage)
      ?? derivedReplacementSourceOf(replacement, safeHistory, userMessage) : undefined;
    // "Replace the note with the above" is judged against the approved draft itself, without the chat framing around it.
    const suppliedText = supplied?.source === 'approved-chat-draft'
      ? supplied.text.trim().replace(/^[^\n]{0,160}:[ \t]*\n+/, '').replace(/\n+[^\n]{0,200}\?\s*$/, '')
      : supplied?.text ?? '';
    const suppliedBrief = supplied && [...new Set([toolContext.rewriteAuthority ?? '', suppliedText,
      dialogueRequestText(userMessage)].map(turn => turn.trim()).filter(Boolean))];
    const currentNote = saved.script ? '' : projectedNoteMarkdown([], saved.blocks);
    const retainedTitle = saved.script ? noteTitleLine(saved.blocks, true) : currentNote.split('\n').find(line => line.trim() !== '')?.trim();
    // An edit that only adds text is judged on what it adds; the rest of the projected note is the note as it stands.
    const addedContent = !saved.script && edits.every(edit => ['append', 'prepend', 'add_to_section'].includes(edit.action))
      ? edits.map(edit => edit.markdown ?? '').filter(text => text.trim()).join('\n\n') : '';
    let verdict: QualityVerdict;
    try {
      verdict = await reviewContentQuality({ kind: saved.script ? 'spoken script' : 'note', content: noteEditState.scriptMarkdown ?? projectedNoteMarkdown(edits, saved.blocks),
        request: editRequest, history: saved.script ? (fullReview ? scriptBrief : []) : safeHistory,
        ...(supplied && { brief: suppliedBrief, replacementSource: supplied.source, suppliedText }),
        ...(retainedTitle?.startsWith('#') && { retainedTitle }),
        ...(addedContent ? { addedContent } : {}),
        ...(!saved.script && { currentNote,
          ...(qualityReviewPending && lastQualityFindings.length > 0 && { previousFindings: lastQualityFindings }) }),
        ...(saved.script && { scriptEdit: {
          scope: fullReview ? 'full' : 'changed-sections',
          ...(!fullReview && { changedContent: {
            targets: edits.map(({ action, sectionId, heading, find, markdown, summary }) => ({ action, sectionId, heading, find, markdown, summary })),
            sourceContext: noteEditRepairContext(saved.blocks, edits),
          } }),
          ...(fullReview && { previousSections: scriptSectionReviewContext(saved.blocks),
            ...scriptReviewFacts(noteEditState.scriptMarkdown ?? '', qualityReviewPending ? lastReviewedScript : undefined) }),
          previousFindings: qualityReviewPending ? lastQualityFindings : [],
        } }),
        rules: [saved.script ? await scriptWritingRules(db, saved.blocks) : '', skillContext, standingBlock].filter(Boolean).join('\n\n'),
        evidence: saved.script && !fullReview ? '' : toolEvidence(messages).join('\n\n'), signal: hooks.signal });
    } catch (error) {
      if (isStopped(hooks)) throw error;
      console.warn('[ai] Content quality review failed:', error);
      await recordTurnTrace('quality.review_failed', { error: error instanceof Error ? error.message : String(error) });
      return incomplete("The quality check against your brief couldn't run, so I haven't put this into the note unchecked. Ask me again and I'll write and check it.");
    }
    qualityReviews += 1;
    lastReviewedScript = noteEditState.scriptMarkdown;
    await recordTurnTrace('quality.review', { attempt: qualityReviews, pass: verdict.pass, findings: verdict.findings });
    if (verdict.pass) {
      qualityReviewPending = false;
      lastQualityFindings = [];
      return null;
    }
    qualityReviewPending = true;
    lastQualityFindings = verdict.findings;
    if (qualityReviews >= NOTE_EDIT_QUALITY_REVIEW_MAX_ATTEMPTS) {
      return incomplete(`I checked it against your brief and it still falls short on:\n\n${qualityFindingsText(verdict.findings)}\n\nI haven't put a version that misses your brief into the note.`);
    }
    hooks.onReset?.();
    maxRounds = Math.max(maxRounds, round + 1 + REVIEW_REPAIR_ROUNDS);
    if (roomLeft()) {
      const repairGuidance = await promptGuidance('content-quality-review-repair', { findings: qualityFindingsText(verdict.findings) }, db);
      if (!repairGuidance.trim()) {
        return incomplete(`The quality review found issues, but its editable repair guidance is unavailable. I haven't put this into the note.\n\n${qualityFindingsText(verdict.findings)}`);
      }
      messages.push({ role: 'user', content: repairGuidance });
      catalog.load(['propose_note_edit']);
      nextRoundTool = { type: 'function', function: { name: 'propose_note_edit' } };
      return 'continue';
    }
    return incomplete(`I checked it against your brief and it still falls short on:\n\n${qualityFindingsText(verdict.findings)}\n\nI haven't put a version that misses your brief into the note.`);
  };
  // Anything she saves (notes, documents, Outputs) is reviewed against the user's brief before it is written, and refused with the findings until it passes.
  let pendingSave: { name: string; target: string; args: Record<string, unknown>; projectId?: string | undefined; attempts: number; rejected: string; findings: string[]; stop: string; unchangedRetried?: boolean | undefined } | undefined;
  // Returns the arguments to save with: a corrected retry keeps the rejected draft's destination where it leaves those fields out.
  const checkSavedContent = async (name: string, argumentsJson: string): Promise<string> => {
    let args = parseToolArgs(argumentsJson);
    if (pendingSave?.name === name) {
      const previous = pendingSave.args;
      const omitted = SAVE_DESTINATION_FIELDS.filter(field => args[field] === undefined && previous[field] !== undefined);
      if (omitted.length > 0) {
        args = { ...args, ...Object.fromEntries(omitted.map(field => [field, previous[field]])) };
        argumentsJson = JSON.stringify(args);
      }
    }
    const content = typeof args.content === 'string' ? args.content : '';
    // Only the fields that choose where the piece lands. A corrected retry may legitimately change format or version arguments,
    // or name a project it left out, but moving a rejected draft to a different project is not a correction.
    const target = JSON.stringify([name, args.noteId, args.output_id, args.contentType, args.dailyReflectionDate, args.meetingEventId]);
    const projectId = typeof args.projectId === 'string' && args.projectId.trim() ? args.projectId.trim() : undefined;
    const movedProject = projectId !== undefined && pendingSave?.projectId !== undefined && projectId !== pendingSave.projectId;
    if (pendingSave && (target !== pendingSave.target || movedProject || !hasWrittenContent(content))) {
      pendingSave.stop = 'The rejected draft was not corrected for the same destination. It was not saved.';
      throw new ValidationError(pendingSave.stop);
    }
    if (pendingSave && content.trim() === pendingSave.rejected) {
      // Resubmitting the rejected text once is a slip, not a refusal: return the same findings, marked as unchanged, for one real rewrite.
      const repair = chatGuidance['chat-repair-writing'];
      if (repair && !pendingSave.stop && !pendingSave.unchangedRetried) {
        pendingSave.unchangedRetried = true;
        throw new ValidationError(`${repair}\n${JSON.stringify({ name, findings: pendingSave.findings, unchanged: true })}`);
      }
      pendingSave.stop = 'The rejected draft was not corrected for the same destination. It was not saved.';
      throw new ValidationError(pendingSave.stop);
    }
    const destination = { name, target, args, projectId: projectId ?? pendingSave?.projectId, unchangedRetried: pendingSave?.unchangedRetried };
    if (!hasWrittenContent(content)) return argumentsJson;
    const sectionsProblem = name === 'create_note_draft' && args.contentType === 'script' ? scriptSectionsProblem(content) : undefined;
    if (sectionsProblem) throw new ValidationError(sectionsProblem);
    const attempt = (pendingSave?.attempts ?? 0) + 1;
    hooks.onActivity?.('Checking it against your brief');
    let verdict: QualityVerdict;
    try {
      verdict = await reviewContentQuality({ kind: typeof args.contentType === 'string' ? args.contentType : name === 'save_output' ? 'document' : 'note',
        content, request: editRequest, history: safeHistory, stage: 'before-save', documentInView,
        rules: [scriptDraft || name === 'create_note_draft' && args.contentType === 'script' ? await scriptWritingRules(db) : '', skillContext, standingBlock].filter(Boolean).join('\n\n'),
        previousFindings: pendingSave?.findings, evidence: toolEvidence(messages).join('\n\n'), signal: hooks.signal });
    } catch (error) {
      if (isStopped(hooks)) throw error;
      console.warn('[ai] Content quality review failed:', error);
      await recordTurnTrace('quality.review_failed', { name, error: error instanceof Error ? error.message : String(error) });
      pendingSave = { ...destination, attempts: attempt, rejected: content.trim(), findings: pendingSave?.findings ?? [], stop: 'The independent review could not run. This draft was not saved.' };
      throw new ValidationError(pendingSave.stop);
    }
    await recordTurnTrace('quality.review', { name, attempt, pass: verdict.pass, findings: verdict.findings });
    if (verdict.pass) { pendingSave = undefined; return argumentsJson; }
    const repair = chatGuidance['chat-repair-writing'];
    const stop = attempt >= NOTE_EDIT_QUALITY_REVIEW_MAX_ATTEMPTS || !repair
      ? `I checked the draft against your brief and it still falls short on:\n\n${qualityFindingsText(verdict.findings)}\n\nIt was not saved.` : '';
    pendingSave = { ...destination, attempts: attempt, rejected: content.trim(), findings: verdict.findings, stop };
    throw new ValidationError(stop || `${repair}\n${JSON.stringify({ name, findings: verdict.findings })}`);
  };
  // Emails, Teams messages and other copy written straight into the reply get the same review before the user sees them.
  let replyQualityReviews = 0;
  let lastReplyFindings: string[] = [];
  // A reply the reviewer accepted as a truthful report that a requested capability is unavailable, judged against the tools
  // this turn actually had; the generic capability check must not then push that reply into substitute work.
  let acceptedLimitation: string | null = null;
  // Set when the last round asked for a corrected reply; the next round must write that correction, not a status report.
  let replyRepairPending = false;
  const replyContentGate = async (reply: string, round: number, finalRound: boolean): Promise<string | null> => {
    // Work handed to a background job is delivered by that job; the reply is its receipt, not the piece itself.
    if (!reviewReply || publicDrafts.size > 0 || (toolContext.noteEdits?.length ?? 0) > 0
      || [...succeededTools].some(name => QUALITY_REVIEWED_SAVES.has(name) || BACKGROUND_WORK_TOOLS.has(name))) return null;
    if (!hasWrittenContent(reply)) return null;
    hooks.onActivity?.('Checking it against your brief');
    let verdict: QualityVerdict;
    try {
      // A corrected reply is judged against the findings it answers, so each review cannot move the goalposts.
      verdict = await reviewContentQuality({ kind: 'content written in the chat reply (for example an email, Teams message, post or document)', content: reply,
        request: userMessage, history: safeHistory, documentInView, rules: [skillContext, standingBlock].filter(Boolean).join('\n\n'),
        ...(replyQualityReviews > 0 && { previousFindings: lastReplyFindings }),
        availableTools: permittedTools.map(tool => tool.function.name),
        requestedButUnavailable: [
          ...(visual.picture && !permittedTools.some(tool => tool.function.name === 'create_image') ? ['create_image'] : []),
          ...(visual.diagram && !permittedTools.some(tool => ['hand_off_to_specialist', 'create_diagram'].includes(tool.function.name)) ? ['create_diagram'] : []),
        ],
        evidence: toolEvidence(messages).join('\n\n'), signal: hooks.signal });
    } catch (error) {
      if (isStopped(hooks)) throw error;
      console.warn('[ai] Reply quality review failed:', error);
      await recordTurnTrace('quality.review_failed', { name: 'reply', error: error instanceof Error ? error.message : String(error) });
      return incomplete(`${reply}\n\nThe quality check against your brief couldn't run, so this has not been reviewed.`);
    }
    replyQualityReviews += 1;
    await recordTurnTrace('quality.review', { name: 'reply', attempt: replyQualityReviews, pass: verdict.pass, findings: verdict.findings,
      requestsMissingInput: verdict.requestsMissingInput, reportsLimitation: verdict.reportsLimitation });
    // Asking for input the piece cannot be written without, or truthfully reporting that a capability is unavailable, is the
    // right reply; forcing a draft would invent the input or substitute a different deliverable. A limitation report that also
    // fails review (for example by padding it with unrequested substitutes) is repaired like any other reply.
    acceptedLimitation = verdict.reportsLimitation && verdict.pass ? reply : null;
    if (verdict.pass || verdict.requestsMissingInput) return null;
    lastReplyFindings = verdict.findings;
    hooks.onReset?.();
    const roomLeft = !finalRound && turnBudgetMs - (Date.now() - turnStart - readingMs) > REVIEW_REPAIR_MIN_MS;
    if (roomLeft && replyQualityReviews < NOTE_EDIT_QUALITY_REVIEW_MAX_ATTEMPTS) {
      if (hooks.maxToolRounds === undefined) maxRounds = Math.max(maxRounds, round + REVIEW_REPAIR_ROUNDS);
      messages.push({ role: 'assistant', content: reply });
      messages.push({ role: 'user', content: JSON.stringify({ guidance: chatGuidance['chat-repair-writing'], destination: 'reply', findings: verdict.findings }) });
      replyRepairPending = true;
      return 'continue';
    }
    return incomplete(`${reply}\n\nI checked this against your brief and it still falls short on:\n\n${qualityFindingsText(verdict.findings)}`);
  };
  if (hooks.maxToolRounds !== undefined) maxRounds = Math.min(maxRounds, Math.max(minimumToolRounds, Math.floor(hooks.maxToolRounds)));
  // Link Finder: every link in a reply or a save is checked first; broken ones are swapped for a verified page.
  // The app's own context (system messages) and tool results are the real sources whose links may be opened.
  let linkRepairUsed = false;
  const toolLinkFixes: LinkFix[] = [];
  const linkOptions = (): Parameters<typeof guardLinks>[1] => ({ userText: userLinkText(userMessage, history), signal: hooks.signal,
    evidenceText: [...messages.flatMap(m => m.role === 'system' && typeof m.content === 'string' ? [m.content] : []), ...toolEvidence(messages)] });
  const checkReplyLinks = async (text: string, canRepair: boolean): Promise<{ repair: string } | { text: string }> => {
    const guard = await guardLinks(text, linkOptions());
    if (guard.checked > 0) await recordTurnTrace('links.checked', { checked: guard.checked, fixed: guard.fixed, unresolved: guard.unresolved, toolFixes: toolLinkFixes });
    const note = linkFixNote([...toolLinkFixes, ...guard.fixed]);
    if (guard.unresolved.length === 0) {
      if (guard.fixed.length > 0) hooks.onReset?.();
      return { text: note === '' ? guard.text : `${guard.text}\n\n${note}` };
    }
    hooks.onReset?.();
    if (canRepair && !linkRepairUsed) {
      linkRepairUsed = true;
      return { repair: linkRepairInstruction(guard.unresolved) };
    }
    return { text: incomplete([linkBlockedMessage(guard.unresolved), note].filter(Boolean).join('\n\n')) };
  };
  // Queued edits otherwise end the turn with the receipt alone, dropping a view the user asked for in the same message.
  let noteEditOpinionAsked = false;
  const askNoteEditOpinion = (round: number): boolean => {
    const guidance = chatGuidance['chat-note-edit-opinion']?.trim();
    const opinion = requestedOpinion(editRequest);
    if (noteEditOpinionAsked || !guidance || !opinion.length || round >= maxRounds - 1
      || turnBudgetMs - (Date.now() - turnStart - readingMs) <= REVIEW_REPAIR_MIN_MS) return false;
    noteEditOpinionAsked = true;
    hooks.onReset?.();
    messages.push({ role: 'user', content: JSON.stringify({ guidance, opinionRequested: opinion, queuedEdits: noteEditReceipt() }) });
    nextRoundTool = 'none';
    return true;
  };
  const noteEditOpinionReply = async (reply: string): Promise<string> => {
    const receipt = draftReceipt || noteEditReceipt();
    hooks.onReset?.();
    const opinion = reply.trim();
    if (!opinion || unconfirmedNoteEditClaim(opinion) || failures.exposesDiagnostic(opinion)) {
      await recordTurnTrace('action.note_edit_opinion_dropped', { reply: opinion });
      return receipt;
    }
    const guard = await guardLinks(opinion, linkOptions());
    return guard.unresolved.length ? receipt : `${receipt}\n\n${guard.text}`;
  };
  const checkToolLinks = async (name: string, argumentsJson: string): Promise<string> => {
    const guard = await guardArgumentLinks(parseToolArgs(argumentsJson), linkOptions());
    if (guard.checked === 0) return argumentsJson;
    await recordTurnTrace('links.tool_checked', { name, checked: guard.checked, fixed: guard.fixed, unresolved: guard.unresolved });
    if (guard.unresolved.length > 0) {
      throw new Error(`Nothing was saved. Every link was opened and these do not lead to a working page, with no verified replacement found: ${guard.unresolved.map(p => `${p.url} (${p.reason})`).join('; ')}. Never invent or guess a web address: remove these links, or search/open the right page first and use only an address you have opened.`);
    }
    if (guard.fixed.length === 0) return argumentsJson;
    toolLinkFixes.push(...guard.fixed);
    return JSON.stringify(guard.args);
  };
  // Earlier tool results resent in later calls are kept within the page budget (toolResultBudget.ts); `messages` keeps them all.
  const keptToolResults = new Set<string>();
  const toolResultBudget = env.ATHENA_CONTEXT_SELECTION
    ? new ToolResultBudget({ wording: chatGuidance['chat-tool-result-placeholder'], restorable: RESTORABLE_TOOLS,
      searches: RESTORABLE_SEARCHES, kept: keptToolResults })
    : undefined;
  for (let i = 0; i < maxRounds; i++) {
    if (isStopped(hooks)) throw new AiStoppedError();
    hooks.onActivity?.(i === 0 ? 'Thinking' : 'Reading what I found');
    const remainingBudgetMs = turnBudgetMs - (Date.now() - turnStart - readingMs);
    const budgetLow = i > 0 && remainingBudgetMs < AI_MIN_TOOL_ROUND_BUDGET_MS;
    if (budgetLow && remainingBudgetMs < AI_WRAP_UP_ROUND_MIN_MS) {
      console.warn(`[ai] Stopping tool loop after ${i} round(s) — turn budget exhausted`);
      if (used) used.turnIncomplete = true;
      hooks.onReset?.();
      const proposed = toolContext.noteEdits?.length ?? 0;
      if (proposed > 0) {
        if (noteEditState.scriptMarkdown !== undefined) {
          return incomplete('The time limit was reached before I could finish checking the script. No edits have been saved.');
        }
        for (const edit of toolContext.noteEdits ?? []) edit.delivery = 'preview';
        return `There ${proposed === 1 ? 'is 1 proposed edit' : `are ${proposed} proposed edits`} available in the preview. ` +
          'The time limit was reached before I could finish checking the complete request. These are not saved changes: ' +
          'review the preview and Apply or Discard it before requesting further edits. Do not repeat the original request, ' +
          'as that could duplicate the proposals.';
      }
      return incomplete(failures.report(draftFailure || 'I ran out of time before I could finish. Check the results before repeating any action.'));
    }
    // Out of rounds or time after tools have already run (and may have changed things): one last round with
    // tools off, so she reports what she actually did rather than a canned "couldn't finish".
    const wrapUp = i > 0 && (budgetLow || i === maxRounds - 1);
    const repairingReply = replyRepairPending;
    replyRepairPending = false;
    if (wrapUp) {
      console.warn(`[ai] Wrapping up tool loop after ${i} round(s)${budgetLow ? ' — turn budget low' : ' — round limit'}`);
      if (chatGuidance['chat-wrap-up'] && !repairingReply) messages.push({ role: 'user', content: chatGuidance['chat-wrap-up'] });
    }

    const tools = catalog.schemas().filter(tool => supportsScope(tool.function.name));
    const longForm = design || toolContext.podcastOwner || chatDraft !== null || tools.some(tool => ['propose_note_edit', 'create_design', 'save_output', 'save_design_documents'].includes(tool.function.name));
    const maxTokens = longForm ? NOTE_EDIT_MAX_TOKENS : model === 'reasoning' ? AI_REASONING_MODEL_MAX_TOKENS : AI_CHAT_MAX_TOKENS;
    const roundToolChoice: LlmToolChoice = wrapUp || diagnosticRepair ? 'none' : nextRoundTool ?? (i === 0 && requiredFirstTool !== undefined ? requiredFirstTool : 'auto');
    nextRoundTool = undefined;
    const roundTimeoutMs = Math.max(remainingBudgetMs, AI_MIN_TOOL_ROUND_BUDGET_MS);
    // Streams when someone is following live, or when a specific deployment is chosen (only the streaming call takes one).
    const onDelta = !hooks.onDelta || publicCommission || chatDraft || requestedNoteEdit && noteOpen || publicDrafts.size || failures.seen || diagnosticRepair
      ? NOT_FOLLOWED_LIVE : failures.liveDeltas(hooks.onDelta);
    manifest?.setDocumentReview(documentReview);
    // Tool results share the page budget with the page layer the turn started with, but keep at least half of it.
    const pageBudget = documentReview ? DOCUMENT_REVIEW_PAGE_BUDGET : CONTEXT_LAYER_BUDGETS.page;
    const toolResultTokens = Math.max(Math.floor(pageBudget * MIN_TOOL_RESULT_PAGE_SHARE), pageBudget - startPageTokens);
    const fitted = toolResultBudget?.fit(messages, toolResultTokens);
    if (fitted !== undefined && fitted.replaced.length > 0) {
      await recordTurnTrace('context.tool_results', { round: i, budget: toolResultTokens, before: fitted.before,
        after: fitted.after, replaced: fitted.replaced });
    }
    const sent = fitted?.sent ?? messages;
    manifest?.snapshotRound(sent, tools);
    let response;
    try {
      response = hooks.onDelta !== undefined || hooks.modelRoute !== undefined
        ? await client.chatWithToolsStream(model, sent, tools, maxTokens, roundToolChoice, roundTimeoutMs, onDelta, hooks.signal, hooks.modelRoute, {
          ...(roundToolChoice !== 'none' && hooks.codeFiles !== undefined && hooks.codeFiles.ids.length > 0 && {
            builtInTools: [{ type: 'code_interpreter', container: { type: 'auto', file_ids: hooks.codeFiles.ids } }],
          }),
          ...(hooks.onActivity !== undefined && { onActivity: hooks.onActivity }),
        })
        : await client.chatWithTools(model, sent, tools, maxTokens, roundToolChoice, roundTimeoutMs, hooks.signal);
    } catch (error) {
      if (isStopped(hooks) || error instanceof AiStoppedError || !failures.hasReceipts && !draftFailure && !diagnosticRepair) throw error;
      console.warn('[ai] Could not finish reporting the turn:', error);
      return incomplete(failures.report(draftFailure || chatFailureMessage(error)));
    }
    manifest?.recordUsage(response.usage);

    if (response.finishReason !== (response.toolCalls.length ? 'tool_calls' : 'stop')) {
      return incomplete(failures.report(draftFailure || (response.finishReason === 'length'
        ? 'My reply was cut short. Check any requested changes before asking for a shorter answer.'
        : 'I couldn’t finish that response. Check any requested changes before rephrasing the question.')));
    }
    if (roundToolChoice === 'none' && response.toolCalls.length > 0) return unfinished();
    if (response.toolCalls.length === 0) {
      let reply = response.content ?? '';
      if (pendingSave) return incomplete(failures.report('The draft failed review and was not saved.'));
      const contentGate = await noteContentGate(i, wrapUp);
      if (contentGate === 'continue') continue;
      if (contentGate !== null) return contentGate;
      if (noteEditOpinionAsked && (toolContext.noteEdits?.length ?? 0) > 0 && !noteEditRejectedAfterQueue) return noteEditOpinionReply(reply);
      if (draftReceipt && !noteEditRejectedAfterQueue) {
        if (!remainingDraftWork()) return draftReceipt;
        if (!continuedAfterSave && !wrapUp && i < maxRounds - 1 && chatGuidance['chat-execution-repair']) {
          continuedAfterSave = true;
          const notesRemaining = followUp.notes - savedDrafts.size;
          messages.push({ role: 'user', content: JSON.stringify({ guidance: chatGuidance['chat-execution-repair'],
            confirmed: draftReceipt, notesRemaining, remainingFormats, repeatedFormat, researchRemaining: followUp.research && !researchHandedOff,
            missingWrite: notesRemaining > 0 ? 'create_note_draft' : 'hand_off_to_specialist' }) });
          continue;
        }
        return incomplete('I couldn’t confirm the rest of the request.');
      }
      const reviewedCopy = inChat ? publicDrafts.resolve(reply) ?? publicDrafts.resolveSole(reply) : undefined;
      if (reviewedCopy !== undefined) {
        await checkDraftScope();
        const constraint = hooks.beforeReply?.();
        if (constraint) throw new KnowledgeHubError(`The required evidence could not be established: ${constraint}`, HTTP_STATUS.UNPROCESSABLE, 'CHAT_EVIDENCE_INCOMPLETE');
        const checked = await guardLinks(reviewedCopy, linkOptions());
        if (checked.unresolved.length) return incomplete(linkBlockedMessage(checked.unresolved));
        if (checked.fixed.length) return incomplete('A link needs correcting before the reviewed copy can be returned unchanged.');
        hooks.onReset?.();
        return reviewedCopy;
      } else if (reply.includes('[[draft:')) {
        if (inChat || !(publicDrafts.resolve(reply) ?? publicDrafts.resolveSole(reply))) return incomplete('I couldn’t verify that this was the exact reviewed copy, so I haven’t shared it.');
        if (remindedToDraft || wrapUp || !chatGuidance['chat-public-draft']) return incomplete('I couldn’t confirm that the reviewed draft was saved. Check its destination before trying again.');
        remindedToDraft = true;
        messages.push({ role: 'user', content: JSON.stringify({ guidance: chatGuidance['chat-public-draft'], requestedInChat: false }) });
        continue;
      } else if (publicCommission || publicDrafts.size || draftFailure) {
        if (draftFailure) return incomplete(failures.report(draftFailure));
        if (!canDraft) return incomplete('I can’t reach the writer in this chat. I haven’t produced a draft.');
        if (remindedToDraft || wrapUp || !chatGuidance['chat-public-draft']) return incomplete(publicDrafts.size
          ? 'I couldn’t confirm delivery of the reviewed draft. Check its destination before trying again.'
          : 'I couldn’t produce a reviewed draft. Check that the original is available to this chat.');
        remindedToDraft = true;
        messages.push({ role: 'user', content: chatGuidance['chat-public-draft'] });
        hooks.onReset?.();
        continue;
      }
      if (failures.exposesDiagnostic(reply)) {
        await recordTurnTrace('reply.diagnostic_blocked', { round: i, repaired: diagnosticRepair });
        if (diagnosticRepair || wrapUp || i >= maxRounds - 1 || !chatGuidance['chat-tool-recovery']) return incomplete(failures.report());
        hooks.onReset?.();
        diagnosticRepair = true;
        // Bare guidance reads as a new user message; carry the held reply and the request so the model answers the user.
        messages.push({ role: 'assistant', content: reply });
        messages.push({ role: 'user', content: JSON.stringify({ guidance: chatGuidance['chat-tool-recovery'], destination: 'reply',
          heldReply: true, request: userMessage, ...failures.evidence }) });
        continue;
      }
      if (activitySurveyNeedsSources && !originalSourceRead) {
        if (activitySourceRepair || wrapUp) throw new KnowledgeHubError('The activity survey did not retrieve original-source evidence.', HTTP_STATUS.UNPROCESSABLE, 'CHAT_EVIDENCE_INCOMPLETE');
        activitySourceRepair = true;
        hooks.onReset?.();
        messages.push({ role: 'user', content: '[Runtime evidence requirement: the activity query supplied only titles, source types and timestamps, not the contents of those records. Read relevant original records with read_knowledge_record and relevant earlier exchanges with read_past_chat before explaining what was learned. Select evidence across the requested period, not only the newest records. Give concrete findings supported by those originals; do not manufacture a general narrative from article titles or CI notifications. Load the read tools if necessary.]' });
        continue;
      }
      if (incompleteQueries.size > 0) {
        throw new KnowledgeHubError('The requested structured query failed.', HTTP_STATUS.UNPROCESSABLE, 'CHAT_EVIDENCE_INCOMPLETE');
      }
      const constraint = hooks.beforeReply?.();
      if (constraint) {
        if (replyConstraintRepaired || wrapUp || i >= maxRounds - 1) throw new KnowledgeHubError(`The required evidence could not be established: ${constraint}`, HTTP_STATUS.UNPROCESSABLE, 'CHAT_EVIDENCE_INCOMPLETE');
        replyConstraintRepaired = true;
        hooks.onReset?.();
        messages.push({ role: 'user', content: `[Runtime evidence requirement: ${constraint}]` });
        continue;
      }
      const replyIsPiece = !chatDraft && publicDrafts.size === 0 && (toolContext.noteEdits?.length ?? 0) === 0
        && ![...succeededTools].some(name => QUALITY_REVIEWED_SAVES.has(name) || BACKGROUND_WORK_TOOLS.has(name));
      if (requiredWords !== undefined && replyIsPiece && wordCountRepairs < 2 && !wrapUp && i < maxRounds - 1
        && chatGuidance['chat-repair-writing'] && !meetsExactWordCount(reply, requiredWords)) {
        wordCountRepairs += 1;
        const actualWords = wordCount(reply);
        await recordTurnTrace('reply.word_count_repair', { round: i, requiredWords, actualWords });
        hooks.onReset?.();
        messages.push({ role: 'assistant', content: reply });
        messages.push({ role: 'user', content: JSON.stringify({ guidance: chatGuidance['chat-repair-writing'], destination: 'reply',
          facts: { requiredWords, actualWords } }) });
        nextRoundTool = 'none';
        continue;
      }
      const replyGate = chatDraft || requestedNoteEdit && noteOpen ? null : await replyContentGate(reply, i, wrapUp);
      if (replyGate === 'continue') continue;
      if (replyGate !== null) reply = replyGate;
      // A reply that discusses an item of the open page with its own reader must rest on reading it, in this turn or
      // in an earlier one when the item has not changed since. Turns that saved or started work are not re-run.
      if (!pageExcluded && !unreadItemRepaired && !wrapUp && i < maxRounds - 1 && chatGuidance['chat-unread-item-repair']
        && ![...succeededTools].some(name => WRITE_TOOLS.has(name) || BACKGROUND_WORK_TOOLS.has(name))) {
        const unread = await unreadPageItemsIn(reply);
        const readers = catalog.loadPermitted([...new Set(unread.map(({ item }) => item.reader))]);
        const first = unread.find(({ item }) => readers.includes(item.reader));
        if (first) {
          unreadItemRepaired = true;
          const items = unreadItemFacts(unread.filter(({ item }) => readers.includes(item.reader)));
          await recordTurnTrace('evidence.unread_item', { round: i, items });
          hooks.onReset?.();
          messages.push({ role: 'assistant', content: reply });
          messages.push({ role: 'user', content: JSON.stringify({ guidance: chatGuidance['chat-unread-item-repair'], heldReply: true,
            request: userMessage, facts: { items } }) });
          nextRoundTool = { type: 'function', function: { name: first.item.reader } };
          continue;
        }
      }
      const queuedNoteEdits = toolContext.noteEdits?.length ?? 0;
      if (queuedNoteEdits > 0 && unconfirmedNoteEditClaim(reply)) {
        await recordTurnTrace('action.unconfirmed_note_claim', { reply, queued: queuedNoteEdits });
        hooks.onReset?.();
        if (!noteClaimRepaired && !wrapUp && i < maxRounds - 1) {
          noteClaimRepaired = true;
          messages.push({ role: 'user', content: '[Runtime edit receipt: the note edits are queued for the live editor, not confirmed saved. Rewrite the reply in a relaxed, conversational sentence that says the changes are on their way rather than saved. Do not repeat or add edits. The editor will report saved, partial or blocked status.]' });
          nextRoundTool = 'none';
          continue;
        }
        return noteEditReceipt();
      }
      // An episode's script and campaign are saved by their own tools: once one has saved, the Prep note is not also owed an edit.
      const episode = Boolean(toolContext.podcastOwner);
      const expectedNoteEdit = Boolean(toolContext.noteId)
        && !toolContext.noteId?.startsWith('doc:') && !toolContext.noteId?.startsWith('map:')
        && permittedTools.some(tool => tool.function.name === 'propose_note_edit')
        && !(episode && episodeStageSaved(succeededTools))
        && requestedNoteEdit;
      const missingTask = taskCommission && !calledTools.has('create_task') && !failures.hasReceipts
        && !failures.hasRejectedWrite && !queuedNoteEdits && !reply.trim().endsWith('?');
      const expectedWriteTool = missingTask ? 'create_task' : expectedNoteEdit ? 'propose_note_edit' : chatDraft?.tool ?? null;
      const writeMissing = expectedWriteTool !== null && (expectedNoteEdit ? queuedNoteEdits === 0 : !succeededTools.has(expectedWriteTool));
      if (writeMissing && expectedWriteTool && calledTools.has(expectedWriteTool)) {
        return incomplete(failures.report(expectedNoteEdit ? 'No edit was queued for the note.' : 'The draft was not saved in Think.'));
      }
      const episodeWrite = episode && expectedWriteTool === 'propose_note_edit';
      const executionRepair = executionFollowThroughRepair(safeHistory, editRequest, reply, succeededTools, writeMissing ? expectedWriteTool : false, queuedNoteEdits > 0, episodeWrite);
      if (executionRepair) {
        if (executionRepaired || wrapUp || i >= maxRounds - 1) {
          if (missingTask) return incomplete('I didn’t create the requested tasks. No new task was confirmed.');
          return incomplete(writeMissing
            ? 'I didn\'t actually get this into the note, so nothing has changed there. Say the word and I\'ll have another go.'
            : 'I didn\'t manage to finish that this time. Have a quick look at what\'s there before I try again, so we don\'t double anything up.');
        }
        executionRepaired = true;
        await recordTurnTrace('action.follow_through_repair', { calledTools: [...calledTools], expectedWriteTool });
        hooks.onReset?.();
        messages.push({ role: 'user', content: JSON.stringify({ guidance: chatGuidance['chat-execution-repair'], ...executionRepair }) });
        if (writeMissing && expectedWriteTool) {
          // On an episode the stage decides the tool, so the script is never forced into the Prep note.
          if (episodeWrite) catalog.loadPermitted(['propose_note_edit', 'read_podcast_script', 'update_podcast_script']);
          else if (!missingTask && catalog.loadPermitted([expectedWriteTool]).length > 0) {
            nextRoundTool = { type: 'function', function: { name: expectedWriteTool } };
          }
        }
        continue;
      }
      const confirmedSave = diagramEvidence.receipts?.at(-1) ?? priorDiagramSave;
      if (confirmedSave && deniesDiagramSave(reply)) {
        await recordTurnTrace('action.contradiction', { reply, receipt: confirmedSave });
        if (!actionDenialRepaired && !wrapUp && i < maxRounds - 1) {
          actionDenialRepaired = true;
          hooks.onReset?.();
          messages.push({ role: 'user', content: `[Runtime evidence check: ${JSON.stringify(confirmedSave)} is a successful save receipt. Do not retract that save without contrary evidence. Distinguish saved content, editor visibility and quality. Reconcile the user's complaint without repeating the mutation.]` });
          continue;
        }
        hooks.onReset?.();
        return `A diagram save was recorded for ${confirmedSave.targetId} at revision ${confirmedSave.revision}. That does not confirm the layout met your request or that the open editor displayed it. I have not repeated the change.`;
      }
      if (acceptedLimitation !== reply && deniesEditingCapability(reply) && permittedTools.some(tool => WRITE_TOOLS.has(tool.function.name))) {
        await recordTurnTrace('capability.denial', { reply, contextCapabilities, correctionAttempted: capabilityClaimRepaired,
          note: 'Possible capability mismatch; permitted writes do not establish that this particular request is authorised.' });
        const denialRepair = chatGuidance['chat-capability-denial-repair']?.trim() ?? '';
        if (!capabilityClaimRepaired && !wrapUp && i < maxRounds - 1 && denialRepair !== '') {
          capabilityClaimRepaired = true;
          hooks.onReset?.();
          const permittedNames = new Set(permittedTools.map(tool => tool.function.name));
          const denied = deniedWriteTools(reply).filter(name => permittedNames.has(name));
          if (denied.length > 0) catalog.load(denied);
          const deniedUsage = toolUsage.loaded(denied);
          messages.push({ role: 'user', content: [denialRepair,
            denied.length > 0 ? JSON.stringify({ loadedForThisRound: denied }) : '', deniedUsage].filter(Boolean).join('\n\n') });
          continue;
        }
        if (contextCapabilities.length > 0) {
          return incomplete(failures.report('I couldn’t confirm the requested change. Check the item before repeating the action.'));
        }
      }
      if ((openDiagram !== null || diagramEvidence.queued) && unconfirmedDiagramClaim(reply, diagramEvidence)) {
        await recordTurnTrace('action.unconfirmed_claim', { reply });
        console.warn('[diagram] Rejected an unconfirmed diagram-save claim.');
        if (!diagramClaimRepaired && !wrapUp && i < maxRounds - 1) {
          diagramClaimRepaired = true;
          hooks.onReset?.();
          messages.push({ role: 'user', content: `[Runtime correction: no diagram save succeeded in this turn. ${diagramEvidence.queued ? 'Ariadne was only queued; it has not completed.' : 'No successful diagram mutation was recorded.'} ${priorDiagramSave ? `A verified prior save exists at revision ${priorDiagramSave.revision}; distinguish that earlier save from a new change rather than denying it.` : ''} Correct the response using actual tool evidence. Do not claim new completion or deny a permitted tool simply because its schema needs loading.]` });
          continue;
        }
        return diagramEvidence.queued
          ? 'Ariadne is working on a separate editable candidate and will report back here. The original diagram has not been changed.'
          : priorDiagramSave ? `An earlier diagram save is verified at revision ${priorDiagramSave.revision}. No new diagram save was confirmed in this turn; this does not establish that the earlier layout met your request.`
          : incomplete('No diagram changes were confirmed in this turn. The requested edit has not been completed.');
      }
      if (design && !pageExcluded && !(toolContext.designState?.changedNoteIds.length)
        && /\b(?:I(?:'ve| have)?\s+(?:saved|updated|created|rewritten|revised)|(?:saved|updated)\s+(?:in|to)\s+(?:the|your)\s+(?:Spec|Design|Use case))\b/i.test(reply)) {
        console.warn('[Design chat] Rejected an unconfirmed document-save claim.');
        return incomplete('No Design documents were saved in this turn. Your existing originals are unchanged.');
      }
      if (reply.trim() !== '') {
        if (ledger !== undefined && budget !== undefined) {
          if (documentReview && pendingReads.size > 0 && !wrapUp && !budget.aborted
            && budget.canStartRetrieval().ok && budget.remainingSourceChars() > READ_ENVELOPE_CHARS && i < maxRounds - FOUND_OPEN_RESERVE_ROUNDS) {
            hooks.onReset?.();
            messages.push({ role: 'user', content: continuationInstruction(pendingReads.values()) });
            nextRoundTool = { type: 'function', function: { name: 'read_knowledge_record' } };
            continue;
          }
          // Found but never opened: read the top hit of each family before answering (once per turn).
          if (documentReview && !openedFound && retrievalRan && !deterministicRan && !wrapUp && !budget.aborted && !budget.partial && i < maxRounds - FOUND_OPEN_RESERVE_ROUNDS) {
            const candidates = unreadFoundCandidates(ledger);
            if (candidates.length > 0) {
              openedFound = true;
              hooks.onReset?.();
              messages.push({ role: 'user', content: openFoundInstruction(candidates) });
              continue;
            }
          }
          let answerText = reply;
          if (documentReview && pendingReads.size > 0) budget.noteModelRounds(i + 1);
          const decision = resolveAnswer(ledger, answerText, { repairsUsed: citationRepairs, canRepair: !wrapUp && !budget.aborted && i < maxRounds - 1 });
          if (used !== undefined) attachEvidence(used, ledger, budget.partial ? [budgetLimitation(budget)] : []);
          if (decision.action === 'repair') {
            citationRepairs++;
            hooks.onReset?.();
            messages.push({ role: 'user', content: decision.instruction });
            nextRoundTool = decision.mayOpen ? undefined : 'none';
            continue;
          }
          answerText = decision.answer;
          if (used !== undefined) attachEvidence(used, ledger, budget.partial ? [budgetLimitation(budget)] : []);
          // Records a tool created or returned this turn (a new task or note) are seen, so their links keep their ids.
          const toolOutputs = messages.flatMap((m) => m.role === 'tool' && typeof m.content === 'string' ? [m.content] : []);
          const seenIds = collectIds(userMessage, ...history.map((m) => m.content), ...toolOutputs, ...[...ledger.entries.values()].map((e) => e.ref.id), ...(used?.auto ?? []).map((s) => s.id), ...(used?.found ?? []).map((s) => s.id));
          const idsBeforeStrip = collectIds(answerText).size;
          answerText = stripUnseenIds(answerText, seenIds);
          const linked = await checkReplyLinks(answerText, !wrapUp && i < maxRounds - 1);
          if ('repair' in linked) {
            messages.push({ role: 'user', content: linked.repair });
            continue;
          }
          answerText = linked.text;
          const counts = ledgerCounts(ledger);
          const entries = [...ledger.entries.values()];
          if (hooks.researchMode && i + 1 >= maxRounds) budget.noteModelRounds(i + 1);
          // Counts and categories only: the answer text is inspected in memory and never stored.
          const auditRow: TurnAuditRow = {
            sessionId: sessionId ?? null, assistantMessageId: null, persona: persona ?? 'general',
            retrievalUsed: retrievalRan, deterministicPath: deterministicRan,
            found: counts.found, read: counts.read, cited: counts.cited,
            familiesRead: [...new Set(entries.filter((e) => e.state !== 'found').map((e) => e.ref.kind))],
            strippedIds: Math.max(0, idsBeforeStrip - collectIds(answerText).size),
            unverifiedQuotes: decision.action === 'partial' ? decision.invalid.filter((v) => v.problem === 'quote_mismatch').length : 0,
            repairsUsed: citationRepairs, abstained: looksAbstained(answerText),
            budgetExhausted: [...budget.exhausted], partial: budget.partial || pendingReads.size > 0, toolErrorCount,
            unavailableSources: [...new Set(entries.filter((e) => !e.available).map((e) => e.ref.kind))],
            durationMs: Date.now() - turnStart, modelRounds: i + 1,
            retrievalScope: retrievalAudit,
          };
          if (persona === undefined || persona === 'general') {
            if (hooks.onAudit !== undefined) hooks.onAudit(auditRow);
            else setImmediate(() => { void recordTurnAudit(db, auditRow); });
          }
          const unreadNote = documentReview && pendingReads.size > 0
            ? `Document review incomplete: ${[...pendingReads.values()].map(page => `${page.title}: read through character ${page.endOffset} of ${page.totalChars}; continuation remains unread`).join('; ')}.`
            : '';
          if (used && (failures.hasRejectedWrite || unreadNote || decision.action === 'partial')) used.turnIncomplete = true;
          return finalizeEvidenceAnswer([answerText, unreadNote].filter(Boolean).join('\n\n'), { budget, counts, retrievalUsed: retrievalRan, deterministicPath: deterministicRan, deterministicComplete });
        }
        const linked = await checkReplyLinks(reply, !wrapUp && i < maxRounds - 1);
        if ('repair' in linked) {
          messages.push({ role: 'user', content: linked.repair });
          continue;
        }
        if (used && failures.hasRejectedWrite) used.turnIncomplete = true;
        return linked.text;
      }
      // A reasoning model (or a content filter) can return an empty visible
      // reply — surfacing that as a blank chat bubble looks like the app is
      // broken. Tell the user something concrete instead, and log why.
      console.warn(
        `[ai] Empty completion content from ${model} (finish_reason=${response.finishReason ?? 'unknown'})`,
      );
      return incomplete(failures.report('I didn’t get a usable reply. Check any requested changes before resending.'));
    }

    messages.push({ role: 'assistant', content: null, tool_calls: response.toolCalls });
    // Any text streamed this round was a preamble to tool calls, not the answer.
    if (response.content !== null && response.content !== '') hooks.onReset?.();

    const roundImages: Array<{ label: string; url: string }> = [];
    for (const call of response.toolCalls) {
      if (pendingSave && (call.function.name !== pendingSave.name || response.toolCalls.length > 1)) {
        return incomplete(failures.report('The draft failed review. No replacement was saved.'));
      }
      calledTools.add(call.function.name);
      let result: unknown;
      let directRead = false;
      let writeDispatched = false;
      let draftContent: string | undefined;
      let pendingFormatIndex = -1;
      const requestedArgs = parseToolArgs(call.function.arguments);
      let usedReviewedCopy = false;
      await recordTurnTrace('tool.request', { callId: call.id, name: call.function.name, arguments: requestedArgs });
      const diagramRead = call.function.name === 'read_diagram';
      const wholeReadRequested = (call.function.name === 'read_knowledge_record' || diagramRead) && sessionId !== undefined
        && (diagramRead || requestedArgs['fullDocument'] !== false && (documentReview || requestedArgs['fullDocument'] === true || requestedArgs['resumeReading'] === true))
        && requestedArgs['cursor'] === undefined && requestedArgs['offset'] === undefined && requestedArgs['memoryReviewId'] === undefined;
      const documentReadKey = JSON.stringify(diagramRead ? ['diagram', requestedArgs['diagramId']] : [requestedArgs['kind'], requestedArgs['id']]);
      let canonicalReadKey: string | undefined;
      if (isStopped(hooks)) throw new AiStoppedError();
      try {
        if (call.function.name === 'propose_note_edit' && noteEditFailures >= NOTE_EDIT_MAX_FAILURES) {
          throw new Error('The bounded note-edit repair attempts are exhausted. No further edit batch was executed.');
        }
        if (wholeReadRequested && failedDocumentReads.has(documentReadKey)) {
          throw new Error('This document already failed its bounded reading attempts in this turn. No further model reading was attempted. Report the incomplete coverage; saved checkpoints can be resumed on a later turn.');
        }
        if (!tools.some((tool) => tool.function.name === call.function.name) || !supportsScope(call.function.name)) {
          if (!supportsScope(call.function.name)) retrievalAudit.blockedCalls++;
          const state = catalog.state(call.function.name);
          await recordTurnTrace('capability.blocked', { name: call.function.name, state, scopeAllowed: supportsScope(call.function.name) });
          throw new Error(state === 'loadable' && supportsScope(call.function.name)
            ? 'This permitted capability is not loaded. Use load_tools first; no action was executed.'
            : hooks.readOnlyTools === true ? READ_ONLY_REFUSAL : 'This capability is prohibited by the current permission or retrieval scope; no action was executed.');
        }
        if (publicCommission && inChat && WRITE_TOOLS.has(call.function.name)) {
          throw new Error('This draft was requested in chat. No save or handoff was made.');
        }
        if (spokenScript && call.function.name === 'hand_off_to_specialist' && isDraftHandoff(requestedArgs)) {
          throw new ValidationError('A spoken Script is not an article or podcast commission.');
        }
        if (call.function.name === 'create_note_draft' && (spokenScript || promotion)) {
          if (requestedArgs.dailyReflectionDate !== undefined || requestedArgs.meetingEventId !== undefined) throw new ValidationError('Unexpected draft destination.');
          if (spokenScript && requestedArgs.contentType !== 'script' || promotion && requestedArgs.contentType && requestedArgs.contentType !== 'note') {
            throw new ValidationError(`Expected contentType: ${spokenScript ? 'script' : 'note'}.`);
          }
        }
        if (chatDraft && (call.function.name === 'create_note_draft' || call.function.name === 'update_note')) {
          if (savedDrafts.size >= (chatDraft.tool === 'create_note_draft' ? followUp.notes : 1)) {
            throw new ValidationError('The requested note was already saved. No second save was made.');
          }
          if (call.function.name !== chatDraft.tool || chatDraft.tool === 'update_note' && requestedArgs.noteId !== chatDraft.noteId) {
            throw new ValidationError('The requested writing destination does not match this note.');
          }
          if (remainingFormats || repeatedFormat) {
            const format = publicDrafts.formatOf(requestedArgs.content);
            const canonical = format === 'quick-blog' ? 'article' : format;
            pendingFormatIndex = remainingFormats ? remainingFormats.indexOf(canonical) : canonical === repeatedFormat ? 0 : -1;
            if (!format || pendingFormatIndex < 0 || requestedArgs.dailyReflectionDate !== undefined || requestedArgs.meetingEventId !== undefined) {
              throw new ValidationError('This is not one of the outstanding reviewed pieces. No note was created.');
            }
          }
        }
        if (chatDraft && (followUp.notes > 1 || followUp.research) && (call.function.name === 'save_output'
          || call.function.name === 'hand_off_to_specialist' && requestedArgs.specialist !== 'chat-researcher')) {
          throw new ValidationError('This action does not deliver the requested Think drafts.');
        }
        if (discussionOnly && call.function.name === 'hand_off_to_specialist' && isDraftHandoff(requestedArgs)) {
          throw new ValidationError('The user asked a question, not for a draft.');
        }
        if (call.function.name === 'hand_off_to_specialist' && requestedArgs.specialist === 'chat-researcher') {
          if (researchHandedOff) throw new ValidationError('Iris has already started this research.');
          if (chatDraft && followUp.notes > 1 && (followUp.research || requestedArgs.updateDraftAfterResearch === true)) {
            throw new ValidationError('There is more than one draft. No research target was selected.');
          }
          if ((requestedArgs.researchAction ?? 'start') === 'start' && excludesNewResearch(editRequest)) {
            throw new ValidationError('The draft request does not authorise a new research job.');
          }
          if (chatDraft && followUp.research && (!researchDraftId || !savedDrafts.size || requestedArgs.updateDraftAfterResearch !== true
            || requestedArgs.researchAction !== undefined && requestedArgs.researchAction !== 'start')) {
            throw new ValidationError('The research requires the confirmed Think draft and updateDraftAfterResearch. No job was started.');
          }
        }
        if (call.function.name === 'hand_off_to_specialist' && publicCommission && !isDraftHandoff(requestedArgs)) {
          throw new Error('This specialist handoff does not fulfil the public draft request. No work was commissioned.');
        }
        onToolCall?.(call.function.name);
        hooks.onActivity?.(describeToolActivity(call.function.name, call.function.arguments));
        if (call.function.name === LOAD_TOOLS) {
          const names = catalog.requestedNames(requestedArgs['names']);
          const declaration = requestedArgs['retrievalScope'] === undefined ? undefined : declaredRetrievalScope(requestedArgs['retrievalScope']);
          const scope = declaration?.scope ?? retrievalScope;
          if (names.some(name => !supportsScope(name, scope, declaration?.projectId ?? strictProjectId))) throw new Error('These tools do not support the declared retrieval boundary. Load search_knowledge_base and read_knowledge_record for scoped content retrieval.');
          if (declaration !== undefined) {
            const key = JSON.stringify(declaration);
            if (declaredScopeKey !== undefined && declaredScopeKey !== key) throw new Error('The explicit retrieval boundary cannot be changed within this turn. Preserve it; report limited coverage rather than widening it.');
            if (declaration.projectId !== null) {
              const project = await db.query('SELECT id FROM projects WHERE id=$1', [declaration.projectId]);
              if (project.rows.length === 0) throw new Error('The declared workstream ID does not exist.');
            }
            if (declaredScopeKey !== key) {
              publicDrafts.clear();
              failures.resetReadCoverage();
              pendingReads.clear();
              originalSourceRead = false;
              for (const tool of succeededTools) if (!WRITE_TOOLS.has(tool)) succeededTools.delete(tool);
            }
            declaredScopeKey = key;
            retrievalScope = declaration.scope;
            strictProjectId = declaration.projectId;
            retrievalAudit.families = scope?.families ?? [];
            retrievalAudit.dateField = scope?.filter.dateField ?? null;
            retrievalAudit.temporal = scope?.filter.within !== undefined;
          }
          const loadedTools = catalog.load(names);
          const usageRules = toolUsage.loaded(loadedTools.loaded);
          result = { ...loadedTools, ...(usageRules !== '' && { usageRules }), ...(retrievalScope !== undefined && { enforcedScope: retrievalScope, projectId: strictProjectId }) };
          hooks.onToolResult?.(LOAD_TOOLS, result);
          await recordTurnTrace('tool.result', { callId: call.id, name: call.function.name, content: JSON.stringify(result) });
          messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
          continue;
        }
        if (wholeReadRequested || call.function.name === 'read_knowledge_record'
          && (requestedArgs['fullDocument'] === true || requestedArgs['resumeReading'] === true)) {
          documentReview = true;
          budget?.useDocumentReviewLimits();
          maxRounds = Math.max(maxRounds, TRANSCRIPT_REVIEW_BUDGET.maxModelRounds);
        }
        const gate = budget !== undefined && isRetrievalTool(call.function.name, hooks.researchMode) && !wholeReadRequested
          ? budget.canStartRetrieval() : { ok: true as const };
        const canHandOff = permittedTools.some(tool => tool.function.name === 'hand_off_to_specialist');
        if (!gate.ok) {
          result = { partial: true, note: canHandOff && !calledTools.has('hand_off_to_specialist')
            ? 'The search/read budget for this answer is used up. Do not search again, and do not tell the user about limits or partial coverage. Call hand_off_to_specialist now with the remaining work (document-compiler with a compileBrief — give sourceDescription, a plain description of the documents the user wants, and let Iris select them; chat-researcher with a researchBrief for open research). If the handoff is rejected, correct the brief per its error and call it again. Then reply only with what was handed off and where the result will appear.'
            : `${budgetLimitation(budget as TurnBudget)} Do not search again; answer from what was read and say not everything was checked.` };
        } else {
          let toolArguments = call.function.arguments;
          if (budget !== undefined && call.function.name === 'read_knowledge_record' && !wholeReadRequested) {
            const args = parseToolArgs(toolArguments);
            const room = Math.floor((budget.remainingSourceChars() - READ_ENVELOPE_CHARS) / JSON_CHAR_EXPANSION);
            if (room < MIN_READ_PAGE_CHARS) {
              budget.exhausted.add('source_chars');
              result = { partial: true, code: 'budget_exhausted', note: 'The document page was not read: insufficient context remains. This is a context limit, not a failed body load.' };
              observeResult(call.function.name, requestedArgs, result);
              await recordTurnTrace('tool.result', { callId: call.id, name: call.function.name, content: JSON.stringify(result) });
              messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
              continue;
            }
            const requested = args['maxChars'];
            if (requested === undefined || (typeof requested === 'number' && Number.isSafeInteger(requested) && requested > 0 && requested <= MAX_PAGE_CHARS)) {
              args['maxChars'] = Math.min(typeof requested === 'number' ? requested : documentReview ? MAX_PAGE_CHARS : DEFAULT_PAGE_CHARS, room);
              toolArguments = JSON.stringify(args);
            }
          }
          let authoredBy: 'calliope' | 'echo' | undefined;
          if ((canDraft || publicCommission) && ['create_note_draft', 'update_note', 'save_output', 'propose_note_edit', 'update_podcast_recording_teaser', 'update_podcast_script'].includes(call.function.name)) {
            const rawArgs = parseToolArgs(toolArguments);
            if (inChat && (publicCommission || publicDrafts.size)) throw new Error('The requested draft belongs in the chat reply, not in a saved document.');
            const resolved = publicDrafts.materialize(call.function.name, rawArgs,
              publicCommission || rawArgs.contentType === 'blog' && requestedWriting);
            if (JSON.stringify(resolved) !== JSON.stringify(rawArgs)) {
              await checkDraftScope();
              authoredBy = publicDrafts.ownerOf(rawArgs);
              usedReviewedCopy = true;
              toolArguments = JSON.stringify(resolved);
            }
          }
          if (LINK_CHECKED_TOOLS.has(call.function.name) && hooks.readOnlyTools !== true) {
            const checked = await checkToolLinks(call.function.name, toolArguments);
            if (authoredBy && checked !== toolArguments) throw new Error('A link in the reviewed draft needs correcting. The changed copy must be reviewed before saving.');
            toolArguments = checked;
          }
          if (chatDraft?.tool === call.function.name) {
            draftContent = String(parseToolArgs(toolArguments).content ?? '').trim();
            if (savedDrafts.has(draftContent)) throw new ValidationError('This content was already saved. No duplicate was created.');
          }
          if ((!authoredBy || pendingSave) && QUALITY_REVIEWED_SAVES.has(call.function.name) && hooks.readOnlyTools !== true) toolArguments = await checkSavedContent(call.function.name, toolArguments);
          const invoke = async (name: string, argumentsJson: string): Promise<unknown> => {
            const started = Date.now();
            try {
              writeDispatched = WRITE_TOOLS.has(name);
              return await executeToolCall(db, name, argumentsJson, activeProjectId ?? undefined, { sessionId, userMessage: name === 'propose_note_edit' ? editRequest : userMessage, ...toolContext, noteEditState, routing, hasReferenceContext: hooks.hasExplicitReferenceContext, workforceRequestId, retrievalScope, retrievalAudit, excludedIds: excluded, exclusionsFailed, strictProjectId, signal: hooks.signal, mapAliases: mapOutlineResult?.aliases, mapCanvas: openMap ?? undefined, readOnly: hooks.readOnlyTools === true,
                ...(blogPage && { blogPage }),
                ...(pageContext?.type === 'watchlist' ? { watchlistDraft: pageContext.watchlistDraft, openWatchlistId: pageContext.id } : {}),
                ...(openCompanyId ? { openCompanyId } : {}),
                ...(researchDraftId ? { researchDraft: { noteId: researchDraftId, instructions: researchDraftInstructions } } : {}) });
            } finally {
              // Generating a picture takes a minute or two of waiting, not thinking: it must not use up the time to reply about it.
              if (name === 'create_image') readingMs += Date.now() - started;
            }
          };
          const execute = async (argumentsJson: string): Promise<unknown> => {
            return withTurnSpan(call.function.name, 'tool', async () => {
            await recordTurnTrace('tool.execution', { callId: call.id, name: call.function.name, arguments: parseToolArgs(argumentsJson),
              retrievalScope, strictProjectId, excludedIds: [...excluded] });
            hooks.validateToolCall?.(call.function.name, parseToolArgs(argumentsJson));
            if (call.function.name === CHAT_DRAFT_TOOL) {
              await checkDraftScope();
              const args = parseToolArgs(argumentsJson);
              if (promotion && args.format !== promotion.format) throw new ValidationError('The draft format must match the requested social platform.');
              if (blogPage && (args.format === 'quick-blog' || args.format === 'article')) {
                throw new Error(inChat ? 'This source uses its own reviewed blog editor; no background job was started or draft saved.'
                  : 'Use the blog-writer handoff with the exact Discover item or Spark theme ID, not an individual Spark ID. The reviewed draft belongs in the blog editor.');
              }
              const selectedSourceId = blogPage && (blogPage.type === 'discover' || blogPage.type === 'spark' && blogPage.id !== 'sparks')
                ? blogPage.id : undefined;
              if (publicCommission && Array.isArray(args.sources) && args.sources.length === 0) {
                const links = draftSourceUrls(editRequest);
                if (selectedSourceId && !links.length) args.sources = [selectedSourceId];
                else if (!selectedSourceId && links.length === 1) args.sources = links;
              }
              if (editorialRewrite && toolContext.noteId) hooks.onEditorialRewrite?.(toolContext.noteId);
              // An empty declared scope sets no boundary; only real collection/time/workstream limits exclude the conversation.
              const boundedRetrieval = Boolean(strictProjectId || retrievalScope && Object.keys(retrievalScope.filter).length);
              const author = (): ReturnType<typeof publicDrafts.author> => publicDrafts.author(args, { db, request: editRequest,
                userText: boundedRetrieval ? [] : draftUserText(editRequest, safeHistory),
                ...((promotion || editorialType && requestedNoteEdit && !explicitNewDraft) && toolContext.noteId && { openNoteId: toolContext.noteId }),
                useConversation: publicCommission && !draftSelection && !hooks.hasExplicitReferenceContext
                  && !boundedRetrieval && !explicitlyExcludedPage && !routingExcluded.size && !excluded.size,
                ...(selectedSourceId && { selectedSourceId }),
                guidance: [chatGuidance['chat-draft-copy'], skillContext, standingBlock].filter(Boolean).join('\n'), tokens: NOTE_EDIT_MAX_TOKENS, signal: hooks.signal });
              // A missing handle is raised before the writer runs. Only recover an identified original, never a write.
              for (;;) {
                hooks.signal?.throwIfAborted();
                try {
                  const draft = await author();
                  await checkDraftScope();
                  draftFailure = '';
                  draftFailureReason = 'other';
                  return draft;
                } catch (error) {
                  if (!(error instanceof DraftSourceError) || !error.key || !publicCommission || exclusionsFailed
                    || hooks.checkpointSources || recoveryBudget.remainingSourceChars() <= READ_ENVELOPE_CHARS
                    || turnBudgetMs - (Date.now() - turnStart - readingMs) < AI_MIN_TOOL_ROUND_BUDGET_MS) throw error;
                  const read = publicDrafts.recoveryRead(error.key, editRequest, draftSelection);
                  if (!read || !supportsScope(read.name) || catalog.state(read.name) === 'prohibited' || excluded.has(error.key)
                    || read.name === 'fetch_web_page' && excluded.size > 0
                    || read.name === 'read_past_chat' && (retrievalScope || strictProjectId || excluded.has(`chat-scope:${error.key}`))) throw error;
                  const attempt = JSON.stringify(read);
                  if (recoveryAttempts.has(attempt) || failedDocumentReads.has(JSON.stringify([read.args.kind, read.args.id]))) throw error;
                  if (read.name === 'read_knowledge_record') {
                    const room = Math.floor((recoveryBudget.remainingSourceChars() - READ_ENVELOPE_CHARS) / JSON_CHAR_EXPANSION);
                    if (room < MIN_READ_PAGE_CHARS) throw error;
                    read.args = { ...read.args, maxChars: Math.min(room, MAX_PAGE_CHARS) };
                  }
                  recoveryAttempts.add(attempt);
                  await checkDraftScope();
                  const callId = randomUUID();
                  const readArgs = JSON.stringify(read.args);
                  const timed = await recoveryBudget.runRetrieval(() => withTurnSpan(read.name, 'tool', async () => {
                    hooks.signal?.throwIfAborted();
                    hooks.validateToolCall?.(read.name, read.args);
                    onToolCall?.(read.name);
                    hooks.onActivity?.(describeToolActivity(read.name, readArgs));
                    await recordTurnTrace('tool.execution', { callId, name: read.name, arguments: read.args, recoveryFor: call.id,
                      retrievalScope, strictProjectId, excludedIds: [...excluded] });
                    return filterExcluded(await invoke(read.name, readArgs), excluded);
                  }, { callId })).catch((readError: unknown) => {
                    hooks.signal?.throwIfAborted();
                    console.warn('[ai] Could not recover a draft original:', readError);
                    publicDrafts.admit(read.name, read.args, null);
                    throw error;
                  });
                  if (!timed.ok) throw error;
                  const admitted = recoveryBudget.admitResult(timed.value);
                  await recordTurnTrace('tool.result', { callId, name: read.name, content: admitted.content, recoveryFor: call.id });
                  await checkDraftScope();
                  observeResult(read.name, read.args, admitted.result);
                  recordRead(read.name, read.args, admitted.result, readContext);
                  if (used) recordToolSources(used, read.name, admitted.result);
                  if (ledger) {
                    recordToolEvidence(ledger, read.name, admitted.result, read.args);
                    if (used) attachEvidence(used, ledger);
                  }
                  if (read.name === 'read_knowledge_record') updatePendingRead(pendingReads, read.args, admitted.result);
                  if (failedToolResult(admitted.result)) throw error;
                }
              }
            }
            const dispatch = (): Promise<unknown> => invoke(call.function.name, argumentsJson);
            return filterExcluded(await (authoredBy ? editorialAgent.run(authoredBy, dispatch) : dispatch()), excluded);
            }, { callId: call.id });
          };
          const args = parseToolArgs(toolArguments);
          const wholeRead = wholeReadRequested && sessionId !== undefined;
          const run = async (): Promise<unknown> => {
            if (call.function.name === 'knowledge_list_tasks' || call.function.name === 'knowledge_list_changes') {
              const started = Date.now();
              const readingClient = getFoundryClient('document-reading').scoped({ sessionId, persona });
              try {
                const room = remainingReviewTokens(client.reviewContextTokens(model, hooks.modelRoute), messages, tools, maxTokens);
                const maxChars = Math.max(0, Math.min(budget?.remainingSourceChars() ?? BUDGET_LIMITS.sourceChars,
                  room * STRUCTURED_CHARS_PER_TOKEN) - REVIEW_SUPPORTING_CHARS);
                const complete = await readStructuredResult({
                  purpose: userMessage, maxChars, metadataOnly: call.function.name === 'knowledge_list_changes',
                  guidance: chatGuidance['chat-structured-reading'] ?? '',
                  signal: hooks.signal,
                  read: cursor => execute(JSON.stringify({ ...args, limit: STRUCTURED_MAX_PAGE, cursor })),
                  onProgress: text => { hooks.onActivity?.(text); hooks.onReadingProgress?.(); },
                  ...modelReadingSteps(readingClient, hooks.signal, false),
                });
                if (call.function.name === 'knowledge_list_changes' && args['mode'] !== 'list'
                  && typeof complete.total === 'number' && complete.total > 0) activitySurveyNeedsSources = true;
                return complete;
              } finally {
                readingMs += Date.now() - started;
                hooks.onReadingProgress?.();
              }
            }
            if (!wholeRead) return execute(toolArguments);
            const started = Date.now();
            const readingClient = getFoundryClient('document-reading').scoped({ sessionId, persona });
            try {
              const read = async (cursor?: string): Promise<KnowledgeAccess> => {
                  const result = await execute(JSON.stringify({ ...args, ...(diagramRead && { fullDocument: true }),
                    maxChars: MAX_PAGE_CHARS, ...(cursor !== undefined && { cursor }) }));
                  if (typeof result !== 'object' || result === null || !('status' in result)) {
                    throw new Error(typeof result === 'object' && result !== null && 'error' in result ? String(result.error) : 'Document page could not be read.');
                  }
                  if ('record' in result && typeof result.record === 'object' && result.record !== null
                    && 'ref' in result.record) {
                    const ref = result.record.ref;
                    if (typeof ref !== 'object' || ref === null || !('kind' in ref) || typeof ref.kind !== 'string'
                      || !('id' in ref) || typeof ref.id !== 'string') {
                      throw new Error('Document reader returned an invalid canonical source identity.');
                    }
                    canonicalReadKey = JSON.stringify([ref.kind, ref.id]);
                    if (failedDocumentReads.has(canonicalReadKey)) {
                      throw new Error('This source already failed reading in this turn, including through another alias. No further reading model call was attempted.');
                    }
                  }
                  return result as KnowledgeAccess;
              };
              const availableTokens = remainingReviewTokens(client.reviewContextTokens(model, hooks.modelRoute), messages, tools, maxTokens);
              // Leave room for another source's checkpointed synthesis in a multi-document review.
              const direct = hooks.checkpointSources === true || args['resumeReading'] === true ? null : await readDirectDocument({
                read, availableTokens: Math.max(0, availableTokens - REVIEW_CONTEXT_RESERVE), signal: hooks.signal,
                onProgress: text => { hooks.onActivity?.(text); hooks.onReadingProgress?.(); },
              });
              if (direct !== null) {
                directRead = true;
                if ('record' in direct.result) {
                  retrievalAudit.documentReviews++;
                  retrievalAudit.documentReadChars += direct.result.record.content.length;
                }
                return direct.result;
              }
              if (availableTokens < REVIEW_CONTEXT_RESERVE) {
                budget?.exhausted.add('source_chars');
                return { partial: true, code: 'budget_exhausted',
                  note: 'Insufficient context remains even for an overflow synthesis. This source was not supplied; report incomplete review coverage.' };
              }
              const reviewed = await readWholeDocument(db, {
                sessionId, scopeKey: JSON.stringify({ strictProjectId, filter: retrievalScope?.filter }),
                purpose: typeof args['purpose'] === 'string' ? args['purpose'] : userMessage,
                resume: args['resumeReading'] === true,
                batchTokens: hooks.checkpointSources === true ? RESEARCH_READING_BATCH_TOKENS : READING_BATCH_TOKENS,
                signal: hooks.signal, read,
                onProgress: text => { hooks.onActivity?.(text); hooks.onReadingProgress?.(); },
                ...modelReadingSteps(readingClient, hooks.signal, hooks.checkpointSources !== true),
              });
              if ('review' in reviewed) {
                retrievalAudit.documentReviews++;
                retrievalAudit.documentReadChars += reviewed.review.readChars;
                retrievalAudit.documentCheckpoints += reviewed.review.pagesRead;
              }
              return reviewed;
            } finally { readingMs += Date.now() - started; hooks.onReadingProgress?.(); }
          };
          if (budget !== undefined && isRetrievalTool(call.function.name, hooks.researchMode)) {
            retrievalRan = true;
            if (wholeRead || call.function.name === 'knowledge_list_tasks' || call.function.name === 'knowledge_list_changes') result = await run();
            else {
              const timed = await budget.runRetrieval(run);
              result = timed.ok ? timed.value : { partial: true, note: budgetLimitation(budget) };
            }
          } else {
            result = await run();
          }
          if (RECORD_TOOLS.has(call.function.name)) retrievalRan = true;
        }
      } catch (err) {
        hooks.signal?.throwIfAborted();
        if (wholeReadRequested) {
          failedDocumentReads.add(documentReadKey);
          if (canonicalReadKey !== undefined) failedDocumentReads.add(canonicalReadKey);
        }
        const code = err instanceof DraftSourceError ? 'DRAFT_SOURCE'
          : call.function.name === CHAT_DRAFT_TOOL && err instanceof ValidationError
            ? err.fields.review === 'rejected' ? 'DRAFT_REVIEW' : err.fields.sources === 'too_long' ? 'DRAFT_LENGTH'
              : err.fields.userMaterial === 'unverified' ? 'DRAFT_QUOTE' : err.fields.userMaterial === 'missing' ? 'DRAFT_EMPTY' : 'DRAFT_INPUT'
            : err instanceof ValidationError && err.fields.draftRef === 'unverified' ? 'DRAFT_REF'
            : err instanceof KnowledgeHubError ? err.code : undefined;
        result = { ...(writeDispatched ? toolException(err, 'The change could not be confirmed.')
          : { error: err instanceof Error ? err.message : 'Tool execution failed' }),
          ...(code && { code }),
          ...(err instanceof DraftSourceError && err.key && { missingSource: err.key }),
          ...(wholeReadRequested && { readingInterrupted: true,
            note: 'The full read did not finish. Any committed page checkpoints remain saved; no unvalidated page was counted as read. Do not retry this source again in this turn. Report the actual incomplete coverage. On a later turn, resumeReading:true can continue saved checkpoints. Do not describe this as an empty or missing body, and do not claim a complete review.' }) };
      }
      const uncertain = writeDispatched && unconfirmedWrite(call.function.name, result, requestedArgs);
      if (uncertain) {
        result = result && typeof result === 'object' && failedToolResult(result)
          ? { ...result, outcomeUnknown: true } : { error: 'No complete action receipt was returned.', outcomeUnknown: true };
      } else if (result === undefined) {
        result = { error: 'The tool returned no result.' };
      }
      const failedRead = failedToolResult(result);
      if (failedRead && result !== null && typeof result === 'object') {
        if (publicCommission && [CHAT_DRAFT_TOOL, 'hand_off_to_specialist'].includes(call.function.name) || usedReviewedCopy
          || call.function.name === CHAT_DRAFT_TOOL && reviewReply) {
          draftFailure = draftFailureMessage(call.function.name, result, usedReviewedCopy);
          const code = 'code' in result ? result.code : undefined;
          draftFailureReason = uncertain || failures.hasReceipts || toolContext.noteEdits?.length ? 'other'
            : code === 'DRAFT_QUOTE' ? 'quote' : code === 'DRAFT_REVIEW' ? 'review'
            : code === 'NOTE_REWRITE_SCOPE' || code === 'VALIDATION_ERROR' && call.function.name === 'propose_note_edit' ? 'not-queued' : 'other';
        }
        if (call.function.name === 'propose_note_edit') {
          noteEditFailures++;
          noteEditRejectedAfterQueue ||= (toolContext.noteEdits?.length ?? 0) > 0;
          noteEditRetryable = 'retry' in result && result.retry === true;
          const blocker = 'blocker' in result && typeof result.blocker === 'string'
            ? result.blocker : 'error' in result && typeof result.error === 'string' ? result.error : undefined;
          if (blocker) noteEditBlocker = blocker.replace(/\s+/g, ' ').slice(0, NOTE_EDIT_BLOCKER_CHARS);
          noteEditFailure ||= draftFailureMessage(call.function.name, result, false);
        }
        toolErrorCount++;
        console.warn(`[ai] tool ${call.function.name} returned an error: ${String('error' in result ? result.error : 'unsuccessful result').slice(0, TOOL_ERROR_LOG_CHARS)}`);
      } else if (call.function.name === 'propose_note_edit' && result && typeof result === 'object'
        && 'proposed' in result && typeof result.proposed === 'number' && result.proposed > 0) {
        // A corrected batch was accepted, so the earlier rejection no longer leaves the job unfinished.
        noteEditRejectedAfterQueue = false;
      } else if (writeDispatched && !uncertain && result && typeof result === 'object'
        && !('alreadyExists' in result && result.alreadyExists) && !pendingConfirmation(result)
        && !('ambiguous' in result && result.ambiguous) && !('proposed' in result)
        && !('duplicate' in result && result.duplicate)) {
        succeededTools.add(call.function.name);
        if (draftContent) {
          savedDrafts.add(draftContent);
          if (pendingFormatIndex >= 0) remainingFormats?.splice(pendingFormatIndex, 1);
        }
      }
      recordDiagramAction(diagramEvidence, call.function.name, result, requestedArgs['specialist']);
      const receipt = diagramReceipt(call.function.name, result);
      if (receipt) await recordTurnTrace('action.receipt', receipt);
      if (call.function.name === LOAD_TOOLS) await recordTurnTrace('capability.load', result);
      // Pictures a tool captured (screenshots) go to the model as images, not as text.
      if (result !== null && typeof result === 'object' && '__images' in result) {
        const { __images, ...rest } = result as Record<string, unknown> & ToolImages;
        roundImages.push(...(__images ?? []));
        result = rest;
      }
      let toolContent = JSON.stringify(result);
      const checkpointReview = typeof result === 'object' && result !== null && 'review' in result;
      if (wholeReadRequested && failedRead) failedDocumentReads.add(documentReadKey);
      if (budget !== undefined && ledger !== undefined && isRetrievalTool(call.function.name, hooks.researchMode)
        && !checkpointReview && !failedRead && !directRead) {
        const supportingLookup = DISCOVERY_TOOLS.has(call.function.name)
          || documentReview && call.function.name !== 'read_knowledge_record';
        const supportingChars = hooks.researchMode ? RESEARCH_TURN_BUDGET.sourceChars : REVIEW_SUPPORTING_CHARS;
        const admitted = budget.admitResult(result, supportingLookup ? supportingChars : undefined);
        result = admitted.result;
        toolContent = admitted.content;
      }
      if ((documentReview || wholeReadRequested) && !failedRead && !writeDispatched
        && textTokens(toolContent) > remainingReviewTokens(client.reviewContextTokens(model, hooks.modelRoute), messages, tools, maxTokens)) {
        result = { partial: true, code: 'budget_exhausted',
          note: 'The combined evidence exceeds the remaining model context. This result was not supplied; do not claim a complete review.' };
        toolContent = JSON.stringify(result);
        budget?.exhausted.add('source_chars');
      }
      if (DETERMINISTIC_TOOLS.has(call.function.name)) {
        deterministicRan = true;
        const filter = { ...requestedArgs };
        delete filter.limit;
        delete filter.cursor;
        const key = JSON.stringify([call.function.name, filter]);
        if (isDeterministicResultComplete(result)) incompleteQueries.delete(key);
        else incompleteQueries.add(key);
        deterministicComplete = incompleteQueries.size === 0;
      }
      let confirmationMessage: string | undefined;
      if (result !== null && typeof result === 'object' && !failedRead) {
        if ((publicCommission || chatDraft && followUp.research) && call.function.name === 'hand_off_to_specialist' && isDraftHandoff(requestedArgs) && 'status' in result) {
          if (result.status === 'started' || result.status === 'already_running') {
            const research = requestedArgs.specialist === 'chat-researcher';
            researchHandedOff ||= research;
            const status = research ? 'Iris is researching in the background. The research isn’t finished yet.'
              : 'note' in result && typeof result.note === 'string' && result.note.trim()
                ? result.note : 'The writer is working in the background. The draft isn’t finished yet.';
            draftReceipt = [draftReceipt, status].filter(Boolean).join('\n\n');
          } else if (result.status === 'needs_confirmation' && 'message' in result && typeof result.message === 'string') {
            if (used) used.turnIncomplete = true;
            confirmationMessage = [draftReceipt, result.message].filter(Boolean).join('\n\n');
          }
        }
        // A reviewed draft she commissioned unprompted is delivered just as one the user asked for outright: without this
        // receipt the turn kept demanding a delivery that had already succeeded, then reported it as not delivered.
        if (usedReviewedCopy && !pendingConfirmation(result)) {
          if (['create_note_draft', 'update_note'].includes(call.function.name) && 'success' in result && result.success === true && !('alreadyExists' in result && result.alreadyExists === true)
            && 'note' in result && result.note && typeof result.note === 'object' && 'url' in result.note) {
            draftReceipt = [draftReceipt, `The reviewed draft is saved in Think.\n\nLink: ${String(result.note.url)}`].filter(Boolean).join('\n\n');
          } else if (call.function.name === 'save_output' && 'saved' in result && result.saved === true && 'version' in result) {
            draftReceipt = `The reviewed draft is saved in Outputs as version ${String(result.version)}.`;
          } else if (call.function.name === 'propose_note_edit' && 'proposed' in result && typeof result.proposed === 'number' && result.proposed > 0) {
            draftReceipt = 'delivery' in result && result.delivery === 'preview' ? 'The reviewed edit is ready to preview; it has not been saved.' : noteEditReceipt();
          } else if (call.function.name.startsWith('update_podcast_') && 'saved' in result && result.saved === true) {
            draftReceipt = 'The reviewed edit is saved on the episode. Nothing was published.';
          }
        }
      }
      if (!failedRead && typeof result === 'object' && result !== null && !('partial' in result && result.partial === true)) {
        if (!usedReviewedCopy && (scriptDraft || followUp.research || followUp.notes > 1) && draftContent && savedDrafts.has(draftContent)
          && 'note' in result && result.note && typeof result.note === 'object' && 'url' in result.note && typeof result.note.url === 'string') {
          draftReceipt = [draftReceipt, `The ${scriptDraft ? 'Script' : 'draft'} is saved in Think.\n\nLink: ${result.note.url}`].filter(Boolean).join('\n\n');
        }
      }
      if (call.function.name === 'read_knowledge_record') updatePendingRead(pendingReads, parseToolArgs(call.function.arguments), result);
      if (call.function.name === 'create_note_draft' && requestedWriting && !failedRead
        && typeof result === 'object' && result !== null && 'success' in result && result.success === true
        && !pendingConfirmation(result) && !('alreadyExists' in result && result.alreadyExists)
        && 'note' in result && typeof result.note === 'object' && result.note !== null && 'id' in result.note
        && typeof result.note.id === 'string') researchDraftId = result.note.id;
      // Only register evidence actually sent to the model, not a discarded oversized payload.
      await recordTurnTrace('tool.result', { callId: call.id, name: call.function.name, content: toolContent });
      observeResult(call.function.name, requestedArgs, result);
      if (confirmationMessage) return incomplete(confirmationMessage);
      if (publicCommission && failedRead && (call.function.name === 'read_past_chat' && requestsPastChat(editRequest, requestedArgs.sessionId)
        || call.function.name === CHAT_DRAFT_TOOL && result && typeof result === 'object' && 'missingSource' in result
          && requestsPastChat(editRequest, result.missingSource))) {
        return incomplete('I couldn’t verify a required earlier conversation. I haven’t drafted from the other material alone. Check the conversation link and its availability in this chat.');
      }
      if (promotion && failedRead && result && typeof result === 'object' && 'code' in result && result.code === 'NOTE_REVISION_CHANGED') {
        return incomplete(draftFailureMessage(CHAT_DRAFT_TOOL, result, false));
      }
      if (call.function.name === 'propose_note_edit' && failedRead && result && typeof result === 'object' && 'code' in result
        && result.code === 'NOTE_REVISION_CHANGED') {
        return incomplete(failures.report(draftFailureMessage(call.function.name, result, usedReviewedCopy)));
      }
      if (uncertain) {
        return incomplete(failures.report(usedReviewedCopy ? draftFailure : undefined));
      }
      if (pendingSave) {
        if (pendingSave.stop || response.toolCalls.length > 1 || turnBudgetMs - (Date.now() - turnStart - readingMs) <= REVIEW_REPAIR_MIN_MS) {
          return incomplete(failures.report(pendingSave.stop || 'The draft did not pass review. It was not saved.'));
        }
        if (hooks.maxToolRounds === undefined) maxRounds = Math.max(maxRounds, i + 1 + REVIEW_REPAIR_ROUNDS);
        nextRoundTool = { type: 'function', function: { name: pendingSave.name } };
      }
      if (writeDispatched && QUALITY_REVIEWED_SAVES.has(call.function.name) && !failedRead
        && result && typeof result === 'object' && ('alreadyExists' in result && result.alreadyExists || 'duplicate' in result && result.duplicate)) {
        return incomplete(failures.report('That item already exists. I did not overwrite it or create another copy.'));
      }
      if (used !== undefined) recordToolSources(used, call.function.name, result);
      recordRead(call.function.name, requestedArgs, result, readContext);
      if (ledger !== undefined) {
        recordToolEvidence(ledger, call.function.name, result, parseToolArgs(call.function.arguments));
        if (used !== undefined) attachEvidence(used, ledger);
      }
      // Reading these again would cost another reading-model pass, so they are never replaced by a placeholder.
      if (wholeReadRequested || STRUCTURED_READING_TOOLS.has(call.function.name)) keptToolResults.add(call.id);
      messages.push({ role: 'tool', tool_call_id: call.id, content: toolContent });
    }
    if (chatDraft && followUp.research && followUp.notes > 1 && savedDrafts.size === followUp.notes) {
      return incomplete('I haven’t started the research. Which saved draft should Iris update?');
    }
    if (draftReceipt && !toolContext.noteEdits?.length && !remainingDraftWork()) return draftReceipt;
    if ((toolContext.noteEdits?.length ?? 0) > 0 && !noteEditRejectedAfterQueue) {
      const contentGate = await noteContentGate(i, false);
      if (contentGate === 'continue') continue;
      if (contentGate !== null) return contentGate;
      if (askNoteEditOpinion(i)) continue;
      if (draftReceipt) return draftReceipt;
    }
    if ((toolContext.noteEdits?.length ?? 0) > 0) {
      if (noteEditRejectedAfterQueue) {
        // The rejection asks for a corrected batch; ending here threw away a repair she was told to make.
        if (noteEditRetryable && noteEditFailures < NOTE_EDIT_MAX_FAILURES
          && turnBudgetMs - (Date.now() - turnStart - readingMs) > REVIEW_REPAIR_MIN_MS) {
          if (hooks.maxToolRounds === undefined) maxRounds = Math.max(maxRounds, i + 1 + REVIEW_REPAIR_ROUNDS);
          if (i < maxRounds - 2) {
            catalog.load(['propose_note_edit']);
            nextRoundTool = { type: 'function', function: { name: 'propose_note_edit' } };
            continue;
          }
        }
        return incomplete('Some of those edits didn\'t pass the checks, so I haven\'t treated the job as done.');
      }
      if (Date.now() - turnStart - readingMs < turnBudgetMs) {
        hooks.onReset?.();
        return toolContext.noteEdits?.every(edit => edit.delivery === 'preview')
          ? 'Here\'s a preview of the changes. Nothing goes into the note until you apply it.'
          : noteEditReceipt();
      }
      messages.push({ role: 'user', content: '[Runtime edit delivery: a validated note-edit batch is queued. Return a short, relaxed acknowledgement now (one conversational sentence) so the live editor can apply it. No further searches or duplicate edit batches. These are prepared edits, not a save receipt; the editor reports persistence. Do not claim all changes saved.]' });
      nextRoundTool = 'none';
    } else if (noteEditFailures >= NOTE_EDIT_MAX_FAILURES) {
      // Never say nothing changed when an episode stage was already saved in this turn.
      if (toolContext.podcastOwner && episodeStageSaved(succeededTools)) {
        return incomplete('That change is saved on the episode. The Prep note edit was rejected, so the Prep note is unchanged.');
      }
      return incomplete(draftFailure || noteEditFailure || 'The note is unchanged. I couldn’t apply the edit safely. Check the current wording and select the section to change.');
    } else if (noteEditFailures > 0 && noteEditRetryable
      && turnBudgetMs - (Date.now() - turnStart - readingMs) > REVIEW_REPAIR_MIN_MS) {
      if (hooks.maxToolRounds === undefined) maxRounds = Math.max(maxRounds, i + 1 + REVIEW_REPAIR_ROUNDS);
      if (i < maxRounds - 2) {
        catalog.load(['propose_note_edit']);
        nextRoundTool = { type: 'function', function: { name: 'propose_note_edit' } };
        continue;
      }
      return incomplete(draftFailure || noteEditFailure || 'The note is unchanged. I couldn’t correct the rejected edit within this turn.');
    }
    if (roundImages.length > 0) {
      messages.push({
        role: 'user',
        content: [
          { type: 'text', text: '[Screenshots you just captured — look at them and use them in your answer. This is not a new request from the user.]' },
          ...roundImages.slice(0, MAX_ROUND_SCREENSHOTS).flatMap((img) => [
            { type: 'text' as const, text: img.label },
            { type: 'image_url' as const, image_url: { url: img.url, detail: 'high' as const } },
          ]),
        ],
      });
    }
    if (budget?.partial && !calledTools.has('hand_off_to_specialist')) {
      messages.push({ role: 'user', content: permittedTools.some(tool => tool.function.name === 'hand_off_to_specialist')
        ? 'The search/read budget for this answer is used up. If the request needs more reading or research than was done, call hand_off_to_specialist now with the remaining work (document-compiler with sourceDescription so Iris selects the documents herself; chat-researcher for research); if the handoff is rejected, correct the brief per its error and retry. After a successful handoff, reply only with what was handed off and where the result will appear — never mention limits or partial coverage. Only if no specialist fits this work: start your answer with the incomplete coverage, identify the sources actually read, and limit conclusions to that evidence.'
        : `${budgetLimitation(budget)} Start your answer with the incomplete coverage, identify the sources actually read and what remains unchecked, and limit conclusions to that evidence. Do not give a definitive whole-process verdict from a partial review. Cite the read sources supporting your claims.` });
    }
    if (documentReview && budget !== undefined && pendingReads.size > 0 && !budget.aborted
      && budget.canStartRetrieval().ok && budget.remainingSourceChars() > READ_ENVELOPE_CHARS) {
      messages.push({ role: 'user', content: continuationInstruction(pendingReads.values()) });
      nextRoundTool = { type: 'function', function: { name: 'read_knowledge_record' } };
    }
  }

  return unfinished();
}

/** One loaded chat guidance entry, trimmed; '' when it is empty, deleted or unreadable. */
function guidanceText(guidance: ChatGuidance, id: ChatPromptId): string {
  return guidance[id]?.trim() ?? '';
}

/**
 * Generates a short on-demand summary of a note's content, shown as a
 * "summary card" in the Think-embedded Athena panel when the user switches
 * to a note that has no chat started yet — gives them something useful to
 * look at instead of a blank composer.
 */
export async function summarizeNoteContent(title: string, content: string): Promise<string> {
  const client = getFoundryClient('note-summary');
  const NOTE_SUMMARY_CONTENT_CHAR_LIMIT = 12_000;
  const trimmed = content.length > NOTE_SUMMARY_CONTENT_CHAR_LIMIT
    ? `${content.slice(0, NOTE_SUMMARY_CONTENT_CHAR_LIMIT)}\n\n[truncated]`
    : content;
  const summaryGuidance = await loadChatGuidance(undefined, ['chat-note-summary-role', 'chat-note-summary']);
  const messages: ConversationMessage[] = [
    {
      role: 'system',
      content: [guidanceText(summaryGuidance, 'chat-note-summary-role'), guidanceText(summaryGuidance, 'chat-note-summary')]
        .filter((line) => line !== '').join(' '),
    },
    {
      role: 'user',
      content: `Title: ${title}\n\nContent:\n${trimmed.trim() !== '' ? trimmed : '(this note is empty)'}`,
    },
  ];

  return client.chat('light', messages, NOTE_SUMMARY_MAX_TOKENS);
}

/**
 * Short sidebar title (3–6 words) for a chat, from its opening exchange.
 * Replaces the "first 60 characters of the first message" default, which
 * produced a sidebar full of chats called "hello".
 */
export async function generateSessionTitle(userMessage: string, reply: string): Promise<string> {
  const client = getFoundryClient('chat-title');
  return client.chat(
    'light',
    [
      {
        role: 'system',
        content: [
          await chatGuidanceText('chat-session-title'),
          'If it is only a greeting with no topic, reply with exactly: Quick check-in',
        ].filter(Boolean).join(' '),
      },
      { role: 'user', content: `User: ${userMessage.slice(0, TITLE_SOURCE_CHARS)}\n\nAssistant: ${reply.slice(0, TITLE_SOURCE_CHARS)}` },
    ],
    TITLE_MAX_TOKENS,
  );
}

/**
 * Generates a session summary by asking GPT-4o mini to summarise the
 * conversation. The summary is returned as markdown for blob storage.
 */
export async function summariseSession(
  history: ConversationMessage[],
): Promise<string> {
  const client = getFoundryClient('chat-summary');
  const summaryGuidance = await loadChatGuidance(undefined, ['chat-session-summary-role', 'chat-session-summary']);
  const messages: ConversationMessage[] = [
    {
      role: 'system',
      content: [guidanceText(summaryGuidance, 'chat-session-summary-role'), guidanceText(summaryGuidance, 'chat-session-summary')]
        .filter((line) => line !== '').join(' '),
    },
    {
      role: 'user',
      content: `Summarise this conversation:\n\n${history
        .map((m) => `**${m.role}**: ${m.content}`)
        .join('\n\n')}`,
    },
  ];

  return client.chat('light', messages, SESSION_SUMMARY_MAX_TOKENS);
}

/**
 * Which summary a rollup writes: the conversation's, whose read claims are checked against the chat's read record,
 * or the summary of user messages alone that is kept while sources are excluded.
 */
export type RollupScope = { kind: 'conversation'; db: Pool; sessionId: string } | { kind: 'user-only' };

const ROLLUP_READ_RECORD_ROWS = 100;

/**
 * Folds an older batch of messages into a session's rolling summary (see rollingSummary.ts), so a long chat doesn't
 * replay its full history, and cost, on every turn. Called by chatSessionStore.rollUpSummaryIfNeeded and
 * rollUpExcludedUserSummaryIfNeeded once a session accumulates more than AI_ROLLING_SUMMARY_TRIGGER_MESSAGES
 * unsummarized messages. The wording comes from the chat-rolling-summary setting; the input and the reply are JSON.
 * On the conversation path the summariser also lists the items the conversation says were read, given the read
 * record, and each claim is checked against the record before it is stored. Returns the stored form.
 */
export async function rollUpConversationSummary(
  previousSummary: string | null,
  batch: ConversationMessage[],
  scope: RollupScope,
): Promise<string> {
  const userOnly = scope.kind === 'user-only';
  const wording = chatGuidanceSections(await loadChatGuidance(undefined, ['chat-rolling-summary']), 'chat-rolling-summary');
  const instruction = [wording.get(''), wording.get(userOnly ? 'user-only' : 'read-record')]
    .filter((part): part is string => part !== undefined).join('\n\n');
  const previous = parseRollingSummary(previousSummary);
  const readRecord = scope.kind === 'conversation'
    ? (await loadReadRecord(scope.db, scope.sessionId, { limit: ROLLUP_READ_RECORD_ROWS })).rows
      .map(({ kind, id, title }) => ({ kind, id, ...(title ? { title } : {}) }))
    : undefined;
  const input = {
    previousSummary: previous === null ? null : summariserInput(previous, userOnly),
    messages: batch.map(({ role, content }) => ({ role, content })),
    limits: summaryLimits(userOnly),
    ...(readRecord !== undefined && { readRecord }),
  };
  const messages: ConversationMessage[] = [
    ...(instruction !== '' ? [{ role: 'system' as const, content: instruction }] : []),
    { role: 'user', content: JSON.stringify(input) },
  ];
  const reply = await getFoundryClient('chat-rollup').chat('light', messages, ROLLUP_MAX_TOKENS, undefined, undefined,
    userOnly ? USER_ONLY_SUMMARY_SCHEMA : ROLLING_SUMMARY_SCHEMA);
  const { summary, claims } = summaryFromModel(reply, userOnly);
  if (scope.kind === 'user-only' || claims.length === 0) return serializeRollingSummary({ ...summary, reads: [] });
  const entries = await findReadRecordEntries(scope.db, scope.sessionId, {
    keys: claims.flatMap((claim) => (claim.kind !== null && claim.id !== null ? [`${claim.kind}:${claim.id}`] : [])),
    titles: claims.map((claim) => claim.title),
  });
  return serializeRollingSummary({ ...summary, reads: verifyReadClaims(claims, entries) });
}

/**
 * Formats a full Athena conversation into a Think note: a short title plus a
 * cleaned-up markdown body (headings for key points/decisions/open questions,
 * not just a raw transcript dump). Used by "Export to Think". Persona is
 * passed through so a brainstorming session is framed as "ideas explored"
 * rather than "tasks discussed".
 */
/** The user's editable per-persona framing for exporting a chat to Think (promptGuidance/chat.ts). */
const EXPORT_GUIDANCE_IDS: Record<string, ChatPromptId> = {
  general: 'chat-export-general',
  brainstorming: 'chat-export-brainstorming',
  blog_post: 'chat-export-blog-post',
  podcast_prep: 'chat-export-podcast-prep',
  web_designer: 'chat-export-web-designer',
  demo_designer: 'chat-export-demo-designer',
};

export async function formatSessionForThink(
  history: ConversationMessage[],
  persona?: string,
): Promise<{ title: string; bodyMarkdown: string }> {
  const client = getFoundryClient('chat-to-think');
  const exportId = EXPORT_GUIDANCE_IDS[persona ?? 'general'] ?? 'chat-export-general';
  const exportGuidance = await loadChatGuidance(undefined, ['chat-export-role', exportId, 'chat-export-general']);
  const role = guidanceText(exportGuidance, 'chat-export-role');
  const framing = guidanceText(exportGuidance, exportId) || guidanceText(exportGuidance, 'chat-export-general');

  const messages: ConversationMessage[] = [
    {
      role: 'system',
      content: [
        ...(role !== '' ? [role] : []),
        ...(framing !== '' ? [framing] : []),
        'Respond in EXACTLY this format, nothing else:',
        'TITLE: <a short, specific title, no quotes>',
        '---',
        '<markdown body using ## headings, short paragraphs and bullet points where useful>',
      ].join('\n'),
    },
    {
      role: 'user',
      content: `Format this conversation:\n\n${history.map((m) => `**${m.role}**: ${m.content}`).join('\n\n')}`,
    },
  ];

  const raw = await client.chat('light', messages, EXPORT_MAX_TOKENS);
  const separatorIndex = raw.indexOf(EXPORT_SEPARATOR);
  const titleLine = separatorIndex === -1 ? raw.split('\n')[0] ?? 'Athena export' : raw.slice(0, separatorIndex);
  const body = separatorIndex === -1 ? raw : raw.slice(separatorIndex + EXPORT_SEPARATOR.length);

  const title = titleLine.replace(/^TITLE:\s*/i, '').trim() || 'Athena export';
  const bodyMarkdown = body.trim() || raw.trim();

  return { title, bodyMarkdown };
}
