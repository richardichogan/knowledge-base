import type { MapOp } from '../services/api';
/**
 * AI conversation types — mirrors backend aiContext types.
 */

// 'gpt-5.4' is used automatically for reasoning personas (backend picks it by
// default) — not currently selectable from the frontend.
export type AiModel = 'standard' | 'light' | 'reasoning';

export type AthenaPersona = 'general' | 'brainstorming' | 'copilot_coach' | 'blog_post' | 'demo_designer' | 'podcast_prep' | 'web_designer' | 'podcast_show_notes';

export interface ChatTurnTraceSummary {
  id: string; assistant_message_id: string | null; environment: string; project_id: string | null;
  started_at: string; expires_at: string; finished_at: string | null;
  status: 'running' | 'completed' | 'failed' | 'interrupted'; capture_complete: boolean;
}
export interface ChatTurnTraceList {
  items: ChatTurnTraceSummary[]; nextOffset: number | null; retentionDays: number;
}
export interface ChatTurnTraceEventPage {
  trace: Pick<ChatTurnTraceSummary, 'id' | 'status' | 'capture_complete'>;
  event: { sequence: number; kind: string; spanId?: string | null; createdAt: string; format: 'json'; offset: number; totalChars: number; content: string } | null;
  nextSequence: number | null; nextOffset: number | null;
}

/** One moment-of-work finding surfaced as a chip above the note-linked Athena panel. */
export interface NoteInsightFinding {
  id: string;
  kind: 'contradiction' | 'terminology' | 'stale_reference' | 'open_question';
  title: string;
  detail: string;
}
export interface NoteInsightsView {
  signature: string;
  status: 'pending' | 'done' | 'failed';
  findings: NoteInsightFinding[];
  dismissed: string[];
}

export interface ChatPageContext {
  id?: string;
  conversationId?: string;
  designId?: string;
  designTab?: 'use_case' | 'spec' | 'architecture' | 'diagram' | 'workforce' | 'blueprint' | 'build' | 'verify';
  revision?: number;
  selectedIds?: { nodes: string[]; edges: string[] };
  saveState?: string;
  workContentId?: string;
  workContent?: import('./workContent').WorkContent;
  podcastEpisodeId?: string;
  podcastTab?: string;
  buildSpecId?: string;
  useCaseId?: string;
  watchlistDraft?: { content: string; baseRevision: number; savedRevision: number };
  /** e.g. "content-item", "task", "note", "spark", "document" */
  type: string;
  title: string;
  detail?: string;
  /** Mind map: the selected idea. */
  selectedId?: string;
}

export interface ChatRequest {
  /** Only an explicit Resend of this session's interrupted turn. */
  retryOf?: string;
  backgroundWork?: import('./agentJobs').BackgroundWorkContext;
  /** Current UI identity for diagnostics, even when unchanged context is not sent to the model. */
  uiContext?: {
    loadedWebBuild: string;
    dismissed: boolean;
    activeItem: {
      id: string | null; type: string; title: string; conversationId: string | null;
      designId: string | null; designTab: string | null; revision: number | null;
      selectedId: string | null; selectedIds: { nodes: string[]; edges: string[] } | null; saveState: string | null;
    } | null;
  };
  message: string;
  sessionId?: string;
  model?: AiModel;
  persona?: AthenaPersona;
  skillId?: string | null;
  projectId?: string | null;
  /**
   * What the user is currently viewing (e.g. the note open alongside this
   * chat). Sent as a separate field — NOT glued into `message` — so the
   * backend can inject it as a clearly-labeled, high-priority source while
   * keeping the auto-RAG search query limited to what the user actually
   * typed. Gluing a large document body into the search query used to cause
   * unrelated same-project documents to surface as "background context" and
   * get blended into answers about the document in view.
   */
  pageContext?: ChatPageContext;
  /**
   * The Think note this chat belongs to, if any. When present, the backend
   * links the session to this note so the Think-embedded Athena panel can
   * restore the right conversation when the user switches back to it later.
   */
  noteId?: string;
  /** Floating chat: the item ('<type>:<id>') this conversation belongs to. */
  itemKey?: string;
  /** Look at the chat's screens together first: the journey, or the marked areas of some screens. */
  screenReview?: { mode: 'journey' | 'focus'; screenIds?: string[] };
  /** False when this view has no Outputs panel (Think, the floating chat, mobile): deliverables go in the reply. */
  outputsPanel?: boolean;
  /** Athena Desktop: the folders on his PC Athena may read and propose changes to. */
  localFolders?: Array<{ name: string; path: string }>;
  /** Athena Desktop: the recorder's state, so Athena can read and propose recordings. */
  recording?: Record<string, unknown>;
  /** The reply will be read aloud, so Athena writes it to be spoken. */
  spokenReply?: boolean;
}

export interface ChatMessage {
  /** Saved message id (assistant replies) — for "Ask another model". */
  id?: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  /** Persona that produced an assistant reply. */
  persona?: AthenaPersona;
  /** Tool names the reply drew on (e.g. 'list_tasks'), shown as "From: Plan". */
  sources?: string[];
  /** Standing instructions Athena saved during this turn (shown as "Remembered: …" with Undo). */
  memoriesCreated?: SavedMemory[];
  /** Requested edits delivered to the protected live editor; previews remain opt-in. */
  noteEdits?: NoteEdit[];
  /** The note those edits were written for. */
  noteEditsFor?: string;
  noteEditResult?: NoteEditDeliveryResult;
  /** Changes Athena proposed to the open mind map (previewed; applied on click). */
  mapChanges?: MapChange[];
  /** The map those changes were written for. */
  mapChangesFor?: string;
  /** Edits Athena proposed to the open diagram (previewed; applied on click). */
  diagramChanges?: DiagramChange[];
  /** Outputs Athena saved or revised in this reply (chips that open the Outputs panel). */
  outputsChanged?: OutputChange[];
  /** Changes Athena proposed to files on his PC (Athena Desktop; written on Apply). */
  localFileWrites?: LocalFileWrite[];
  /** Recording start/stop Athena proposed (Athena Desktop; runs on Confirm). */
  recordingActions?: RecordingAction[];
  /** What the reply drew on (the "Used:" line). */
  contextUsed?: ContextUsedApi;
  /** Suggested next steps (buttons under the latest reply). */
  nextSteps?: string[];
}

/** How far an item got: found by a search, read into the reasoning, or cited in the final answer. */
export type SourceLifecycle = 'found' | 'read' | 'cited';

/** An item a reply drew on. */
export interface UsedSourceApi {
  id: string;
  /** note | document | item | node */
  kind: string;
  title: string;
  url?: string | null;
  /** Older replies omit this; see `lifecycleOf` for how they are classified. */
  lifecycle?: SourceLifecycle;
  /** False when the target was deleted or can no longer be opened. */
  available?: boolean;
}

/** A notice scoped to one reply (and optionally one family or source), never a global banner. */
export interface UsedWarningApi {
  message: string;
  sourceId?: string;
  family?: string;
}

/** What a reply drew on (the "Used:" line under it). */
export interface ContextUsedApi {
  turnId?: string;
  turnIncomplete?: boolean;
  project: string | null;
  instructions: number;
  inView: string | null;
  found: UsedSourceApi[];
  auto: UsedSourceApi[];
  outputs: number;
  decisions: number;
  screens: number;
  /** Warnings that apply only to this reply, e.g. an optional provider that was unavailable for this query. */
  warnings?: UsedWarningApi[];
  /** Character counts for the initial model request, not token estimates or source contents. */
  initialSize?: {
    systemChars: number;
    historyChars: number;
    turnChars: number;
    /** The working-state message sent separately before the user's message; 0 when it is part of the system message. */
    workingChars?: number;
    toolSchemaChars: number;
    outputsIndexChars: number;
  };
}

/** An output saved or revised in a turn. */
export interface OutputChange {
  id: string;
  title: string;
  version: number;
}

/** A deliverable kept with a chat (the Outputs panel). */
export interface ChatOutputSummary {
  id: string;
  sessionId: string;
  title: string;
  kind: string;
  /** markdown = rendered; text = one copyable block (e.g. a prompt). */
  format: 'markdown' | 'text' | 'html';
  version: number;
  updatedAt: string;
}

export interface ChatOutputVersion {
  version: number;
  content: string;
  author: 'athena' | 'user';
  note: string | null;
  createdAt: string;
}

export interface ChatOutput extends ChatOutputSummary {
  versions: ChatOutputVersion[];
}

/** A decided or still-open point in a chat (the Decisions panel). */
export interface ChatDecision {
  id: string;
  status: 'decided' | 'open';
  text: string;
  source: 'auto' | 'user';
  createdAt: string;
  updatedAt: string;
}

/** A screenshot kept with a chat (the Screens panel). */
export interface ChatScreen {
  id: string;
  sessionId: string;
  /** Step name in the journey. */
  name: string;
  contentType: string;
  position: number;
  inJourney: boolean;
  hasReading: boolean;
  /** Has a marked-up copy (boxes drawn on it). */
  annotated: boolean;
  annotationNote: string | null;
  createdAt: string;
}

export interface DecisionTracking {
  enabled: boolean;
  /** The chat's own setting; null = the persona default. */
  explicit: boolean | null;
  personaDefault: boolean;
}

/** A whole-file write Athena proposes for a file on his PC. */
export interface LocalFileWrite {
  path: string;
  content: string;
  summary: string;
}

/** A recording start or stop Athena proposed; Athena Desktop acts only on Confirm. */
export interface RecordingAction {
  action: 'start' | 'stop';
  noteId: string | null;
  title: string;
  reason: string;
}

/** One change Athena proposes to the open mind map (a summary plus the ops that make it). */
export interface MapChange {
  expectedUpdatedAt?: string;
  summary: string;
  ops: MapOp[];
}

/** Edits Athena proposes to the open diagram: what they do, plus update_diagram change sets applied on the server. */
export interface DiagramChange {
  diagramId: string;
  expectedRevision: number;
  summary: string[];
  changes: Array<Record<string, unknown>>;
}

/** One edit Athena proposes to the open Think note. */
export interface NoteEdit {
  expectedRevision?: number;
  delivery?: 'apply' | 'preview';
  action: 'append' | 'prepend' | 'add_to_section' | 'replace_section' | 'delete_section' |   'replace_text' | 'replace_all' | 'format_blocks' | 'move_section' | 'replace_every' | 'set_script_visuals' | 'set_script_demo' | 'set_script_direction' | 'set_script_storyboard';
  formats?: Array<{ blockId: string; style: 'paragraph' | 'h1' | 'h2' | 'h3' | 'bullet' | 'numbered' | 'checklist' | 'quote'; stripMarker?: boolean }>;
  wholeWord?: boolean;
  moves?: Array<{ blockId: string; beforeId?: string }>;
  sectionId?: string;
  visuals?: import('../../../knowledge-hub-backend/src/utils/scriptVisuals').ScriptVisuals;
  expectedVisuals?: string;
  demo?: import('../../../knowledge-hub-backend/src/utils/scriptDemo').ScriptDemo;
  expectedDemo?: string;
  direction?: string;
  expectedDirection?: string;
  pace?: number;
  expectedPace?: number;
  locked?: boolean;
  expectedLocked?: boolean;
    heading?: string;
    find?: string;
    markdown?: string;
    summary: string;
}

export interface NoteEditDeliveryResult {
  state: 'saved' | 'partial' | 'blocked';
  applied: number;
  failed: string[];
  error?: string;
  /** Saved on the server by a background task, with a "Before Athena task" version kept. */
  background?: boolean;
  versionId?: string;
  noteId?: string;
}

/** A standing instruction just saved via chat. */
export interface SavedMemory {
  id: string;
  content: string;
  scopeType: MemoryScopeType;
  scopeValue: string | null;
  /** Older saved conversations may predate revision-aware notices. */
  revision?: number;
}

export type MemoryScopeType = 'global' | 'persona' | 'project' | 'output' | 'agent' | 'feature' | 'skill';
export type MemoryStatus = 'active' | 'paused' | 'suggested' | 'dismissed';

/** Athena's learned memory (Memory page). */
export interface AthenaMemory {
  id: string;
  kind: 'instruction' | 'example' | 'profile' | 'memory' | 'rule';
  content: string;
  scopeType: MemoryScopeType;
  scopeValue: string | null;
  status: MemoryStatus;
  origin: 'chat' | 'feedback' | 'weekly' | 'manual' | 'profile-import' | 'agent-review';
  sourceExcerpt: string | null;
  lastAppliedAt: string | null;
  createdAt: string;
  updatedAt: string;
  revision: number;
}

export type WriteActionType =
  | 'cms-publish-post'
  | 'cms-update-social-push'
  | 'todo-create-task'
  | 'todo-update-task'
  | 'github-create-issue'
  | 'blob-save-markdown';

export interface WriteActionProposal {
  id: string;
  type: WriteActionType;
  description: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'confirmed' | 'cancelled' | 'executed';
  createdAt: string;
}

export interface ChatResponse {
  taskStatusChanges?: Array<{ taskId: string; title: string; from: string; to: string; note: string; waitingOn?: string }>;
  workChanged?: { noteIds: string[] };
  podcastChanged?: { noteId: string };
  publishingChanged?: boolean;
  designChanged?: { parentNoteId: string; noteIds: string[] };
  buildChanged?: { specId: string };
  useCaseChanged?: { useCaseId: string };
  reply: string;
  sessionId: string;
  persona?: AthenaPersona;
  sources?: string[];
  memoriesCreated?: SavedMemory[];
  noteEdits?: NoteEdit[];
  noteEditsFor?: string | null;
  /** Client receipt, populated only after protected live-editor application and persistence. */
  noteEditResult?: NoteEditDeliveryResult;
  mapChanges?: MapChange[];
  mapChangesFor?: string | null;
  diagramChanges?: DiagramChange[];
  localFileWrites?: LocalFileWrite[];
  recordingActions?: RecordingAction[];
  outputsChanged?: OutputChange[];
  /** The saved reply's id (for "Ask another model"). */
  assistantMessageId?: string;
  contextUsed?: ContextUsedApi;
  nextSteps?: string[];
  pendingActions: WriteActionProposal[];
  /** The turn finished as a background task (the chat moved on while it ran). */
  background?: boolean;
}

/** A model offered for "Ask another model". */
export interface ModelChoiceApi {
  id: string;
  label: string;
  /** This is the model that wrote the persona's replies, so asking it again would just repeat the reply. */
  current?: boolean;
}

/** Another model's answer to one of Athena's replies ('original' = an answer replaced by "Use this one"). */
export interface ChatAlternate {
  id: string;
  messageId: string;
  model: string;
  label: string;
  content: string;
  createdAt: string;
}

/** Live events for a chat turn running on the server (GET /api/ai/chat/turns/:id/events). */
export type ChatTurnEvent =
  | { type: 'snapshot'; message: string; activity: string; text: string }
  | { type: 'activity'; text: string }
  | { type: 'delta'; text: string }
  | { type: 'reset' }
  | { type: 'done'; data: unknown }
  | { type: 'error'; message: string; stopped: boolean }
  | { type: 'gone' }
  /** The turn became a background task: the chat is free for new messages. */
  | { type: 'background' }
  /** A background task is about to save edits to this note: save any typing first, then ack. */
  | { type: 'edits-ready'; noteId: string; flushId: string };

/** A background task still running in a chat. */
export interface BackgroundChatTask {
  id: string;
  message: string;
  startedAt: string;
  activity: string;
}

/** A chat's turn still running on the server, or one cut off by a restart. */
export type SessionTurnState =
  | { status: 'running'; turnId: string; message: string; startedAt: string }
  | { status: 'interrupted'; turnId: string; message: string; startedAt: string; canResend?: boolean }
  | null;

export interface ChatSessionSummary {
  id: string;
  title: string;
  startedAt: string;
  updatedAt: string;
  preview: string;
  persona?: AthenaPersona;
  projectId: string | null;
  pinned?: boolean;
  /** Started from a Think note. */
  fromThink?: boolean;
  noteId?: string | null;
}

export interface ExportToThinkResponse {
  noteId: string;
  title: string;
  url: string;
}
