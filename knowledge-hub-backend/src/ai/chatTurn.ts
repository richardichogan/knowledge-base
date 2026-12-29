import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';
import { backgroundWorkContext } from './agentTools.js';
import { markSharedLink } from '../integrations/discovery/projectFit.js';
import { getDb } from '../db/db.js';
import { handleConversationTurn, type TurnHooks, rollUpConversationSummary, generateSessionTitle } from './conversationService.js';
import { chatGuidanceSections, loadChatGuidance } from './contextBuilder.js';
import { activeTopicHistory, startDecisionRouting } from './decisionRouting.js';
import { excludedSafeUserContent, needsWithheldTurnNotice, scrubExcludedHistory, WITHHELD_TURN_NOTICE } from '../services/knowledge/historyScrub.js';
import { getOrCreateSessionHistory, getModelHistory, appendTurn, toConversationMessages, setSessionTitleIfMissing, rollUpSummaryIfNeeded, rollUpExcludedUserSummaryIfNeeded, getSessionPersona, setSessionPersona, setSessionProjectId, linkSessionToNote, linkSessionToItem, ITEM_KEY_PATTERN, setGeneratedSessionTitle, countUserTurns, setNextSteps } from './chatSessionStore.js';
import { pageHasExcludedSource } from '../services/knowledge/pageExclusions.js';
import { getPendingProposals } from './writeActionService.js';
import { resolveChatReferences } from './chatReferences.js';
import { outputsChangedSince, moveDeliverableToOutputs, removeSavedCopiesFromReply } from './chatOutputs.js';
import { emptyContextUsed, getExcludedSources, type ContextUsed } from './contextUsage.js';
import { suggestNextSteps } from './nextSteps.js';
import { continuesChatDraft, isConversationalTurn } from './dialoguePolicy.js';
import { considerEditorialExchange, editorialInput, saveEditorialExchange } from './editorialSparks.js';
import { resolveRetrievalScope } from './knowledge/retrievalScope.js';
import { noteChatNextStepChoice, proposalEnabled, recordChatNextSteps } from '../goals/proposals.js';
import { recordTurnAudit, type TurnAuditRow } from './knowledge/turnAudit.js';
import { selectChatModel } from './modelChoices.js';
import { reviewScreens, screensToShow } from './chatScreens.js';
import { listChatFiles, ensureModelFiles } from './chatFiles.js';
import { isTrackingDecisions, updateDecisionsFromExchange } from './chatDecisions.js';
import { waitForNoteTasks, runningBackgroundJobs } from './turnJobs.js';
import type { ContextPart } from './contextManifest.js';
import type { NoteEditReceipt } from './chatSessionStore.js';
import { memoriesCreatedSince } from './athenaMemory.js';
import { beginMemoryTurn, releaseMemoryLease, renewMemoryLease } from './memoryLeases.js';
import type { NoteEditProposal } from './noteEdits.js';
import type { WorkTurnState } from './workContentTools.js';
import type { TaskStatusProposal } from '../work/taskStatusChange.js';
import type { MapChangeProposal } from './mapEdits.js';
import type { DiagramChangeProposal } from './diagramProposals.js';
import { parseLocalFolders, type LocalFileWriteProposal } from './localFiles.js';
import { parseRecordingContext, type RecordingActionProposal } from './recording.js';
import { demoBookendsBlock, type DemoBookends } from '../utils/demoBookends.js';
import { appendChatImages, type ChatImage } from '../utils/chatImages.js';
import { ValidationError } from '../types/errors.js';
import { draftDiscussion } from './chatContentDraft.js';
import type { ChatPageContext } from '../types/aiContext.js';
import type { PodcastTurnState } from './podcastTools.js';
import { getEpisode } from '../podcasts/podcastEpisodeStore.js';
import { getDesign } from '../designs/designStore.js';
import type { DesignTurnState } from './designTools.js';
import type { BuildTurnState } from './buildTools.js';
import type { UseCaseTurnState } from './useCaseTools.js';
import { linkTraceMessage, linkTraceSession, recordTurnTrace, withTurnTrace, withTurnSpan } from './turnTrace.js';
import { ReadCollector, upsertReadRecord, withReadCollector } from './readRecord.js';
import { linkChatHandoffs } from '../agents/engine.js';
import { setSessionSkill } from './chatSessionStore.js';
import { getSkill } from './skills.js';

const MEMORY_HEARTBEAT_MS = 25_000;
const HELD_DOCUMENT_MIN_CHARS = 5_000;
const TITLE_GENERATION_TURNS = 2;

/** The reply payload for one chat turn (POST /chat response data and a background turn's result). */
export interface ChatTurnResult {
  taskStatusChanges?: TaskStatusProposal[];
  workChanged?: { noteIds: string[] };
  podcastChanged?: { noteId: string };
  publishingChanged?: boolean;
  designChanged?: { parentNoteId: string; noteIds: string[] };
  buildChanged?: { specId: string };
  useCaseChanged?: { useCaseId: string };
  reply: string;
  sessionId: string;
  persona: string;
  sources: string[];
  pendingActions: ReturnType<typeof getPendingProposals>;
  memoriesCreated: Array<{ id: string; content: string; scopeType: string; scopeValue: string | null; revision: number }>;
  noteEdits: NoteEditProposal[];
  noteEditsFor: string | null;
  mapChanges: MapChangeProposal[];
  mapChangesFor: string | null;
  diagramChanges?: DiagramChangeProposal[];
  localFileWrites: LocalFileWriteProposal[];
  /** Recording start/stop Athena proposed in Athena Desktop, run only when the user confirms. */
  recordingActions?: RecordingActionProposal[];
  /** Outputs saved or revised this turn (chips on the reply, opening the Outputs panel). */
  outputsChanged: Array<{ id: string; title: string; version: number }>;
  /** The saved reply's id (for "Ask another model"). */
  assistantMessageId: string;
  /** What the reply drew on (the "Used:" line). */
  contextUsed: ContextUsed;
  /** Suggested next steps (buttons). */
  nextSteps: string[];
  /** Set when a background task saved the note edits on the server (the browser doesn't apply them). */
  noteEditResult?: NoteEditReceipt;
  /** The turn finished as a background task. */
  background?: boolean;
}

/** Runs one chat turn from a /chat request body: saves it to the session and returns the reply payload. */
export async function runChatTurn(reqBody: Record<string, unknown>, hooks: TurnHooks = {}, userId?: string, browserOrigin?: string, interactive = false): Promise<ChatTurnResult> {
  hooks.signal?.throwIfAborted();
  const { sessionId: providedSessionId, message, model, persona: requestedPersona, projectId, pageContext: requestedPageContext, noteId, itemKey, screenReview, outputsPanel, localFolders: requestedLocalFolders, skillId } = reqBody as {
    sessionId?: string;
    message?: string;
    model?: 'standard' | 'light' | 'reasoning';
    persona?: string;
    projectId?: string | null;
    pageContext?: ChatPageContext;
    noteId?: string;
    /** The task, project, Discover item or email this chat belongs to ('<type>:<id>'), outside Think. */
    itemKey?: string;
    /** Look at the chat's screens together first: the journey, or the marked areas of some screens. */
    screenReview?: { mode?: 'journey' | 'focus'; screenIds?: string[] };
    /** False when the view has no Outputs panel (Think, floating chat, mobile). */
    outputsPanel?: boolean;
    /** Folders on the user's PC that Athena Desktop has access to (absent in the browser). */
    localFolders?: unknown;
    skillId?: unknown;
  };
  if (outputsPanel === false) hooks = { ...hooks, noOutputsPanel: true };
  if (reqBody['spokenReply'] === true) hooks = { ...hooks, spokenReply: true };

  if (typeof message !== 'string' || !message.trim()) throw new ValidationError('message required', { message: 'required' });
  const uiContext = reqBody['uiContext'];
  const loadedWebBuild = uiContext !== null && typeof uiContext === 'object' && 'loadedWebBuild' in uiContext
    ? uiContext.loadedWebBuild : undefined;
  if (loadedWebBuild !== undefined && (typeof loadedWebBuild !== 'string' || !/^[a-z0-9]{1,16}$/.test(loadedWebBuild))) {
    throw new ValidationError('Invalid loaded web build ID.', { loadedWebBuild: 'invalid' });
  }
  if (typeof loadedWebBuild === 'string') hooks = { ...hooks, loadedWebBuild };

  const effectiveSessionId = providedSessionId ?? randomUUID();
  let pageContext = requestedPageContext;
  const db = getDb();
  const memoryTurn = await beginMemoryTurn(db);
  const memoryHeartbeat = setInterval(() => {
    void renewMemoryLease(db, memoryTurn, 'turn').then(renewed => {
      if (!renewed) console.error('[memory] Conversation edit protection expired; memory changes will be blocked.');
    }).catch((error: unknown) => { console.error('[memory] Could not renew conversation edit protection:', error); });
  }, MEMORY_HEARTBEAT_MS);
  memoryHeartbeat.unref();
  try {
  return await withTurnTrace(db, effectiveSessionId, { message, uiContext: reqBody['uiContext'], modelPageContextSupplied: requestedPageContext !== undefined, noteId, projectId, model,
    persona: requestedPersona, outputsPanel, screenReview }, hooks.signal, async () => {
  const fullHistory = await withTurnSpan('chat.load_session', 'context', () => getOrCreateSessionHistory(db, effectiveSessionId));
  if ('skillId' in reqBody) {
    if (skillId !== null && (typeof skillId !== 'string' || !skillId)) throw new ValidationError('Provide a skill ID or null.');
    if (typeof skillId === 'string' && (await getSkill(db, skillId)).status !== 'active') throw new ValidationError('This skill is paused.');
    await setSessionSkill(db, effectiveSessionId, skillId);
  }
  await linkTraceSession(effectiveSessionId);
  await recordTurnTrace('context.ui', { uiContext: reqBody['uiContext'] ?? null, modelPageContextSupplied: requestedPageContext !== undefined });
  if (screenReview !== undefined && message !== undefined) {
    const mode = screenReview.mode === 'focus' ? 'focus' : 'journey';
    hooks.onActivity?.(mode === 'journey' ? 'Looking at the journey screens together' : 'Looking closely at the marked areas');
    const review = await reviewScreens(getDb(), effectiveSessionId, mode, screenReview.screenIds, message);
    if (review !== null) {
      pageContext = {
        type: 'screens',
        title: review.title,
        detail: `A close look at the screenshots themselves (by the vision model), for the user's question:\n\n${review.review}`,
      };
    }
  }
  const isFirstMessage = fullHistory.length === 0;
  const initialExclusions = new Set((await getExcludedSources(db, effectiveSessionId)).map(source => source.id));
  if (initialExclusions.size > 0) {
    await rollUpExcludedUserSummaryIfNeeded(db, effectiveSessionId,
      (prev, batch) => rollUpConversationSummary(prev, toConversationMessages(batch), { kind: 'user-only' }));
  }
  const summaryWording = chatGuidanceSections(await loadChatGuidance(db, ['chat-history-summary']), 'chat-history-summary');
  let modelHistory = await getModelHistory(db, effectiveSessionId, initialExclusions.size > 0, summaryWording);

  // Remembers which Think note (if any) this chat belongs to, so the
  // embedded Athena panel can restore it when the user switches back to
  // this note later instead of always showing the globally-active chat.
  if (typeof noteId === 'string' && noteId.trim() !== '') {
    await linkSessionToNote(db, effectiveSessionId, noteId.trim());
  } else if (typeof itemKey === 'string' && ITEM_KEY_PATTERN.test(itemKey)) {
    await linkSessionToItem(db, effectiveSessionId, itemKey);
  }

  if ('projectId' in reqBody) {
    await setSessionProjectId(
      db,
      effectiveSessionId,
      typeof projectId === 'string' && projectId.trim() !== '' ? projectId.trim() : null,
    );
  }

  // Persona is per-session, set explicitly (e.g. from the persona picker on
  // a new chat) rather than inferred per-message. If the caller passes one,
  // persist it; otherwise fall back to whatever the session already has.
  if (requestedPersona) {
    await setSessionPersona(db, effectiveSessionId, requestedPersona);
  }
  const persona = requestedPersona ?? (await getSessionPersona(db, effectiveSessionId));
  const routingExclusions = new Set((await getExcludedSources(db, effectiveSessionId)).map(source => source.id));
  modelHistory = scrubExcludedHistory(modelHistory, routingExclusions);
  const routingPageExcluded = await pageHasExcludedSource(db, pageContext, typeof noteId === 'string' ? noteId : undefined, routingExclusions);
  const sessionScope = (await db.query<{ id: string | null; name: string | null; editorial_sparks: boolean }>(
    `SELECT s.project_id AS id, p.name, s.editorial_sparks FROM ai_chat_sessions s LEFT JOIN projects p ON p.id=s.project_id WHERE s.id=$1`,
    [effectiveSessionId]).catch((error: unknown) => {
    console.error('[routing] Could not load workstream identity:', error);
    return { rows: [] };
  })).rows[0];
  const routingWorkstream = sessionScope?.id && sessionScope.name ? { id: sessionScope.id, name: sessionScope.name } : undefined;
  const routingPrediction = startDecisionRouting({
    db, userMessage: message, history: modelHistory, pageContext: routingPageExcluded ? undefined : pageContext, persona, workstream: routingWorkstream, onLongTask: hooks.promoteToBackground,
  });

  // The spreadsheet calculator requires the Responses API only when files were actually loaded.
  const sheets = await listChatFiles(db, effectiveSessionId);
  let hasSheets = false;
  if (sheets.length > 0) {
    hooks.onActivity?.('Loading the spreadsheet');
    const ids = await ensureModelFiles(db, sheets);
    if (ids.length > 0) {
      hasSheets = true;
      hooks = { ...hooks, codeFiles: { ids, names: sheets.map((f) => f.filename) } };
    }
  }
  const { model: effectiveModel, route } = selectChatModel(persona, model, hooks.modelRoute, hasSheets);
  if (route) hooks = { ...hooks, modelRoute: route };

  // A link shared from the phone or browser brings its Discover article back and keeps it from being shelved.
  void markSharedLink(db, message).catch((err: unknown) => { console.warn('[AI] shared link Discover mark failed:', err); });

  // Screenshots the user's message is about go to the model as pictures (layout and visual design), unless a screen review just looked at them.
  if (screenReview === undefined) {
    const screenImages = await screensToShow(db, effectiveSessionId, message).catch(() => []);
    if (screenImages.length > 0) {
      hooks.onActivity?.(screenImages.length === 1 ? 'Looking at the screen' : 'Looking at the screens');
      hooks = { ...hooks, screenImages };
    }
  }

  const turnStartedAt = new Date();
  const toolsUsed = new Set<string>();
  const noteEdits: NoteEditProposal[] = [];
  const taskStatusChanges: TaskStatusProposal[] = [];
  const mapChanges: MapChangeProposal[] = [];
  const diagramChanges: DiagramChangeProposal[] = [];
  const localFileWrites: LocalFileWriteProposal[] = [];
  const demoBookends: DemoBookends[] = [];
  const chatImages: ChatImage[] = [];
  const localFolders = parseLocalFolders(requestedLocalFolders);
  const recording = parseRecordingContext(reqBody['recording']);
  const recordingActions: RecordingActionProposal[] = [];
  let openNoteId = typeof noteId === 'string' && noteId.trim() !== '' ? noteId.trim() : undefined;
  let designOwner: string | undefined;
  let podcastOwner: string | undefined;
  const podcastState: PodcastTurnState = { readCardIds: new Set(), changed: false };
  const designState: DesignTurnState = { changedNoteIds: [] };
  const workState: WorkTurnState = { reads: new Map(), changedNoteIds: [] };
  const buildSpecId = pageContext?.type === 'build-spec' && typeof pageContext.buildSpecId === 'string'
    ? pageContext.buildSpecId : undefined;
  const buildState: BuildTurnState = { taskReads: new Map(), changed: false };
  const useCaseId = pageContext?.type === 'use-case'
    ? (typeof pageContext.useCaseId === 'string' ? pageContext.useCaseId : pageContext.id) : undefined;
  const useCaseState: UseCaseTurnState = { changed: false };
  const workCandidate = pageContext?.workContentId ?? (pageContext?.type === 'note' ? pageContext.id : undefined);
  if (!openNoteId && typeof workCandidate === 'string' && /^[0-9a-f-]{36}$/i.test(workCandidate)) {
    const candidate = (await db.query<{ type: string }>("SELECT note_list_metadata(content)->>'contentType' AS type FROM notes WHERE id=$1 AND status='active'", [workCandidate])).rows[0];
    if (candidate?.type === 'deliverable-brief' || candidate?.type === 'email-draft') openNoteId = workCandidate;
  }
  const podcastCandidate = pageContext?.podcastEpisodeId ?? (pageContext?.type === 'note' ? pageContext.id : undefined);
  if (!openNoteId && typeof podcastCandidate === 'string' && /^[0-9a-f-]{36}$/i.test(podcastCandidate)) {
    const owner = (await db.query<{ type: string }>("SELECT note_list_metadata(content)->>'contentType' AS type FROM notes WHERE id=$1 AND status='active'", [podcastCandidate])).rows[0];
    if (owner?.type === 'podcast-episode') openNoteId = podcastCandidate;
  }
  if (openNoteId && /^[0-9a-f-]{36}$/i.test(openNoteId)) {
    const owner = (await db.query<{ type: string }>("SELECT note_list_metadata(content)->>'contentType' AS type FROM notes WHERE id=$1 AND status='active'", [openNoteId])).rows[0];
    if (owner?.type === 'podcast-episode') {
      podcastOwner = openNoteId;
      if (pageContext?.podcastTab === 'script' && pageContext.podcastEpisodeId === openNoteId
        && pageContext.id && pageContext.id !== openNoteId) {
        const episode = await getEpisode(db, openNoteId);
        if (episode.scriptNoteId === pageContext.id) openNoteId = episode.scriptNoteId;
      }
    }
    if (owner?.type === 'design') {
      const design = await getDesign(db, openNoteId);
      designOwner = design.parentNoteId;
      const active = pageContext?.id;
      if (active && design.assets.some(asset => asset.sourceType === 'note' && asset.sourceId === active && asset.available)) openNoteId = active;
      else if (active?.startsWith('map:') && design.assets.some(asset => asset.sourceType === 'canvas' && `map:${asset.sourceId}` === active && asset.available)) openNoteId = active;
    }
  }
  const contextUsed = emptyContextUsed();
  if (hooks.turnId) contextUsed.turnId = hooks.turnId;
  const audit: { row?: TurnAuditRow } = {};
  const routing = await routingPrediction;
  const topicShift = routing.topicShift;
  hooks.signal?.throwIfAborted();
  modelHistory = activeTopicHistory(modelHistory, topicShift);
  hooks = { ...hooks, routing };
  const referenceExclusions = new Set((await getExcludedSources(db, effectiveSessionId)).map(source => source.id));
  const referenced = await resolveChatReferences(db, [
    ...modelHistory.filter(item => item.role === 'user').map(item => item.content),
    message,
  ], referenceExclusions);
  const backgroundWork = backgroundWorkContext(reqBody['backgroundWork']);
  const runningTasks = runningBackgroundJobs(effectiveSessionId, hooks.turnId);
  const referenceParts: ContextPart[] = [
    { layer: 'page', source: 'supplied-reference', text: hooks.referenceBlock ?? '' },
    { layer: 'page', source: 'referenced-records', text: referenced.block },
  ];
  const suppliedParts = referenceParts.filter(part => part.text !== '');
  hooks = { ...hooks, referencedSourceIds: referenced.sources.map(source => source.id),
    referenceExclusionIds: [...referenceExclusions],
    hasExplicitReferenceContext: !!hooks.referenceBlock || !!referenced.block,
    referenceBlock: suppliedParts.map(part => part.text).join('\n\n'), referenceParts: suppliedParts,
    workingFacts: { ...(backgroundWork !== undefined && { backgroundWork }), ...(runningTasks.length > 0 && { runningTasks }) } };
  const editTarget = openNoteId !== undefined && /^[0-9a-f-]{36}$/i.test(openNoteId) ? openNoteId : undefined;
  const beforeNoteEdit = async (): Promise<boolean> => {
    if (editTarget === undefined) return false;
    const waited = await waitForNoteTasks(editTarget, hooks.turnId, hooks.signal,
      () => { hooks.onActivity?.('Waiting for the background task on this note'); });
    hooks.onTargetNote?.(editTarget);
    return waited;
  };
  contextUsed.found.push(...referenced.sources);
  // Show Notes works from a whole transcript over several turns (and revisions afterwards), so the document it
  // is shown is kept in the chat once; every other persona stores only a marker (see below). When the chat
  // already holds it, the copy in view is not sent a second time.
  const candidateNoteHistoryId = pageContext?.type === 'note' ? openNoteId ?? pageContext.id : undefined;
  const noteHistoryId = candidateNoteHistoryId && /^[0-9a-f-]{36}$/i.test(candidateNoteHistoryId)
    ? candidateNoteHistoryId
    : undefined;
  const documentMarker = pageContext !== undefined
    ? `[Viewing ${pageContext.type}: "${pageContext.title}"${noteHistoryId ? ` (id:${noteHistoryId})` : ''}]`
    : '';
  const keepsDocument = !routingPageExcluded && persona === 'podcast_show_notes' && pageContext?.type === 'document'
    && typeof pageContext.detail === 'string' && pageContext.detail !== '';
  const alreadyHeld = keepsDocument
    && modelHistory.some((m) => m.role === 'user' && m.content.startsWith(documentMarker) && m.content.length > HELD_DOCUMENT_MIN_CHARS);
  let scopedLookup = false;
  const reads = new ReadCollector();
  const modelReply = await withReadCollector(reads, () => handleConversationTurn(
    db, modelHistory, message, effectiveModel, persona, effectiveSessionId, alreadyHeld ? undefined : pageContext,
    (toolName) => { toolsUsed.add(toolName); },
    { userId, browserOrigin, noteId: openNoteId, designOwner, designState, podcastOwner, podcastState, workState,
      buildSpecId, buildState, useCaseId, useCaseState, taskStatusChanges, noteEdits, mapChanges, diagramChanges, localFolders, localFileWrites, recording, recordingActions, demoBookends, chatImages, beforeNoteEdit, memoryTurn },
    { ...hooks, contextUsed, onAudit: (row) => { audit.row = row; }, onToolResult: (name, result) => {
      if (name === 'load_tools' && result && typeof result === 'object' && 'enforcedScope' in result) scopedLookup = true;
      hooks.onToolResult?.(name, result);
    } },
  ));
  hooks.signal?.throwIfAborted();
  // The user asked for a deliverable and the model wrote it into the reply instead of saving it:
  // it goes to Outputs and the reply just says so (only where the Outputs panel is shown).
  // Deliverables live in Outputs, never also in the reply: if Athena saved one this turn, any pasted
  // copy is taken out of the reply; if she didn't but wrote one the user asked for, it's moved to Outputs.
  // (Only where the Outputs panel is shown.)
  const deliveredReply = contextUsed.turnIncomplete || outputsPanel === false || designOwner !== undefined || podcastOwner !== undefined
    || continuesChatDraft(modelHistory, message) || draftDiscussion(message, modelHistory) || toolsUsed.has('draft_public_content')
    ? modelReply
    : await (toolsUsed.has('save_output')
      ? removeSavedCopiesFromReply(db, effectiveSessionId, turnStartedAt, modelReply)
      : moveDeliverableToOutputs(db, effectiveSessionId, persona, message, modelReply, hooks.signal)
    ).catch((err: unknown) => {
      hooks.signal?.throwIfAborted();
      console.warn('[outputs] could not keep the deliverable out of the reply:', err);
      return modelReply;
    });
  // Demo intro/exit pages live in the reply itself (rendered by the chat), so Athena sees them in history.
  let reply = demoBookends.length > 0 ? `${deliveredReply.trim()}\n\n${demoBookendsBlock(demoBookends[0]!)}` : deliveredReply;
  // Generated pictures travel in the reply the same way, so they are saved with it and she sees them in history.
  reply = appendChatImages(reply, chatImages);
  const lastWithheld = needsWithheldTurnNotice(fullHistory)
    ? [...fullHistory].reverse().find(item => item.role === 'user' && excludedSafeUserContent(item.content) === null)
    : undefined;
  // Suggested next steps, made while the reply is saved (a few seconds at most).
  hooks.onActivity?.('Finishing up');
  void noteChatNextStepChoice(db, effectiveSessionId, message).catch(() => { /* the ledger is reporting only */ });
  // The user can switch next-step offers off (or Athena does after three ignored weeks); the ledger is the switch.
  // Small talk ("hello") has no next steps; skipping the call saves about a second.
  const nextStepsPromise = contextUsed.turnIncomplete || isConversationalTurn(message)
    ? Promise.resolve<string[]>([])
    : proposalEnabled(db, 'chat-next-step').catch(() => true)
      .then(enabled => (enabled ? suggestNextSteps(persona, message, modelReply, hooks.signal) : []));
  const sources = [...toolsUsed];
  const editorialText = !contextUsed.turnIncomplete && interactive && sessionScope?.editorial_sparks && routing.editorialExchange !== false
    && !hooks.readOnlyTools && !hooks.allowedTools && !hooks.allowedWriteTools && !hooks.hasExplicitReferenceContext
    && !initialExclusions.size && !routingExclusions.size && !referenceExclusions.size && !routingPageExcluded
    && !toolsUsed.has('create_spark') ? editorialInput(message) : null;
  const allowRecall = !!editorialText && !scopedLookup && !noteEdits.length && !toolsUsed.has('save_output') && !toolsUsed.has('hand_off_to_specialist')
    && !toolsUsed.has('create_note_draft') && !toolsUsed.has('update_note') && !routing.workstreamUnrelated
    && !resolveRetrievalScope(message, modelHistory);
  const editorialPromise = editorialText ? considerEditorialExchange(db, {
    sessionId: effectiveSessionId, projectId: sessionScope?.id ?? null, message: editorialText, reply,
    history: modelHistory, pageTitle: routing.pageUnrelated ? undefined : pageContext?.title, allowRecall, signal: hooks.signal,
  }).catch((error: unknown) => {
    console.error('[editorial-sparks] Could not assess this exchange:', error);
    return null;
  }) : null;

  // Store only a compact marker for the viewed document in history — not its
  // full body — so a later turn's RAG query (which folds in recent prior user
  // messages) doesn't get re-poisoned by re-injecting a huge document as a
  // full-text search query. The model still sees the full pageContext detail
  // for THIS turn via assembleMessages; it just isn't persisted verbatim.
  const historyMessage = keepsDocument && !alreadyHeld
    ? `${documentMarker}\n${pageContext?.detail ?? ''}\n\n---\n\n${message}`
    : pageContext
      ? `${documentMarker}\n${message}`
      : message;
  hooks.signal?.throwIfAborted();
  const { assistantMessageId, userMessageId, noticeAdded } = await withTurnSpan('chat.persist', 'persistence', () =>
    appendTurn(db, effectiveSessionId, historyMessage, reply, { persona, sources, contextUsed,
      awaitingNoteEdit: noteEdits.length > 0 && noteEdits.every(edit => edit.delivery !== 'preview'),
      topicChanged: topicShift !== '', confidentTopicChanged: routing.confidentTopicShift,
      confidentTopicContinuity: routing.confidentTopicContinuity,
      ...(lastWithheld?.id ? { withheldNotice: { throughId: lastWithheld.id, text: WITHHELD_TURN_NOTICE } } : {}) }));
  if (!assistantMessageId || !userMessageId) throw new Error('Chat persistence returned no message pair.');
  await upsertReadRecord(db, effectiveSessionId, String(assistantMessageId), reads.observations()).catch((error: unknown) => {
    console.warn('[read-record] Could not save what this turn read:', error);
  });
  if (noticeAdded) {
    reply = `${reply}\n\n${WITHHELD_TURN_NOTICE}`;
    hooks.onDelta?.(`\n\n${WITHHELD_TURN_NOTICE}`);
  }
  const editorial = await editorialPromise;
  if (editorial && !hooks.signal?.aborted && assistantMessageId && userMessageId && (editorial.quote || editorial.advance)) {
    const addition = await saveEditorialExchange(db, editorial, { sessionId: effectiveSessionId, projectId: sessionScope?.id ?? null,
      userMessageId, replyId: assistantMessageId, allowRecall }).catch((error: unknown) => {
      console.error('[editorial-sparks] Could not persist editorial context:', error);
      return null;
    });
    if (addition?.suffix) {
      reply += addition.suffix;
      contextUsed.auto.push(...addition.used);
      hooks.onDelta?.(addition.suffix);
    }
  }
  await linkTraceMessage(assistantMessageId);
  await linkChatHandoffs(db, effectiveSessionId, assistantMessageId)
    .catch((error: unknown) => { console.error('[agents] Could not link chat handoffs to their commissioning message:', error); });
  await recordTurnTrace('reply.saved', { assistantMessageId, contextUsed });
  if (audit.row !== undefined) {
    const row = { ...audit.row, assistantMessageId };
    setImmediate(() => { void recordTurnAudit(db, row); });
  }
  if (isFirstMessage) await setSessionTitleIfMissing(db, effectiveSessionId, message);
  // Fire-and-forget AI title from the opening exchange (re-run on the
  // second turn, since first messages are often just "hello"). Never
  // overwrites a title the user set themselves.
  void (async (): Promise<void> => {
    const turns = await countUserTurns(db, effectiveSessionId);
    if (turns > TITLE_GENERATION_TURNS) return;
    const title = await generateSessionTitle(message, reply);
    await setGeneratedSessionTitle(db, effectiveSessionId, title);
  })().catch(() => {
    // Titles are cosmetic; the truncated first message stays if this fails.
  });
  // Fire-and-forget: fold older messages into the rolling summary once the
  // session grows past the trigger (by size under context selection). Never blocks the reply.
  void (async (): Promise<void> => {
    const bySize = env.ATHENA_CONTEXT_SELECTION;
    if ((await getExcludedSources(db, effectiveSessionId)).length > 0) {
      await rollUpExcludedUserSummaryIfNeeded(db, effectiveSessionId,
        (prev, batch) => rollUpConversationSummary(prev, toConversationMessages(batch), { kind: 'user-only' }), bySize);
      return;
    }
    await rollUpSummaryIfNeeded(db, effectiveSessionId, async (prev, batch) => {
      if ((await getExcludedSources(db, effectiveSessionId)).length > 0) {
        throw new Error('Source exclusions changed before the rolling summary was generated.');
      }
      return rollUpConversationSummary(prev, toConversationMessages(batch), { kind: 'conversation', db, sessionId: effectiveSessionId });
    }, bySize);
  })().catch((error: unknown) => {
    console.error('[chat] Rolling summary was not updated:', error);
  });

  // Keep the chat's Decisions list up to date (specialist personas, or when turned on).
  if (!contextUsed.turnIncomplete) void isTrackingDecisions(db, effectiveSessionId).then((t) => (t.enabled
    ? updateDecisionsFromExchange(db, effectiveSessionId, message, modelReply)
    : false)).catch(() => { /* convenience only */ });
  const outputsChanged = (await outputsChangedSince(db, effectiveSessionId, turnStartedAt))
    .map((o) => ({ id: o.id, title: o.title, version: o.version }));

  const nextSteps = await nextStepsPromise;
  if (nextSteps.length > 0 && assistantMessageId !== '') {
    await setNextSteps(db, assistantMessageId, nextSteps).catch(() => { /* buttons are a convenience */ });
    void recordChatNextSteps(db, assistantMessageId, nextSteps).catch(() => { /* the ledger is reporting only */ });
  }
  const pending = getPendingProposals(effectiveSessionId);
  // Instructions saved via the remember tool this turn — the UI confirms them with Undo.
  const memoriesCreated = toolsUsed.has('remember')
    ? (await memoriesCreatedSince(db, effectiveSessionId, turnStartedAt)).map((m) => ({ id: m.id, content: m.content, scopeType: m.scopeType, scopeValue: m.scopeValue, revision: m.revision }))
    : [];

  return {
      reply, sessionId: effectiveSessionId, persona, sources, pendingActions: pending, memoriesCreated, outputsChanged, assistantMessageId, contextUsed, nextSteps,
      ...(taskStatusChanges.length ? { taskStatusChanges } : {}),
      // Validated edits delivered through the live editor; explicit previews stay manual.
      noteEdits, noteEditsFor: noteEdits.length > 0 ? openNoteId ?? null : null,
      // Proposed changes to the open mind map, applied on "Apply".
    mapChanges, mapChangesFor: mapChanges.length > 0 && openNoteId?.startsWith('map:') === true ? openNoteId.slice('map:'.length) : null,
      // Proposed edits to the open diagram, applied in its editor on "Apply".
      ...(diagramChanges.length ? { diagramChanges } : {}),
      // Proposed writes to files on the user's PC, applied by Athena Desktop on "Apply".
      localFileWrites,
      ...(recordingActions.length ? { recordingActions } : {}),
      ...(designOwner && designState.changedNoteIds.length > 0 ? { designChanged: { parentNoteId: designOwner, noteIds: [...new Set(designState.changedNoteIds)] } } : {}),
      ...(podcastOwner && podcastState.changed ? { podcastChanged: { noteId: podcastOwner } } : {}),
      ...(podcastState.publishingChanged ? { publishingChanged: true } : {}),
      ...(workState.changedNoteIds.length ? { workChanged: { noteIds: [...new Set(workState.changedNoteIds)] } } : {}),
      ...(buildState.changed && buildSpecId ? { buildChanged: { specId: buildSpecId } } : {}),
      ...(useCaseState.changed && useCaseId ? { useCaseChanged: { useCaseId } } : {}),
  };
  });
  } finally {
    clearInterval(memoryHeartbeat);
    await releaseMemoryLease(db, memoryTurn, 'turn').catch((error: unknown) => {
      console.error('[memory] Could not release conversation edit protection:', error);
    });
  }
}
