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

import { ACTIVITY_MAX_PAGE, NOTE_CONTENT_TYPES, TASK_PRIORITIES } from './chatToolDefinitions.js';
import { validateNoteEdits, checkEditsAgainstNote, noteHeadings, noteEditRepairContext, noteLayoutPage, resolveFormatEdits, resolveMoveEdits, countReplaceEvery, projectScriptEdits, allowsScriptSectionDeletion } from './noteEdits.js';
import { checkScriptLength, describeDuration, scriptTooShort, type ScriptDuration, type ScriptLengthCheck } from './scriptLength.js';
import { readOpenCompany, type DirectoryReader } from '../services/directory.js';
import type { TrustedChatBlogAction } from '../agents/workforce/blogCommission.js';
import type { RoutingPrediction } from './routingShadow.js';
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
import { getDiscoverPicks, refreshDiscoverPicks } from '../services/discoverPicks.js';
import { executePublishingTool } from './publishingTools.js';
import { executeDecideTool, executeGoalsTool, executeProactiveTool } from './goalTools.js';
import { CHIEF_OF_STAFF_TOOL_NAMES, executeChiefOfStaffTool } from './chiefOfStaffTools.js';
import { executeDesignTool, type DesignTurnState } from './designTools.js';
import { executePodcastTool, type PodcastTurnState } from './podcastTools.js';
import { WORK_TOOL_NAMES, executeWorkTool, type WorkTurnState } from './workContentTools.js';
import { STATUS_NOTE_LIMIT, type TaskStatusProposal } from '../work/taskStatusChange.js';
import type { NoteEditProposal } from './noteEdits.js';
import { inlineText } from '../utils/noteEditApplier.js';
import { createMemory, listMemories, deleteMemory, parseMemoryPatch, updateMemory, type AthenaMemory } from './athenaMemory.js';
import { listSharedMemoryDrafts, withMemoryMutation } from './memoryLeases.js';
import { listApplicationSafeguards } from './safeguards.js';
import { effectiveOperationalGuidance, operationalGuidance } from './operationalGuidance.js';
import { proposeJob } from '../jobs/store.js';
import type { Pool } from 'pg';
import { saveOutputVersion, getOutput, readOutputForChat } from './chatOutputs.js';
import { buildTodayScheduleBlock, looksLikeMeetingList, importMeetingList } from '../integrations/ibm/ibmMeetings.js';
import { textToBlocks } from './markdownToNoteBlocks.js';
import { scriptNoteBlocks } from '../utils/scriptNoteContent.js';
import { demoBookendsFromArgs, type DemoBookends } from '../utils/demoBookends.js';
import type { ChatImage } from '../utils/chatImages.js';
import { generateChatImage } from '../services/scriptVisualImages.js';
import { ownerProfile } from '../config/ownerProfile.js';

const IMAGE_BRIEF_MAX_CHARS = 8_000;
export { textToBlocks } from './markdownToNoteBlocks.js';
import { FoundryClient, getFoundryClient } from './foundryClient.js';
import { AGENT_TOOL_NAMES, executeAgentTool } from './agentTools.js';
import { executeLocalFileTool, LOCAL_FILE_TOOL_NAMES, type LocalFileWriteProposal, type LocalFolder } from './localFiles.js';
export { getKnowledgeBaseItems, interleaveUnique } from './knowledgeMatches.js';
import { isFoundryIqEnabled, retrieveContentItemIds } from './foundryIqClient.js';
import { createDbSearchBackends, searchKnowledge, searchFilterSql } from '../services/knowledge/search.js';
import { isOutsideCollectionTool, resolveSearchFilter, RetrievalScopeError, type RetrievalScope, type RetrievalAudit } from './knowledge/retrievalScope.js';
import { canonicalContentSql } from '../db/contentVisibility.js';
import { insertNoteRecord } from '../services/noteRecords.js';
import { createDesignFromNote } from '../designs/designStore.js';
import { rowToTask, type Task } from '../services/taskRecords.js';
import { diffTaskForActivity, recordTaskCreated, recordTaskEdit } from '../work/taskEditActivity.js';
import { normaliseTaskStatus } from '../services/taskStatus.js';
import { parseChecklist } from '../services/taskChecklist.js';
import { AI_DRAFT_SOURCE_MAX_CHARS, AI_TOOL_SEARCH_DEFAULT_LIMIT, AI_TOOL_SEARCH_MAX_LIMIT, CONTENT_STORE } from '../config/constants.js';
import { env } from '../config/env.js';
import { queueAutoTag } from '../services/autoTagging.js';
import { takeScreenshots, isScreenshotServiceConfigured, type ShotDevice } from '../services/screenshotClient.js';
import { addScreenUnread } from './chatScreens.js';
import { icaChat } from './icaClient.js';
import { renderNoteAsText } from '../services/noteTextService.js';
import { noteNames } from './noteNames.js';
import { isLearnMcpTool, callLearnMcpTool } from './learnMcpClient.js';
import { isTavilyMcpTool, callTavilyMcpTool } from './tavilyMcpClient.js';
import { isGitHubMcpTool, callGitHubMcpTool } from './githubMcpClient.js';
import { readClarityAnalytics, searchBlueskyPosts } from './externalAnalyticsTools.js';
import { resolveMapChanges, type MapChangeProposal } from './mapEdits.js';
import type { CanvasFull } from '../services/canvasService.js';
import { findDiagramContext, readDiagramPage } from '../services/diagramContext.js';
import { dailyReflectionNoteId } from '../services/dailyReflection.js';
import { linkMeetingOutcome, meetingEvent, outcomeNoteFor, type MeetingEvent } from '../services/meetingOutcomes.js';
import { getVersion as getDiagramVersion, listVersions as listDiagramVersions } from '../services/diagramService.js';
import { createSpark } from '../services/sparkService.js';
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
import { isKnowledgeOrchestrationEnabled, searchContentPreview } from './knowledge/budgets.js';
import { STRUCTURED_TOOL_NAMES, executeStructuredTool } from './knowledge/structuredTools.js';
import { getDiscoverSources, inspectDiscoverFeed } from './discoveryContext.js';
import { getWatchlist, parseWatchlist, retrieveWatchlistRecords, watchlistId } from '../services/discoverWatchlists.js';
import { isDeepStrictEqual } from 'node:util';
import { patchSharedWatchlistDraft, readNewWatchlistDraft, readSharedWatchlistDraft } from '../services/watchlistDrafts.js';
import { isAssetTool, executeAssetTool } from './assetTools.js';
import { searchKnowledgeGraph as searchGraph } from './graphInference.js';
import { readPublicPage, readingExcerpt } from '../utils/articleReading.js';
import { readArticle } from './sourceReader.js';
import { REVIEW_DECISIONS_TOOL, executeReviewDecisions } from './semanticDecisionReview.js';
import { searchPastChats, readPastChat, PAST_CHAT_SEARCH_DEFAULT_LIMIT, PAST_CHAT_SEARCH_MAX_LIMIT, PAST_CHAT_READ_DEFAULT_MESSAGES } from './chatSessionStore.js';

const NOTE_EDIT_REVIEW_TIMEOUT_MS = 25_000;
const NOTE_EDIT_REVIEW_TOKENS = 1800;
import { prepareAutomaticTaskAssistance } from '../work/taskAssistanceQueue.js';
import { assertBlogNote, assertNoteBlogNotPublished, getNoteBlogPublication, loadNoteBlogPackage, sendNoteToBlog } from '../services/noteBlogPackage.js';
import { parsePublishBody } from '../services/blogPublisher.js';
import { TRACE_TOOL_NAMES, executeTraceTool } from './traceTools.js';
import { LEDGER_TOOL_NAMES, executeLedgerTool } from './ledgerTools.js';
import { executeHealthTool } from './healthTools.js';
import { BUILD_TOOL_NAMES, executeBuildTool, type BuildTurnState } from './buildTools.js';
import { USE_CASE_TOOL_NAMES, executeUseCaseTool, type UseCaseTurnState } from './useCaseTools.js';
/** Cap on how much note text (including image vision analysis) we hand to the model per result. */
const NOTE_CONTENT_MAX_CHARS = 6000;
const DIAGRAM_SEARCH_PREVIEW_CHARS = 1000;
const DIAGRAM_VERSION_PAGE_SIZE = 20;
const DIAGRAM_VERSION_PAGE_CHARS = 12_000;
const INTEGRATION_ID_CHARS = 100;
const ACTIVITY_DEFAULT_PAGE = 50;

const DESIGN_TITLE_CHARS = 200;
const IMAGE_TITLE_CHARS = 120;
const SHARED_DRAFT_PAGE_CHARS = 8_000;
const MAX_DIRECTION_UPDATES = 20;
const SECTION_PREVIEW_CHARS = 100;
const NOTE_LAYOUT_PAGE_BLOCKS = 250;
const MAX_REJECTED_REWRITES = 2;
const MEETING_TITLE_CHARS = 160;
const SKILL_CONFIG_PAGE_CHARS = 8_000;
const SETTINGS_PAGE_SIZE = 10;
const SETTINGS_PREVIEW_CHARS = 800;
const MEMORY_PAGE_CHARS = 4_000;
/** Instructions, rules, examples and profiles steer every later reply, so a chat request saves one only once the user confirms it. */
const STEERING_CONFIRMATION = 'Review the memory confirmation card in this chat. Nothing is saved until confirmed.';


/** e.g. "Daily reflection - 21 May 2026". */
export function dailyReflectionTitle(date: string): string {
  const long = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return `Daily reflection - ${long}`;
}

export { getToolDefinitions } from './chatToolDefinitions.js';

/** The open note's saved BlockNote blocks (for checking proposed edits), or null if unavailable. */
export async function loadNoteBlocks(db: Pool, noteId: string, excludedIds?: ReadonlySet<string>): Promise<{ blocks: Array<Record<string, unknown>>; script: boolean; revision: number } | null> {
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
    return { blocks: resolved, revision: row.revision, script: 'contentType' in content && content.contentType === 'script' };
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
    /** Folders on the user's PC (Athena Desktop) and a collector for proposed file writes. */
    localFolders?: LocalFolder[]; localFileWrites?: LocalFileWriteProposal[];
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
  if (['read_podcast_script', 'update_podcast_script', 'read_podcast_campaign', 'update_podcast_recording_teaser', 'update_podcast_campaign_image', 'replace_podcast_youtube_link'].includes(name)) {
    if (!turn.podcastOwner) return { error: 'Open the Podcast episode in Think before working with its script or campaign.' };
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
  if (name === 'read_knowledge_record') return executeReadKnowledgeRecord(db, args, turn);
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
  if (isAssetTool(name)) return executeAssetTool(db, name, contextualArgs, turn.noteId, turn.sessionId, turn.directory);
  if (LOCAL_FILE_TOOL_NAMES.has(name)) return executeLocalFileTool(db, name, args, turn.localFolders ?? [], turn.localFileWrites);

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
      const chats = await searchPastChats(db, query, turn.sessionId, limit);
      return chats.length === 0
        ? { chats: [], note: 'No saved chat matched. Try different or fewer distinctive words before telling the user it does not exist.' }
        : { chats, note: 'Links open the chat in Athena on any device. Use read_past_chat to read one before summarising it.' };
    }
    case 'read_past_chat': {
      const id = args['sessionId'];
      if (typeof id !== 'string' || id.trim() === '') return { error: 'Provide a sessionId from search_past_chats.' };
      const query = typeof args['query'] === 'string' ? args['query'].trim() : undefined;
      const chat = await readPastChat(db, id.trim(), PAST_CHAT_READ_DEFAULT_MESSAGES, query);
      return chat === null ? { error: 'No saved chat with that id.' } : { ...chat, href: `/chat?session=${encodeURIComponent(id.trim())}` };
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
            sectionId: block.id, title: block.content, hasVisuals: !!block.props?.scriptVisuals,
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
        note: 'Saved layout only: numbers identify blocks for format_blocks and move_section. Pending unsaved editor changes are not included.' };
    }
    case 'propose_note_edit': {
      if (turn.noteEdits?.some(edit => edit.action === 'set_script_visuals'
        || edit.action === 'set_script_demo' || edit.action === 'set_script_direction')) {
        return { error: 'Finish the pending visual, demo or presenter-direction edits before changing spoken text in a separate turn.' };
      }
      if (turn.noteId === undefined || turn.noteId === '' || turn.noteId.startsWith('doc:') || turn.noteId.startsWith('map:')) {
        return { error: 'No editable Think note is open next to this chat. Library documents are read-only.' };
      }
      const { edits, problems } = validateNoteEdits(args['edits']);
      if (problems.length > 0) return { error: `No edits proposed: ${problems.join('; ')}. Correct the whole edit batch and retry.` };
      const state = turn.noteEditState ??= {};
      if (edits.some(edit => edit.action === 'replace_all') && (state.rejectedRewrites ?? 0) >= MAX_REJECTED_REWRITES) {
        return { error: 'A full rewrite of this note was already rejected twice in this turn. Do not retry it.' };
      }
      if (edits.some(edit => edit.action === 'replace_all') && !turn.allowFullNoteRewrite) {
        return { error: 'This request is not permission to rewrite or reformat the whole note. No edits were queued. Use a targeted edit for the requested section or wording.' };
      }
      if (edits.length === 0) return { error: `No valid edits: ${problems.join('; ') || 'edits array was empty'}` };
      const editMode = args['editMode'] ?? 'preserve_formatting';
      if (editMode !== 'preserve_formatting' && editMode !== 'structural') return { error: 'No edits proposed: editMode must be preserve_formatting or structural.' };
      const allowStructural = turn.allowStructuralNoteEdits === true;
      const additive = new Set(['append', 'prepend', 'add_to_section', 'replace_text', 'format_blocks', 'move_section', 'replace_every']);
      if (!allowStructural && edits.some(edit => !additive.has(edit.action))) {
        const sectionReplacement = edits.every(edit => additive.has(edit.action) || edit.action === 'replace_section' && edit.sectionId);
        if (!sectionReplacement) return { error: 'No edits proposed. The current request does not authorise replacing or deleting a whole section. Use a targeted wording edit or add_to_section instead.' };
      }
      // Another task may still be changing this note: check the edits against its result, not the old text.
      await turn.beforeNoteEdit?.();
      // Check every edit against the note as saved, so Apply can't fail on a heading or phrase that isn't there.
      const saved = await loadNoteBlocks(db, turn.noteId, turn.excludedIds);
      if (saved === null) return { error: 'The current saved note could not be loaded. No edits were queued; restore access before retrying.' };
      let projection: ReturnType<typeof projectScriptEdits> | undefined;
      if (saved !== null) {
        if (saved.script && edits.some(edit => edit.action === 'delete_section')
          && !(turn.allowDeleteScriptSection ?? allowsScriptSectionDeletion(turn.userMessage ?? ''))) {
          return { error: 'No edits proposed. The current request does not explicitly ask to remove a Script section.' };
        }
        if (saved.script && edits.some(edit => edit.action === 'format_blocks' || edit.action === 'move_section')) {
          return { error: 'Script sections cannot be formatted or reordered through this edit tool. Reorder or format them in the Script editor; no edits were queued.' };
        }
        if (edits.some(edit => edit.action === 'format_blocks')) {
          if (saved.script) return { error: 'Script notes are formatted with the script editor, not format_blocks. No edits were queued.' };
          const resolution = resolveFormatEdits(edits, saved.blocks);
          if (resolution.problems.length > 0) return { error: `No edits proposed: ${resolution.problems.join('; ')}. Use block numbers from read_note_layout.` };
          edits.splice(0, edits.length, ...resolution.edits);
        }
        if (edits.some(edit => edit.action === 'move_section')) {
          if (saved.script) return { error: 'Script notes are reordered with the script editor, not move_section. No edits were queued.' };
          const resolution = resolveMoveEdits(edits, saved.blocks);
          if (resolution.problems.length > 0) return { error: `No edits proposed: ${resolution.problems.join('; ')}.` };
          edits.splice(0, edits.length, ...resolution.edits);
        }
        const prior = turn.noteEdits ?? [];
        if (prior.some(edit => edit.expectedRevision !== saved.revision)) {
          return { error: 'The saved note changed during this edit. Refresh it before proposing further changes.' };
        }
        let mismatches: string[];
        try {
          const batch = [...prior, ...edits];
          if (saved.script) projection = projectScriptEdits(batch, saved.blocks, !turn.scriptRewrite);
          mismatches = projection?.failed ?? checkEditsAgainstNote(batch, saved.blocks, prior.length, saved.script);
        }
        catch (error) { return { error: `No edits proposed: ${error instanceof Error ? error.message : 'Invalid script annotations.'}` }; }
        if (mismatches.length > 0) {
          return {
            error: `Not proposed — these edits don't match the note: ${mismatches.join('; ')}. Call propose_note_edit again ` +
              'using the exact headings below and copying unique "find" text exactly from one paragraph. Do not switch to a full rewrite to bypass a target mismatch.',
            headingsInNote: noteHeadings(saved.blocks),
            exactSavedText: noteEditRepairContext(saved.blocks, edits),
          };
        }
        const reviewed = edits.filter(edit => edit.action !== 'format_blocks' && edit.action !== 'move_section' && edit.action !== 'replace_every');
        if (reviewed.length > 1 || reviewed.some(edit => edit.action !== 'replace_text')) {
          const signal = AbortSignal.any([...(turn.signal ? [turn.signal] : []), AbortSignal.timeout(NOTE_EDIT_REVIEW_TIMEOUT_MS)]);
          // A full rewrite replaces everything, so the new text is judged on its own, never against the old structure.
          const rewrite = reviewed.find(edit => edit.action === 'replace_all');
          const consistencyGuidance = await effectiveOperationalGuidance(db, 'note-edit-consistency');
          if (!consistencyGuidance.trim()) throw new ValidationError('The configurable edit consistency guidance is unavailable. No edits were queued.');
          const review: unknown = JSON.parse(await getFoundryClient('note-edit-consistency').chat('standard', [
            { role: 'system', content: consistencyGuidance },
            { role: 'user', content: JSON.stringify(rewrite ? { request: turn.userMessage, replacement: rewrite } : { request: turn.userMessage, original: noteEditRepairContext(saved.blocks, [...prior, ...reviewed]),
              priorEdits: prior.filter(edit => edit.action !== 'format_blocks' && edit.action !== 'move_section' && edit.action !== 'replace_every'), edits: reviewed }) },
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
            blocker: review.reason, exactSavedText: noteEditRepairContext(saved.blocks, edits) };
        }
      }
      const delivery = args['delivery'] ?? 'apply';
      if (delivery !== 'apply' && delivery !== 'preview') return { error: 'delivery must be apply or preview.' };
      if (turn.noteEdits?.some(edit => (edit.delivery ?? 'apply') !== delivery)) {
        return { error: 'Do not mix automatic edits and previews in one note-edit batch. Keep the delivery mode already requested in this turn.' };
      }
      turn.noteEdits?.push(...edits.map<NoteEditProposal>(edit => ({ ...edit, expectedRevision: saved.revision, delivery })));
      const everywhere = saved !== null && edits.some(edit => edit.action === 'replace_every') ? countReplaceEvery(edits, saved.blocks, saved.script) : [];
      let lengthNote: string | undefined;
      const sectionNames = new Map<string, string>();
      for (const block of saved?.blocks ?? []) {
        const props = block['props'];
        if (typeof block['id'] !== 'string' || !props || typeof props !== 'object'
          || !('scriptSection' in props) || props.scriptSection !== true) continue;
        const content = block['content'];
        sectionNames.set(block['id'], inlineText({ content }).trim() || 'Script section');
      }
      const queued = turn.noteEdits ?? edits;
      const editSummary = queued.map(edit => {
        const target = edit.sectionId ? sectionNames.get(edit.sectionId) : edit.heading;
        const action = edit.action.replaceAll('_', ' ');
        return `${action}${target ? ` in “${target}”` : ''}: ${edit.summary}`;
      });
      state.receipt = `Queued ${String(queued.length)} edit${queued.length === 1 ? '' : 's'} for the note: ${editSummary.join('; ')}.`;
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
      return { proposed: edits.length, delivery, ...(lengthNote && { scriptLength: lengthNote }), ...(everywhere.length > 0 && { occurrencesToChange: everywhere }), note: delivery === 'preview'
        ? 'Explicitly requested preview; the user may Apply or Discard it.'
        : 'Accepted for automatic application through the live editor. Not a save receipt: the editor will report saved, partial or blocked status. Do not tell the user to click Apply.' };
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

/**
 * For a project-scoped search: documents in OTHER projects whose title matches
 * the query, so a file the user names that is filed elsewhere is reported (with where
 * it is) instead of being missed or swapped for a different document.
 */
async function matchesInOtherProjects(db: Pool, projectId: string, query: string): Promise<Record<string, unknown>> {
  const terms = [...new Set((query.toLowerCase().match(/[a-z0-9][a-z0-9_-]{1,}/g) ?? [])
    .flatMap((t) => t.replace(/[-_]+/g, ' ')    .split(' ')).filter((t) => t.length >= MIN_TERM_CHARS))];
  if (terms.length === 0) return {};
  const { rows } = await db.query<{ title: string; project: string; path: string | null }>(
    `SELECT COALESCE(NULLIF(ci.title, ''), 'Untitled Document') AS title, COALESCE(p.name, ci.project_context, 'personal') AS project,
            COALESCE(ci.metadata->>'path', ci.metadata->>'filename') AS path
       FROM content_items ci LEFT JOIN projects p ON p.id = ci.project_context
      WHERE ci.source IN ('github-doc', 'github-content-store', 'user-upload', 'onedrive-document')
        AND ${canonicalContentSql('ci')}
        AND ci.project_context IS DISTINCT FROM $1
        AND to_tsvector('english', coalesce(ci.title, '') || ' ' || coalesce(ci.metadata->>'filename', '')) @@ to_tsquery('english', $2)
      ORDER BY ts_rank_cd(to_tsvector('english', coalesce(ci.title, '')), to_tsquery('english', $2)) DESC, ci.updated_at DESC
      LIMIT 5`,
    [projectId, terms.join(' | ')],
  );
  if (rows.length === 0) return {};
  return {
    inOtherProjects: rows.map((r) => ({ title: r.title, project: r.project, path: r.path ?? '' })),
    otherProjectsNote: 'These documents match by title but are filed in OTHER workstreams, so this workstream-scoped search did not ' +
      'include them. If relevant to the question, search their workstream or omit the workstream filter and read them. ' +
      'No extra permission is needed to use relevant knowledge across workstreams. Identify their source workstream; ' +
      'never substitute a different document from this workstream for a named document.',
  };
}

async function searchKnowledgeBase(db: Pool, args: Record<string, unknown>, contentChars?: number, turn: {
  sessionId?: string | undefined; retrievalScope?: RetrievalScope | undefined; retrievalAudit?: RetrievalAudit | undefined;
  excludedIds?: ReadonlySet<string>; strictProjectId?: string | null; signal?: AbortSignal | undefined;
} = {}): Promise<unknown> {
  const query = typeof args['query'] === 'string' ? args['query'].trim() : '';
  let filter;
  try { filter = resolveSearchFilter(args, turn.retrievalScope); }
  catch (error) {
    if (error instanceof RetrievalScopeError || error instanceof Error && error.name === 'IntervalError') return { status: 'invalid_request', error: error.message };
    throw error;
  }
  const scopedSources = turn.retrievalScope?.filter.sources;
  if (scopedSources !== undefined) {
    if (Array.isArray(args['sources']) && args['sources'].some(source => !scopedSources.includes(String(source)))) {
      if (turn.retrievalAudit !== undefined) turn.retrievalAudit.blockedCalls++;
    }
  }
  if (query === '' && filter.sources === undefined) return { error: 'A query or explicit sources for browsing is required.' };
  const rawLimit = Number(args['limit']);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(Math.trunc(rawLimit), AI_TOOL_SEARCH_MAX_LIMIT)
    : AI_TOOL_SEARCH_DEFAULT_LIMIT;
  const projectId = typeof args['projectId'] === 'string' ? args['projectId'].trim() : '';

  const search = await searchKnowledge(
    { query, limit, filter, ...(projectId !== '' && { projectId }), ...(turn.signal !== undefined && { signal: turn.signal }) },
    createDbSearchBackends({
      db, filter, ...(turn.sessionId !== undefined && { turnId: turn.sessionId }),
      ...(turn.excludedIds !== undefined && { excludedIds: turn.excludedIds }),
      ...(turn.strictProjectId !== undefined && { strictProjectId: turn.strictProjectId }),
      ...(isFoundryIqEnabled() && { retrieveIds: (q: string, n: number, signal: AbortSignal): Promise<string[]> => retrieveContentItemIds(q, n, signal) }),
    }),
  );
  // Both backends failing is an outage, never "no results".
  if (search.status === 'unavailable') {
    return { error: 'Knowledge search is temporarily unavailable. Do not conclude that nothing exists.', status: 'unavailable', issues: search.issues };
  }
  const items = search.hits.map((hit) => ({
    ...hit.record, projectContext: hit.record.projectContext,
    hit,
  }));
  const results = await Promise.all(items.map(async ({ hit, ...item }) => ({
    // Lets Athena put the item on a canvas (propose_map_changes add_content).
    id: item.id,
    source: item.source,
    title: item.title,
    summary: item.summary,
    projectId: item.projectContext,
    version: hit.version,
    matchKind: hit.matchKind,
    extractionStatus: hit.extractionStatus,
    snippet: hit.snippet,
    readRef: hit.readRef,
    ...(hit.duplicates.length > 0 && { duplicates: hit.duplicates }),
    // Include note/image text rather than summary alone. Orchestration caps search
    // previews so the source budget remains available for explicit record reads.
    ...(item.source === 'note' && { content: searchContentPreview(await buildNoteContentForAI(db, item.body), contentChars) }),
    ...(item.source === 'ica-document' && { content: searchContentPreview(item.body) }),
    ...(item.source === 'user-upload' && { content: searchContentPreview(item.body) }),
    publishedAt: item.publishedAt,
    indexedAt: item.indexedAt,
    discoveredAt: typeof item.metadata['discoveredAt'] === 'string' ? item.metadata['discoveredAt'] : null,
    publicationDateKnown: item.metadata['publicationDateKnown'] ?? null,
    ...(item.state !== undefined && { state: item.state }),
    // For PRs/issues/MRs/pipelines/deployments this is when the item was
    // created, not when it was last worked on — metadata.updatedAt (surfaced
    // below as lastActivityAt) is the source's own last-touched timestamp
    // and is what "what's new"/"recent activity" questions should use.
    lastActivityAt: (item.metadata as { updatedAt?: string } | null)?.updatedAt ?? item.publishedAt,
    url: item.url ?? null,
  })));

  if (turn.retrievalAudit !== undefined) for (const item of results) {
    turn.retrievalAudit.resultSources[item.source] = (turn.retrievalAudit.resultSources[item.source] ?? 0) + 1;
  }
  const elsewhere = projectId !== '' && filter.sources === undefined ? await matchesInOtherProjects(db, projectId, query) : {};
  return {
    resultCount: results.length, results, ...elsewhere,
    appliedScope: { ...filter, ...(turn.retrievalScope !== undefined && { families: turn.retrievalScope.families, inherited: turn.retrievalScope.inherited, timeDefaulted: turn.retrievalScope.timeDefaulted }) },
    note: 'Bounded search/browse sample, not exhaustive or the exact Discover UI ranking. No matches does not permit widening source, state or dates. indexedAt is not first discovery; unknown publication provenance is not proof of newly published news.',
    coverage: { status: search.status, issues: search.issues },
    ...(search.disambiguation !== undefined && { disambiguation: search.disambiguation }),
  };
}

// ── search_knowledge_graph ───────────────────────────────────────────────────

async function searchKnowledgeGraph(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  const query = typeof args['query'] === 'string' ? args['query'].trim() : '';
  if (query === '') return { error: 'query is required' };
  const rawLimit = Number(args['limit']);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(Math.trunc(rawLimit), AI_TOOL_SEARCH_MAX_LIMIT)
    : AI_TOOL_SEARCH_DEFAULT_LIMIT;
  return searchGraph(db, query, limit);
}

/**
 * Renders a note's stored content as plain text for the model, replacing each
 * embedded image block with its stored GPT-4V vision analysis so Athena
 * actually knows what a pasted diagram/screenshot shows.
 *
 * Note that `content_items.body` for notes now holds already-rendered text
 * rather than the original wrapper JSON, which `renderNoteAsText` passes
 * through unchanged.
 */
async function buildNoteContentForAI(db: Pool, rawContentJson: string): Promise<string> {
  const text = await renderNoteAsText(db, rawContentJson);
  return text.length > NOTE_CONTENT_MAX_CHARS ? `${text.slice(0, NOTE_CONTENT_MAX_CHARS)}…` : text;
}

// ── list_tasks ────────────────────────────────────────────────────────────────

async function listTasks(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  const conditions: string[] = ['archived = false'];
  const params: unknown[] = [];

  const includeCompleted = args['includeCompleted'] === true;
  const overdueOnly = args['overdueOnly'] === true;

  const statusFilter = normaliseTaskStatus(args['status']);
  if (statusFilter !== undefined) {
    params.push(statusFilter);
    conditions.push(`status = $${params.length}`);
  } else if (!includeCompleted) {
    conditions.push(`status != 'completed'`);
  }

  if (typeof args['projectId'] === 'string' && args['projectId'].trim() !== '') {
    params.push(args['projectId'].trim());
    conditions.push(`project_id = $${params.length}`);
  }

  if (typeof args['tag'] === 'string' && args['tag'].trim() !== '') {
    params.push(args['tag'].trim());
    conditions.push(`id IN (SELECT tt.task_id FROM task_tags tt JOIN tags g ON g.id = tt.tag_id
                            WHERE g.slug = lower(regexp_replace($${params.length}, '\\s+', '-', 'g')) OR lower(g.name) = lower($${params.length}))`);
  }

  if (overdueOnly) {
    conditions.push(`due_date IS NOT NULL AND due_date < CURRENT_DATE`);
  } else if (typeof args['dueOnOrBefore'] === 'string' && args['dueOnOrBefore'].trim() !== '') {
    params.push(args['dueOnOrBefore'].trim());
    conditions.push(`due_date IS NOT NULL AND due_date <= $${params.length}`);
  }

  const rawLimit = Number(args['limit']);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(Math.trunc(rawLimit), AI_TOOL_SEARCH_MAX_LIMIT)
    : AI_TOOL_SEARCH_DEFAULT_LIMIT;
  params.push(limit);

  const result = await db.query<Record<string, unknown>>(
    `SELECT * FROM tasks WHERE ${conditions.join(' AND ')} ORDER BY due_date ASC NULLS LAST, created_at DESC LIMIT $${params.length}`,
    params,
  );

  const tasks = result.rows.map(rowToTask);
  const tagNames = await taskTagNames(db, tasks.map((t) => t.id));
  const includeBody = args['includeBody'] === true;
  return {
    resultCount: tasks.length,
    tasks: tasks.map((t) => ({
      ...summariseTask(t),
      tags: tagNames.get(t.id) ?? [],
      ...(includeBody && { body: t.body.length > TASK_BODY_CHARS ? `${t.body.slice(0, TASK_BODY_CHARS)}…` : t.body }),
    })),
  };
}

// ── screenshot_page ─────────────────────────────────────────────────────────

/**
 * Pictures to show the model after this round of tool calls. A tool result
 * can carry `__images` (data URLs with labels); the conversation loop takes
 * them out of the text result and adds them as a picture message.
 */
export interface ToolImages { __images?: Array<{ label: string; url: string }> }

async function screenshotPage(db: Pool, args: Record<string, unknown>, sessionId: string | undefined): Promise<unknown> {
  if (!isScreenshotServiceConfigured()) return { error: 'Screenshots are not available (the screenshot service is not configured).' };
  const devices = (Array.isArray(args['devices']) ? args['devices'] : ['desktop', 'mobile'])
    .filter((d): d is ShotDevice => d === 'desktop' || d === 'tablet' || d === 'mobile').slice(0, MAX_SCREENSHOT_DEVICES);
  const outputId = typeof args['output_id'] === 'string' ? args['output_id'].trim() : '';
  let url = typeof args['url'] === 'string' ? args['url'].trim() : '';
  let html: string | undefined;
  let label = url;
  if (outputId !== '') {
    const output = /^[0-9a-f-]{36}$/i.test(outputId) ? await getOutput(db, outputId) : null;
    if (output === null || output.sessionId !== sessionId || output.format !== 'html') return { error: 'No html mock-up with that output_id in this chat.' };
    html = output.versions[output.versions.length - 1]!.content;
    label = `${output.title} (v${output.versions.length.toString()})`;
  } else {
    if (url === '') return { error: 'Give a url or an output_id.' };
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    label = url;
  }
  try {
    const shot = await takeScreenshots({ ...(html !== undefined ? { html } : { url }), devices: devices.length > 0 ? devices : ['desktop', 'mobile'], fullPage: true });
    const name = html !== undefined ? label : (shot.title !== '' ? shot.title : new URL(shot.finalUrl || url).hostname);
    if (sessionId !== undefined) {
      for (const img of shot.images) {
        await addScreenUnread(db, sessionId, { buffer: Buffer.from(img.base64, 'base64'), contentType: img.mimeType, name: `${name} — ${img.device}`.slice(0, SCREEN_NAME_CHARS) })
          .catch((err: unknown) => { console.warn('[screenshot] could not add to Screens:', err); });
      }
    }
    const result: Record<string, unknown> & ToolImages = {
      captured: shot.images.map((i) => `${i.device} (${i.width.toString()}px wide, top ${i.height.toString()}px of the page)`),
      title: shot.title,
      ...(html === undefined && { finalUrl: shot.finalUrl }),
      note: 'The screenshots are attached for you to look at now, and added to the chat\'s Screens panel. Judge the layout from the pictures.',
      __images: shot.images.map((i) => ({ label: `${name} — ${i.device}`, url: `data:${i.mimeType};base64,${i.base64}` })),
    };
    return result;
  } catch (err) {
    return { error: `Could not capture ${label}: ${err instanceof Error ? err.message : String(err)}. Tell the user plainly; don't describe the page from memory.` };
  }
}

// ── find_files ──────────────────────────────────────────────────────────────

const FILE_TYPE_EXTENSIONS: Record<string, string[]> = {
  excel: ['xlsx', 'xls', 'xlsm', 'csv'],
  word: ['docx', 'doc'],
  powerpoint: ['pptx', 'ppt'],
  pdf: ['pdf'],
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp'],
  drawio: ['drawio'],
  markdown: ['md', 'markdown'],
};
const FIND_FILES_LIMIT = 25;
const FIND_FILES_CONTENT_CHARS = 8_000;
const MIN_TERM_CHARS = 3;
const MIN_SHORT_TERM_CHARS = 2;
const MAX_SCREENSHOT_DEVICES = 3;
const SCREEN_NAME_CHARS = 120;
const ISO_DATE_CHARS = 10;
const CONFIDENT_MATCH_SCORE = 0.5;
const CONFIDENT_MATCH_MARGIN = 0.25;
const PLAUSIBLE_MATCH_SCORE = 0.34;
const MAX_AMBIGUOUS_CANDIDATES = 5;
const MAX_TASK_TAGS = 10;
const STRONG_PROJECT_FIT = 2;

/** find_files — the user's files by folder, type and name (OneDrive, uploads, repo docs), with content for a single match. */
async function findFiles(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  const folder = typeof args['folder'] === 'string' ? args['folder'].trim().replace(/^\/+|\/+$/g, '') : '';
  const fileType = typeof args['fileType'] === 'string' ? args['fileType'] : 'any';
  const nameWords = typeof args['name'] === 'string'
    ? args['name'].toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '').split(/[^a-z0-9]+/)
    .filter((w) => w.length >= MIN_SHORT_TERM_CHARS)
    : [];
  const params: unknown[] = [];
  const where = [`ci.source IN ('onedrive-document', 'user-upload', 'github-doc', 'github-content-store')`, canonicalContentSql('ci')];
  const pathExpr = `lower(COALESCE(ci.metadata->>'path', ci.metadata->>'filename', ci.title, ''))`;
  if (folder !== '') {
    params.push(folder.toLowerCase());
    where.push(`(${pathExpr} LIKE $${params.length.toString()} || '/%' OR ${pathExpr} LIKE '%/' || $${params.length.toString()} || '/%')`);
  }
  const exts = FILE_TYPE_EXTENSIONS[fileType];
  if (exts !== undefined) {
    params.push(exts);
    where.push(`(lower(COALESCE(ci.metadata->>'fileType', '')) = ANY($${params.length.toString()}) OR substring(${pathExpr} from '\\.([a-z0-9]+)$') = ANY($${params.length.toString()}))`);
  }
  for (const w of nameWords) {
    params.push(`%${w}%`);
    where.push(`(lower(COALESCE(ci.title, '')) LIKE $${params.length.toString()} OR ${pathExpr} LIKE $${params.length.toString()})`);
  }
  params.push(FIND_FILES_LIMIT);
  const { rows } = await db.query<{ id: string; title: string; source: string; path: string | null; project: string | null; url: string | null; updated_at: Date; body: string | null }>(
    `SELECT ci.id::text, COALESCE(NULLIF(ci.title, ''), 'Untitled') AS title, ci.source,
            COALESCE(ci.metadata->>'path', ci.metadata->>'filename') AS path, COALESCE(p.name, ci.project_context) AS project,
            ci.url, ci.updated_at, ci.body
       FROM content_items ci LEFT JOIN projects p ON p.id = ci.project_context
      WHERE ${where.join(' AND ')}
      ORDER BY ci.updated_at DESC
      LIMIT $${params.length.toString()}`,
    params,
  );
  const withContent = rows.length === 1 || args['includeContent'] === true;
  const files = rows.map((r) => ({
    id: r.id,
    title: r.title,
    where: r.source === 'onedrive-document' ? `OneDrive: ${r.path ?? r.title}` : r.source === 'user-upload' ? `Uploaded: ${r.path ?? r.title}` : `Repo doc: ${r.path ?? r.title}`,
    project: r.project ?? 'personal',
    modified: r.updated_at.toISOString().slice(0, ISO_DATE_CHARS),
    url: r.url ?? '',
    ...(withContent && { content: (r.body ?? '').slice(0, FIND_FILES_CONTENT_CHARS) }),
  }));
  return {
    resultCount: files.length,
    files,
    ...(files.length === 0 && {
      hint: 'No file matched. Tell the user plainly that you cannot find it (and what you looked for) — do not offer a different file as if it were the one the user means. OneDrive files appear here after the hourly sync.',
    }),
  };
}

// ── search_library ──────────────────────────────────────────────────────────

// Library content per result. Enough for the model to reason over a PRD or
// design doc section, bounded so several results fit comfortably in context.
const LIBRARY_RESULT_CONTENT_CHARS = 6_000;
/** Search result text per item when a canvas is open (enough to choose what to add; the canvas reads it in full). */
const CANVAS_SEARCH_CONTENT_CHARS = 1_200;

/**
 * search_library — searches every Library document (project repo docs, the
 * content store, uploaded files) by CONTENT, using the indexed stored copies.
 *
 * Previously this re-listed repos live from GitHub on every call (slow, and a
 * repo GitHub refused just vanished), matched only titles/paths for repo docs,
 * and matched the whole query as one exact substring — so multi-word questions
 * found nothing even when PRDs and design docs clearly covered them.
 */
async function searchLibrary(db: Pool, args: Record<string, unknown>, contentChars = LIBRARY_RESULT_CONTENT_CHARS): Promise<unknown> {
  const query = typeof args['query'] === 'string' ? args['query'].trim() : '';
  const projectId = typeof args['projectId'] === 'string' ? args['projectId'].trim() : '';
  const rawLimit = Number(args['limit']);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(Math.trunc(rawLimit), AI_TOOL_SEARCH_MAX_LIMIT)
    : AI_TOOL_SEARCH_DEFAULT_LIMIT;

  if (projectId !== '') {
    const p = await db.query(`SELECT 1 FROM projects WHERE id = $1`, [projectId]);
    if (p.rowCount === 0) return { error: `No workstream found with id "${projectId}"` };
  }

  // Any-word match, ranked: documents matching more (and rarer) terms, and
  // matching in the title, come first. Words are reduced to safe tokens.
  const terms = [...new Set((query.toLowerCase().match(/[a-z0-9][a-z0-9_-]{1,}/g) ?? [])
    .map((t) => t.replace(/[-_]+/g, ' ').trim())
    .flatMap((t) => t.split(' '))
    .filter((t) => t.length >= MIN_SHORT_TERM_CHARS))];
  const orQuery = terms.join(' | ');

  const params: unknown[] = [];
  const where = [`ci.source IN ('github-doc', 'github-content-store', 'user-upload', 'onedrive-document')`, canonicalContentSql('ci')];
  if (projectId !== '') {
    params.push(projectId);
    where.push(`ci.project_context = $${params.length}`);
  }
  let rankSql = '0';
  let headlineSql = `left(coalesce(ci.body, ''), 400)`;
  if (orQuery !== '') {
    params.push(orQuery);
    const tsq = `to_tsquery('english', $${params.length})`;
    where.push(`ci.search_vector @@ ${tsq}`);
    rankSql = `ts_rank_cd(ci.search_vector, ${tsq}, 32)`;
    headlineSql = `ts_headline('english', coalesce(ci.body, ''), ${tsq},
      'MaxFragments=3, MinWords=12, MaxWords=40, FragmentDelimiter=" … ", StartSel="", StopSel=""')`;
  }
  params.push(limit);

  const rows = await db.query<{
    id: string;
    source: string;
    title: string;
    url: string | null;
    project_name: string | null;
    project_context: string | null;
    metadata: Record<string, unknown> | null;
    body: string | null;
    excerpt: string;
    rank: number;
  }>(
    `SELECT ci.id::text, ci.source, COALESCE(NULLIF(ci.title, ''), 'Untitled Document') AS title, ci.url,
            p.name AS project_name, ci.project_context, ci.metadata, ci.body,
            ${headlineSql} AS excerpt,
            ${rankSql} AS rank
       FROM content_items ci
       LEFT JOIN projects p ON p.id = ci.project_context
      WHERE ${where.join(' AND ')}
      ORDER BY rank DESC, ci.updated_at DESC
      LIMIT $${params.length}`,
    params,
  );

  const documents = rows.rows.map((r) => {
    const repo = typeof r.metadata?.['repo'] === 'string'
      ? r.metadata['repo']
      : r.source === 'user-upload' ? 'Uploaded Library' : r.source === 'onedrive-document' ? 'OneDrive' : '';
    const path = typeof r.metadata?.['path'] === 'string'
      ? r.metadata['path']
      : (typeof r.metadata?.['filename'] === 'string' ? r.metadata['filename'] : r.title);
    return {
      id: r.id,
      title: r.title,
      project: r.project_name ?? r.project_context ?? 'personal',
      repo: repo === CONTENT_STORE ? 'Content Store' : repo,
      path,
      url: r.url ?? '',
      excerpt: r.excerpt,
      content: searchContentPreview(r.body ?? '', contentChars),
    };
  });

  const elsewhere = projectId !== '' ? await matchesInOtherProjects(db, projectId, query) : {};
  return {
    resultCount: documents.length,
    matchedTerms: terms,
    documents,
    ...elsewhere,
    ...(documents.length === 0 && {
      hint: projectId !== ''
        ? 'No Library documents matched in this workstream. Try broader or different terms, or search without the workstream filter.'
        : 'No Library documents matched. Try broader or different terms.',
    }),
  };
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

// ── create_task / update_task ────────────────────────────────────────────────

function summariseTask(task: Task): Record<string, unknown> {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    ...(task.waitingOn !== null && { waitingOn: task.waitingOn }),
    priority: task.priority,
    projectId: task.projectId,
    dueDate: task.dueDate,
    ...(task.checklist.length > 0 && { checklist: task.checklist }),
    // Deep link back into the Plan board — lets chat replies point at the
    // actual task in the app instead of just naming it in plain text.
    url: `${env.FRONTEND_BASE_URL}/plan?taskId=${task.id}`,
  };
}

async function createTask(
  db: Pool,
  args: Record<string, unknown>,
  sessionId: string | undefined,
  userId: string | undefined,
): Promise<unknown> {
  const title = typeof args['title'] === 'string' ? args['title'].trim() : '';
  if (title === '') return { error: 'title is required' };

  // Athena's tasks go to the Inbox for review unless the user asked for a specific working state.
  const requestedStatus = normaliseTaskStatus(args['status']);
  const status = requestedStatus === undefined || requestedStatus === 'backlog' ? 'inbox' : requestedStatus;
  const waitingOn = status === 'waiting' && typeof args['waitingOn'] === 'string' && args['waitingOn'].trim() !== '' ? args['waitingOn'].trim() : null;
  const priority = TASK_PRIORITIES.includes(args['priority'] as typeof TASK_PRIORITIES[number]) ? args['priority'] as string : 'normal';
  const projectId = typeof args['projectId'] === 'string' && args['projectId'].trim() !== '' ? args['projectId'].trim() : 'personal';
  const body = typeof args['body'] === 'string' ? args['body'] : '';
  const dueDate = typeof args['dueDate'] === 'string' && args['dueDate'].trim() !== '' ? args['dueDate'].trim() : null;

  // First guard: if an active task with the same title already exists in the
  // same project, reuse it instead of creating a second open copy.
  const openDupe = await db.query<Record<string, unknown>>(
    `SELECT * FROM tasks
     WHERE archived = false
       AND status <> 'completed'
       AND project_id = $1
       AND lower(title) = lower($2)
     ORDER BY updated_at DESC
     LIMIT 1`,
    [projectId, title],
  );
  const openDupeRow = openDupe.rows[0];
  if (openDupeRow !== undefined) {
    return { success: true, task: summariseTask(rowToTask(openDupeRow)), duplicate: true };
  }

  // Second guard: catches immediate accidental replays (e.g. duplicate tool
  // call in the same chat turn) even when the first row was completed quickly.
  const recentDupe = await db.query<Record<string, unknown>>(
    `SELECT * FROM tasks
     WHERE archived = false
       AND project_id = $1
       AND lower(title) = lower($2)
       AND created_at > now() - interval '5 minutes'
     ORDER BY created_at DESC
     LIMIT 1`,
    [projectId, title],
  );
  const recentDupeRow = recentDupe.rows[0];
  if (recentDupeRow !== undefined) {
    return { success: true, task: summariseTask(rowToTask(recentDupeRow)), duplicate: true };
  }

  // Third guard: the same action already exists in any state (done, archived,
  // other project) — report it rather than adding it to the Plan again.
  const anyDupe = await db.query<Record<string, unknown>>(
    `SELECT * FROM tasks WHERE lower(title) = lower($1) ORDER BY updated_at DESC LIMIT 1`,
    [title],
  );
  const anyDupeRow = anyDupe.rows[0];
  if (anyDupeRow !== undefined) {
    return {
      success: true,
      task: summariseTask(rowToTask(anyDupeRow)),
      duplicate: true,
      note: `Not added — this task already exists (status: ${String(anyDupeRow['status'])}${anyDupeRow['archived'] === true ? ', archived' : ''}). Tell the user rather than creating another.`,
    };
  }

  const result = await db.query<Record<string, unknown>>(
    `INSERT INTO tasks (title, body, status, project_id, tags, priority, due_date, waiting_on)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [title, body, status, projectId, [], priority, dueDate, waitingOn],
  );
  const row = result.rows[0];
  if (row === undefined) return { error: 'Insert returned no rows' };

  const task = rowToTask(row);
  await recordTaskCreated(db, task.id, 'athena');
  queueAutoTag(db, 'task', task.id);
  const tags = Array.isArray(args['tags']) ? await setTaskTags(db, task.id, args['tags']) : [];
  const linkedChat = args['linkThisChat'] === true && sessionId !== undefined ? await linkChat(db, task.id, sessionId) : false;
  const assistance = await prepareAutomaticTaskAssistance(db, task.id, userId, sessionId
    ? { kind: 'chat', conversationId: sessionId } : { kind: 'app' });
  return {
    success: true, task: { ...summariseTask(task), tags },
    assistance,
    ...(linkedChat && { linkedChat: true }),
  };
}

// Common English filler words to strip when tokenizing a matchTitle for fuzzy
// keyword matching — keeps the signal on the words that actually identify
// the task (names, subjects) rather than connective words every title has.
const TITLE_STOPWORDS = new Set([
  'a', 'an', 'the', 'to', 'for', 'and', 'or', 'of', 'with', 'on', 'in', 'at', 'is', 'are',
  'we', 'i', 've', 'have', 'has', 'got', 'please', 'set', 'up', 'set up', 'that', 'this',
  'task', 'organise', 'organize', 'arrange', 'schedule', 'about', 'our', 'the', 'move', 'mark',
]);

function tokenizeTitle(text: string): string[] {
  return Array.from(new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9']+/)
      .map((w) => w.replace(/^'|'s$|'$/g, ''))
      .filter((w) => w.length >= MIN_TERM_CHARS && !TITLE_STOPWORDS.has(w)),
  ));
}

async function resolveTask(
  db: Pool,
  taskId: unknown,
  matchTitle: unknown,
): Promise<
  | { id: string; title: string }
  | { ambiguous: Array<{ id: string; title: string }> }
  | { suggested: { id: string; title: string } }
  | { notFound: true }
  | { error: string }
> {
  if (typeof taskId === 'string' && taskId.trim() !== '') {
    const r = await db.query<{ id: string; title: string }>(
      `SELECT id, title FROM tasks WHERE id = $1 AND archived = false`,
      [taskId.trim()],
    );
    const row = r.rows[0];
    return row !== undefined ? row : { notFound: true };
  }
  if (typeof matchTitle === 'string' && matchTitle.trim() !== '') {
    const trimmed = matchTitle.trim();
    const r = await db.query<{ id: string; title: string }>(
      `SELECT id, title FROM tasks WHERE archived = false AND title ILIKE $1 ORDER BY created_at DESC LIMIT 5`,
      [`%${trimmed}%`],
    );
    if (r.rows.length === 1) return r.rows[0] as { id: string; title: string };
    if (r.rows.length > 1) return { ambiguous: r.rows };

    // No literal substring match — fall back to fuzzy keyword-overlap matching
    // so a paraphrase like "organise a meeting with Kyle Thompson" can still
    // find "Speak to Kyle's EA and set up meeting on Project Imagine...".
    const keywords = tokenizeTitle(trimmed);
    if (keywords.length === 0) return { notFound: true };

    const orConditions = keywords.map((_, i) => `title ILIKE $${i + 1}`).join(' OR ');
    const params = keywords.map((kw) => `%${kw}%`);
    const fuzzy = await db.query<{ id: string; title: string }>(
      `SELECT id, title FROM tasks WHERE archived = false AND (${orConditions}) ORDER BY created_at DESC LIMIT 20`,
      params,
    );
    if (fuzzy.rows.length === 0) return { notFound: true };

    const scored = fuzzy.rows
      .map((row) => {
        const titleLower = row.title.toLowerCase();
        const matched = keywords.filter((kw) => titleLower.includes(kw)).length;
        return { row, score: matched / keywords.length };
      })
      .sort((a, b) => b.score - a.score);

    const best = scored[0];
    if (best === undefined) return { notFound: true };

    // All keywords present — confident enough to resolve outright.
    if (best.score === 1) return best.row;

    const runnerUp = scored[1];
    // Best candidate matched most keywords and clearly beats the next one —
    // still surface it for confirmation rather than silently updating the
    // wrong task, but as a single suggestion rather than a raw "not found".
    if (best.score >= CONFIDENT_MATCH_SCORE && (runnerUp === undefined || best.score - runnerUp.score >= CONFIDENT_MATCH_MARGIN)) {
      return { suggested: best.row };
    }

    // Multiple plausible candidates within the same ballpark — let the user pick.
    const topCandidates = scored.filter((s) => s.score >= PLAUSIBLE_MATCH_SCORE).slice(0, MAX_AMBIGUOUS_CANDIDATES).map((s) => s.row);
    if (topCandidates.length > 0) return { ambiguous: topCandidates };

    return { notFound: true };
  }
  return { error: 'Provide either taskId or matchTitle' };
}

async function updateTask(db: Pool, args: Record<string, unknown>, sessionId: string | undefined, userId: string | undefined,
  statusChanges?: TaskStatusProposal[]): Promise<unknown> {
  const resolved = await resolveTask(db, args['taskId'], args['matchTitle']);
  if ('error' in resolved) return resolved;
  if ('notFound' in resolved) {
    return {
      error: 'No matching task found — this may be worded very differently from any task title. ' +
        'Ask the user for more detail (a keyword, workstream, or the exact title) rather than giving up silently.',
    };
  }
  if ('ambiguous' in resolved) {
    return {
      ambiguous: true,
      message: 'Multiple tasks matched — ask the user which one they mean, or re-call with the exact taskId.',
      candidates: resolved.ambiguous,
    };
  }
  if ('suggested' in resolved) {
    return {
      needsConfirmation: true,
      message:
        `Found a likely match — "${resolved.suggested.title}" — but the wording didn't match closely enough ` +
        'to update it automatically. Ask the user to confirm this is the right task before re-calling with ' +
        'its exact taskId.',
      candidate: resolved.suggested,
    };
  }
  const proposedStatus = normaliseTaskStatus(args['status']);
  if (proposedStatus !== undefined) {
    const current = (await db.query<{ status: string }>('SELECT status FROM tasks WHERE id=$1 AND NOT archived', [resolved.id])).rows[0];
    if (!current) throw new NotFoundError('Task');
    if (current.status !== proposedStatus) {
      if (!statusChanges) throw new ValidationError('Task status changes require the user-reviewed note popup. No fields were changed.');
      const reason = typeof args['statusChangeNote'] === 'string' ? args['statusChangeNote'].trim() : '';
      if (!reason || reason.length > STATUS_NOTE_LIMIT) throw new ValidationError(`Provide a proposed status-change note of up to ${STATUS_NOTE_LIMIT} characters for user review. No fields were changed.`);
      const existing = statusChanges.find(change => change.taskId === resolved.id);
      if (existing && existing.to !== proposedStatus) throw new ValidationError('Two different status changes were proposed for this task. Ask the user which move they want.');
      if (existing) return { proposed: true, taskId: resolved.id, statusChanged: false, instructions: 'This move is already awaiting the user-reviewed popup. No task fields were changed.' };
      statusChanges.push({ taskId: resolved.id, title: resolved.title, from: current.status, to: proposedStatus, note: reason,
        ...(typeof args['waitingOn'] === 'string' ? { waitingOn: args['waitingOn'] } : {}) });
      return { proposed: true, taskId: resolved.id, statusChanged: false,
        instructions: 'The mandatory status-note popup will show this reason for user review and Submit. No task fields were changed. Do not claim completion or retry to bypass review; other requested field edits need a separate call without a status change.' };
    }
  }
  const fields: string[] = [];
  const params: unknown[] = [];
  const add = (col: string, val: unknown): void => { params.push(val); fields.push(`${col} = $${params.length}`); };

  if (typeof args['title'] === 'string' && args['title'].trim() !== '') add('title', args['title'].trim());
  if (typeof args['body'] === 'string') add('body', args['body']);
  // Status is never written by a chat tool, even when a no-op request races another editor.
  if (typeof args['waitingOn'] === 'string') add('waiting_on', args['waitingOn'].trim() || null);
  if (args['checklist'] !== undefined) add('checklist', JSON.stringify(parseChecklist(args['checklist'])));
  if (TASK_PRIORITIES.includes(args['priority'] as typeof TASK_PRIORITIES[number])) add('priority', args['priority']);
  if ('dueDate' in args) add('due_date', args['dueDate'] === null ? null : (typeof args['dueDate'] === 'string' ? args['dueDate'] : null));

  // Description changes that build on what's there: an appended note, or a spec from Outputs.
  const appendBody = typeof args['appendBody'] === 'string' ? args['appendBody'].trim() : '';
  const specOutputId = typeof args['specFromOutputId'] === 'string' ? args['specFromOutputId'].trim() : '';
  let specTitle: string | null = null;
  if (appendBody !== '' || specOutputId !== '') {
    let body = typeof args['body'] === 'string'
      ? args['body']
      : ((await db.query<{ body: string | null }>(`SELECT body FROM tasks WHERE id = $1`, [resolved.id])).rows[0]?.body ?? '');
    if (specOutputId !== '') {
      const output = /^[0-9a-f-]{36}$/i.test(specOutputId) ? await getOutput(db, specOutputId) : null;
      if (output === null || output.sessionId !== sessionId) return { error: 'No Output with that id in this chat — check the Outputs list and use its id.' };
      const latest = output.versions[output.versions.length - 1];
      if (latest === undefined) return { error: 'That Output has no content yet.' };
      specTitle = `${output.title} (v${latest.version.toString()})`;
      body = withSpecSection(body, output.title, latest.version, latest.content);
    }
    if (appendBody !== '') {
      // Notes go above the Spec section, so replacing the spec later keeps them.
      const spec = /^## Spec\b/m.exec(body);
      const head = (spec === null ? body : body.slice(0, spec.index)).trimEnd();
      const tail = spec === null ? '' : `\n\n${body.slice(spec.index)}`;
      body = `${head === '' ? appendBody : `${head}\n\n${appendBody}`}${tail}`;
    }
    if (typeof args['body'] === 'string') params[fields.findIndex((f) => f.startsWith('body ='))] = body;
    else add('body', body);
  }

  const wantsTags = Array.isArray(args['tags']);
  const wantsLink = args['linkThisChat'] === true && sessionId !== undefined;
  if (fields.length === 0 && !wantsTags && !wantsLink) return { error: 'No fields to update were provided.' };

  fields.push('updated_at = NOW()');
  params.push(resolved.id);
  const result = await db.query<Record<string, unknown>>(
    `WITH previous AS MATERIALIZED (SELECT * FROM tasks WHERE id=$${params.length} AND NOT archived FOR UPDATE)
     UPDATE tasks t SET ${fields.join(', ')} FROM previous p WHERE t.id=p.id RETURNING t.*,p.status AS previous_status,to_jsonb(p) AS previous_row`,
    params,
  );
  const row = result.rows[0];
  if (row === undefined) return { error: 'Update returned no rows' };

  const task = rowToTask(row);
  const tagsBefore = wantsTags ? (await taskTagNames(db, [task.id])).get(task.id) ?? [] : [];
  const tags = wantsTags ? await setTaskTags(db, task.id, args['tags'] as unknown[]) : (await taskTagNames(db, [task.id])).get(task.id) ?? [];
  await recordTaskEdit(db, task.id, 'athena', await diffTaskForActivity(db, rowToTask(row['previous_row'] as Record<string, unknown>), task,
    wantsTags ? { before: tagsBefore, after: tags } : undefined));
  const linkedChat = wantsLink ? await linkChat(db, task.id, sessionId) : false;
  const assistance = row['previous_status'] === 'inbox' && task.status !== 'inbox'
    ? await prepareAutomaticTaskAssistance(db, task.id, userId, sessionId
      ? { kind: 'chat', conversationId: sessionId } : { kind: 'app' }) : undefined;
  return {
    success: true,
    task: { ...summariseTask(task), tags },
    ...(assistance ? { assistance } : {}),
    ...(specTitle !== null && { specAdded: specTitle }),
    ...(linkedChat && { linkedChat: true }),
  };
}

// ── Plan task helpers: tags, chat links, spec section ──────────────────────────

const TASK_BODY_CHARS = 1_500;

async function taskTagNames(db: Pool, taskIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (taskIds.length === 0) return map;
  const { rows } = await db.query<{ task_id: string; name: string }>(
    `SELECT tt.task_id::text, g.name FROM task_tags tt JOIN tags g ON g.id = tt.tag_id WHERE tt.task_id::text = ANY($1) ORDER BY g.name`,
    [taskIds],
  );
  for (const r of rows) map.set(r.task_id, [...(map.get(r.task_id) ?? []), r.name]);
  return map;
}

/** Sets a task's Plan tags by name (existing tags matched by name or slug; missing ones created as top-level filing tags). */
async function setTaskTags(db: Pool, taskId: string, raw: unknown[]): Promise<string[]> {
  const names = [...new Set(raw.filter((t): t is string => typeof t === 'string').map((t) => t.trim()).filter(Boolean))].slice(0, MAX_TASK_TAGS);
  const ids: string[] = [];
  const out: string[] = [];
  for (const name of names) {
    const slug = name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
    if (slug === '') continue;
    const found = await db.query<{ id: string; name: string }>(
      `SELECT id::text, name FROM tags WHERE slug = $1 OR lower(name) = lower($2) ORDER BY (slug = $1) DESC LIMIT 1`,
      [slug, name],
    );
    const tag = found.rows[0] ?? (await db.query<{ id: string; name: string }>(
      `INSERT INTO tags (name, slug, role) VALUES ($1, $2, 'filing')
       ON CONFLICT (slug) DO UPDATE SET slug = EXCLUDED.slug RETURNING id::text, name`,
      [name, slug],
    )).rows[0];
    if (tag === undefined) continue;
    ids.push(tag.id);
    out.push(tag.name);
  }
  await db.query(`DELETE FROM task_tags WHERE task_id = $1`, [taskId]);
  if (ids.length > 0) {
    await db.query(`INSERT INTO task_tags (task_id, tag_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`, [taskId, ids]);
  }
  return out;
}

/** Links this chat to a task (shown under Linked items in Plan; opens the chat). */
async function linkChat(db: Pool, taskId: string, sessionId: string): Promise<boolean> {
  const { rows } = await db.query<{ title: string | null }>(`SELECT title FROM ai_chat_sessions WHERE id = $1`, [sessionId]);
  const title = rows[0]?.title ?? 'Athena chat';
  await db.query(
    `INSERT INTO task_links (task_id, target_type, target_id, target_title, target_url)
     VALUES ($1, 'chat', $2, $3, $4)
     ON CONFLICT (task_id, target_type, target_id) DO UPDATE SET target_title = EXCLUDED.target_title`,
    [taskId, sessionId, title, `/chat?session=${encodeURIComponent(sessionId)}`],
  );
  return true;
}

/** Puts a spec under a '## Spec' heading at the end of the description, replacing an earlier one. */
function withSpecSection(body: string, title: string, version: number, content: string): string {
  const marker = /^## Spec\b.*$/m;
  const match = marker.exec(body);
  const before = (match === null ? body : body.slice(0, match.index)).trimEnd();
  const section = `## Spec — ${title} (v${version.toString()})\n\n${content.trim()}`;
  return before === '' ? section : `${before}\n\n${section}`;
}

async function createSparkFromChat(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  if (typeof args['body'] !== 'string' || args['body'].trim() === '') {
    return { error: 'body is required: provide the thought to save as a Spark.' };
  }
  const tags = args['tags'];
  const sparkTags: string[] = [];
  if (tags !== undefined) {
    if (!Array.isArray(tags)) return { error: 'tags must be an array of non-empty tag names.' };
    for (const tag of tags) {
      if (typeof tag !== 'string' || tag.trim() === '') return { error: 'tags must be an array of non-empty tag names.' };
      sparkTags.push(tag.trim());
    }
  }
  const sourceId = args['sourceId'];
  const sourceType = args['sourceType'];
  if ((sourceId == null) !== (sourceType == null)) {
    return { error: 'sourceId and sourceType must both be present or both absent.' };
  }
  if (sourceId != null && (typeof sourceId !== 'string' || sourceId.trim() === '')) {
    return { error: 'sourceId must be a non-empty string.' };
  }
  if (sourceType != null && (typeof sourceType !== 'string' || sourceType.trim() === '')) {
    return { error: 'sourceType must be a non-empty string.' };
  }
  const spark = await createSpark(db, {
    body: args['body'].trim(),
    tags: [...new Set(sparkTags)],
    sourceId: typeof sourceId === 'string' ? sourceId.trim() : null,
    sourceType: typeof sourceType === 'string' ? sourceType.trim() : null,
  });
  return { created: true, spark, note: 'Saved in Sparks in the Think section. Confirm briefly using the saved body.' };
}

// ── create_note_draft ────────────────────────────────────────────────────────

function inferAthenaDraftContentType(title: string, content: string): typeof NOTE_CONTENT_TYPES[number] | null {
  const titleText = title.toLowerCase();
  const combined = `${title}\n${content}`.toLowerCase();
  const newsletterSignal =
    /\bnewsletter\b/.test(combined) ||
    /\breaching for the cloud\b/.test(combined) ||
    /\bedition\s+\d+\b/.test(titleText);
  const blogSignal =
    /\bblog post\b/.test(combined) ||
    /\bquick post\b/.test(combined) ||
    /\bfull post\b/.test(combined) ||
    /\bcms package\b/.test(combined) ||
    /\bthe microsoft cloud blog\b/.test(combined);

  if (newsletterSignal && !blogSignal) return 'newsletter';
  if (blogSignal && !newsletterSignal) return 'blog';
  if (/\bnewsletter edition\b/.test(titleText)) return 'newsletter';
  return null;
}

async function createNoteDraft(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  const reflectionDate = args['dailyReflectionDate'];
  if (reflectionDate !== undefined) {
    if (typeof reflectionDate !== 'string') return { error: 'dailyReflectionDate must be a valid YYYY-MM-DD date.' };
    try { dailyReflectionNoteId(reflectionDate); }
    catch { return { error: 'dailyReflectionDate must be a valid YYYY-MM-DD date.' }; }
  }
  const dailyReflection = typeof reflectionDate === 'string';
  // A debrief recorded after a meeting: one Meeting note per calendar entry, linked so later preparation can find it.
  let meeting: MeetingEvent | null = null;
  if (args['meetingEventId'] !== undefined) {
    if (dailyReflection) return { error: 'Use dailyReflectionDate or meetingEventId, not both.' };
    try { meeting = await meetingEvent(db, args['meetingEventId']); }
    catch (error) { return { error: error instanceof Error ? error.message : 'That calendar entry could not be read.' }; }
    const existing = await outcomeNoteFor(db, meeting.id);
    if (existing) {
      return {
        success: true,
        alreadyExists: true,
        note: { id: existing, contentType: 'meeting', url: `${env.FRONTEND_BASE_URL}/think?noteId=${existing}` },
        message: 'An outcome note already exists for this meeting. It was not overwritten; open it to add anything further.',
      };
    }
  }
  const title = dailyReflection ? dailyReflectionTitle(reflectionDate)
    : meeting ? meetingOutcomeTitle(meeting)
    : typeof args['title'] === 'string' && args['title'].trim() !== '' ? args['title'].trim() : 'Untitled';
  const rawContent = typeof args['content'] === 'string' ? args['content'] : '';
  if (rawContent.trim() === '') return { error: 'content is required' };
  // The editor takes a note's title from its first H1 on autosave, so a fixed title must be that H1.
  const content = dailyReflection || meeting ? `# ${title}\n\n${rawContent.trimStart().replace(/^#[ \t]+[^\n]*\n*/, '')}` : rawContent;
  const contentType = dailyReflection ? 'daily-reflection'
    : meeting ? 'meeting'
    : NOTE_CONTENT_TYPES.includes(args['contentType'] as typeof NOTE_CONTENT_TYPES[number])
      ? args['contentType'] as string
      : inferAthenaDraftContentType(title, content) ?? 'note';
  const stableId = dailyReflection ? dailyReflectionNoteId(reflectionDate) : undefined;
  const requested = typeof args['projectId'] === 'string' && args['projectId'].trim() !== '' ? args['projectId'].trim() : null;
  const projectId = dailyReflection ? ownerProfile().projects.work
    : meeting ? await meetingOutcomeProject(db, requested, meeting)
    : await resolveNoteProject(db, requested, title, content, contentType);

  let blocks: unknown[] = textToBlocks(content);
  if (contentType === 'script') {
    try { blocks = scriptNoteBlocks(blocks); }
    catch (error) { return { error: `Script not created: ${error instanceof Error ? error.message : 'Invalid delivery annotations.'}` }; }
  }
  const wrapper = { title, contentType, contentJson: JSON.stringify(blocks) };

  const { note, created } = await insertNoteRecord(db, {
    content: JSON.stringify(wrapper),
    ...(projectId !== null ? { projectId } : {}),
  }, { stableId });
  if (!created) return {
    success: true, alreadyExists: true,
    note: { id: note.id, title, contentType, url: `${env.FRONTEND_BASE_URL}/think?noteId=${note.id}` },
    message: 'A daily summary already exists for this date. It was not overwritten.',
  };
  if (meeting) await linkMeetingOutcome(db, meeting, note.id);
  const linkedArticles = projectId === null || dailyReflection || meeting
    ? 0
    : await linkNoteToDiscoveredArticles(db, note.id, projectId, content).catch(() => 0);
  return {
    success: true,
    note: {
      id: note.id,
      title,
      contentType,
      projectId,
      ...(linkedArticles > 0 ? { linkedDiscoverArticles: linkedArticles } : {}),
      // Deep link back into the Think library — same pattern as summariseTask().
      url: `${env.FRONTEND_BASE_URL}/think?noteId=${note.id}`,
    },
    ...(meeting ? { guidance: 'The outcome is saved and linked to the meeting. Now list each action that is the user\'s and not already in Plan and offer to create those tasks (and a Waiting-on task for anything someone owes them); offer to add anything to raise with a person next time to their To raise list. Create them only after the user agrees.' } : {}),
  };
}

/** e.g. "Design review - 9 December 2026": fixed so the outcome of each meeting in a series is easy to find. */
function meetingOutcomeTitle(meeting: MeetingEvent): string {
  const date = new Date(meeting.start).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });
  return `${meeting.title.trim().slice(0, MEETING_TITLE_CHARS)} - ${date}`;
}

/** The workstream the user chose, else the one the calendar entry is filed under, else general practice work. */
async function meetingOutcomeProject(db: Pool, requested: string | null, meeting: MeetingEvent): Promise<string> {
  for (const candidate of [requested, meeting.projectContext === 'personal' ? null : meeting.projectContext]) {
    if (!candidate) continue;
    const { rows } = await db.query<{ id: string }>(`SELECT id FROM projects WHERE id = $1 OR lower(name) = lower($1) LIMIT 1`, [candidate]);
    if (rows[0] !== undefined) return rows[0].id;
  }
  return ownerProfile().projects.work;
}

/**
 * Picks the project a new Athena note belongs to: a valid requested project, else the live project it most
 * directly serves (so an IMAGINE-relevant source note lands in IMAGINE, not the blog bucket), else the default.
 */
export async function resolveNoteProject(db: Pool, requested: string | null, title: string, content: string, contentType: string): Promise<string> {
  if (requested !== null) {
    const { rows } = await db.query<{ id: string }>(`SELECT id FROM projects WHERE id = $1 OR lower(name) = lower($1) LIMIT 1`, [requested]);
    if (rows[0] !== undefined) return rows[0].id;
  }
  if (contentType !== 'blog' && contentType !== 'newsletter') {
    try {
      const { loadFocusProjects, assessProjectFit } = await import('../integrations/discovery/projectFit.js');
      const projects = await loadFocusProjects(db);
      const fits = (await assessProjectFit(new FoundryClient('note-project'), projects, [{ id: 'note', title, body: content, url: null }])).get('note') ?? [];
      const best = fits.find((f) => f.fit === STRONG_PROJECT_FIT)
        ?? fits.find((f) => f.fit === 1 && projects.find((p) => p.id === f.projectId)?.importance === 'high');
      if (best !== undefined) return best.projectId;
    } catch (err) {
      console.warn('[create_note_draft] project inference failed:', err instanceof Error ? err.message : String(err));
    }
  }
  return ownerProfile().projects.content;
}

/**
 * When a note is written from a discovered article (e.g. a shared link), records the link on the article and, if the
 * note sits in a live project, treats the article as directly relevant to it — restoring it from Shelved.
 */
async function linkNoteToDiscoveredArticles(db: Pool, noteId: string, projectId: string, content: string): Promise<number> {
  const urls = content.match(/https?:\/\/[^\s)<>"\]]+/g) ?? [];
  if (urls.length === 0) return 0;
  const { rows: projectRows } = await db.query<{ name: string; importance: string | null }>(`SELECT name, importance FROM projects WHERE id = $1`, [projectId]);
  const project = projectRows[0];
  const { PROJECT_BOOST, PROJECT_PROTECT_BOOST, markUserInterest } = await import('../integrations/discovery/projectFit.js');
  const high = project?.importance === 'high' || project?.importance === 'critical';
  return markUserInterest(db, urls, {
    reason: 'note',
    noteId,
    // A note written from an article always keeps it out of the auto-shelf.
    boost: Math.max(PROJECT_PROTECT_BOOST, high ? PROJECT_BOOST.highDirect : PROJECT_BOOST.normalDirect),
    fit: project === undefined ? null : { projectId, name: project.name, fit: 2, why: 'You wrote a Think note from it' },
  });
}

// ── fetch_web_page ──────────────────────────────────────────────────────────

export async function fetchWebPage(args: Record<string, unknown>): Promise<unknown> {
  const rawUrl = typeof args['url'] === 'string' ? args['url'].trim() : '';
  if (rawUrl === '') return { error: 'url is required' };

  try {
    if (args['fullDocument'] === true) {
      const article = await readArticle(rawUrl, '');
      if (article.text.length > AI_DRAFT_SOURCE_MAX_CHARS) return { error: 'The complete article exceeds the drafting context; select a smaller original.', url: rawUrl };
      return { success: true, url: rawUrl, title: article.title, content: article.text, truncated: false, roadmapItemId: article.roadmapItemId,
        coverage: 'Complete article', method: article.method };
    }
    const { title, text, roadmapItemId } = await readPublicPage(rawUrl);
    const excerpt = readingExcerpt(text);
    return {
      success: true,
      url: rawUrl,
      ...(roadmapItemId && { roadmapItemId }),
      title,
      content: excerpt.text,
      truncated: excerpt.truncated,
      coverage: excerpt.truncated ? 'Opening, middle and conclusion excerpts; not the full article' : 'Complete extracted page text',
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Fetch failed', url: rawUrl };
  }
}

// ── search_ica ───────────────────────────────────────────────────────────────

async function searchIca(args: Record<string, unknown>): Promise<unknown> {
  const query = typeof args['query'] === 'string' ? args['query'].trim() : '';
  if (query === '') return { error: 'query is required' };

  try {
    const { content, modelUsed } = await icaChat([
      {
        role: 'system',
        content:
          'You are being queried as a retrieval step by another assistant, not talking to the end user ' +
          'directly. Answer the question below using the internal work context you have visibility into. Be ' +
          'factual and concise — state plainly if you have nothing relevant rather than guessing.',
      },
      { role: 'user', content: query },
    ]);
    return { success: true, source: 'ica', modelUsed, content };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'ICA request failed' };
  }
}
