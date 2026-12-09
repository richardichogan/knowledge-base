import { randomUUID } from 'node:crypto';
import { recordAiDecision } from '../ai/aiLedger.js';
import { backgroundWorkContextBlock } from '../ai/agentTools.js';
import { markSharedLink } from '../integrations/discovery/projectFit.js';
import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import { getDb } from '../db/db.js';
import { handleConversationTurn, type TurnHooks, summariseSession, rollUpConversationSummary, formatSessionForThink, summarizeNoteContent, generateSessionTitle } from '../ai/conversationService.js';
import { activeTopicHistory, startRoutingShadow } from '../ai/routingShadow.js';
import { excludedSafeUserContent, needsWithheldTurnNotice, scrubExcludedHistory, WITHHELD_TURN_NOTICE } from '../services/knowledge/historyScrub.js';
import { getOrCreateSessionHistory, getModelHistory, appendTurn, toConversationMessages, setSessionTitleIfMissing, listSessions, deleteSession, rollUpSummaryIfNeeded, rollUpExcludedUserSummaryIfNeeded, getSessionPersona, setSessionPersona, getSessionProjectId, setSessionProjectId, getSessionIdForNote, linkSessionToNote, getSessionIdForItem, linkSessionToItem, ITEM_KEY_PATTERN, setGeneratedSessionTitle, renameSession, setSessionPinned, countUserTurns, searchSessions, setPendingTurn, getPendingTurn, setNextSteps, setNoteEditReceipt, parseNoteEditReceipt } from '../ai/chatSessionStore.js';
import { pageHasExcludedSource } from '../services/knowledge/pageExclusions.js';
import { proposeWriteAction, confirmWriteAction, cancelWriteAction, getPendingProposals } from '../ai/writeActionService.js';
import { textToBlocks } from '../ai/chatTools.js';
import { draftSpecFromSession } from '../ai/specDraft.js';
import { proposeDocumentRevision } from '../ai/documentReview.js';
import { chatMentionTargets, resolveChatReferences } from '../ai/chatReferences.js';
import { getOutputsForThink } from '../ai/thinkOutputExport.js';
import { outputsChangedSince, moveDeliverableToOutputs, removeSavedCopiesFromReply } from '../ai/chatOutputs.js';
import { emptyContextUsed, getExcludedSources, type ContextUsed } from '../ai/contextUsage.js';
import { suggestNextSteps } from '../ai/nextSteps.js';
import { draftRequestedInChat, isConversationalTurn } from '../ai/dialoguePolicy.js';
import { considerEditorialExchange, editorialInput, saveEditorialExchange } from '../ai/editorialSparks.js';
import { resolveRetrievalScope } from '../ai/knowledge/retrievalScope.js';
import { noteChatNextStepChoice, proposalEnabled, recordChatNextSteps } from '../goals/proposals.js';
import { recordTurnAudit, type TurnAuditRow } from '../ai/knowledge/turnAudit.js';
import { findModelChoice, PERSONA_MODELS } from '../ai/modelChoices.js';
import { deleteSessionScreenBlobs, reviewScreens, screensToShow } from '../ai/chatScreens.js';
import { listChatFiles, ensureModelFiles, deleteSessionModelFiles } from '../ai/chatFiles.js';
import { isTrackingDecisions, updateDecisionsFromExchange } from '../ai/chatDecisions.js';
import { startTurnJob, subscribeTurnJob, cancelTurnJob, getSessionTurnJob, claimDelivery, requestNoteFlush, ackNoteFlush, waitForNoteTasks, listBackgroundJobs, describeBackgroundJobs, type TurnEvent } from '../ai/turnJobs.js';
import { applyBackgroundNoteEdits } from '../services/backgroundNoteEdits.js';
import { scheduleNoteIndexing } from './notes.js';
import type { NoteEditReceipt } from '../ai/chatSessionStore.js';
import { memoriesCreatedSince } from '../ai/athenaMemory.js';
import { beginMemoryTurn, releaseMemoryLease, renewMemoryLease } from '../ai/memoryLeases.js';
import type { NoteEditProposal } from '../ai/noteEdits.js';
import type { WorkTurnState } from '../ai/workContentTools.js';
import type { TaskStatusProposal } from '../work/taskStatusChange.js';
import type { MapChangeProposal } from '../ai/mapEdits.js';
import { parseLocalFolders, type LocalFileWriteProposal } from '../ai/localFiles.js';
import { demoBookendsBlock, type DemoBookends } from '../utils/demoBookends.js';
import { appendChatImages, type ChatImage } from '../utils/chatImages.js';
import { uploadBlobAsText } from '../integrations/cms/blobClient.js';
import { createNoteRecord } from './notes.js';
import { env } from '../config/env.js';
import { HTTP_STATUS, AI_BACKGROUND_TURN_BUDGET_MS } from '../config/constants.js';
import { ValidationError } from '../types/errors.js';
import type { ApiSuccess } from '../types/apiResponse.js';
import type { AiModel, ChatPageContext, WriteActionType, WriteActionPayload } from '../types/aiContext.js';
import type { PodcastTurnState } from '../ai/podcastTools.js';
import { getDesign } from '../designs/designStore.js';
import type { DesignTurnState } from '../ai/designTools.js';
import type { BuildTurnState } from '../ai/buildTools.js';
import type { UseCaseTurnState } from '../ai/useCaseTools.js';
import { linkTraceMessage, linkTraceSession, listTurnTraces, readTurnTrace, recordTurnTrace, withTurnTrace, withTurnSpan } from '../ai/turnTrace.js';
import { linkChatHandoffs } from '../agents/engine.js';
import { getSessionSkill, setSessionSkill } from '../ai/chatSessionStore.js';
import { getSkill } from '../ai/skills.js';

const router = Router();
const MAX_MENTION_QUERY_CHARS = 200;

router.post('/document-review', (req: Request, res: Response, next: NextFunction): void => {
  void proposeDocumentRevision(req.body as Record<string, unknown>)
    .then(data => { res.json({ success: true, data }); }).catch(next);
});

router.get('/mention-targets', (req: Request, res: Response, next: NextFunction): void => {
  void (async (): Promise<void> => {
    try {
      const q = req.query['q'] ?? '';
      if (typeof q !== 'string' || q.length > MAX_MENTION_QUERY_CHARS) throw new ValidationError('Mention search must be at most 200 characters.');
      res.json({ success: true, data: await chatMentionTargets(getDb(), q) });
    } catch (error) { next(error); }
  })();
});

/**
 * POST /api/ai/chat
 * Sends a message and gets a response. Maintains session history in Postgres
 * (ai_chat_sessions / ai_chat_messages) so conversations survive backend
 * restarts/redeploys and can be restored by the frontend after a reload.
 * The model only ever sees a rolling summary + recent messages, not the
 * full raw history, so long-running sessions stay cheap (see chatSessionStore).
 * Body: { sessionId?: string, message: string, model?: 'standard' | 'light' | 'reasoning' }
 * If sessionId is omitted, a new session is created and its ID returned.
 */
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
  localFileWrites: LocalFileWriteProposal[];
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
    /** Folders on his PC that Athena Desktop has access to (absent in the browser). */
    localFolders?: unknown;
    skillId?: unknown;
  };
  if (outputsPanel === false) hooks = { ...hooks, noOutputsPanel: true };
  if (reqBody['spokenReply'] === true) hooks = { ...hooks, spokenReply: true };

  if (!message) throw new ValidationError('message required', { message: 'required' });

  const effectiveSessionId = providedSessionId ?? randomUUID();
  let pageContext = requestedPageContext;
  const db = getDb();
  const memoryTurn = await beginMemoryTurn(db);
  const memoryHeartbeat = setInterval(() => {
    void renewMemoryLease(db, memoryTurn, 'turn').then(renewed => {
      if (!renewed) console.error('[memory] Conversation edit protection expired; memory changes will be blocked.');
    }).catch((error: unknown) => { console.error('[memory] Could not renew conversation edit protection:', error); });
  }, 25_000);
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
        detail: `A close look at the screenshots themselves (by the vision model), for his question:\n\n${review.review}`,
      };
    }
  }
  const isFirstMessage = fullHistory.length === 0;
  const initialExclusions = new Set((await getExcludedSources(db, effectiveSessionId)).map(source => source.id));
  if (initialExclusions.size > 0) {
    await rollUpExcludedUserSummaryIfNeeded(db, effectiveSessionId,
      (prev, batch) => rollUpConversationSummary(prev, toConversationMessages(batch)));
  }
  let modelHistory = await getModelHistory(db, effectiveSessionId, initialExclusions.size > 0);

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
  modelHistory = await scrubExcludedHistory(db, modelHistory, routingExclusions);
  const routingPageExcluded = await pageHasExcludedSource(db, pageContext, typeof noteId === 'string' ? noteId : undefined, routingExclusions);
  const sessionScope = (await db.query<{ id: string | null; name: string | null; editorial_sparks: boolean }>(
    `SELECT s.project_id AS id, p.name, s.editorial_sparks FROM ai_chat_sessions s LEFT JOIN projects p ON p.id=s.project_id WHERE s.id=$1`,
    [effectiveSessionId]).catch((error: unknown) => {
    console.error('[routing] Could not load workstream identity:', error);
    return { rows: [] };
  })).rows[0];
  const routingWorkstream = sessionScope?.id && sessionScope.name ? { id: sessionScope.id, name: sessionScope.name } : undefined;
  const routingPrediction = startRoutingShadow({
    userMessage: message, history: modelHistory, pageContext: routingPageExcluded ? undefined : pageContext, persona, workstream: routingWorkstream, onLongTask: hooks.promoteToBackground,
  });

  // Brainstorm, Blog Post and Demo Designer use the reasoning slot (its deployment
  // is configured); personas listed in PERSONA_MODELS use a specific model;
  // everything else uses GENERAL_CHAT_MODEL.
  const specialist = persona === 'brainstorming' || persona === 'blog_post' || persona === 'demo_designer' || persona === 'web_designer' || persona === 'podcast_show_notes';
  const personaChoice = PERSONA_MODELS[persona];
  const choice = model === undefined && !specialist && personaChoice !== undefined ? findModelChoice(personaChoice) : undefined;
  let effectiveModel: AiModel = model ?? (specialist ? 'reasoning' : choice?.model ?? 'standard');
  if (choice?.route !== undefined && hooks.modelRoute === undefined) hooks = { ...hooks, modelRoute: choice.route };

  // Spreadsheets in this chat: load them into the model's code tool (the calculator).
  // That needs the Responses API, so gpt-4o / chat-API turns move to GPT-5.4 via Responses.
  const sheets = await listChatFiles(db, effectiveSessionId);
  if (sheets.length > 0) {
    hooks.onActivity?.('Loading the spreadsheet');
    const ids = await ensureModelFiles(db, sheets);
    if (ids.length > 0) {
      const deployment = hooks.modelRoute?.deployment
        ?? (effectiveModel === 'reasoning' && model === undefined && specialist ? env.AZURE_OPENAI_DEPLOYMENT_GPT54 : 'gpt-5.4');
      hooks = { ...hooks, modelRoute: { deployment, api: 'responses' }, codeFiles: { ids, names: sheets.map((f) => f.filename) } };
      effectiveModel = 'reasoning';
    }
  }

  // A link shared from the phone or browser brings its Discover article back and keeps it from being shelved.
  void markSharedLink(db, message).catch((err: unknown) => { console.warn('[AI] shared link Discover mark failed:', err); });

  // Screenshots his message is about go to the model as pictures (layout and visual design), unless a screen review just looked at them.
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
  const localFileWrites: LocalFileWriteProposal[] = [];
  const demoBookends: DemoBookends[] = [];
  const chatImages: ChatImage[] = [];
  const localFolders = parseLocalFolders(requestedLocalFolders);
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
    if (owner?.type === 'podcast-episode') podcastOwner = openNoteId;
    if (owner?.type === 'design') {
      const design = await getDesign(db, openNoteId);
      designOwner = design.parentNoteId;
      const active = pageContext?.id;
      if (active && design.assets.some(asset => asset.sourceType === 'note' && asset.sourceId === active && asset.available)) openNoteId = active;
      else if (active?.startsWith('map:') && design.assets.some(asset => asset.sourceType === 'canvas' && `map:${asset.sourceId}` === active && asset.available)) openNoteId = active;
    }
  }
  const contextUsed = emptyContextUsed();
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
  hooks = { ...hooks, referencedSourceIds: referenced.sources.map(source => source.id),
    referenceExclusionIds: [...referenceExclusions],
    hasExplicitReferenceContext: !!hooks.referenceBlock || !!referenced.block,
    referenceBlock: [hooks.referenceBlock, referenced.block, backgroundWorkContextBlock(reqBody['backgroundWork']),
    describeBackgroundJobs(effectiveSessionId, hooks.turnId)].filter(Boolean).join('\n\n') };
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
  const documentMarker = pageContext !== undefined ? `[Viewing ${pageContext.type}: "${pageContext.title}"]` : '';
  const keepsDocument = !routingPageExcluded && persona === 'podcast_show_notes' && pageContext?.type === 'document'
    && typeof pageContext.detail === 'string' && pageContext.detail !== '';
  const alreadyHeld = keepsDocument
    && modelHistory.some((m) => m.role === 'user' && m.content.startsWith(documentMarker) && m.content.length > 5_000);
  let scopedLookup = false;
  const modelReply = await handleConversationTurn(
    db, modelHistory, message, effectiveModel, persona, effectiveSessionId, alreadyHeld ? undefined : pageContext,
    (toolName) => { toolsUsed.add(toolName); },
    { userId, browserOrigin, noteId: openNoteId, designOwner, designState, podcastOwner, podcastState, workState,
      buildSpecId, buildState, useCaseId, useCaseState, taskStatusChanges, noteEdits, mapChanges, localFolders, localFileWrites, demoBookends, chatImages, beforeNoteEdit, memoryTurn },
    { ...hooks, contextUsed, onAudit: (row) => { audit.row = row; }, onToolResult: (name, result) => {
      if (name === 'load_tools' && result && typeof result === 'object' && 'enforcedScope' in result) scopedLookup = true;
      hooks.onToolResult?.(name, result);
    } },
  );
  hooks.signal?.throwIfAborted();
  // He asked for a deliverable and the model wrote it into the reply instead of saving it:
  // it goes to Outputs and the reply just says so (only where the Outputs panel is shown).
  // Deliverables live in Outputs, never also in the reply: if Athena saved one this turn, any pasted
  // copy is taken out of the reply; if she didn't but wrote one he asked for, it's moved to Outputs.
  // (Only where the Outputs panel is shown.)
  const deliveredReply = outputsPanel === false || designOwner !== undefined || podcastOwner !== undefined || draftRequestedInChat(message) || toolsUsed.has('draft_public_content')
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
  // Richard can switch next-step offers off (or Athena does after three ignored weeks); the ledger is the switch.
  // Small talk ("hello") has no next steps; skipping the call saves about a second.
  const nextStepsPromise = isConversationalTurn(message)
    ? Promise.resolve<string[]>([])
    : proposalEnabled(db, 'chat-next-step').catch(() => true)
      .then(enabled => (enabled ? suggestNextSteps(persona, message, modelReply, hooks.signal) : []));
  const sources = [...toolsUsed];
  const editorialText = interactive && sessionScope?.editorial_sparks && routing.editorialExchange !== false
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
      topicChanged: topicShift !== '', confidentTopicChanged: routing.confidentTopicShift,
      confidentTopicContinuity: routing.confidentTopicContinuity,
      ...(lastWithheld?.id ? { withheldNotice: { throughId: lastWithheld.id, text: WITHHELD_TURN_NOTICE } } : {}) }));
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
  void (async () => {
    const turns = await countUserTurns(db, effectiveSessionId);
    if (turns > 2) return;
    const title = await generateSessionTitle(message, reply);
    await setGeneratedSessionTitle(db, effectiveSessionId, title);
  })().catch(() => {
    // Titles are cosmetic; the truncated first message stays if this fails.
  });
  // Fire-and-forget: fold older messages into the rolling summary once the
  // session grows past the trigger threshold. Never blocks the reply.
  void (async () => {
    if ((await getExcludedSources(db, effectiveSessionId)).length > 0) {
      await rollUpExcludedUserSummaryIfNeeded(db, effectiveSessionId,
        (prev, batch) => rollUpConversationSummary(prev, toConversationMessages(batch)));
      return;
    }
    await rollUpSummaryIfNeeded(db, effectiveSessionId, async (prev, batch) => {
      if ((await getExcludedSources(db, effectiveSessionId)).length > 0) {
        throw new Error('Source exclusions changed before the rolling summary was generated.');
      }
      return rollUpConversationSummary(prev, toConversationMessages(batch));
    });
  })().catch((error: unknown) => {
    console.error('[chat] Rolling summary was not updated:', error);
  });

  // Keep the chat's Decisions list up to date (specialist personas, or when turned on).
  void isTrackingDecisions(db, effectiveSessionId).then((t) => (t.enabled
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
      // Proposed writes to files on his PC, applied by Athena Desktop on "Apply".
      localFileWrites,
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

router.get('/sessions/:sessionId/traces', (req, res, next): void => {
  void listTurnTraces(getDb(), req.params['sessionId'], req.query['offset'])
    .then(data => { res.json({ success: true, data }); }).catch(next);
});
router.get('/sessions/:sessionId/traces/:traceId/events', (req, res, next): void => {
  void readTurnTrace(getDb(), req.params['sessionId'], req.params['traceId'], req.query['sequence'], req.query['offset'])
    .then(data => { res.json({ success: true, data }); }).catch(next);
});

/**
 * GET /api/ai/usage-summary?days=7
 * Model calls and tokens by feature and deployment, from ai_usage_log: where the tokens actually go.
 */
router.get('/usage-summary', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const days = Math.min(Math.max(Number(req.query['days'] ?? 7) || 7, 1), 90);
      const { rows } = await getDb().query(
        `SELECT feature, slot, deployment,
                COUNT(*)::int AS calls,
                COUNT(*) FILTER (WHERE NOT ok)::int AS failures,
                SUM(prompt_tokens)::bigint AS prompt_tokens,
                SUM(cached_tokens)::bigint AS cached_tokens,
                SUM(completion_tokens)::bigint AS completion_tokens,
                SUM(reasoning_tokens)::bigint AS reasoning_tokens,
                ROUND(AVG(prompt_tokens))::int AS avg_prompt,
                ROUND(AVG(duration_ms))::int AS avg_ms
           FROM ai_usage_log
          WHERE at > now() - ($1::int * interval '1 day') AND environment = 'prod'
          GROUP BY feature, slot, deployment
          ORDER BY SUM(prompt_tokens + completion_tokens) DESC`,
        [days],
      );
      const body: ApiSuccess<{ days: number; rows: unknown[] }> = { success: true, data: { days, rows } };
      res.json(body);
    } catch (err) {
      next(err);
    }
  })();
});

router.post('/chat', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const input: unknown = req.body;
      if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ValidationError('The chat request must be an object.');
      const data = await runChatTurn(input as Record<string, unknown>, {}, 'userId' in req && typeof req.userId === 'string' ? req.userId : undefined, req.get('origin'), true);
      const body: ApiSuccess<ChatTurnResult> = { success: true, data };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * POST /api/ai/chat/turns — same body as /chat, but the turn runs in the
 * background: responds at once with { turnId, sessionId }; follow it with
 * GET /chat/turns/:turnId/events. The answer is saved to the chat even if
 * the browser goes away.
 */
router.post('/chat/turns', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const reqBody = req.body as Record<string, unknown>;
      const message = reqBody['message'];
      if (typeof message !== 'string' || message.trim() === '') throw new ValidationError('message required', { message: 'required' });
      const sessionId = typeof reqBody['sessionId'] === 'string' && reqBody['sessionId'] !== '' ? reqBody['sessionId'] : randomUUID();
      const turnId = randomUUID();
      const db = getDb();
      const shown = message.length > 2_000 ? `${message.slice(0, 2_000)}…` : message;
      await setPendingTurn(db, sessionId, { turnId, message: shown, startedAt: new Date().toISOString() });
      const clearPending = (): void => { void setPendingTurn(db, sessionId, null, turnId).catch((err: unknown) => { console.error('[turn] could not clear pending turn:', err); }); };
      startTurnJob(
        turnId, sessionId, shown,
        async (hooks) => {
          const result = await runChatTurn({ ...reqBody, sessionId }, { ...hooks, budgetMs: AI_BACKGROUND_TURN_BUDGET_MS },
            'userId' in req && typeof req.userId === 'string' ? req.userId : undefined, req.get('origin'), true);
          if (claimDelivery(turnId) === 'foreground') return result;
          const noteId = result.noteEditsFor;
          // A background task saves its own edits: the chat that asked may have moved on or closed.
          if (result.noteEdits.length === 0 || noteId === null || !/^[0-9a-f-]{36}$/i.test(noteId)
            || result.noteEdits.some(edit => edit.delivery === 'preview')) return { ...result, background: true };
          hooks.onActivity?.('Saving the changes to the note');
          await requestNoteFlush(turnId, noteId);
          hooks.signal?.throwIfAborted();
          const saved = await applyBackgroundNoteEdits(db, noteId, result.noteEdits, {
            turnId, sessionId, request: shown, ...(result.assistantMessageId !== '' && { messageId: result.assistantMessageId }),
          });
          if (result.assistantMessageId !== '') {
            await setNoteEditReceipt(db, result.assistantMessageId, saved.receipt)
              .catch((err: unknown) => { console.error('[turn] could not store the background edit receipt:', err); });
          }
          if (saved.note !== null) scheduleNoteIndexing(db, saved.note);
          return { ...result, background: true, noteEditResult: saved.receipt };
        },
        clearPending,
        true,
        AI_BACKGROUND_TURN_BUDGET_MS,
        clearPending,
      );
      const body: ApiSuccess<{ turnId: string; sessionId: string }> = { success: true, data: { turnId, sessionId } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * GET /api/ai/chat/turns/:turnId/events — server-sent events for a turn:
 * a snapshot first (message, activity, text so far), then activity / delta /
 * reset events, ending with done (the /chat payload) or error.
 */
router.get('/chat/turns/:turnId/events', (req: Request, res: Response): void => {
  const turnId = req.params['turnId'] ?? '';
  res.writeHead(HTTP_STATUS.OK, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const send = (e: TurnEvent | { type: 'gone' }): void => { res.write(`data: ${JSON.stringify(e)}\n\n`); };
  let unsubscribe: (() => void) | null = null;
  unsubscribe = subscribeTurnJob(turnId, (e) => {
    send(e);
    if (e.type === 'done' || e.type === 'error') res.end();
  });
  if (unsubscribe === null) {
    // Finished long ago or lost in a restart — the client reloads the chat.
    send({ type: 'gone' });
    res.end();
    return;
  }
  const heartbeat = setInterval(() => { res.write(': keep-alive\n\n'); }, 15_000);
  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe?.();
  });
});

/** POST /api/ai/chat/turns/:turnId/flushed — the chat saved the open note; the background task can save its edits. */
router.post('/chat/turns/:turnId/flushed', (req: Request, res: Response): void => {
  const body: ApiSuccess<{ acknowledged: boolean }> = { success: true, data: { acknowledged: ackNoteFlush(req.params['turnId'] ?? '') } };
  res.status(HTTP_STATUS.OK).json(body);
});

/** GET /api/ai/session/:sessionId/tasks — background tasks still running in this chat. */
router.get('/session/:sessionId/tasks', (req: Request, res: Response): void => {
  const body: ApiSuccess<ReturnType<typeof listBackgroundJobs>> = { success: true, data: listBackgroundJobs(req.params['sessionId'] ?? '') };
  res.status(HTTP_STATUS.OK).json(body);
});

/** POST /api/ai/chat/turns/:turnId/cancel — the Stop button. */
router.post('/chat/turns/:turnId/cancel', (req: Request, res: Response): void => {
  const body: ApiSuccess<{ stopped: boolean }> = { success: true, data: { stopped: cancelTurnJob(req.params['turnId'] ?? '') } };
  res.status(HTTP_STATUS.OK).json(body);
});

/**
 * GET /api/ai/session/:sessionId/turn — a turn still running for this chat
 * (to reattach to), or one cut off by a restart ("interrupted"), or null.
 */
router.get('/session/:sessionId/turn', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const sessionId = req.params['sessionId'] ?? '';
      const live = getSessionTurnJob(sessionId);
      type TurnState = { status: 'running'; turnId: string; message: string; startedAt: string } | { status: 'interrupted'; message: string; startedAt: string } | null;
      let data: TurnState = null;
      if (live !== null) {
        data = { status: 'running', turnId: live.id, message: live.message, startedAt: live.startedAt };
      } else {
        const pending = await getPendingTurn(getDb(), sessionId);
        if (pending !== null) data = { status: 'interrupted', message: pending.message, startedAt: pending.startedAt };
      }
      const body: ApiSuccess<TurnState> = { success: true, data };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/** DELETE /api/ai/session/:sessionId/turn — dismisses an interrupted turn notice. */
router.delete('/session/:sessionId/turn', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const sessionId = req.params['sessionId'] ?? '';
      const { rows } = await getDb().query(
        `UPDATE ai_chat_sessions SET pending_turn = NULL
         WHERE id = $1 AND pending_turn->>'status' = 'interrupted' RETURNING id`, [sessionId],
      );
      const body: ApiSuccess<{ cleared: boolean }> = { success: true, data: { cleared: rows.length > 0 } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * PUT /api/ai/messages/:messageId/note-edit-receipt
 * The live editor reports whether the edits on a reply were saved, partly applied or blocked,
 * so Athena's next turn knows the real outcome. Body: { state, applied, failed, error? }
 */
router.put('/messages/:messageId/note-edit-receipt', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { messageId } = req.params as { messageId: string };
      const receipt = parseNoteEditReceipt(req.body);
      if (receipt === null) throw new ValidationError('A valid editor receipt is required', { body: 'invalid' });
      if (!/^\d+$/.test(messageId)) throw new ValidationError('Invalid message id', { messageId: 'invalid' });
      const stored = await setNoteEditReceipt(getDb(), messageId, receipt);
      const body: ApiSuccess<{ stored: boolean }> = { success: true, data: { stored } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * PATCH /api/ai/session/:sessionId/persona
 * Explicitly switches a session's persona (e.g. "general" <-> "brainstorming").
 * Body: { persona: string }
 */
router.patch('/session/:sessionId/persona', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const { persona } = req.body as { persona?: string };
      if (!persona) throw new ValidationError('persona required', { persona: 'required' });

      const db = getDb();
      await setSessionPersona(db, sessionId, persona);
      const body: ApiSuccess<{ sessionId: string; persona: string }> = {
        success: true,
        data: { sessionId, persona },
      };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

router.patch('/session/:sessionId/skill', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    const skillId: unknown = (req.body as Record<string, unknown>)['skillId'];
    if (skillId !== null && (typeof skillId !== 'string' || !skillId)) throw new ValidationError('Provide a skill ID or null.');
    const db = getDb();
    if (typeof skillId === 'string') {
      const skill = await getSkill(db, skillId);
      if (skill.status !== 'active') throw new ValidationError('This skill is paused.');
    }
    const sessionId = String(req.params['sessionId']);
    await setSessionSkill(db, sessionId, skillId);
    res.status(HTTP_STATUS.OK).json({ success: true, data: { sessionId, skillId } });
  })().catch(next);
});

/**
 * PATCH /api/ai/session/:sessionId/project
 * Assigns or clears a project for a conversation.
 * Body: { projectId: string | null }
 */
router.patch('/session/:sessionId/project', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const { projectId } = req.body as { projectId?: string | null };
      if (!('projectId' in req.body)) {
        throw new ValidationError('projectId required', { projectId: 'required; use null to clear' });
      }

      const normalizedProjectId =
        typeof projectId === 'string' && projectId.trim() !== '' ? projectId.trim() : null;
      const db = getDb();
      await setSessionProjectId(db, sessionId, normalizedProjectId);
      const body: ApiSuccess<{ sessionId: string; projectId: string | null }> = {
        success: true,
        data: { sessionId, projectId: normalizedProjectId },
      };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * GET /api/ai/sessions
 * Lists past chat sessions for the sidebar, most recently active first.
 */
router.get('/sessions', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const db = getDb();
      const sessions = await listSessions(db, undefined, req.query['excludeThink'] === '1');
      const body: ApiSuccess<{ sessions: typeof sessions }> = { success: true, data: { sessions } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * GET /api/ai/sessions/search?q=
 * Sidebar search across chat titles AND message text (all chats, including
 * Think-note ones and those older than the loaded list). Returns ids plus
 * full summaries so the sidebar can show matches it hasn't loaded.
 */
router.get('/sessions/search', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const q = typeof req.query['q'] === 'string' ? req.query['q'] : '';
      const sessions = await searchSessions(getDb(), q);
      const body: ApiSuccess<{ ids: string[]; sessions: typeof sessions }> = { success: true, data: { ids: sessions.map((s) => s.id), sessions } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * PATCH /api/ai/session/:sessionId/title
 * User rename. Body: { title: string }. Locks the title against auto-titling.
 */
router.patch('/session/:sessionId/title', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const { title } = req.body as { title?: unknown };
      if (typeof title !== 'string' || title.trim() === '') {
        throw new ValidationError('title required', { title: 'required' });
      }
      await renameSession(getDb(), sessionId, title);
      const body: ApiSuccess<{ sessionId: string; title: string }> = { success: true, data: { sessionId, title: title.trim() } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * PATCH /api/ai/session/:sessionId/pinned
 * Pins/unpins a chat in the sidebar. Body: { pinned: boolean }
 */
router.patch('/session/:sessionId/pinned', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const { pinned } = req.body as { pinned?: unknown };
      if (typeof pinned !== 'boolean') throw new ValidationError('pinned must be boolean', { pinned: 'boolean' });
      await setSessionPinned(getDb(), sessionId, pinned);
      const body: ApiSuccess<{ sessionId: string; pinned: boolean }> = { success: true, data: { sessionId, pinned } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * GET /api/ai/sessions/note/:noteId
 * Looks up the chat session already linked to a Think note, if any — used
 * by the embedded Athena panel to restore the right conversation when the
 * user switches notes.
 */
router.get('/sessions/note/:noteId', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { noteId } = req.params as { noteId: string };
      const db = getDb();
      const sessionId = await getSessionIdForNote(db, noteId);
      const body: ApiSuccess<{ sessionId: string | null }> = { success: true, data: { sessionId } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * GET /api/ai/sessions/item/:itemKey
 * The chat already linked to a task, project, Discover item or email ('<type>:<id>'), if any —
 * used by the floating Athena chat to keep one conversation per item.
 */
router.get('/sessions/item/:itemKey', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { itemKey } = req.params as { itemKey: string };
      if (!ITEM_KEY_PATTERN.test(itemKey)) throw new ValidationError('Invalid item key', { itemKey: 'invalid' });
      const sessionId = await getSessionIdForItem(getDb(), itemKey);
      const body: ApiSuccess<{ sessionId: string | null }> = { success: true, data: { sessionId } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * POST /api/ai/summarize-note
 * Generates an on-demand summary of a note's content, shown as a "summary
 * card" in the Think-embedded Athena panel when a note has no chat started
 * yet. Body: { title, content }
 */
router.post('/summarize-note', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { title, content } = req.body as { title?: string; content?: string };
      if (!title) throw new ValidationError('title required', { title: 'required' });

      const summary = await summarizeNoteContent(title, content ?? '');
      const body: ApiSuccess<{ summary: string }> = { success: true, data: { summary } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * DELETE /api/ai/session/:sessionId
 * Deletes a chat session and its messages.
 */
router.delete('/session/:sessionId', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const db = getDb();
      await deleteSessionModelFiles(db, sessionId).catch((err: unknown) => { console.error('[chat-files] could not delete model files:', err); });
      // Its screenshots live in blob storage, not the database — remove them first.
      await deleteSessionScreenBlobs(db, sessionId).catch((err: unknown) => { console.error('[screens] could not delete images:', err); });
      await deleteSession(db, sessionId);
      const body: ApiSuccess<{ deleted: true }> = { success: true, data: { deleted: true } };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * GET /api/ai/session/:sessionId/history
 * Returns a session's full message history — used by the frontend to
 * restore a conversation after a page reload or reopening the standalone
 * Athena PWA window, instead of always starting from a blank slate.
 */
router.get('/session/:sessionId/history', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const db = getDb();
      const history = await getOrCreateSessionHistory(db, sessionId);
      const persona = await getSessionPersona(db, sessionId);
      const projectId = await getSessionProjectId(db, sessionId);
      const skillId = await getSessionSkill(db, sessionId);
      const body: ApiSuccess<{ sessionId: string; messages: typeof history; persona: string; projectId: string | null; skillId: string | null }> = {
        success: true,
        data: { sessionId, messages: history, persona, projectId, skillId },
      };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * POST /api/ai/session/:sessionId/export-to-think
 * Combines the latest saved Outputs verbatim, or formats the conversation
 * when there are no Outputs, and saves one note to the
 * Think library via the same createNoteRecord path as the create_note_draft
 * tool and POST /api/notes use. Returns the created note's id/url so the
 * frontend can deep-link straight to it.
 */
router.post('/session/:sessionId/export-to-think', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const db = getDb();
      const history = await getOrCreateSessionHistory(db, sessionId);

      if (history.length === 0) {
        throw new ValidationError('Session has no messages to export');
      }

      const persona = await getSessionPersona(db, sessionId);
      const projectId = await getSessionProjectId(db, sessionId);
      const { title, bodyMarkdown } = await getOutputsForThink(db, sessionId, persona)
        ?? await formatSessionForThink(toConversationMessages(history), persona);

      const blocks = textToBlocks(bodyMarkdown);
      const wrapper = {
        title,
        contentType: persona === 'podcast_show_notes' ? 'podcast-show-notes' : 'note',
        contentJson: JSON.stringify(blocks),
      };
      const note = await createNoteRecord(db, {
        content: JSON.stringify(wrapper),
        ...(projectId !== null && { projectId }),
      });

      const body: ApiSuccess<{ noteId: string; title: string; url: string }> = {
        success: true,
        data: {
          noteId: note.id,
          title,
          url: `${env.FRONTEND_BASE_URL}/think?noteId=${note.id}`,
        },
      };
      res.status(HTTP_STATUS.CREATED).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * POST /api/ai/session/:sessionId/spec-draft
 * Drafts a structured spec note from the conversation (not a transcript): summary, why it fits, users,
 * what it does, decisions, open questions, sources. Returns the title and Markdown; the web app turns the
 * Markdown into editor blocks, creates the note and links the chat to it (/link-note).
 */
router.post('/session/:sessionId/spec-draft', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const draft = await draftSpecFromSession(getDb(), sessionId);
      const body: ApiSuccess<{ title: string; markdown: string }> = { success: true, data: draft };
      res.json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * POST /api/ai/session/:sessionId/link-note   Body: { noteId, title }
 * The chat moves in alongside the note: the Think panel for that note shows this conversation (so Athena keeps
 * everything discussed), it leaves the main chat list, any Plan task linked to the chat gets a link to the
 * note, and the chat records where it went.
 */
router.post('/session/:sessionId/link-note', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const { noteId, title } = req.body as { noteId?: string; title?: string };
      if (typeof noteId !== 'string' || noteId.trim() === '') throw new ValidationError('noteId required', { noteId: 'required' });
      const db = getDb();
      await linkSessionToNote(db, sessionId, noteId.trim());
      const noteTitle = typeof title === 'string' && title.trim() !== '' ? title.trim() : 'the new note';
      const tasks = await db.query<{ task_id: string }>(`SELECT task_id::text FROM task_links WHERE target_type = 'chat' AND target_id = $1`, [sessionId]);
      for (const t of tasks.rows) {
        await db.query(
          `INSERT INTO task_links (task_id, target_type, target_id, target_title, target_url) VALUES ($1, 'note', $2, $3, $4)
           ON CONFLICT (task_id, target_type, target_id) DO NOTHING`,
          [t.task_id, noteId.trim(), noteTitle, `/think?noteId=${noteId.trim()}`],
        );
      }
      await db.query(
        `INSERT INTO ai_chat_messages (session_id, role, content, persona, sources) VALUES ($1, 'assistant', $2, $3, $4)`,
        [sessionId, `📓 This conversation now lives with the note **${noteTitle}** in Think — open the note and we carry on there, with everything discussed so far.`, await getSessionPersona(db, sessionId), ['moved_to_note']],
      );
      res.json({ success: true, data: { linkedTasks: tasks.rows.length } });
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * POST /api/ai/session/:sessionId/end
 * Ends a session, summarises it, and saves the summary to blob storage.
 */
router.post('/session/:sessionId/end', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { sessionId } = req.params as { sessionId: string };
      const db = getDb();
      const storedHistory = await getOrCreateSessionHistory(db, sessionId);

      if (storedHistory.length === 0) {
        res.status(HTTP_STATUS.OK).json({ success: true, data: { summary: null } });
        return;
      }

      const summary = await summariseSession(toConversationMessages(storedHistory));
      const date = new Date().toISOString().substring(0, 10);
      const blobPath = `sessions/${date}-${sessionId}.md`;

      await uploadBlobAsText(env.CMS_BLOB_CONTAINER, blobPath, summary, 'text/markdown');

      const body: ApiSuccess<{ summary: string; blobPath: string }> = {
        success: true,
        data: { summary, blobPath },
      };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * POST /api/ai/actions/propose
 * Proposes a write action for user confirmation.
 * Body: { sessionId, actionType, description, payload }
 */
router.post('/actions/propose', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { sessionId, actionType, description, payload } = req.body as {
        sessionId?: string;
        actionType?: WriteActionType;
        description?: string;
        payload?: WriteActionPayload;
      };

      if (!sessionId || !actionType || !description || !payload) {
        throw new ValidationError('sessionId, actionType, description, payload all required');
      }

      const proposal = proposeWriteAction(sessionId, actionType, description, payload);
      const body: ApiSuccess<typeof proposal> = { success: true, data: proposal };
      res.status(HTTP_STATUS.CREATED).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * POST /api/ai/actions/:proposalId/confirm
 * Executes a write action after user confirmation.
 */
router.post('/actions/:proposalId/confirm', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { proposalId } = req.params as { proposalId: string };
      await confirmWriteAction(proposalId);
      recordAiDecision(getDb(), { kind: 'confirm', agent: 'athena', targetType: 'write-action', targetId: proposalId });
      const body: ApiSuccess<{ proposalId: string }> = {
        success: true,
        data: { proposalId },
      };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

/**
 * POST /api/ai/actions/:proposalId/cancel
 */
router.post('/actions/:proposalId/cancel', (req: Request, res: Response, next: NextFunction): void => {
  void (async () => {
    try {
      const { proposalId } = req.params as { proposalId: string };
      cancelWriteAction(proposalId);
      recordAiDecision(getDb(), { kind: 'cancel', agent: 'athena', targetType: 'write-action', targetId: proposalId });
      const body: ApiSuccess<{ proposalId: string }> = {
        success: true,
        data: { proposalId },
      };
      res.status(HTTP_STATUS.OK).json(body);
    } catch (err) {
      next(err);
    }
  })();
});

export { router as aiRouter };
