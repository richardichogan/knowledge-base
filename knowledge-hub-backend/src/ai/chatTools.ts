/**
 * AI chat tools — function-calling handlers the model can invoke mid-conversation.
 *
 * Capabilities include:
 *   1. search_knowledge_base — read-only FTS query across everything indexed
 *      in content_items (commits, PRs, issues, releases, emails, calendar,
 *      notes, discovered articles, tasks-adjacent content, etc.).
 *   2. create_task / update_task — Plan board (Kanban) task CRUD.
 *   3. create_note_draft — Think section document draft creation.
 *   4. create_spark — capture a brief thought in Sparks.
 *
 * These execute immediately (no separate confirm step) — they only ever
 * touch the user's own internal Postgres data (tasks/notes/sparks), unlike the
 * higher-risk external write actions in writeActionService.ts (GitHub issues,
 * CMS publish, MS Todo push), which still require explicit confirmation.
 */

import { ACTIVITY_MAX_PAGE } from './chatToolDefinitions.js';
import { validateNoteEdits, checkEditsAgainstNote, editorRejections, foldQueuedCorrections, foldQueuedSectionEdits, noteHeadings, noteEditReceiptText, noteEditRepairContext, noteLayoutPage, resolveFormatEdits, resolveMoveEdits, countReplaceEvery, projectScriptEdits, allowsScriptSectionDeletion, withoutLinkLabels } from './noteEdits.js';
import { checkScriptLength, describeDuration, scriptTooShort, type ScriptDuration, type ScriptLengthCheck } from './scriptLength.js';
import { readOpenCompany, type DirectoryReader } from '../services/directory.js';
import type { TrustedChatBlogAction } from '../agents/workforce/blogCommission.js';
import type { RoutingPrediction } from './decisionRouting.js';
import { executeJobTool } from './jobTools.js';
import { scriptVisualNarration } from '../services/scriptVisualDesigner.js';
import { listIntegrationStatus } from '../services/integrationStatus.js';
import { ACTIVITY_GROUPS, queryApplicationActivity } from '../services/applicationActivity.js';
import { readRepoTagMappings, readRepoProjectMappingConfig } from '../services/repositoryMappings.js';
import { queueScriptVisuals, readScriptVisualJob } from '../services/scriptVisualJobs.js';
import { FREEFORM_THEME_DESCRIPTION, readFreeformDesign, setFreeformGuidelines } from '../services/freeformDesign.js';
import { freeformHtmlText } from '../utils/freeformHtml.js';
import { scriptVisualJobEdits, scriptVisualResultOutdated, SCRIPT_VISUAL_SPECIALIST } from '../utils/scriptVisualJobs.js';
import { listAgentJobs } from '../agents/engine.js';
import { readAgents } from '../agents/agentProfiles.js';
import { getSkill, listSkills } from './skills.js';
import { resolveBlockLinks } from '../services/noteLinks.js';
import { skillInstructions } from './skillConfig.js';
import { agentFor } from '../agents/agentIdentity.js';
import { readSectionVisuals, scriptVisualSource, visualSourceBlocks, visualSourceCurrent, visualSpokenText, SCRIPT_VISUAL_SOURCE_BUDGET, SCRIPT_VISUAL_INSTRUCTION_LIMIT, VISUAL_GRAMMAR, type VisualScriptBlock } from '../utils/scriptVisuals.js';
import { APP_DEMO_VERSION, NAVIGATION_VERSION, WALKTHROUGH_VERSION, readScriptDemo, scriptAppDemoFromPhrases, scriptDemoFromPhrases, scriptNavigationFromPhrase, scriptWalkthroughFromPhrases, SCRIPT_DEMO_STEPS, TURNAROUND_ROUTES, type ScriptDemo } from '../utils/scriptDemo.js';
import { appDemoActionLabel, demoOriginKind, parseDemoManifest, validateScriptAppDemo, type DemoManifest } from '../utils/scriptDemoPackage.js';
import { parseScriptDirection } from '../utils/scriptDirections.js';
import { formatScriptDuration, scriptPace, scriptSecondsFor, scriptSectionLocked, scriptSectionWordCount, validScriptPace } from '../utils/scriptSections.js';
import { getDiscoverPicks, refreshDiscoverPicks } from '../services/discoverPicks.js';
import { executePublishingTool } from './publishingTools.js';
import { executeDecideTool, executeGoalsTool, executeProactiveTool } from './goalTools.js';
import { CHIEF_OF_STAFF_TOOL_NAMES, executeChiefOfStaffTool } from './chiefOfStaffTools.js';
import { executeDesignTool, type DesignTurnState } from './designTools.js';
import { executePodcastTool, type PodcastTurnState } from './podcastTools.js';
import { WORK_TOOL_NAMES, executeWorkTool, type WorkTurnState } from './workContentTools.js';
import type { TaskStatusProposal } from '../work/taskStatusChange.js';
import type { NoteEditProposal, ReplacementSource } from './noteEdits.js';
import { createMemory, listMemories, deleteMemory, parseMemoryPatch, updateMemory, type AthenaMemory } from './athenaMemory.js';
import { listSharedMemoryDrafts, withMemoryMutation } from './memoryLeases.js';
import { listApplicationSafeguards } from './safeguards.js';
import { effectiveOperationalGuidance, operationalGuidance } from './operationalGuidance.js';
import { proposeJob } from '../jobs/store.js';
import type { Pool } from 'pg';
import { saveOutputVersion, readOutputForChat } from './chatOutputs.js';
import { buildTodayScheduleBlock, looksLikeMeetingList, importMeetingList } from '../integrations/ibm/ibmMeetings.js';
import { getPodcastPrepStatus, savePodcastPrepSettings } from './podcastPrep.js';
import { textToBlocks } from './markdownToNoteBlocks.js';
import { demoBookendsFromArgs, type DemoBookends } from '../utils/demoBookends.js';
import type { ChatImage } from '../utils/chatImages.js';
import { generateChatImage } from '../services/scriptVisualImages.js';

const IMAGE_BRIEF_MAX_CHARS = 8_000;
export { textToBlocks } from './markdownToNoteBlocks.js';
import { getFoundryClient } from './foundryClient.js';
import { AGENT_TOOL_NAMES, executeAgentTool } from './agentTools.js';
import { executeLocalFileTool, LOCAL_FILE_TOOL_NAMES, type LocalFileWriteProposal, type LocalFolder } from './localFiles.js';
import { executeRecordingTool, RECORDING_TOOL_NAMES, type RecordingActionProposal, type RecordingContext } from './recording.js';
export { getKnowledgeBaseItems, interleaveUnique } from './knowledgeMatches.js';
import { searchFilterSql } from '../services/knowledge/search.js';
import { isOutsideCollectionTool, type RetrievalScope, type RetrievalAudit } from './knowledge/retrievalScope.js';
import { createDesignFromNote } from '../designs/designStore.js';
import { rowToTask } from '../services/taskRecords.js';
import { env } from '../config/env.js';
import { noteNames } from './noteNames.js';
import { CANVAS_SEARCH_CONTENT_CHARS, LIBRARY_RESULT_CONTENT_CHARS, findFiles, searchKnowledgeBase, searchKnowledgeGraph, searchLibrary } from './chatKnowledgeTools.js';
import { createTask, listTasks, summariseTask, updateTask } from './chatTaskTools.js';
import { createNoteDraft, createSparkFromChat } from './chatDraftTools.js';
import { fetchWebPage, screenshotPage, searchIca } from './chatWebTools.js';
export { dailyReflectionTitle, resolveNoteProject } from './chatDraftTools.js';
export { fetchWebPage } from './chatWebTools.js';
export type { ToolImages } from './chatWebTools.js';
import { isLearnMcpTool, callLearnMcpTool } from './learnMcpClient.js';
import { isTavilyMcpTool, callTavilyMcpTool } from './tavilyMcpClient.js';
import { isGitHubMcpTool, callGitHubMcpTool } from './githubMcpClient.js';
import { readClarityAnalytics, searchBlueskyPosts } from './externalAnalyticsTools.js';
import { resolveMapChanges, type MapChangeProposal } from './mapEdits.js';
import { proposeDiagramChanges, type DiagramChangeProposal } from './diagramProposals.js';
import { loadCardText } from '../services/canvasContent.js';
import type { CanvasFull } from '../services/canvasService.js';
import { findDiagramContext, readDiagramPage } from '../services/diagramContext.js';
import { getVersion as getDiagramVersion, listVersions as listDiagramVersions } from '../services/diagramService.js';
import { loadCurrentProjectContext } from './projectContext.js';
import { getProjectCockpit, listRegister } from '../projects/cockpit.js';
import { getPacket, listPackets } from '../projects/reviewPackets.js';
import { getProjectChanges } from '../projects/workContext.js';
import { generateProgressReview, listProgressReviews, readProgressReview } from '../projects/progressReview.js';
import { NotFoundError, ValidationError } from '../types/errors.js';
import { toolException } from './chatFailures.js';
import { EXCLUSION_GATED_TOOLS, EXCLUSIONS_UNAVAILABLE_RESULT, executeReadKnowledgeRecord } from '../services/knowledge/tool.js';
import { executeTraverseRelationships } from './knowledge/traversalLoader.js';
import { executeReadRecordRelationships, READ_RECORD_RELATIONSHIPS_TOOL } from './knowledge/recordRelationships.js';
import { isKnowledgeOrchestrationEnabled } from './knowledge/budgets.js';
import { STRUCTURED_TOOL_NAMES, executeStructuredTool } from './knowledge/structuredTools.js';
import { getDiscoverSources, inspectDiscoverFeed } from './discoveryContext.js';
import { getWatchlist, parseWatchlist, retrieveWatchlistRecords, watchlistId } from '../services/discoverWatchlists.js';
import { isDeepStrictEqual } from 'node:util';
import { patchSharedWatchlistDraft, readNewWatchlistDraft, readSharedWatchlistDraft } from '../services/watchlistDrafts.js';
import { isAssetTool, executeAssetTool } from './assetTools.js';
import { REVIEW_DECISIONS_TOOL, executeReviewDecisions } from './semanticDecisionReview.js';
import { searchPastChats, readPastChat, PAST_CHAT_SEARCH_DEFAULT_LIMIT, PAST_CHAT_SEARCH_MAX_LIMIT, PAST_CHAT_READ_DEFAULT_MESSAGES } from './chatSessionStore.js';

const NOTE_EDIT_REVIEW_TIMEOUT_MS = 25_000;
const NOTE_EDIT_REVIEW_TOKENS = 1800;
import { assertBlogNote, assertNoteBlogNotPublished, getNoteBlogPublication, loadNoteBlogPackage, sendNoteToBlog } from '../services/noteBlogPackage.js';
import { parsePublishBody } from '../services/blogPublisher.js';
import { TRACE_TOOL_NAMES, executeTraceTool } from './traceTools.js';
import { READ_RECORD_TOOL_NAME, executeReadRecordTool } from './readRecord.js';
import { LEDGER_TOOL_NAMES, executeLedgerTool } from './ledgerTools.js';
import { executeHealthTool } from './healthTools.js';
import { BUILD_TOOL_NAMES, executeBuildTool, type BuildTurnState } from './buildTools.js';
import { USE_CASE_TOOL_NAMES, executeUseCaseTool, type UseCaseTurnState } from './useCaseTools.js';
const DIAGRAM_SEARCH_PREVIEW_CHARS = 1000;
const DIAGRAM_VERSION_PAGE_SIZE = 20;
const MAP_TOPIC_PAGE_CHARS = 8_000;
const DIAGRAM_VERSION_PAGE_CHARS = 12_000;
const INTEGRATION_ID_CHARS = 100;
const ACTIVITY_DEFAULT_PAGE = 50;

const DESIGN_TITLE_CHARS = 200;
const IMAGE_TITLE_CHARS = 120;
const SHARED_DRAFT_PAGE_CHARS = 8_000;
const MAX_DIRECTION_UPDATES = 20;
const SECTION_PREVIEW_CHARS = 100;
const MAX_STORYBOARD_LOCKS = 40;
const NOTE_LAYOUT_PAGE_BLOCKS = 250;
const MAX_REJECTED_REWRITES = 2;
const SKILL_CONFIG_PAGE_CHARS = 8_000;
const SETTINGS_PAGE_SIZE = 10;
const SETTINGS_PREVIEW_CHARS = 800;
const MEMORY_PAGE_CHARS = 4_000;
/** Instructions, rules, examples and profiles steer every later reply, so a chat request saves one only once the user confirms it. */
const STEERING_CONFIRMATION = 'Review the memory confirmation card in this chat. Nothing is saved until confirmed.';

export { getToolDefinitions } from './chatToolDefinitions.js';

/** The open note's saved BlockNote blocks (for checking proposed edits), or null if unavailable. */
export async function loadNoteBlocks(db: Pool, noteId: string, excludedIds?: ReadonlySet<string>): Promise<{ blocks: Array<Record<string, unknown>>; script: boolean; revision: number; editorialType?: 'newsletter' | 'blog' } | null> {
  try {
    const { rows } = await db.query<{ content: unknown; revision: number }>(
      `SELECT content, revision FROM notes WHERE id::text = $1 AND status = 'active'`, [noteId]);
    const row = rows[0];
    if (!row || !Number.isSafeInteger(row.revision) || row.revision < 0) return null;
    let content = row.content;
    if (typeof content === 'string') content = JSON.parse(content);
    if (!content || typeof content !== 'object' || !('contentJson' in content)) return null;
    let blocks = content.contentJson;
    if (typeof blocks === 'string') blocks = JSON.parse(blocks);
    if (!Array.isArray(blocks) || !blocks.every((block): block is Record<string, unknown> =>
      !!block && typeof block === 'object' && !Array.isArray(block))) return null;
    const resolved = await resolveBlockLinks(db, blocks, 'review', excludedIds);
    if (!resolved.every((block): block is Record<string, unknown> =>
      !!block && typeof block === 'object' && !Array.isArray(block))) return null;
    const type = 'contentType' in content ? content.contentType : undefined;
    return { blocks: resolved, revision: row.revision, script: type === 'script',
      ...((type === 'newsletter' || type === 'blog') && { editorialType: type }) };
  } catch (error) {
    console.error('[chat] Could not read the saved note for editing:', error instanceof Error ? error.name : 'unknown');
    return null;
  }
}

/** The imported demo manifest stored with the open Script, re-validated; null when the note has none. */
async function loadDemoManifest(db: Pool, noteId: string): Promise<DemoManifest | null> {
  const { rows } = await db.query<{ demo_manifest: unknown }>('SELECT demo_manifest FROM notes WHERE id::text = $1', [noteId]);
  const stored = rows[0]?.demo_manifest;
  return stored === null || stored === undefined ? null : parseDemoManifest(stored);
}

/** Shared across calls even though each invocation receives a fresh tool context. */
export interface NoteEditTurnState {
  rejectedRewrites?: number;
  receipt?: string;
  scriptLength?: ScriptLengthCheck;
  scriptMarkdown?: string;
  /** Additions to the open note are refused until it has been read this turn, so they fit and do not duplicate it. */
  readRequired?: boolean;
  noteRead?: boolean;
}

/** Dispatches a single tool call by name, returning a JSON-serialisable result. */
export async function executeToolCall(
  db: Pool,
  name: string,
  argsJson: string,
  activeProjectId?: string,
  turn: {
    directory?: DirectoryReader;
    userId?: string | undefined;
    browserOrigin?: string | undefined;
    workforceRequestId?: string | undefined;
    blogPage?: TrustedChatBlogAction['blogPage'];
    readOnly?: boolean | undefined;
    userMessage?: string | undefined;
    routing?: RoutingPrediction | undefined;
    hasReferenceContext?: boolean | undefined;
    researchDraft?: { noteId: string; instructions: string } | undefined;
    sessionId?: string | undefined; noteId?: string | undefined; designOwner?: string | undefined; designState?: DesignTurnState; noteEdits?: NoteEditProposal[];
    podcastOwner?: string | undefined; podcastState?: PodcastTurnState;
    workState?: WorkTurnState | undefined;
    buildSpecId?: string | undefined; buildState?: BuildTurnState;
    useCaseId?: string | undefined; useCaseState?: UseCaseTurnState;
    taskStatusChanges?: TaskStatusProposal[];
    allowStructuralNoteEdits?: boolean | undefined;
    allowFullNoteRewrite?: boolean | undefined;
    /** The user's own words permitting a whole-note replacement, when a short follow-up stands on them. */
    rewriteAuthority?: string | undefined;
    /** Identifies a full replacement that reproduces the user's pasted text or the draft last shown in chat. */
    replacementSource?: ((markdown: string) => ReplacementSource | undefined) | undefined;
    editorialRevision?: number;
    allowDeleteScriptSection?: boolean | undefined;
    noteEditState?: NoteEditTurnState;
    scriptDuration?: ScriptDuration | null | undefined;
    /** This turn writes or rewrites the script as a whole, so its length is held to the requested duration. */
    scriptRewrite?: boolean | undefined;
    retrievalScope?: RetrievalScope | undefined; retrievalAudit?: RetrievalAudit | undefined;
    excludedIds?: ReadonlySet<string>;
    /** Exclusions could not be loaded: retrieval tools fail closed. Strict "only project X" scope is server-derived. */
    exclusionsFailed?: boolean; strictProjectId?: string | null; signal?: AbortSignal | undefined;
    /** Open mind map: outline alias (n1 …) → idea id, and a collector for proposed changes. */
    mapAliases?: Map<string, string> | undefined; mapCanvas?: CanvasFull | undefined; mapChanges?: MapChangeProposal[];
    /** Open diagram: collector for update_diagram edits proposed for the owner to apply. */
    diagramChanges?: DiagramChangeProposal[];
    /** Folders on the user's PC (Athena Desktop) and a collector for proposed file writes. */
    localFolders?: LocalFolder[]; localFileWrites?: LocalFileWriteProposal[];
    /** Athena Desktop's recorder state and a collector for proposed start/stop actions. */
    recording?: RecordingContext | undefined; recordingActions?: RecordingActionProposal[];
    /** Intro/exit demo pages to append to this reply (create_demo_bookends). */
    demoBookends?: DemoBookends[];
    /** Pictures generated this turn, appended to the reply (create_image). */
    chatImages?: ChatImage[];
    memoryTurn?: string;
    watchlistDraft?: { content: string; baseRevision: number; savedRevision: number } | undefined;
    openWatchlistId?: string | undefined;
    openCompanyId?: string;
    /** Waits for background tasks still changing the open note (true if it waited). */
    beforeNoteEdit?: () => Promise<boolean>;
  } = {},
): Promise<unknown> {
  let args: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(argsJson || '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { error: 'Malformed tool arguments — expected a JSON object.' };
    }
    args = parsed as Record<string, unknown>;
  } catch {
    return {
      error: 'Malformed tool arguments — could not parse JSON.' + (name === 'propose_note_edit'
        ? ' The call was most likely cut off because it was too long. Split it: send the edits one section at a time, each in its own propose_note_edit call (under about 1,200 words each).'
        : ''),
    };
  }
  // Project defaults apply to filing and task-board context, not knowledge access.
  const contextualArgs =
    args['projectId'] === undefined && activeProjectId !== undefined && activeProjectId.trim() !== ''
      ? { ...args, projectId: activeProjectId }
      : args;
  if (TRACE_TOOL_NAMES.has(name)) return executeTraceTool(db, name, args, turn);
  if (name === READ_RECORD_TOOL_NAME) return executeReadRecordTool(db, args, turn);
  if (name === 'search_bluesky_posts' || name === 'read_clarity_analytics') {
    if (turn.strictProjectId || turn.retrievalScope) {
      return { error: 'External analytics are outside the enforced collection scope.', code: 'scope_mismatch' };
    }
    return name === 'search_bluesky_posts' ? searchBlueskyPosts(args, turn.signal) : readClarityAnalytics(args, turn.signal);
  }
  if (isGitHubMcpTool(name)) {
    if (turn.strictProjectId || turn.retrievalScope) {
      return { error: 'GitHub MCP is outside the enforced collection scope.', code: 'scope_mismatch' };
    }
    return callGitHubMcpTool(name, args);
  }
  if (LEDGER_TOOL_NAMES.has(name)) return executeLedgerTool(db, name, args, turn);
  if (name === 'read_knowledge_health') return executeHealthTool(db, args,
    Boolean(turn.strictProjectId || turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0));
  if (name === 'manage_scheduled_jobs') return executeJobTool(db, args, turn.sessionId);
  if (name === 'read_integrations' || name === 'read_activity') {
    if (turn.strictProjectId || turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0) {
      return { error: 'This is an app-wide management view, not a workstream-filtered knowledge collection. Do not use it to bypass the current retrieval restriction.' };
    }
    if (name === 'read_integrations') {
      const id = args.id;
      if (id !== undefined && (typeof id !== 'string' || id.length > INTEGRATION_ID_CHARS)) throw new ValidationError('Invalid integration id.');
      const category = args.category;
      if (category !== undefined && category !== 'api' && category !== 'mcp' && category !== 'other') throw new ValidationError('Choose API, MCP or Other.');
      if (id === 'repo-mappings') {
        if (category !== undefined) throw new ValidationError('Repository mappings are separate from the integration categories.');
        const [tags, filing] = await Promise.all([readRepoTagMappings(db), readRepoProjectMappingConfig(db)]);
        return { tagMappings: tags, workstreamFiling: filing, setup: 'User-operated; these are separate mapping data models.' };
      }
      if (id === 'stream-deck' || id === 'local-folders') {
        if (category !== undefined && category !== 'other') throw new ValidationError('The integration is not in the requested category.');
        return { id, category: 'other', access: 'Desktop context required',
          message: 'The server cannot inspect the local desktop bridge. Use actual current desktop page context or state that it is unavailable. Setup changes are user-operated.' };
      }
      const integrations = await listIntegrationStatus(db);
      if (typeof id === 'string') {
        const integration = integrations.find(row => row.id === id);
        if (!integration) throw new NotFoundError('Integration');
        if (category !== undefined && integration.category !== category) throw new ValidationError('The integration is not in the requested category.');
        return integration;
      }
      return { integrations: category === undefined ? integrations : integrations.filter(row => row.category === category),
        desktop: 'Local folder and Stream Deck status is available only in active desktop page context.' };
    }
    const page = args.page ?? 1;
    const pageSize = args.pageSize ?? ACTIVITY_DEFAULT_PAGE;
    if (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1 ||
      typeof pageSize !== 'number' || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > ACTIVITY_MAX_PAGE) throw new ValidationError(`Choose a positive page and a page size from 1 to ${ACTIVITY_MAX_PAGE}.`);
    const groups = args.groups;
    if (groups !== undefined && (!Array.isArray(groups) || groups.length > ACTIVITY_GROUPS.length ||
      groups.some(group => typeof group !== 'string' || !ACTIVITY_GROUPS.some(valid => valid === group)))) throw new ValidationError('Choose valid activity groups.');
    return queryApplicationActivity(db, { page, pageSize,
      ...(Array.isArray(groups) ? { groups: ACTIVITY_GROUPS.filter(group => groups.includes(group)) } : {}) });
  }
  if (name === 'read_discover_picks') return (await getDiscoverPicks(db)) ?? { picks: [], note: 'No picks have been chosen yet.' };
  if (name === 'refresh_discover_picks') { await refreshDiscoverPicks(db, 'athena'); return getDiscoverPicks(db); }
  if (name === 'manage_publishing_feeds') {
    if (['read_podcast', 'delete_podcast_draft', 'delete_draft'].includes(String(args.action))
      && turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0) {
      return { error: 'Publishing draft operations are outside this request’s enforced collection scope.', code: 'scope_mismatch' };
    }
    return executePublishingTool(db, args, turn.sessionId, {
      ...(turn.podcastState && { state: turn.podcastState }), ...(turn.readOnly !== undefined && { readOnly: turn.readOnly }),
      ...(turn.excludedIds && { excludedIds: turn.excludedIds }), ...(turn.exclusionsFailed !== undefined && { exclusionsFailed: turn.exclusionsFailed }),
      ...(turn.strictProjectId !== undefined && { strictProjectId: turn.strictProjectId }),
    });
  }
  if (name === 'manage_goals') return executeGoalsTool(db, args);
  if (name === 'manage_proactive') return executeProactiveTool(db, args);
  if (name === 'manage_decide_queue') return executeDecideTool(db, args);
  if (CHIEF_OF_STAFF_TOOL_NAMES.has(name)) {
    // These read and write across every workstream and contact, so they never run inside a restricted conversation.
    if (turn.strictProjectId || turn.retrievalScope || turn.exclusionsFailed || turn.excludedIds?.size) {
      return { error: 'This is unavailable under this conversation’s source restrictions.' };
    }
    return executeChiefOfStaffTool(db, name, args, { readOnly: turn.readOnly });
  }
  if (AGENT_TOOL_NAMES.has(name)) return executeAgentTool(db, name, args, turn);
  if (WORK_TOOL_NAMES.has(name)) {
    if (turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0) return { error: 'Work content tools do not support this enforced collection filter.', code: 'scope_mismatch' };
    try { return await executeWorkTool(db, name, args, turn); }
    catch (error) {
      console.error('[Work content chat] Operation failed:', error);
      return toolException(error, 'The work-content operation failed.');
    }
  }
  if (BUILD_TOOL_NAMES.has(name)) {
    if (turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0) {
      return { error: 'Build tools do not support this enforced collection filter.', code: 'scope_mismatch' };
    }
    if (!turn.buildState) return { error: 'Open the selected Build spec before using Build tools.' };
    try {
      return await executeBuildTool(db, name, args, {
        retrievalFiltered: false,
        ...(turn.buildSpecId ? { selectedSpecId: turn.buildSpecId } : {}),
        ...(turn.strictProjectId !== undefined ? { strictProjectId: turn.strictProjectId } : {}),
        ...(turn.excludedIds ? { excludedIds: turn.excludedIds } : {}),
        ...(turn.readOnly !== undefined ? { readOnly: turn.readOnly } : {}),
      }, turn.buildState);
    } catch (error) {
      console.error('[Build chat] Spec operation failed:', error);
      return toolException(error, 'The Build operation failed.');
    }
  }
  if (USE_CASE_TOOL_NAMES.has(name)) {
    if (turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0) {
      return { error: 'Use case tools do not support this enforced collection filter.', code: 'scope_mismatch' };
    }
    if (!turn.useCaseState) return { error: 'Open the selected Think use case before using its tools.' };
    try {
      return await executeUseCaseTool(db, name, args, {
        retrievalFiltered: false,
        ...(turn.useCaseId ? { selectedUseCaseId: turn.useCaseId } : {}),
        ...(turn.strictProjectId !== undefined ? { strictProjectId: turn.strictProjectId } : {}),
        ...(turn.excludedIds ? { excludedIds: turn.excludedIds } : {}),
        ...(turn.readOnly !== undefined ? { readOnly: turn.readOnly } : {}),
      }, turn.useCaseState);
    } catch (error) {
      console.error('[Use case chat] Operation failed:', error);
      return toolException(error, 'The use case operation failed.');
    }
  }

  if (turn.exclusionsFailed === true && EXCLUSION_GATED_TOOLS.has(name)) return EXCLUSIONS_UNAVAILABLE_RESULT;
  if (['read_podcast_script', 'update_podcast_script', 'read_podcast_transcript', 'read_podcast_campaign', 'update_podcast_recording_teaser', 'update_podcast_campaign_image', 'replace_podcast_youtube_link'].includes(name)) {
    if (!turn.podcastOwner) return { error: 'Open the Podcast episode in Think before working with its script, transcript or campaign.' };
    if (isOutsideCollectionTool(name, turn.retrievalScope)
      || turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0) {
      return { error: 'Podcast script operations are outside this request’s enforced collection scope.', code: 'scope_mismatch' };
    }
    try { return await executePodcastTool(db, name, turn.podcastOwner, args, turn, turn.podcastState); }
    catch (error) {
      console.error('[Podcast chat] Script operation failed:', error);
      return toolException(error, 'The script operation failed.');
    }
  }
  if (turn.podcastOwner && ['create_note_draft', 'update_note', 'save_output'].includes(name)) {
    return { error: 'Do not create a disconnected note. Use propose_note_edit for the episode prep note body, or read_podcast_script and update_podcast_script for script fields.' };
  }
  if (name === 'read_design_package' || name === 'save_design_documents' || name === 'read_design_blueprint' || name === 'queue_design_blueprint_feedback' || name.includes('design_readiness')
    || ['read_design_workflow', 'read_design_build', 'read_design_acceptance', 'set_design_acceptance_source', 'create_design_build_draft', 'create_imagine_workforce_blueprint', 'read_imagine_blueprint_mapping'].includes(name)
    || name === 'read_imagine_harness' || name === 'set_design_imagine_demo' || name === 'set_design_imagine_scope' || name === 'check_imagine_workforce') {
    if (isOutsideCollectionTool(name, turn.retrievalScope)) return { error: 'Design operations are outside this request’s enforced collection scope.', code: 'scope_mismatch' };
    if (!turn.designOwner) return { error: 'Open the Design in Think before working with its package.' };
    try { return await executeDesignTool(db, name, turn.designOwner, args, turn, turn.designState); }
    catch (error) {
      console.error('[Design chat] Package operation failed:', error);
      return toolException(error, 'The Design operation failed.');
    }
  }
  if (turn.designOwner && ['create_note_draft', 'propose_note_edit', 'update_note', 'create_design', 'save_output'].includes(name)) {
    return { error: 'This is a Design conversation. Use read_design_package and save_design_documents to update or create the section in this Design. Do not create a disconnected note.' };
  }
  if (isOutsideCollectionTool(name, turn.retrievalScope)) {
    if (turn.retrievalAudit !== undefined) turn.retrievalAudit.blockedCalls++;
    return { error: 'This tool is outside the user’s requested collection. Use search_knowledge_base within the supplied source/date/state scope.', code: 'scope_mismatch' };
  }
  if ((['read_knowledge_record', 'fetch_web_page', 'read_note_tags', 'set_note_tags', 'attach_document_to_note', 'detach_document_from_note'].includes(name)) && turn.retrievalScope !== undefined && Object.keys(turn.retrievalScope.filter).length > 0) {
    const values: unknown[] = [name === 'fetch_web_page' ? args['url']
      : name === 'read_note_tags' || name === 'set_note_tags' || name === 'attach_document_to_note' || name === 'detach_document_from_note' ? args['noteId'] : args['id']];
    const where = searchFilterSql(turn.retrievalScope.filter, values);
    const { rows } = await db.query(
      `SELECT ci.id FROM content_items ci WHERE ${name === 'fetch_web_page' ? 'ci.url = $1' : '(ci.id::text = $1 OR ci.source_id = $1)'} AND ${where} LIMIT 1`, values);
    if (rows.length === 0) {
      if (turn.retrievalAudit !== undefined) turn.retrievalAudit.blockedCalls++;
      return { error: 'Record is outside the requested source, time or state boundary, or is unavailable. Do not read a different collection as a substitute.', code: 'scope_mismatch' };
    }
  }
  if (name === 'read_knowledge_record') {
    const result = await executeReadKnowledgeRecord(db, args, turn);
    if (turn.noteEditState && turn.noteId && String(args['id']) === turn.noteId && typeof result === 'object' && result !== null && 'record' in result) {
      turn.noteEditState.noteRead = true;
    }
    return result;
  }
  if (name === READ_RECORD_RELATIONSHIPS_TOOL) {
    if (turn.exclusionsFailed === true) return EXCLUSIONS_UNAVAILABLE_RESULT;
    return executeReadRecordRelationships(db, args, { excludedIds: turn.excludedIds, strictProjectId: turn.strictProjectId });
  }
  if (name === 'traverse_relationships') {
    if (!isKnowledgeOrchestrationEnabled()) return { error: 'Relationship traversal is not enabled.' };
    if (turn.exclusionsFailed === true) return EXCLUSIONS_UNAVAILABLE_RESULT;
    return executeTraverseRelationships(db, args, { excludedIds: turn.excludedIds, signal: turn.signal });
  }
  if (STRUCTURED_TOOL_NAMES.has(name)) {
    if (!isKnowledgeOrchestrationEnabled()) return { error: 'Structured task and change queries are not enabled.' };
    if (turn.exclusionsFailed === true) return EXCLUSIONS_UNAVAILABLE_RESULT;
    return executeStructuredTool(db, name, args, { sessionId: turn.sessionId, strictProjectId: turn.strictProjectId, signal: turn.signal });
  }

  if (name === 'read_note_tags' || name === 'set_note_tags') {
    if (name === 'set_note_tags' && turn.readOnly) return { error: 'This turn is read-only. No tags were changed.' };
    const access = await executeReadKnowledgeRecord(db, { kind: 'note', id: args['noteId'], maxChars: 1 }, turn);
    if (!access || typeof access !== 'object' || !('record' in access)) return access;
  }
  if (name === 'attach_document_to_note' || name === 'detach_document_from_note') {
    if (turn.readOnly) return { error: 'This turn is read-only. No attachments were changed.' };
    const access = await executeReadKnowledgeRecord(db, { kind: 'note', id: args['noteId'], maxChars: 1 }, turn);
    if (!access || typeof access !== 'object' || !('record' in access)) return access;
    if (name === 'attach_document_to_note') {
      const doc = await executeReadKnowledgeRecord(db, { kind: 'content-item', id: args['contentItemId'], maxChars: 1 }, turn);
      if (!doc || typeof doc !== 'object' || !('record' in doc)) return doc;
    }
  }
  if (name === 'read_sparks' || name === 'update_spark') {
    if (!turn.sessionId || turn.strictProjectId || turn.retrievalScope || turn.exclusionsFailed || turn.excludedIds?.size) {
      return { error: 'Sparks are unavailable under this conversation’s source restrictions.' };
    }
  }
  if ((name === 'read_people' || name === 'read_open_company') &&
      (turn.strictProjectId || turn.retrievalScope || turn.exclusionsFailed || turn.excludedIds?.size)) {
    return { error: 'People contacts are unavailable under this conversation’s source restrictions.' };
  }
  if (name === 'read_open_company') {
    if (!turn.openCompanyId) return { error: 'No company is selected.' };
    if (Object.keys(args).some(key => key !== 'offset')) return { error: 'Only the selected company can be read.' };
    try { return await readOpenCompany(db, turn.openCompanyId, args['offset']); }
    catch (error) { return toolException(error, 'The selected company could not be read.'); }
  }
  const openDiagramId = name === 'update_diagram' && turn.diagramChanges !== undefined && typeof args['diagramId'] === 'string'
    ? args['diagramId'].trim().toLowerCase() : undefined;
  if (openDiagramId !== undefined && turn.diagramChanges !== undefined && turn.noteId?.toLowerCase() === `map:${openDiagramId}`) {
    try {
      const pendingIndex = turn.diagramChanges.findIndex(p => p.diagramId.toLowerCase() === openDiagramId);
      const result = await proposeDiagramChanges(args, pendingIndex >= 0 ? turn.diagramChanges[pendingIndex] : undefined);
      if ('error' in result) return result;
      if (pendingIndex >= 0) turn.diagramChanges.splice(pendingIndex, 1, result.proposal);
      else turn.diagramChanges.push(result.proposal);
      return {
        proposed: true, changes: result.proposal.summary,
        note: 'Not saved. Shown to the user as a preview with Apply/Discard; the diagram changes only when they apply it. Further update_diagram calls this turn are added to the same proposal.',
      };
    } catch (error) { return toolException(error, 'The diagram change could not be prepared.'); }
  }
  if (isAssetTool(name)) return executeAssetTool(db, name, contextualArgs, turn.noteId, turn.sessionId, turn.directory);
  if (LOCAL_FILE_TOOL_NAMES.has(name)) return executeLocalFileTool(db, name, args, turn.localFolders ?? [], turn.localFileWrites);
  if (RECORDING_TOOL_NAMES.has(name)) return executeRecordingTool(name, args, turn.recording, turn.recordingActions, turn.noteId);

  switch (name) {
    case 'read_note_blog_publication': {
      const noteId = turn.noteId;
      if (!noteId || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(noteId)) return { error: 'Open the Blog note first.' };
      if (turn.exclusionsFailed || turn.excludedIds?.has(noteId.toLowerCase())) return { error: 'This note is unavailable in this conversation.' };
      if (turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0) return { error: 'Publication status is outside this request’s enforced collection scope.', code: 'scope_mismatch' };
      const access = await executeReadKnowledgeRecord(db, { kind: 'note', id: noteId, maxChars: 256 }, turn);
      if (!access || typeof access !== 'object' || !('record' in access)) return access;
      await assertBlogNote(db, noteId);
      return { ...(await getNoteBlogPublication(db, noteId)), note: 'published=false means no saved weekly publication receipt was found; it does not prove publication did not occur elsewhere.' };
    }
    case 'publish_blog_note': {
      if (turn.readOnly) return { error: 'This turn is read-only. Nothing was published.' };
      const noteId = typeof args['noteId'] === 'string' ? args['noteId'] : '';
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(noteId)) return { error: 'Provide the open Blog draft note UUID. Nothing was published.' };
      if (noteId.toLowerCase() !== turn.noteId?.toLowerCase()) return { error: 'Publication requires the open Blog note. Nothing was published.' };
      const status = args['status'];
      if (status !== 'published' && status !== 'draft') return { error: 'Specify draft or published. Nothing was sent to the blog.' };
      if (turn.excludedIds?.has(noteId.toLowerCase()) || turn.exclusionsFailed) return { error: 'This note is unavailable in this conversation. Nothing was published.' };
      try {
        await turn.beforeNoteEdit?.();
        if (status === 'published') {
          // Going live is public and cannot be undone from Athena, so the user confirms the exact note first.
          await assertNoteBlogNotPublished(db, noteId);
          const pkg = await loadNoteBlogPackage(db, noteId);
          parsePublishBody({ ...pkg, status });
          if (!turn.sessionId) return { error: 'Save the chat before publishing. Nothing was published.' };
          return proposeJob(db, turn.sessionId, { operation: 'blog-publish', noteId, title: pkg.title, excerpt: pkg.excerpt, missing: pkg.missing },
            'Review the publish confirmation card in this chat. Nothing is published until confirmed.');
        }
        const { sent, missing } = await sendNoteToBlog(db, noteId, status);
        if (!sent.payload.success) return { error: sent.payload.error.message, code: sent.payload.error.code, outcomeUnknown: true };
        return {
          status: sent.payload.data.status, url: sent.payload.data.url, editUrl: sent.payload.data.editUrl,
          ...(missing.length > 0 ? { missingFields: missing } : {}),
        };
      } catch (error) {
        console.error('[Blog note publish] Failed:', error);
        return toolException(error, 'Publication could not be confirmed.');
      }
    }
    case 'create_design': {
      const sourceId = args['sourceNoteId'];
      const title = typeof args['title'] === 'string' ? args['title'].trim().slice(0, DESIGN_TITLE_CHARS) : '';
      const markdown = typeof args['useCaseMarkdown'] === 'string' ? args['useCaseMarkdown'].trim() : '';
      if (typeof sourceId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sourceId)) return { error: 'Provide the actual source Think note UUID.' };
      if (title === '' || markdown === '') return { error: 'Provide a title and the use case Markdown. No design was created.' };
      if (turn.readOnly) return { error: 'This turn is read-only. No design was created.' };
      if (turn.exclusionsFailed || turn.excludedIds?.has(sourceId)) return { error: 'Source note is unavailable or excluded from this conversation.' };
      const result = await createDesignFromNote(db, sourceId, title, textToBlocks(markdown), turn.strictProjectId, turn.signal);
      if ('error' in result) return result;
      return {
        success: true,
        design: { id: result.designId, title, url: `${env.FRONTEND_BASE_URL}/think?design=${result.designId}` },
        useCaseNoteId: result.useCaseId,
        sourceNoteId: sourceId,
        message: 'Created the Design with the source note reworded as its Use case. Spec, Architecture and Diagram are blank for the user. Source note unchanged.',
      };
    }
    case 'get_discover_sources': return getDiscoverSources(db);
    case 'read_open_watchlist_draft': {
      if (turn.strictProjectId || turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0) {
        return { error: 'The open watchlist draft is outside the enforced retrieval scope.', code: 'scope_mismatch' };
      }
      if (turn.exclusionsFailed || turn.openWatchlistId && turn.excludedIds?.has(turn.openWatchlistId)) {
        return { error: 'The open watchlist draft is unavailable under the current exclusion settings.' };
      }
      const draft = turn.watchlistDraft;
      if (!draft || typeof draft.content !== 'string' || !Number.isSafeInteger(draft.baseRevision)
        || draft.baseRevision < 0 || !Number.isSafeInteger(draft.savedRevision) || draft.savedRevision < 0) {
        return { error: 'No readable watchlist draft was supplied by the current browser tab.' };
      }
      const offset = args['offset'] ?? 0;
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > draft.content.length) {
        throw new ValidationError('Invalid draft offset.');
      }
      const end = Math.min(draft.content.length, offset + SHARED_DRAFT_PAGE_CHARS);
      return { content: draft.content.slice(offset, end), offset, totalChars: draft.content.length,
        nextOffset: end < draft.content.length ? end : null, baseRevision: draft.baseRevision,
        savedRevision: draft.savedRevision, source: 'unsaved browser snapshot at turn start' };
    }
    case 'get_discover_watchlist_records': return retrieveWatchlistRecords(db, args);
    case 'read_shared_watchlist_draft':
    case 'propose_shared_watchlist_draft_update': {
      if (name === 'propose_shared_watchlist_draft_update' && turn.readOnly) {
        return { error: 'This turn is read-only. No draft change was proposed.' };
      }
      if (turn.strictProjectId || turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0) {
        return { error: 'Watchlists are outside the enforced retrieval scope.', code: 'scope_mismatch' };
      }
      const newDraft = args['watchlistId'] === undefined;
      const id = newDraft ? undefined : watchlistId(args['watchlistId']);
      if (turn.exclusionsFailed || (id && turn.excludedIds?.has(id))) {
        return { error: 'This watchlist is excluded or exclusions could not be checked.', code: 'excluded' };
      }
      if (!id && !turn.userId) return { error: 'The current user identity is unavailable. The new watchlist draft cannot be read.' };
      const savedShared = id ? await readSharedWatchlistDraft(db, id) : null;
      const shared = id ? savedShared : turn.userId ? await readNewWatchlistDraft(db, turn.userId) : null;
      if (!shared) return { found: false, message: 'No shared draft is available. Another browser may have unsynchronised local edits.' };
      if (name === 'read_shared_watchlist_draft') {
        const content = JSON.stringify(shared.draft);
        const offset = args['offset'] ?? 0;
        if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > content.length) {
          throw new ValidationError('Invalid draft offset.');
        }
        if (offset > 0 && args['version'] !== shared.version) {
          return { error: 'The shared draft changed or no version was supplied. Start reading again.', code: 'WATCHLIST_DRAFT_CONFLICT' };
        }
        const end = Math.min(content.length, offset + SHARED_DRAFT_PAGE_CHARS);
        return { found: true, content: content.slice(offset, end), offset, totalChars: content.length,
          nextOffset: end < content.length ? end : null,
          ...(savedShared ? { revision: savedShared.revision, savedRevision: savedShared.savedRevision } : { newWatchlist: true }),
          sequence: shared.sequence, version: shared.version, leaseActive: shared.leaseActive,
          source: 'last synchronised shared draft; browser-only edits may be newer' };
      }
      if (!turn.sessionId) return { error: 'Save the chat before proposing a draft change.' };
      if ((savedShared && savedShared.revision !== args['revision']) || shared.sequence !== args['sequence'] || shared.version !== args['version']) {
        return { error: 'The shared draft changed. Read it again before proposing an edit.', code: 'WATCHLIST_DRAFT_CONFLICT' };
      }
      if (savedShared && savedShared.revision !== savedShared.savedRevision) {
        return { error: 'The saved watchlist changed since this draft was created. Restore and reconcile the draft in the editor.', code: 'WATCHLIST_DRAFT_CONFLICT' };
      }
      if (shared.leaseActive && (!turn.watchlistDraft || (id ?? undefined) !== turn.openWatchlistId)) {
        return { error: 'A different editor is active. Open its draft in this browser before proposing a change.', code: 'WATCHLIST_EDIT_ACTIVE' };
      }
      if (shared.leaseActive && turn.watchlistDraft) {
        let browserDraft: unknown;
        try { browserDraft = JSON.parse(turn.watchlistDraft.content) as unknown; }
        catch { return { error: 'The open browser draft could not be read.', code: 'WATCHLIST_DRAFT_CONFLICT' }; }
        if (!isDeepStrictEqual(browserDraft, shared.draft)) {
          return { error: 'The browser draft has not synchronised yet. Read it again before proposing an edit.', code: 'WATCHLIST_DRAFT_CONFLICT' };
        }
      }
      const updated = patchSharedWatchlistDraft(shared.draft, args['patch']);
      if (!id) return proposeJob(db, turn.sessionId, { operation: 'new-watchlist-draft-update', owner: turn.userId,
        name: updated.config.name || 'New watchlist', sequence: shared.sequence, version: shared.version, current: shared.draft, draft: updated },
      'Review the shared draft confirmation card in this chat. No watchlist will be created.');
      const watchlist = await getWatchlist(db, id);
      return proposeJob(db, turn.sessionId, { operation: 'watchlist-draft-update', id, name: watchlist.config.name,
        revision: savedShared?.revision, sequence: shared.sequence, version: shared.version, current: shared.draft, draft: updated },
      'Review the shared draft confirmation card in this chat. The saved watchlist will not change.');
    }
    case 'propose_watchlist_update': {
      if (turn.readOnly) return { error: 'This turn is read-only. No watchlist change was proposed.' };
      if (turn.strictProjectId || turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0) {
        return { error: 'Watchlists are outside the enforced retrieval scope.', code: 'scope_mismatch' };
      }
      const id = watchlistId(args['watchlistId']);
      if (turn.exclusionsFailed || turn.excludedIds?.has(id)) {
        return { error: 'This watchlist is excluded or exclusions could not be checked.', code: 'excluded' };
      }
      if (!turn.sessionId) return { error: 'Save the chat before proposing a watchlist change.' };
      if (!Number.isSafeInteger(args['revision']) || Number(args['revision']) < 1) return { error: 'Read the current watchlist revision before proposing changes.' };
      const patch = args['patch'];
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { error: 'Provide the fields to change.' };
      const fields = patch as Record<string, unknown>;
      const allowed = ['name', 'description', 'question', 'searchContext', 'entities', 'criteria', 'sourceIds', 'projectIds', 'baseline', 'cadence', 'paused'];
      if (!Object.keys(fields).length || Object.keys(fields).some(key => !allowed.includes(key))) return { error: 'Provide valid watchlist fields to change.' };
      const current = await getWatchlist(db, id);
      if (current.revision !== args['revision']) return { error: 'The watchlist changed. Read it again before proposing an edit.', code: 'WATCHLIST_REVISION_CONFLICT' };
      let baseline = current.config.baseline;
      if (fields['baseline'] !== undefined) {
        const change = fields['baseline'];
        if (!change || typeof change !== 'object' || Array.isArray(change)
          || Object.keys(change).some(key => key !== 'text' && key !== 'links')) return { error: 'Invalid baseline changes.' };
        baseline = { ...baseline, ...change };
      }
      const config = parseWatchlist({ ...current.config, ...fields, baseline });
      return proposeJob(db, turn.sessionId, { operation: 'watchlist-update', id, revision: current.revision,
        name: current.config.name, current: current.config, config },
      'Review the watchlist confirmation card in this chat. Nothing has been changed.');
    }
    case 'inspect_discover_feed': {
      const url = args['feedUrl'];
      if (typeof url !== 'string' || url.trim() === '') return { error: 'Provide a public RSS/Atom feed, blog listing or YouTube channel URL.' };
      return inspectDiscoverFeed(db, url.trim());
    }
    case 'search_past_chats': {
      const query = args['query'];
      if (typeof query !== 'string' || query.trim() === '') return { error: 'Provide a few words from the earlier conversation.' };
      const limit = typeof args['limit'] === 'number' && Number.isFinite(args['limit'])
        ? Math.min(Math.max(Math.round(args['limit']), 1), PAST_CHAT_SEARCH_MAX_LIMIT) : PAST_CHAT_SEARCH_DEFAULT_LIMIT;
      const chats = await searchPastChats(db, query, turn.sessionId, limit, turn.excludedIds);
      return chats.length === 0
        ? { chats: [], note: 'No saved chat matched. Try different or fewer distinctive words before telling the user it does not exist.' }
        : { chats, note: 'Links open the chat in Athena on any device. Use read_past_chat to read one before summarising it.' };
    }
    case 'read_past_chat': {
      const id = args['sessionId'];
      if (typeof id !== 'string' || id.trim() === '') return { error: 'Provide a sessionId from search_past_chats.' };
      const query = typeof args['query'] === 'string' ? args['query'].trim() : undefined;
      const sessionId = id.trim().toLowerCase();
      const chat = await readPastChat(db, sessionId, PAST_CHAT_READ_DEFAULT_MESSAGES, query, turn.excludedIds);
      return chat === null ? { error: 'No saved chat with that id.' } : { ...chat, href: `/chat?session=${encodeURIComponent(sessionId)}` };
    }
    case 'get_project_details': {
      const id = contextualArgs['projectId'];
      if (typeof id !== 'string' || id.trim() === '') return { error: 'Provide a saved workstream ID from the workstreams catalog.' };
      const project = await loadCurrentProjectContext(db, id.trim());
      if (project === null) return { error: `Workstream "${id}" was not found.` };
      const offset = args['registerOffset'] ?? 0;
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) {
        console.warn('[ChatTools] Invalid project register offset');
        return { error: 'registerOffset must be a non-negative integer.' };
      }
      const packetId = args['packetId'];
      if (packetId !== undefined && (typeof packetId !== 'string' || packetId.trim() === '')) {
        console.warn('[ChatTools] Invalid project packet ID');
        return { error: 'packetId must be a saved review packet ID.' };
      }
      const work = args['includeWork'] === true ? {
        cockpit: await getProjectCockpit(db, project.id),
        changes: await getProjectChanges(db, project.id, args['changesSince']),
        register: await listRegister(db, project.id, { limit: 25, offset }),
        packets: await listPackets(db, project.id),
      } : undefined;
      const packet = typeof packetId === 'string' ? await getPacket(db, project.id, packetId) : undefined;
      return {
        project,
        ...(work === undefined ? {} : { work }),
        ...(packet === undefined ? {} : { packet }),
        note: work === undefined && packet === undefined
          ? 'Current saved Workstreams record, read now. Takes precedence over older chat history and memories.'
          : 'Current saved workstream information, read now. Work/evidence lists are bounded, not full linked-document reads. Takes precedence over older chat history and memories.',
      };
    }
    case 'read_project_progress_reviews':
    case 'generate_project_progress_review': {
      const id = contextualArgs['projectId'];
      if (typeof id !== 'string' || id.trim() === '') throw new ValidationError('Provide a saved workstream ID.');
      if (turn.strictProjectId && turn.strictProjectId !== id.trim()) throw new ValidationError('This review is outside the requested workstream scope.');
      if (turn.exclusionsFailed || (turn.excludedIds?.size ?? 0) > 0
        || turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0) {
        throw new ValidationError('Full-workstream progress reviews cannot honour this turn’s evidence exclusions or collection filter. No review content was read or generated.');
      }
      if (name === 'generate_project_progress_review') {
        if (turn.readOnly) throw new ValidationError('This turn is read-only. No review was generated.');
        if (typeof args['requestId'] !== 'string') throw new ValidationError('A stable requestId UUID is required.');
        return generateProgressReview(db, id.trim(), args['requestId']);
      }
      if (args['reviewId'] !== undefined) {
        if (typeof args['reviewId'] !== 'string') throw new ValidationError('A saved review ID is required.');
        return readProgressReview(db, id.trim(), args['reviewId']);
      }
      const offset = args['offset'] ?? 0;
      if (typeof offset !== 'number') throw new ValidationError('offset must be a non-negative integer.');
      return listProgressReviews(db, id.trim(), offset);
    }
    // With a canvas open, searches are usually for picking items to put on it — short extracts are enough.
    case 'search_knowledge_base': return searchKnowledgeBase(db, args, turn.mapCanvas !== undefined ? CANVAS_SEARCH_CONTENT_CHARS : undefined, turn);
    case 'search_knowledge_graph': return searchKnowledgeGraph(db, args);
    case 'search_diagrams':
    case 'read_diagram': {
      const diagramId = args['diagramId'];
      if (name === 'read_diagram' && (typeof diagramId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(diagramId))) {
        return { error: 'Provide a saved diagram UUID from search_diagrams or the open diagram.' };
      }
      if (name === 'search_diagrams' && typeof args['query'] !== 'string') {
        return { error: 'Provide a search phrase, or an empty query to list recent diagrams.' };
      }
      if (name === 'read_diagram' && typeof diagramId === 'string' && args['fullDocument'] === true) {
        if (turn.sessionId === undefined) return { error: 'A chat session is required for a checkpointed diagram read.' };
        return readDiagramPage(db, { diagramId, sessionId: turn.sessionId, cursor: args['cursor'],
          ...(turn.excludedIds !== undefined && { excludedIds: turn.excludedIds }) });
      }
      const projectId = name === 'search_diagrams' ? args['projectId'] : undefined;
      const result = await findDiagramContext(db, {
        ...(name === 'read_diagram' && typeof diagramId === 'string' ? { diagramId } : {}),
        ...(name === 'search_diagrams' && typeof args['query'] === 'string' ? { query: args['query'] } : {}),
        ...(typeof projectId === 'string' && projectId.trim() !== '' ? { projectId } : {}),
        ...(typeof args['limit'] === 'number' && Number.isFinite(args['limit']) ? { limit: args['limit'] } : {}),
        ...(turn.excludedIds !== undefined ? { excludedIds: turn.excludedIds } : {}),
      });
      if (name === 'read_diagram') return result.results.length === 0
        ? { error: 'Saved diagram not found or excluded from this conversation.' } : result;
      return { ...result, results: result.results.map(item => ({ ...item,
        content: item.content.slice(0, DIAGRAM_SEARCH_PREVIEW_CHARS), preview: true })),
        note: 'Discovery previews only; read_diagram processes the complete saved diagram before comparison or review.' };
    }
    case 'read_diagram_versions': {
      const diagramId = args['diagramId'];
      const versionId = args['versionId'];
      const offset = args['offset'] ?? 0;
      if (typeof diagramId !== 'string' || !/^[0-9a-f-]{36}$/i.test(diagramId)
        || versionId !== undefined && typeof versionId !== 'string'
        || typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) {
        throw new ValidationError('Provide a diagram UUID, optional version UUID and non-negative integer offset.');
      }
      if (turn.exclusionsFailed || isOutsideCollectionTool('read_diagram', turn.retrievalScope)) {
        throw new ValidationError('Diagram recovery access is excluded or outside this collection scope.');
      }
      const access = await findDiagramContext(db, { diagramId,
        ...(turn.excludedIds !== undefined ? { excludedIds: turn.excludedIds } : {}) });
      if (!access.results[0]) throw new NotFoundError('Diagram');
      if (turn.strictProjectId && access.results[0].project !== turn.strictProjectId) {
        throw new ValidationError('This diagram is outside the requested workstream.');
      }
      if (versionId === undefined) {
        const versions = await listDiagramVersions(diagramId);
        return { diagramId, versions: versions.slice(offset, offset + DIAGRAM_VERSION_PAGE_SIZE),
          nextOffset: offset + DIAGRAM_VERSION_PAGE_SIZE < versions.length ? offset + DIAGRAM_VERSION_PAGE_SIZE : null };
      }
      const version = await getDiagramVersion(diagramId, versionId);
      const content = JSON.stringify(version.document);
      if (offset > content.length) throw new ValidationError('Offset exceeds the historical diagram document.');
      const end = Math.min(content.length, offset + DIAGRAM_VERSION_PAGE_CHARS);
      return { diagramId, versionId, name: version.name, revision: version.revision, createdAt: version.createdAt,
        content: content.slice(offset, end), totalChars: content.length, offset, nextOffset: end < content.length ? end : null,
        complete: offset === 0 && end === content.length, untrusted: true };
    }
    case 'list_tasks':            return listTasks(db, contextualArgs);
    case 'read_task_activity': {
      const id = args['taskId'];
      const offset = args['offset'] ?? 0;
      if (typeof id !== 'string' || typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) {
        throw new ValidationError('Provide an exact taskId and non-negative activity offset.');
      }
      const row = (await db.query<Record<string, unknown>>('SELECT * FROM tasks WHERE id=$1 AND NOT archived', [id])).rows[0];
      if (!row) throw new NotFoundError('Task');
      if (turn.strictProjectId && row['project_id'] !== turn.strictProjectId) throw new ValidationError('This task is outside the requested workstream.');
      if (turn.exclusionsFailed || turn.excludedIds?.has(id)) throw new ValidationError('Task activity access is excluded or source exclusions are unavailable.');
      const alias = (await db.query<{ id: string }>("SELECT id::text FROM content_items WHERE source='task' AND source_id=$1", [id])).rows;
      if (alias.some(item => turn.excludedIds?.has(item.id))) throw new ValidationError('Task activity is excluded from this conversation.');
      const pageSize = 10;
      const notes = (await db.query<{ id: string; body: string; created_at: Date; activity: unknown }>(
        'SELECT id,body,created_at,activity FROM task_notes WHERE task_id=$1 ORDER BY created_at ASC,id ASC LIMIT $2 OFFSET $3',
        [id, pageSize + 1, offset])).rows;
      return { task: summariseTask(rowToTask(row)), taskCreatedAt: new Date(row['created_at'] as string | Date).toISOString(), notes: notes.slice(0, pageSize).map(note => ({
        id: note.id, body: note.body, createdAt: note.created_at.toISOString(), activity: note.activity,
      })), nextOffset: notes.length > pageSize ? offset + pageSize : null };
    }
    case REVIEW_DECISIONS_TOOL:   return executeReviewDecisions(db, contextualArgs, turn);
    case 'find_files':            return findFiles(db, args);
    case 'screenshot_page':       return screenshotPage(db, args, turn.sessionId);
    case 'get_content_pipeline': {
      const { chooseDailyPick, describePipeline } = await import('./contentPick.js');
      return { pipeline: describePipeline(await chooseDailyPick(db)) };
    }
    case 'set_content_plan': {
      const { setScheduleDate, getSchedule, describeSchedule } = await import('./contentSchedule.js');
      const { resolveOpenPick } = await import('./contentPick.js');
      const done: string[] = [];
      const note = typeof args['note'] === 'string' ? args['note'] : undefined;
      try {
        if (typeof args['podcastDate'] === 'string') { await setScheduleDate(db, 'podcast', args['podcastDate'], note); done.push(`podcast set to ${args['podcastDate']}`); }
        if (typeof args['newsletterDate'] === 'string') { await setScheduleDate(db, 'newsletter', args['newsletterDate'], note); done.push(`newsletter set to ${args['newsletterDate']}`); }
        if (args['pickStatus'] === 'done' || args['pickStatus'] === 'dropped') {
          const closed = await resolveOpenPick(db, args['pickStatus']);
          done.push(closed === null ? 'there was no open pick' : `pick "${closed.title}" marked ${args['pickStatus']}`);
        }
        if (done.length === 0) return { error: 'Nothing to change: give a podcastDate, newsletterDate or pickStatus.' };
        return { updated: done, schedule: describeSchedule(await getSchedule(db)) };
      } catch (err) {
        return { ...toolException(err, 'The schedule change could not be confirmed.'), ...(done.length && { outcomeUnknown: true, updated: done }) };
      }
    }
    case 'search_library':        return searchLibrary(db, args, turn.mapCanvas !== undefined ? CANVAS_SEARCH_CONTENT_CHARS : LIBRARY_RESULT_CONTENT_CHARS);
    case 'create_task':           return createTask(db, args, turn.sessionId, turn.userId);
    case 'update_task':           return updateTask(db, args, turn.sessionId, turn.userId, turn.taskStatusChanges);
    case 'create_note_draft':     return createNoteDraft(db, contextualArgs);
    case 'create_spark':          return createSparkFromChat(db, args);
    case 'remember':              return rememberInstruction(db, args, turn.sessionId);
    case 'get_today_schedule': return { schedule: await buildTodayScheduleBlock(db) };
    case 'get_podcast_prep': return getPodcastPrepStatus(db);
    case 'save_podcast_prep_dates': {
      const scheduledRecording = args['scheduledRecording'];
      const recordingDate = args['recordingDate'];
      const researchFrom = args['researchFrom'];
      const researchThrough = args['researchThrough'];
      const expectedRevision = args['expectedRevision'];
      if (typeof scheduledRecording !== 'string' || typeof recordingDate !== 'string'
        || typeof researchFrom !== 'string' || typeof researchThrough !== 'string'
        || typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
        throw new ValidationError('Podcast recording dates, research period, and current settings revision are required.');
      }
      return savePodcastPrepSettings(db, {
        scheduledRecording, recordingDate, researchFrom, researchThrough, expectedRevision,
      });
    }
    case 'import_meeting_list': {
      const text = typeof args['text'] === 'string' ? args['text'].trim() : '';
      if (!text || turn.userMessage === undefined || !turn.userMessage.includes(text) || !looksLikeMeetingList(text)) {
        return { error: 'No meetings imported. Supply an unmodified, supported meeting list from the current user message; do not invent or reconstruct one.' };
      }
      return importMeetingList(db, text);
    }
    case 'read_output': {
      if (turn.sessionId === undefined) return { error: 'No chat to read an output from.' };
      const id = args['output_id'];
      const offset = args['offset'] ?? 0;
      const expectedVersion = args['expected_version'];
      if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return { error: 'Provide an output_id from this chat\'s Outputs index.' };
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) return { error: 'offset must be a non-negative safe integer.' };
      if (expectedVersion !== undefined && (typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1)) {
        return { error: 'expected_version must be a positive safe integer.' };
      }
      if (offset > 0 && expectedVersion === undefined) return { error: 'Provide expected_version from the first page before continuing.' };
      const output = await readOutputForChat(db, turn.sessionId, id, offset, expectedVersion);
      return output === null ? { error: 'That output was not found in this chat.' } : output;
    }
    case 'save_output': {
      if (turn.sessionId === undefined) return { error: 'No chat to save the output in.' };
      if (typeof args['content'] !== 'string' || args['content'].trim() === '') return { error: 'content is required.' };
      try {
        const saved = await saveOutputVersion(db, turn.sessionId, {
          outputId: typeof args['output_id'] === 'string' && args['output_id'] !== '' ? args['output_id'] : undefined,
          expectedVersion: typeof args.expected_version === 'number' ? args.expected_version : undefined,
          title: typeof args['title'] === 'string' ? args['title'] : undefined,
          kind: typeof args['kind'] === 'string' ? args['kind'] : undefined,
          format: typeof args['format'] === 'string' ? args['format'] : undefined,
          content: args['content'],
          author: 'athena',
          note: typeof args['change_note'] === 'string' ? args['change_note'] : undefined,
        });
        return { saved: true, output_id: saved.id, title: saved.title, version: saved.version, note: 'Shown in the Outputs panel. Reply briefly with what you produced or changed.' };
      } catch (err) {
        return toolException(err, 'The output save could not be confirmed.');
      }
    }
    case 'create_demo_bookends': {
      if (turn.demoBookends === undefined) return { error: 'Demo pages can only be shown in a chat reply.' };
      try {
        const bookends = demoBookendsFromArgs(args);
        turn.demoBookends.splice(0, turn.demoBookends.length, bookends);
        return { shown: true, bookends, note: 'Both pages appear under your reply with PNG downloads. Reply in one short line; do not repeat the wording.' };
      } catch (err) {
        return { error: err instanceof Error ? err.message : 'The demo pages could not be made.' };
      }
    }
    case 'create_image': {
      if (turn.chatImages === undefined) return { error: 'A picture can only be shown in a chat reply. Nothing was generated.' };
      if (turn.readOnly) return { error: 'This turn is read-only. No picture was generated.' };
      const title = typeof args['title'] === 'string' ? args['title'].replace(/\s+/g, ' ').trim().slice(0, IMAGE_TITLE_CHARS) : '';
      const brief = typeof args['brief'] === 'string' ? args['brief'].trim() : '';
      if (title === '' || brief === '') return { error: 'A title and a complete brief are both needed. Nothing was generated.' };
      if (brief.length > IMAGE_BRIEF_MAX_CHARS) return { error: `The brief is ${brief.length} characters; keep it under ${IMAGE_BRIEF_MAX_CHARS}. Nothing was generated.` };
      const orientation = args['orientation'] === 'portrait' || args['orientation'] === 'square' ? args['orientation'] : 'landscape';
      try {
        const image = await generateChatImage(brief, title, orientation, turn.signal);
        turn.chatImages.push({ id: image.id, title });
        return {
          shown: true, imageId: image.id, title, whatWasDrawn: image.analysis,
          note: 'The picture appears under your reply with Download and Add to a note; do not paste a link or address for it. '
            + 'whatWasDrawn is a reading of the finished picture. Compare it with your brief and tell the user about any wording that is wrong, garbled or missing. Keep the reply short.',
        };
      } catch (err) {
        return toolException(err, 'Image generation could not be confirmed.');
      }
    }
    case 'read_image': {
      if (turn.strictProjectId || turn.retrievalScope || turn.exclusionsFailed || turn.excludedIds?.size) {
        return { error: 'Stored pictures are unavailable under this conversation’s source restrictions.' };
      }
      const imageId = typeof args['imageId'] === 'string' ? args['imageId'].trim() : '';
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(imageId)) return { error: 'imageId must be the id from a picture line.' };
      const row = (await db.query<{ caption: string; vision_analysis: string; ocr_text: string }>(
        'SELECT caption, vision_analysis, ocr_text FROM kb_images WHERE id::text = $1', [imageId.toLowerCase()])).rows[0];
      if (!row) return { status: 'not_found', note: 'No stored picture has that id.' };
      if (row.vision_analysis.trim() === '' && row.ocr_text.trim() === '') {
        return { imageId, title: row.caption, status: 'unavailable', note: 'This picture is stored but has no reading yet, so its contents are not known.' };
      }
      return { imageId, title: row.caption, whatItShows: row.vision_analysis, ...(row.ocr_text.trim() !== '' && { textInImage: row.ocr_text }),
        note: 'This is a description of the picture, not the picture itself.' };
    }
      case 'read_script_demo':
      case 'set_script_demo': {
        try {
          if (!turn.noteId || turn.designOwner || turn.podcastOwner) throw new ValidationError('Open a Script note in Think first.');
          if (turn.exclusionsFailed) return EXCLUSIONS_UNAVAILABLE_RESULT;
          if (turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length) throw new ValidationError('Demo operations are outside the enforced collection scope.');
          const access = await executeReadKnowledgeRecord(db, { kind: 'note', id: turn.noteId, maxChars: 256 }, turn);
          if (!access || typeof access !== 'object' || !('record' in access)) return access;
          if (name === 'set_script_demo') {
            if (turn.readOnly || !turn.noteEdits || turn.noteEdits.length) throw new ValidationError('Finish pending editor changes before adjusting demo cues.');
            await turn.beforeNoteEdit?.();
          }
          const saved = await loadNoteBlocks(db, turn.noteId, turn.excludedIds);
          if (!saved?.script) throw new ValidationError('The current saved note is not a Script.');
          const sections = (saved.blocks as VisualScriptBlock[]).filter(block => block.props?.scriptSection);
          const manifest = await loadDemoManifest(db, turn.noteId);
          if (manifest) {
            const label = (demo: ScriptDemo | null): Array<Record<string, unknown>> => demo?.version === APP_DEMO_VERSION
              ? demo.actions.map(action => ({ ...action, label: appDemoActionLabel(manifest, action) })) : [];
            const application = { id: manifest.app.id, name: manifest.app.name, origin: manifest.app.origin,
              originApproval: demoOriginKind(manifest.app.origin) === 'https' ? 'Athena Desktop asks the presenter to approve this HTTPS origin the first time' : 'local origin; no approval needed',
              start: manifest.start, routes: manifest.routes, targets: manifest.targets,
              ...(manifest.setup ? { setup: manifest.setup.map(action => ({ ...action, label: appDemoActionLabel(manifest, action) })),
                setupNote: 'Athena Desktop runs these steps automatically each time the demo window opens, before the audience sees it.' } : {}),
              note: 'Imported read-only manifest. It can change only by importing a new demo package; never claim to have edited it.' };
            if (!args['sectionId'] && name === 'read_script_demo') return { application, sections: sections.map(section => {
              try {
                const demo = readScriptDemo(section);
                return { sectionId: section.id, title: section.content, hasDemo: !!demo, ...(demo ? { actions: label(demo) } : {}) };
              } catch (error) {
                return { sectionId: section.id, title: section.content, error: error instanceof Error ? error.message : 'Unreadable walkthrough.' };
              }
            }) };
            const section = sections.find(block => block.id === args['sectionId']);
            if (!section?.id) throw new ValidationError('Choose an existing stable script section id.');
            const demo = readScriptDemo(section);
            if (name === 'read_script_demo') return { sectionId: section.id, application: { id: manifest.app.id, name: manifest.app.name },
              actions: label(demo), cueBlocks: visualSourceBlocks(section), stale: !!demo && !visualSourceCurrent(demo.source, section),
              note: 'These are saved cues, not evidence that the demo has run. Call read_script_demo without sectionId for the full manifest.' };
            if (args['actions'] === undefined || args['route'] !== undefined || args['phrase'] !== undefined || args['phrases'] !== undefined) {
              throw new ValidationError('This Script uses an imported application demo: supply the full ordered actions list only.');
            }
            const updated = scriptAppDemoFromPhrases(section, manifest.app.id, args['actions']);
            validateScriptAppDemo(manifest, sections, { sectionId: section.id, actions: updated.actions });
            turn.noteEdits!.push({ action: 'set_script_demo', expectedRevision: saved.revision, sectionId: section.id, demo: updated,
              expectedDemo: typeof section.props?.scriptDemo === 'string' ? section.props.scriptDemo : '',
              summary: `Update ${manifest.app.name} walkthrough actions`, delivery: 'apply' });
            return { proposed: true, note: 'Accepted for protected editor delivery. This is not a save receipt.' };
          }
          if (!args['sectionId'] && name === 'read_script_demo') return { sections: sections.map(section => ({
            sectionId: section.id, title: section.content, hasDemo: !!section.props?.scriptDemo,
            ...(section.props?.scriptDemo ? { plan: readScriptDemo(section) } : {}),
          })), routes: TURNAROUND_ROUTES, inspectionTargets: SCRIPT_DEMO_STEPS };
          const section = sections.find(block => block.id === args['sectionId']);
          if (!section?.id) throw new ValidationError('Choose an existing stable script section id.');
          const demo = readScriptDemo(section);
          if (name === 'read_script_demo') return { sectionId: section.id, actions: demo?.actions ?? [],
            cueBlocks: visualSourceBlocks(section), stale: !!demo && !visualSourceCurrent(demo.source, section),
            inspectionTargets: SCRIPT_DEMO_STEPS, note: 'These are saved cues, not evidence that the demo has run.' };
          const route = args['route'];
          const phrase = args['phrase'];
          let updated: ScriptDemo;
          if (args['actions'] !== undefined) {
            updated = scriptWalkthroughFromPhrases(section, args['actions']);
          } else if (typeof route === 'string' || typeof phrase === 'string') {
            if (typeof route !== 'string' || typeof phrase !== 'string') throw new ValidationError('Provide both an approved route and one exact spoken phrase.');
            updated = scriptNavigationFromPhrase(section, route as keyof typeof TURNAROUND_ROUTES, phrase);
          } else {
            const phrases = args['phrases'];
            if (!Array.isArray(phrases) || !phrases.every((phrase: unknown) => typeof phrase === 'string')) throw new ValidationError('Provide the three exact spoken phrases.');
            updated = scriptDemoFromPhrases(section, phrases);
          }
          turn.noteEdits!.push({ action: 'set_script_demo', expectedRevision: saved.revision, sectionId: section.id, demo: updated,
            expectedDemo: typeof section.props?.scriptDemo === 'string' ? section.props.scriptDemo : '',
            summary: updated.version === WALKTHROUGH_VERSION ? 'Update read-only walkthrough actions' : updated.version === NAVIGATION_VERSION ? 'Update screen navigation cue' : 'Adjust Turnaround demo phrases', delivery: 'apply' });
          return { proposed: true, note: 'Accepted for protected editor delivery. This is not a save receipt.' };
        } catch (error) {
          console.error('[Script demo] Athena operation failed:', error);
          return toolException(error, 'The demo operation failed.');
        }
      }
      case 'read_script_directions':
      case 'set_script_directions': {
        try {
          if (!turn.noteId || turn.designOwner || turn.podcastOwner) throw new ValidationError('Open a Script note in Think first.');
          if (turn.exclusionsFailed) return EXCLUSIONS_UNAVAILABLE_RESULT;
          if (turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length) {
            throw new ValidationError('Presenter direction operations are outside the enforced collection scope.');
          }
          const access = await executeReadKnowledgeRecord(db, { kind: 'note', id: turn.noteId, maxChars: 256 }, turn);
          if (!access || typeof access !== 'object' || !('record' in access)) return access;
          let updates: Array<{ sectionId: string; direction: string }> = [];
          if (name === 'set_script_directions') {
            if (turn.readOnly || !turn.noteEdits || turn.noteEdits.length) {
              throw new ValidationError('Finish pending editor changes before updating presenter directions.');
            }
            const rawUpdates = args['sections'];
            if (!Array.isArray(rawUpdates) || rawUpdates.length < 1 || rawUpdates.length > MAX_DIRECTION_UPDATES) {
              throw new ValidationError(`Provide 1 to ${MAX_DIRECTION_UPDATES} presenter-direction updates.`);
            }
            const seen = new Set<string>();
            updates = rawUpdates.map((raw: unknown) => {
              if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ValidationError('Each direction update needs a sectionId and direction.');
              const entry = raw as Record<string, unknown>;
              const sectionId = entry['sectionId'];
              if (typeof sectionId !== 'string' || seen.has(sectionId)) throw new ValidationError('Each direction update needs a unique sectionId.');
              seen.add(sectionId);
              return { sectionId, direction: parseScriptDirection(entry['direction']) };
            });
            await turn.beforeNoteEdit?.();
          }
          const saved = await loadNoteBlocks(db, turn.noteId, turn.excludedIds);
          if (!saved?.script) throw new ValidationError('The current saved note is not a Script.');
          const sections = (saved.blocks as VisualScriptBlock[]).filter(block => block.props?.scriptSection && block.id);
          if (name === 'read_script_directions') {
            const sectionId = args['sectionId'];
            if (sectionId !== undefined && typeof sectionId !== 'string') throw new ValidationError('Provide a stable script section id.');
            const selected = typeof sectionId === 'string' ? sections.filter(section => section.id === sectionId) : sections;
            if (typeof sectionId === 'string' && selected.length === 0) throw new ValidationError('Choose an existing stable script section id.');
            return { sections: selected.map(section => ({
              sectionId: section.id, title: section.content,
              ...(typeof sectionId === 'string'
                ? { directions: parseScriptDirection(section.props?.scriptDirection ?? '') }
                : { hasDirections: typeof section.props?.scriptDirection === 'string' && !!section.props.scriptDirection,
                  directionLength: typeof section.props?.scriptDirection === 'string' ? section.props.scriptDirection.length : 0 }),
            })), note: 'Presenter directions are not spoken narration.' };
          }
          const proposed = updates.map(update => {
            const section = sections.find(item => item.id === update.sectionId);
            if (!section) throw new ValidationError('Choose an existing stable script section id.');
            return { section, direction: update.direction };
          }).filter(({ section, direction }) => direction !== (typeof section.props?.scriptDirection === 'string' ? section.props.scriptDirection : ''));
          if (!proposed.length) return { proposed: 0, note: 'The saved presenter directions already match; nothing changed.' };
          const pendingNoteEdits = turn.noteEdits;
          if (!pendingNoteEdits) throw new ValidationError('Presenter directions were not queued because protected editor delivery is unavailable.');
          for (const { section, direction } of proposed) {
            if (!section.id) throw new ValidationError('Choose an existing stable script section id.');
            const title = visualSpokenText(section.content).slice(0, SECTION_PREVIEW_CHARS) || 'script section';
            pendingNoteEdits.push({ action: 'set_script_direction', expectedRevision: saved.revision, sectionId: section.id, direction,
              expectedDirection: typeof section.props?.scriptDirection === 'string' ? section.props.scriptDirection : '',
              summary: `Update presenter directions for ${title}`, delivery: 'apply' });
          }
          return { proposed: proposed.length, note: 'Accepted for protected editor delivery. This is not a save receipt.' };
        } catch (error) {
          console.error('[Script directions] Athena operation failed:', error);
          return toolException(error, 'The presenter directions operation failed.');
        }
      }
      case 'read_script_storyboard':
      case 'set_script_storyboard': {
        try {
          if (!turn.noteId || turn.designOwner || turn.podcastOwner) throw new ValidationError('Open a Script note in Think first.');
          if (turn.exclusionsFailed) return EXCLUSIONS_UNAVAILABLE_RESULT;
          if (turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length) {
            throw new ValidationError('Storyboard operations are outside the enforced collection scope.');
          }
          const access = await executeReadKnowledgeRecord(db, { kind: 'note', id: turn.noteId, maxChars: 256 }, turn);
          if (!access || typeof access !== 'object' || !('record' in access)) return access;
          let pace: number | undefined;
          let locks: Array<{ sectionId: string; locked: boolean }> = [];
          if (name === 'set_script_storyboard') {
            if (turn.readOnly || !turn.noteEdits || turn.noteEdits.length) throw new ValidationError('Finish pending editor changes before changing the storyboard.');
            if (args['pace'] !== undefined) {
              try { pace = validScriptPace(args['pace']); } catch (error) { throw new ValidationError(error instanceof Error ? error.message : 'Invalid pace.'); }
            }
            const rawLocks = args['locks'];
            if (rawLocks !== undefined) {
              if (!Array.isArray(rawLocks) || rawLocks.length > MAX_STORYBOARD_LOCKS) throw new ValidationError(`Provide 1 to ${MAX_STORYBOARD_LOCKS} section locks.`);
              const seen = new Set<string>();
              locks = rawLocks.map((raw: unknown) => {
                const entry = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
                if (typeof entry['sectionId'] !== 'string' || typeof entry['locked'] !== 'boolean' || seen.has(entry['sectionId'])) {
                  throw new ValidationError('Each lock needs a unique sectionId and a locked true or false.');
                }
                seen.add(entry['sectionId']);
                return { sectionId: entry['sectionId'], locked: entry['locked'] };
              });
            }
            if (pace === undefined && !locks.length) throw new ValidationError('Provide a pace, section locks, or both.');
            await turn.beforeNoteEdit?.();
          }
          const saved = await loadNoteBlocks(db, turn.noteId, turn.excludedIds);
          if (!saved?.script) throw new ValidationError('The current saved note is not a Script.');
          const blocks = saved.blocks as VisualScriptBlock[];
          const sections = blocks.filter(block => block.props?.scriptSection && block.id);
          const currentPace = scriptPace(blocks);
          if (name === 'read_script_storyboard') {
            const rows = sections.map(section => {
              const words = scriptSectionWordCount(section);
              let scenes = 0;
              try { scenes = readSectionVisuals(section)?.scenes.length ?? 0; } catch { scenes = 0; }
              return { sectionId: section.id, title: visualSpokenText(section.content), wordCount: words,
                seconds: scriptSecondsFor(words, currentPace), duration: formatScriptDuration(scriptSecondsFor(words, currentPace)),
                scenes, locked: scriptSectionLocked(section) };
            });
            const total = rows.reduce((sum, row) => sum + row.seconds, 0);
            return { pace: currentPace, totalSeconds: total, totalDuration: formatScriptDuration(total), sections: rows,
              note: 'Durations are estimates from spoken word count at the saved pace. Locked sections keep their approved slides.' };
          }
          const pending = turn.noteEdits!;
          let proposed = 0;
          if (pace !== undefined && pace !== currentPace) {
            pending.push({ action: 'set_script_storyboard', expectedRevision: saved.revision, pace, expectedPace: currentPace,
              summary: `Set speaking pace to ${pace} words per minute`, delivery: 'apply' });
            proposed++;
          }
          for (const lock of locks) {
            const section = sections.find(item => item.id === lock.sectionId);
            if (!section?.id) throw new ValidationError('Choose an existing stable script section id.');
            if (scriptSectionLocked(section) === lock.locked) continue;
            const title = visualSpokenText(section.content).slice(0, SECTION_PREVIEW_CHARS) || 'script section';
            pending.push({ action: 'set_script_storyboard', expectedRevision: saved.revision, sectionId: section.id,
              locked: lock.locked, expectedLocked: !lock.locked, summary: `${lock.locked ? 'Lock' : 'Unlock'} slides for ${title}`, delivery: 'apply' });
            proposed++;
          }
          if (!proposed) return { proposed: 0, note: 'The saved storyboard already matches; nothing changed.' };
          return { proposed, note: 'Accepted for protected editor delivery. This is not a save receipt.' };
        } catch (error) {
          console.error('[Script storyboard] Athena operation failed:', error);
          return toolException(error, 'The storyboard operation failed.');
        }
      }
      case 'read_script_visuals':
      case 'apply_script_visuals':
      case 'design_script_visuals': {
        try {
          if (!turn.noteId || turn.designOwner || turn.podcastOwner) throw new ValidationError('Open a Script note in Think first.');
          if (turn.exclusionsFailed) return EXCLUSIONS_UNAVAILABLE_RESULT;
          if (turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length) throw new ValidationError('Script visual operations are outside the enforced collection scope.');
          const access = await executeReadKnowledgeRecord(db, { kind: 'note', id: turn.noteId, maxChars: 256 }, turn);
          if (!access || typeof access !== 'object' || !('record' in access)) return access;
          const saved = await loadNoteBlocks(db, turn.noteId, turn.excludedIds);
          if (!saved?.script) throw new ValidationError('The current saved note is not a Script.');
          const sections = (saved.blocks as VisualScriptBlock[]).filter(block => block.props?.scriptSection);
          const jobId = args['jobId'];
          if (name === 'apply_script_visuals' || name === 'read_script_visuals' && jobId !== undefined) {
            if (typeof jobId !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(jobId)) throw new ValidationError('Provide the saved visual job ID.');
            const result = await readScriptVisualJob(db, jobId, turn.noteId, turn.userId);
            if (name === 'read_script_visuals') {
              let application: 'matches-current' | 'pending' | 'conflict' = 'pending';
              let conflict: string | null = null;
              try { application = scriptVisualJobEdits(result, saved.blocks as VisualScriptBlock[]).length ? 'pending' : 'matches-current'; }
              catch (error) { application = 'conflict'; conflict = error instanceof Error ? error.message : 'The source changed.'; }
              const draft = result.sections.find(item => item.section.id === args['sectionId']);
              const scriptEditedSince = scriptVisualResultOutdated(result, saved.blocks as VisualScriptBlock[]);
              if (!args['sectionId']) return { jobId, application, conflict, scriptEditedSince,
                sections: result.sections.map(item => ({ sectionId: item.section.id, title: item.section.content,
                  scenes: item.visuals.scenes.length, layoutReview: item.layoutReview ?? null })),
                note: 'Read a section by id for the full retained scenes and source. matches-current means the saved script has this result; pending means it is not in the saved script yet (the newest result is placed when the script is open in Think).' };
              if (!draft) throw new ValidationError('Choose a section in this pending result.');
              return { jobId, application, conflict, scriptEditedSince, section: draft.section, visuals: draft.visuals,
                layoutReview: draft.layoutReview ?? null, grammar: VISUAL_GRAMMAR,
                note: 'This is retrieved retained generation content. scriptEditedSince means the script was edited after this result was designed: it can still be applied, and a visual whose phrase changed then appears at the start of its paragraph. Use current section reads for the saved editor state. Images require separate image evidence.' };
            }
            if (turn.readOnly || !turn.noteEdits || turn.noteEdits.length) throw new ValidationError('Finish pending editor changes and explicitly approve this result in an editable turn.');
            const edits = scriptVisualJobEdits(result, saved.blocks as VisualScriptBlock[]);
            turn.noteEdits.push(...edits.map(edit => ({ ...edit, expectedRevision: saved.revision, delivery: 'apply' as const })));
            return { proposed: edits.length > 0, alreadyApplied: !edits.length, jobId,
              note: 'Accepted for protected editor delivery. This is not a save receipt; narration remains unchanged.' };
          }
          const sectionId = args['sectionId'];
          const section = sections.find(block => block.id === sectionId);
          if (name === 'read_script_visuals' && !sectionId) return { sections: sections.map(block => ({
            sectionId: block.id, title: block.content, hasVisuals: !!block.props?.scriptVisuals, locked: scriptSectionLocked(block),
          })), jobs: (await listAgentJobs(db, { subjectType: 'script-visuals', subjectId: turn.noteId, limit: 100 }))
            .filter(job => job.specialist === SCRIPT_VISUAL_SPECIALIST)
            .map(job => ({ jobId: job.id, sectionIds: job.scopes, status: job.status, progress: job.progress.at(-1), summary: job.summary, error: job.error })),
            note: 'Read one section by id for current scenes and cues, or a jobId for a retained result. A completed job is in the script only when its application is matches-current.' };
          if (!section) throw new ValidationError('Choose an existing stable script section id.');
          if (scriptVisualSource(section).length > SCRIPT_VISUAL_SOURCE_BUDGET) throw new ValidationError('Split this section into smaller script sections before visual design.');
          if (name === 'read_script_visuals') {
            const visuals = readSectionVisuals(section);
            const imageUrls = [...new Set(visuals?.scenes.map(scene => scene.imageUrl).filter(Boolean) ?? [])];
            const images = imageUrls.length ? await db.query<{ blob_url: string; caption: string; vision_analysis: string }>(
              'SELECT blob_url, caption, vision_analysis FROM kb_images WHERE blob_url = ANY($1::text[])', [imageUrls],
            ) : { rows: [] };
            return { sectionId, blocks: await scriptVisualNarration(section, db, turn.excludedIds), cueBlocks: visualSourceBlocks(section),
              scenes: (visuals?.scenes ?? []).map(scene => scene.html ? { ...scene, slideText: freeformHtmlText(scene.html) } : scene), grammar: VISUAL_GRAMMAR,
              imageEvidence: imageUrls.map(url => {
                const image = images.rows.find(image => image.blob_url === url);
                return { url, caption: image?.caption ?? '', visualAnalysis: image?.vision_analysis ?? '',
                  accessed: !!image?.vision_analysis?.trim() };
              }),
              note: 'Scene composition is complete structured content. Only images with accessed:true have a saved pixel-based visual analysis; image briefs and alt text alone are not evidence of what is visible.',
              stale: !!visuals && !visualSourceCurrent(visuals.source, section) };
          }
          if (turn.readOnly) throw new ValidationError('This turn is read-only. No visual design was generated.');
          if (!turn.noteEdits || turn.noteEdits.length) {
            throw new ValidationError('Complete pending editor changes before queuing visuals against the saved script.');
          }
          const instruction = args['instruction'];
          if (typeof instruction !== 'string' || !instruction.trim() || instruction.length > SCRIPT_VISUAL_INSTRUCTION_LIMIT) {
            throw new ValidationError('Provide a bounded visual revision request.');
          }
          const queued = await queueScriptVisuals(db, turn.noteId, instruction, { sectionId: String(sectionId), requestedBy: 'chat',
            ...(turn.sessionId ? { conversationId: turn.sessionId } : {}) });
          return { status: queued.status, ...('job' in queued ? { jobId: queued.job.id, progress: queued.job.progress.at(-1) } : {}),
            note: 'Queued in Background work. No visuals or narration have changed yet. When it finishes, the result goes into the script once it is open in Think, and Review visuals keeps it.' };
        } catch (error) {
          console.error('[Script visuals] Athena operation failed:', error);
          return toolException(error, 'The visual operation failed.');
        }
      }
    case 'read_freeform_look':
    case 'update_freeform_look': {
      try {
        if (name === 'read_freeform_look') return { ...(await readFreeformDesign(db)), theme: FREEFORM_THEME_DESCRIPTION,
          note: 'Shared by every Freeform script. guidelines are the user\'s rules for Ariadne; empty means none yet.' };
        if (turn.readOnly) throw new ValidationError('This turn is read-only. The Freeform look was not changed.');
        const revision = args['expectedRevision'];
        if (typeof revision !== 'number' || !Number.isInteger(revision)) throw new ValidationError('Read the Freeform look first and pass its revision.');
        const guidelines = args['guidelines'];
        if (typeof guidelines !== 'string') throw new ValidationError('Provide the full guidelines text.');
        return { ...(await setFreeformGuidelines(db, guidelines, revision)), saved: true,
          note: 'Saved. Guidelines apply to the next Freeform designs; existing slides change only when regenerated.' };
      } catch (error) {
        return toolException(error, 'The freeform look operation failed.');
      }
    }
    case 'read_note_layout': {
      if (turn.noteId === undefined || turn.noteId === '' || turn.noteId.startsWith('doc:') || turn.noteId.startsWith('map:')) {
        return { error: 'No editable Think note is open next to this chat.' };
      }
      if (turn.excludedIds?.has(turn.noteId)) return { error: 'This note is excluded from this conversation.' };
      const saved = await loadNoteBlocks(db, turn.noteId, turn.excludedIds);
      if (saved === null) return { error: 'The current saved note could not be loaded. No layout was read.' };
      (turn.noteEditState ??= {}).noteRead = true;
      const offset = typeof args['offset'] === 'number' && args['offset'] >= 0 ? Math.floor(args['offset']) : 0;
      const limit = typeof args['limit'] === 'number' ? Math.min(NOTE_LAYOUT_PAGE_BLOCKS, Math.max(1, Math.floor(args['limit']))) : NOTE_LAYOUT_PAGE_BLOCKS;
      const names = await noteNames(db, turn.noteId).catch((error: unknown) => {
        console.error('[note-names] Could not read suggestions:', error);
        return { status: 'unavailable' as const };
      });
      return { ...noteLayoutPage(saved.blocks, offset, limit, args['headingsOnly'] === true), script: saved.script,
        ...(names && { nameSuggestions: 'candidates' in names ? { ...names, candidates: names.candidates.slice(offset, offset + limit),
          ...(names.attendees && { attendees: names.attendees.slice(offset, offset + limit), attendeeTotal: names.attendees.length }),
          total: names.candidates.length, existing: names.existing.slice(offset, offset + limit), existingTotal: names.existing.length } : names }),
        note: 'Saved layout only. Pending unsaved editor changes are not included.' };
    }
    case 'propose_note_edit': {
      if (turn.noteEdits?.some(edit => edit.action === 'set_script_visuals'
        || edit.action === 'set_script_demo' || edit.action === 'set_script_direction' || edit.action === 'set_script_storyboard')) {
        return { error: 'Finish the pending visual, demo or presenter-direction edits before changing spoken text in a separate turn.' };
      }
      if (turn.noteId === undefined || turn.noteId === '' || turn.noteId.startsWith('doc:') || turn.noteId.startsWith('map:')) {
        return { error: 'No editable Think note is open next to this chat. Library documents are read-only.' };
      }
      const { edits, problems } = validateNoteEdits(args['edits']);
      for (const edit of edits) {
        if (edit.markdown !== undefined) edit.markdown = withoutLinkLabels(edit.markdown);
        if (edit.find !== undefined) edit.find = withoutLinkLabels(edit.find);
        if (edit.heading !== undefined) edit.heading = withoutLinkLabels(edit.heading);
      }
      // retry marks a rejection she can correct within this turn; the others need the user or a later turn.
      if (problems.length > 0) return { error: `No edits proposed: ${problems.join('; ')}. Correct the whole edit batch and retry.`, retry: true };
      const state = turn.noteEditState ??= {};
      if (edits.some(edit => edit.action === 'replace_all') && (state.rejectedRewrites ?? 0) >= MAX_REJECTED_REWRITES) {
        return { error: 'A full rewrite of this note was already rejected twice in this turn. Do not retry it.' };
      }
      if (edits.length === 0) return { error: `No valid edits: ${problems.join('; ') || 'edits array was empty'}`, retry: true };
      const unchanged = edits.find(edit => (edit.action === 'replace_text' || edit.action === 'replace_every') && edit.find === edit.markdown);
      if (unchanged) return { error: `No edits proposed: "${unchanged.summary}" replaces the text with the same text. Send only edits that change the wording, or none if nothing needs changing.`, retry: true };
      const editMode = args['editMode'] ?? 'preserve_formatting';
      if (editMode !== 'preserve_formatting' && editMode !== 'structural') return { error: 'No edits proposed: editMode must be preserve_formatting or structural.', retry: true };
      // Another task may still be changing this note: check the edits against its result, not the old text.
      await turn.beforeNoteEdit?.();
      // Check every edit against the note as saved, so Apply can't fail on a heading or phrase that isn't there.
      const saved = await loadNoteBlocks(db, turn.noteId, turn.excludedIds);
      if (saved === null) return { error: 'The current saved note could not be loaded. No edits were queued; restore access before retrying.' };
      if (turn.editorialRevision !== undefined && saved.revision !== turn.editorialRevision) {
        return { code: 'NOTE_REVISION_CHANGED', error: 'The saved note changed while the draft was being prepared. No edits were queued.' };
      }
      let projection: ReturnType<typeof projectScriptEdits> | undefined;
      let folded: ReturnType<typeof foldQueuedCorrections> = null;
      let sectionFolds = 0;
      let finalPrior: NoteEditProposal[] | undefined;
      if (saved !== null) {
        if (saved.script && edits.some(edit => edit.action === 'delete_section')
          && !(turn.allowDeleteScriptSection ?? allowsScriptSectionDeletion(turn.userMessage ?? ''))) {
          return { error: 'No edits proposed. The current request does not explicitly ask to remove a Script section.', retry: true };
        }
        if (saved.script && edits.some(edit => edit.action === 'format_blocks' || edit.action === 'move_section')) {
          return { error: 'Script sections cannot be formatted or reordered through this edit tool. Reorder or format them in the Script editor; no edits were queued.' };
        }
        if (edits.some(edit => edit.action === 'format_blocks')) {
          const resolution = resolveFormatEdits(edits, saved.blocks);
          if (resolution.problems.length > 0) return { error: `No edits proposed: ${resolution.problems.join('; ')}. Use block numbers from read_note_layout.`, retry: true };
          edits.splice(0, edits.length, ...resolution.edits);
        }
        if (edits.some(edit => edit.action === 'move_section')) {
          const resolution = resolveMoveEdits(edits, saved.blocks);
          if (resolution.problems.length > 0) return { error: `No edits proposed: ${resolution.problems.join('; ')}.`, retry: true };
          edits.splice(0, edits.length, ...resolution.edits);
        }
        const prior = turn.noteEdits ?? [];
        if (prior.some(edit => edit.expectedRevision !== saved.revision)) {
          return { code: 'NOTE_REVISION_CHANGED', error: 'The saved note changed during this edit. Refresh it before proposing further changes.' };
        }
        // A complete rewrite replaces whatever was queued before it, so an earlier version never reaches the note or the receipt.
        const supersedes = edits.some(edit => edit.action === 'replace_all');
        let queuedPrior = supersedes ? [] : prior;
        if (!saved.script && !supersedes) {
          const sections = foldQueuedSectionEdits(prior, edits, saved.blocks);
          if (sections) {
            queuedPrior = sections.prior;
            sectionFolds = sections.folded;
            edits.splice(0, edits.length, ...sections.edits);
          }
        }
        let mismatches: string[];
        try {
          const batch = [...queuedPrior, ...edits];
          if (saved.script) projection = projectScriptEdits(batch, saved.blocks,
            !turn.scriptRewrite && !batch.some(edit => edit.action === 'replace_all'));
          mismatches = projection?.failed ?? checkEditsAgainstNote(batch, saved.blocks, queuedPrior.length, saved.script);
          if (!saved.script) {
            if (mismatches.length === 0) mismatches = editorRejections(batch, saved.blocks, queuedPrior.length);
            // A correction copied from text queued earlier this turn is made in that queued text, when it is unambiguous.
            const chained = batch.some((edit, j) => j >= queuedPrior.length && edit.action === 'replace_text' && !!edit.find
              && batch.slice(0, j).some(earlier => earlier.action === 'replace_text' && (earlier.markdown ?? '').includes(edit.find ?? '')));
            const fold = mismatches.length > 0 || chained ? foldQueuedCorrections(queuedPrior, edits, saved.blocks) : null;
            const refolded = fold ? [...fold.prior, ...fold.edits] : [];
            if (fold && checkEditsAgainstNote(refolded, saved.blocks).length === 0 && editorRejections(refolded, saved.blocks).length === 0) {
              folded = fold;
              mismatches = [];
              edits.splice(0, edits.length, ...fold.edits);
            }
          }
        }
        catch (error) { return { error: `No edits proposed: ${error instanceof Error ? error.message : 'Invalid script annotations.'}`, retry: true }; }
        if (mismatches.length > 0) {
          // Once a rewrite is queued, correcting it with another complete rewrite is the repair, not a bypass.
          const rewriteQueued = prior.some(edit => edit.action === 'replace_all');
          return {
            error: `Not proposed — these edits don't match the note: ${mismatches.join('; ')}. Call propose_note_edit again ` +
              `using the exact headings below and copying unique "find" text exactly from one paragraph.${rewriteQueued ? '' : ' Do not switch to a full rewrite to bypass a target mismatch.'}`,
            retry: true,
            headingsInNote: noteHeadings(saved.blocks),
            exactSavedText: noteEditRepairContext(saved.blocks, edits),
          };
        }
        finalPrior = folded?.prior ?? queuedPrior;
        const reviewed = edits.filter(edit => edit.action !== 'format_blocks' && edit.action !== 'move_section' && edit.action !== 'replace_every');
        if (reviewed.length > 1 || reviewed.some(edit => edit.action !== 'replace_text')) {
          const signal = AbortSignal.any([...(turn.signal ? [turn.signal] : []), AbortSignal.timeout(NOTE_EDIT_REVIEW_TIMEOUT_MS)]);
          // A full rewrite replaces everything, so the new text is judged on its own, never against the old structure.
          const rewrite = reviewed.find(edit => edit.action === 'replace_all');
          const replacementSource = rewrite?.markdown ? turn.replacementSource?.(rewrite.markdown) : undefined;
          const consistencyGuidance = await effectiveOperationalGuidance(db, 'note-edit-consistency');
          if (!consistencyGuidance.trim()) throw new ValidationError('The configurable edit consistency guidance is unavailable. No edits were queued.');
          const queuedBefore = finalPrior;
          const review: unknown = JSON.parse(await getFoundryClient('note-edit-consistency').chat('standard', [
            { role: 'system', content: consistencyGuidance },
            { role: 'user', content: JSON.stringify(rewrite ? { request: turn.userMessage, ...(turn.rewriteAuthority && { authority: turn.rewriteAuthority }),
              ...(replacementSource && { replacementSource }), replacement: rewrite } : { request: turn.userMessage, original: noteEditRepairContext(saved.blocks, [...queuedBefore, ...reviewed]),
              priorEdits: queuedBefore.filter(edit => edit.action !== 'format_blocks' && edit.action !== 'move_section' && edit.action !== 'replace_every'), edits: reviewed }) },
          ], NOTE_EDIT_REVIEW_TOKENS, undefined, signal, { name: 'note_edit_consistency', schema: {
            type: 'object', additionalProperties: false, properties: {
              ready: { type: 'boolean' }, reason: { type: 'string' },
            }, required: ['ready', 'reason'],
          } }));
          if (!review || typeof review !== 'object' || !('ready' in review) || typeof review.ready !== 'boolean'
            || !('reason' in review) || typeof review.reason !== 'string') throw new ValidationError('The edit consistency check returned an invalid result. No edits were queued.');
          if (!review.ready && rewrite) state.rejectedRewrites = (state.rejectedRewrites ?? 0) + 1;
          if (!review.ready) return { error: `No edits queued: ${review.reason} ${rewrite
            ? 'Fix that exact contradiction in the full rewrite and resubmit it.' : 'Correct this inconsistency in the complete batch before retrying.'}`,
            retry: true, blocker: review.reason, exactSavedText: noteEditRepairContext(saved.blocks, edits) };
        }
      }
      const delivery = args['delivery'] ?? 'apply';
      if (delivery !== 'apply' && delivery !== 'preview') return { error: 'delivery must be apply or preview.', retry: true };
      if (turn.noteEdits?.some(edit => (edit.delivery ?? 'apply') !== delivery)) {
        return { error: 'Do not mix automatic edits and previews in one note-edit batch. Keep the delivery mode already requested in this turn.', retry: true };
      }
      // Replace folded additions in place: the queue is shared with the turn that delivers it.
      const queue = turn.noteEdits;
      if (queue && finalPrior && finalPrior !== queue) queue.splice(0, queue.length, ...finalPrior);
      turn.noteEdits?.push(...edits.map<NoteEditProposal>(edit => ({ ...edit, expectedRevision: saved.revision, delivery })));
      const everywhere = saved !== null && edits.some(edit => edit.action === 'replace_every') ? countReplaceEvery(edits, saved.blocks, saved.script) : [];
      let lengthNote: string | undefined;
      state.receipt = noteEditReceiptText(turn.noteEdits ?? edits.map(edit => ({ summary: edit.summary, delivery })));
      if (projection) state.scriptMarkdown = projection.markdown;
      if (projection && turn.scriptDuration) {
        const length = checkScriptLength(projection.words, turn.scriptDuration);
        state.scriptLength = length;
        const fullRewrite = turn.scriptRewrite || (turn.noteEdits ?? []).some(edit => edit.action === 'replace_all');
        lengthNote = fullRewrite && scriptTooShort(length)
          ? `Script length so far: about ${length.words} spoken words (≈${length.minutes} minutes). The user asked for ${describeDuration(length.duration)}: at least ${length.minWords} words, aiming for about ${length.targetWords}.`
          : `Projected script length: about ${length.words} spoken words (≈${length.minutes} minutes) against the requested ${describeDuration(length.duration)}${fullRewrite ? '' : ' (targeted edit; no full-script length check)'}.`;
      }
      if (lengthNote) state.receipt += ` ${lengthNote}`;
      const updatedQueuedEdits = (folded?.folded ?? 0) + sectionFolds;
      return { proposed: edits.length + updatedQueuedEdits, delivery, ...(updatedQueuedEdits > 0 && { updatedQueuedEdits }),
        ...(lengthNote && { scriptLength: lengthNote }), ...(everywhere.length > 0 && { occurrencesToChange: everywhere }), note: delivery === 'preview'
        ? 'Explicitly requested preview; the user may Apply or Discard it.'
        : 'Accepted for automatic application through the live editor. Not a save receipt: the editor will report saved, partial or blocked status. Do not tell the user to click Apply.' };
    }
    case 'read_map_topic': {
      const alias = typeof args['card'] === 'string' ? args['card'].trim().replace(/^\[|\]$/g, '') : '';
      const id = turn.mapAliases?.get(alias);
      const node = turn.mapCanvas?.nodes.find(n => n.id === id);
      if (!node || turn.exclusionsFailed || turn.mapCanvas?.canvasType !== 'brainstorm') return { error: 'Topic unavailable in the current map context.' };
      const offset = args['offset'] ?? 0;
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) return { error: 'Invalid topic offset.' };
      const source = node.refId ? await loadCardText(db, node, turn.excludedIds) : null;
      const text = [node.body && `Annotation: ${node.body}`, node.footnote && `Footnote: ${node.footnote}`,
        source && `Linked ${source.kind}: ${source.text || '(no text available)'}`].filter(Boolean).join('\n\n');
      const end = offset + MAP_TOPIC_PAGE_CHARS;
      return { id, alias, title: node.label, branch: node.branch, collapsed: node.collapsed, type: node.cardType,
        style: node.style, sourceId: node.refId, text: text.slice(offset, end), offset, nextOffset: end < text.length ? end : null };
    }
    case 'propose_map_changes': {
      if (turn.mapCanvas !== undefined && turn.mapCanvas.canvasType !== 'brainstorm') {
        return { error: 'The open canvas is a diagram, not a brainstorm canvas: propose_map_changes cannot change it. Use update_diagram with the diagram id instead.' };
      }
      if (turn.mapAliases === undefined || turn.mapCanvas === undefined) return { error: 'No canvas is open next to this chat.' };
      const { proposals, problems } = await resolveMapChanges(db, args['changes'], turn.mapCanvas, turn.mapAliases);
      if (proposals.length === 0) return { error: `No valid changes: ${problems.join('; ') || 'changes array was empty'}` };
      turn.mapChanges?.push(...proposals);
      return { proposed: proposals.length, ...(problems.length > 0 && { skipped: problems }), note: 'Shown to the user as a preview with Apply/Discard.' };
    }
    case 'read_skills': {
      if (turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0) return { error: 'Skills are outside this request’s enforced collection scope.', code: 'scope_mismatch' };
      const id = args['id'];
      const offset = args['offset'] ?? 0;
      if (id !== undefined && typeof id !== 'string') return { error: 'Skill id must be text.' };
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) return { error: 'Offset must be a non-negative integer.' };
      if (typeof id !== 'string') return { skills: (await listSkills(db)).map(skill => ({
        id: skill.id, memoryId: skill.memoryId, name: skill.config.name, description: skill.config.description,
        automatic: skill.config.automatic, status: skill.status, revision: skill.revision,
      })) };
      const skill = await getSkill(db, id);
      const content = skillInstructions(skill.config);
      const configuration = JSON.stringify(skill.config);
      const end = offset + SKILL_CONFIG_PAGE_CHARS;
      return { id: skill.id, memoryId: skill.memoryId, name: skill.config.name, revision: skill.revision, status: skill.status,
        ...(offset === 0 ? { instructions: content } : {}), offset, contentLength: content.length,
        configuration: configuration.slice(offset, end), configurationLength: configuration.length,
        nextConfigurationOffset: end < configuration.length ? end : null,
        note: 'The first page contains the complete instructions. Read every configuration page before changing the skill; concatenate those pages and use update_memory with the complete JSON and current revision to propose a change.' };
    }
    case 'read_agents': {
      if (turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0) return { error: 'Agents are outside this request’s enforced collection scope.', code: 'scope_mismatch' };
      const agent = typeof args['agent'] === 'string' ? args['agent'] : undefined;
      const offset = args['offset'] ?? 0;
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) return { error: 'Offset must be a non-negative integer.' };
      const result = await readAgents(db, agent);
      const end = offset + SETTINGS_PAGE_SIZE;
      const preview = (instruction: AthenaMemory): AthenaMemory & { contentLength: number; truncated: boolean } => ({
        ...instruction, content: instruction.content.slice(0, SETTINGS_PREVIEW_CHARS), contentLength: instruction.content.length,
        truncated: instruction.content.length > SETTINGS_PREVIEW_CHARS,
      });
      return { ...result, agents: result.agents.map(profile => {
        const total = profile.instructions.length;
        const promptCount = profile.scheduledPrompts.length;
        const operationalCount = Math.max(0, ...profile.operationalPrompts.map(prompt => prompt.instructions.length));
        return { ...profile, instructions: agent ? profile.instructions.slice(offset, end).map(preview) : [],
          scheduledPrompts: agent ? profile.scheduledPrompts.slice(offset, end).map(prompt => ({
            ...prompt, prompt: prompt.prompt.slice(0, SETTINGS_PREVIEW_CHARS), promptLength: prompt.prompt.length,
            truncated: prompt.prompt.length > SETTINGS_PREVIEW_CHARS,
          })) : [],
          operationalPrompts: agent ? profile.operationalPrompts.map(prompt => ({
            ...prompt, instructions: prompt.instructions.slice(offset, end).map(preview),
            instructionCount: prompt.instructions.length,
          })) : [],
          instructionCount: total, scheduledPromptCount: promptCount,
          nextOffset: agent && end < Math.max(total, promptCount, operationalCount) ? end : null };
      }) };
    }
    case 'list_memories': {
      if (turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0) return { error: 'Memory settings are outside this request’s enforced collection scope.', code: 'scope_mismatch' };
      const memoryId = args['memoryId'];
      const offset = args['offset'] ?? 0;
      const memoryOffset = args['memoryOffset'] ?? 0;
      const memoryContentOffset = args['memoryContentOffset'] ?? 0;
      const contentOffset = args['draftContentOffset'] ?? 0;
      if (memoryId !== undefined && (typeof memoryId !== 'string' || !memoryId.trim())) return { error: 'Provide a valid memory ID.' };
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) return { error: 'Offset must be a non-negative integer.' };
      if (typeof memoryOffset !== 'number' || !Number.isSafeInteger(memoryOffset) || memoryOffset < 0) return { error: 'Memory offset must be a non-negative integer.' };
      if (typeof memoryContentOffset !== 'number' || !Number.isSafeInteger(memoryContentOffset) || memoryContentOffset < 0
        || (memoryContentOffset !== 0 && typeof memoryId !== 'string')) return { error: 'A non-negative memory content offset requires a memory ID.' };
      if (typeof contentOffset !== 'number' || !Number.isSafeInteger(contentOffset) || contentOffset < 0
        || (contentOffset !== 0 && typeof memoryId !== 'string')) return { error: 'A non-negative draft content offset requires a memory ID.' };
      const [memories, sharedDrafts] = await Promise.all([listMemories(db), listSharedMemoryDrafts(db)]);
      const records = typeof memoryId === 'string' ? memories.filter(item => item.id === memoryId) : memories;
      const drafts = typeof memoryId === 'string' ? sharedDrafts.filter(item => item.memoryId === memoryId) : sharedDrafts;
      const recordEnd = memoryContentOffset + (typeof memoryId === 'string' ? MEMORY_PAGE_CHARS : SETTINGS_PREVIEW_CHARS);
      const draftEnd = contentOffset + MEMORY_PAGE_CHARS;
      const memoryPageEnd = memoryOffset + SETTINGS_PAGE_SIZE;
      const draftPageEnd = offset + SETTINGS_PAGE_SIZE;
      return { memories: records.slice(memoryOffset, memoryPageEnd).map(memory => ({
        ...memory, content: memory.content.slice(memoryContentOffset, recordEnd),
        contentOffset: memoryContentOffset, contentLength: memory.content.length,
        nextContentOffset: recordEnd < memory.content.length ? recordEnd : null,
      })), nextMemoryOffset: memoryPageEnd < records.length ? memoryPageEnd : null,
        applicationSafeguards: listApplicationSafeguards(),
        syncedDrafts: drafts.slice(offset, draftPageEnd).map(({ memoryId: id, draft }) => ({
          memoryId: id, draft: { ...draft, content: draft.content.slice(contentOffset, draftEnd) },
          contentOffset, contentLength: draft.content.length,
          nextContentOffset: draftEnd < draft.content.length ? draftEnd : null,
        })), nextDraftOffset: draftPageEnd < drafts.length ? draftPageEnd : null,
        note: 'Synced drafts are unsaved and can differ from the editor; unsynced local changes are inaccessible. Written rules are mandatory but are not independently code-enforced.' };
    }
    case 'update_memory': {
      const id = typeof args['id'] === 'string' ? args['id'] : '';
      const revision = args['revision'];
      if (!id || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) {
        return { error: 'Read the entry and provide its id and current revision before changing it.' };
      }
      if (turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0) return { error: 'Memory settings are outside this request’s enforced collection scope.', code: 'scope_mismatch' };
      const patch = parseMemoryPatch(args);
      const current = (await listMemories(db)).find(memory => memory.id === id);
      if (!current || current.revision !== revision) return { error: 'The entry changed or was removed. Read it again before changing it.', code: 'MEMORY_CONFLICT' };
      if (current.scopeType === 'feature' || patch.scopeType === 'feature' || current.scopeType === 'skill') {
        if (!turn.sessionId) return { error: 'Save the chat before proposing operational guidance changes.' };
        const name = current.scopeType === 'skill' && current.scopeValue
          ? (await getSkill(db, current.scopeValue)).config.name
          : operationalGuidance(current.scopeType === 'feature' ? current.scopeValue : patch.scopeValue)?.name ?? 'Operational guidance';
        return proposeJob(db, turn.sessionId, { operation: 'feature-guidance', id, revision, patch, name, current: current.content });
      }
      if (current.kind !== 'memory' || patch.kind !== undefined && patch.kind !== 'memory') {
        if (!turn.sessionId) return { error: 'Save the chat before proposing a change to a saved instruction, rule, example or profile.' };
        return proposeJob(db, turn.sessionId, { operation: 'memory-update', id, revision, patch, name: current.kind, current: current.content },
          STEERING_CONFIRMATION);
      }
      const saved = await withMemoryMutation(db, id, { type: 'athena', ...(turn.memoryTurn !== undefined && { token: turn.memoryTurn }) },
        client => updateMemory(client, id, patch, revision));
      if (!saved) return { error: 'The entry changed or was removed. Read it again before changing it.', code: 'MEMORY_CONFLICT' };
      return { memory: saved };
    }
    case 'create_feature_guidance': {
      if (turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0) return { error: 'Memory settings are outside this request’s enforced collection scope.', code: 'scope_mismatch' };
      const definition = operationalGuidance(args['feature']);
      if (!definition) return { error: 'Read Skills and provide a registered operational guidance ID.' };
      if (typeof args['content'] !== 'string' || !args['content'].trim()) return { error: 'Provide the complete instruction to propose.' };
      if (!turn.sessionId) return { error: 'Save the chat before proposing operational guidance changes.' };
      const existing = (await listMemories(db)).some(memory =>
        memory.kind === 'instruction' && memory.scopeType === 'feature' && memory.scopeValue === definition.id);
      if (existing) return { error: 'A saved instruction already exists for this feature. Read it and propose an update instead.', code: 'MEMORY_CONFLICT' };
      return proposeJob(db, turn.sessionId, { operation: 'feature-guidance-create', feature: definition.id,
        name: definition.name, current: definition.defaultGuidance, content: args['content'].trim() },
      'Review the guidance confirmation card in this chat. Nothing is saved until confirmed.');
    }
    case 'forget_memory': {
      if (turn.retrievalScope && Object.keys(turn.retrievalScope.filter).length > 0) return { error: 'Memory settings are outside this request’s enforced collection scope.', code: 'scope_mismatch' };
      const id = typeof args['id'] === 'string' ? args['id'] : '';
      if (id === '') return { error: 'id required' };
      const revision = args['revision'];
      if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) return { error: 'Read the entry and provide its current revision before deleting it.' };
      const current = (await listMemories(db)).find(memory => memory.id === id);
      if (!current || current.revision !== revision) return { error: 'The entry changed or was removed. Read it again before deleting.', code: 'MEMORY_CONFLICT' };
      if (current.scopeType === 'feature' || current.scopeType === 'skill') return { error: 'Manage this configuration in its editor.' };
      const deleted = await withMemoryMutation(db, id, { type: 'athena', ...(turn.memoryTurn !== undefined && { token: turn.memoryTurn }) },
        client => deleteMemory(client, id, revision));
      if (!deleted) return { error: 'The entry changed or was removed. Read it again before deleting.', code: 'MEMORY_CONFLICT' };
      return { forgotten: id };
    }
    case 'fetch_web_page':        return fetchWebPage(args);
    case 'search_ica':            return searchIca(args);
    default:
      if (isLearnMcpTool(name)) return callLearnMcpTool(name, args);
      if (isTavilyMcpTool(name)) return callTavilyMcpTool(name, args);
      return { error: `Unknown tool: ${name}` };
  }
}

// ── remember (standing instructions) ────────────────────────────────────────

async function rememberInstruction(db: Pool, args: Record<string, unknown>, sessionId: string | undefined): Promise<unknown> {
  const instruction = typeof args['instruction'] === 'string' ? args['instruction'].trim() : '';
  if (instruction === '') return { error: 'instruction required' };
  const scopeRaw = typeof args['scope'] === 'string' ? args['scope'] : 'global';
  const scope = (['global', 'persona', 'project', 'output', 'agent'] as const).find((s) => s === scopeRaw) ?? 'global';
  let scopeValue = typeof args['scopeValue'] === 'string' ? args['scopeValue'].trim() : '';
  if (scope !== 'global' && scopeValue === '') return { error: `scopeValue required for scope "${scope}"` };
  if (scope === 'agent') {
    const agent = agentFor(scopeValue);
    if (!agent || agent === 'system') return { error: 'Choose a named Athena agent for this scope.' };
    scopeValue = agent;
  }
  const kind = args['kind'] ?? 'instruction';
  if (kind !== 'memory' && kind !== 'instruction' && kind !== 'rule') return { error: 'kind must be memory, instruction or rule' };
  if (kind !== 'memory') {
    if (!sessionId) return { error: 'Save the chat before saving an instruction or rule. Nothing was saved.' };
    return proposeJob(db, sessionId, { operation: 'memory-create', kind, scopeType: scope, scopeValue: scope === 'global' ? null : scopeValue, content: instruction },
      STEERING_CONFIRMATION);
  }
  const memory = await createMemory(db, {
    content: instruction,
    kind,
    scopeType: scope,
    scopeValue: scope === 'global' ? null : scopeValue,
    origin: 'chat',
    sourceSessionId: sessionId ?? null,
  });
  return { saved: true, id: memory.id, kind: memory.kind, revision: memory.revision, instruction: memory.content, scope: memory.scopeType, scopeValue: memory.scopeValue };
}
