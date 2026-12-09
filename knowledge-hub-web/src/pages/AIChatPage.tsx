/**
 * AIChatPage — streaming AI conversation with write-action confirmation.
 * Renders full-page (Discover-style) by default, or `compact` for use inside
 * the floating chat widget (FloatingAIChat.tsx) — same logic, lighter chrome.
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { notifyPromptCompleted, requestCompletionNotifications } from '../chat/completionNotification';
import { usePageTitle } from '../navigation/PageTitle';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import axios from 'axios';
import {
  Button,
  Tile,
} from '@carbon/react';
import { Send, Checkmark, Close, Renew, Microphone, StopFilled, VoiceActivate, VolumeUp, VolumeMute, Attachment, Menu, Idea, Notebook, Copy, View, Document as DocumentIcon, Compare, OverflowMenuVertical } from '@carbon/icons-react';
import { api, type EveningReflectionStatus } from '../services/api';
import { getActiveNoteId, runNoteAction, reloadOpenNote, prepareBuildChat, prepareDesignChat, prepareDiagramChat, preparePodcastChat, prepareTaskChat, prepareUseCaseChat, prepareWorkChat } from '../utils/activeBlockNoteEditor';
import { deliverNoteEdits } from '../utils/noteEditDelivery';
import { authSession } from '../services/authSession';
import { describeApiError, requireApiData } from '../services/apiError';
import { confirmDialog, alertDialog } from '../services/appDialogs';
import { useProjects } from '../hooks/useProjects';
import { ProjectOptions, type ProjectPickerItem } from '../components/ProjectOptions';
import { DataNotice } from '../components/DataNotice';
import { renderAssistantMessage, handleCodeCopyClick, inAppPath, wantsHtmlSource } from '../components/athena/renderReply';
import { LiveReply, ThinkingReply } from '../components/athena/LiveReply';
import { BackgroundTaskCard } from '../components/athena/BackgroundTaskCard';
import { BackgroundWork } from '../components/athena/BackgroundWork';
import { useBackgroundJobs } from '../services/agentJobStore';
import { isActiveAgentJob } from '../types/agentJobs';
import { AthenaPresence } from '../components/athena/AthenaPresence';
import { AthenaRibbon } from '../components/athena/AthenaRibbon';
import { ComposerSuggestion, composerSuggestions } from '../components/athena/ComposerSuggestion';
import { ComposerControl, ComposerControlFlat } from '../components/athena/ComposerControl';
import { useBackDismiss } from '../hooks/useBackDismiss';
import { useAthenaMood } from '../chat/athenaMood';
import { ChatBubble } from '../components/athena/ChatBubble';
import { NoteInsightsStrip } from '../components/athena/NoteInsightsStrip';
import { athenaMotionPhase, athenaExpressiveEase, microphoneLevel, ATHENA_ANSWER_MS, ATHENA_MIN_THINK_MS, ATHENA_TYPING_IDLE_MS } from '../chat/athenaMotion';
import { SideTabsPanel } from '../components/SideTabsPanel';
import { ChatOutputsTab } from '../components/athena/ChatOutputsTab';
import { ChatDecisionsTab } from '../components/athena/ChatDecisionsTab';
import { ChatScreensTab } from '../components/athena/ChatScreensTab';
import { ReplyAlternates } from '../components/athena/ReplyAlternates';
import { CompareWithPanel } from '../components/athena/CompareWithPanel';
import { MoveToThink } from '../components/athena/MoveToThink';
import { AnswerText } from '../components/athena/AnswerText';
import { UsedLine } from '../components/athena/UsedLine';
import { AtRiskChatCard } from '../features/plan/AtRiskChatCard';
import type { PaneWidthOptions } from '../hooks/usePersistedState';
import { useChatDraft } from '../hooks/useChatDraft';
import { sendChatTurn, followChatTurn, TurnDetachedError, TurnStoppedError, type LiveTurnHandlers } from '../services/chatTurns';
import { readSession } from '../services/athenaReplies';
import { StreamedSpeech, speechText } from '../components/athena/streamedSpeech';
import { VoiceLiveSession, type VoiceLiveMode } from '../components/athena/voiceLive';
import { MAX_VOICE_VOLUME, useVoiceVolume } from '../components/athena/voiceVolume';
import { VoiceVolumeControl } from '../components/athena/VoiceVolumeControl';
import { CHAT_IMAGE_TYPES, isChatImage, clipboardImageName } from '../components/athena/attachments';
import { createNote } from '../notes/noteStorage';
import type { ContentType } from '../notes/constants';
import {
  buildComposerIntent,
  composeMessageText,
  stripProjectMentions,
  COMPOSER_ACTIONS,
  COMPOSER_ACTION_LABELS, stripActionDirective, conversationProjectId } from '../chat/composerIntent';
import type { ComposerAction } from '../chat/composerIntent';
import { stripContextPrefix, stripHistoryContextPrefixes } from '../chat/contextPrefix';
import type { ChatMessage, ChatSessionSummary, WriteActionProposal, AthenaPersona, SavedMemory, NoteEdit, MapChange, LocalFileWrite, OutputChange, ChatScreen, ChatRequest, ChatAlternate, ModelChoiceApi, ContextUsedApi, ApiResponse, ChatResponse, BackgroundChatTask } from '../types';
import { JobChatConfirmations } from '../components/jobs/JobReview';

import { useAthenaContext, type AthenaPageContext } from '../context/AthenaContext';
import { TasksPage } from './TasksPage';
import type { PlanTask } from '../types/task';
import { AppUpdateBar } from '../components/AppUpdateBar';
import { ChatSidebar } from '../components/athena/ChatSidebar';
import { ReplyMeta } from '../components/athena/ReplyMeta';
import { RememberedNotice } from '../components/athena/RememberedNotice';
import { ReplyFeedback } from '../components/athena/ReplyFeedback';
import { NoteEditCard } from '../components/athena/NoteEditCard';
import { DemoBookendsCard } from '../components/athena/DemoBookendsCard';
import { splitDemoBookends } from '../../../knowledge-hub-backend/src/utils/demoBookends';
import { splitChatImages, type ChatImage } from '../../../knowledge-hub-backend/src/utils/chatImages';
import { ChatImageCard } from '../components/athena/ChatImageCard';
import { MapChangeCard } from '../components/athena/MapChangeCard';
import { LocalFileWriteCard } from '../components/athena/LocalFileWriteCard';
import { desktopErrorMessage, getDesktop } from '../types/desktop';
import { useDesktopCommand } from '../services/desktopCommands';
import { appendVoiceTranscript, submitVoiceTranscript, spokenReply } from '../services/voiceTranscript';
import { briefingSeenToday, markBriefingSeen } from '../utils/morningBriefing';
import { PERSONAS, getPersona } from '../components/athena/personas';
import { ChatMentionSuggestions } from '../chat/ChatMentionSuggestions';
import { PeopleMessageText } from '../people/PeopleMessageText';

type AthenaThinkContentType = Extract<ContentType, 'blog' | 'newsletter'>;

interface PendingThinkSave {
  response: ChatMessage;
  messageIndex: number;
  projectId: string;
  projectName: string;
  title: string;
  prompt: string;
}

interface AIChatPageProps {
  promptRequest?: { prompt: string; sequence: number } | undefined;
  /** Renders without the page header/wrapper padding, for use in a floating widget. */
  compact?: boolean;
  /** Adapts compact controls for constrained embedded surfaces. */
  compactVariant?: 'default' | 'narrow';
  /** Renders as a centered, full-height desktop layout, for use as an installed PWA (see /chat route). */
  standalone?: boolean;
  /**
   * Optional context about the currently selected/visible item in the app.
   * When provided, Athena is primed with this context so questions like
   * "what is this?" or "summarise this" make sense without re-explaining.
   */
  pageContext?: AthenaPageContext | undefined;
  /**
   * Persona this page opens into by default (and resets to on "New chat"),
   * instead of "general". Used by dedicated persona pages like /blog-post.
   * The user can still switch personas via the switcher — this only sets
   * the starting point and its own separate chat history.
   */
  initialPersona?: AthenaPersona;
  /** Overrides the "Athena" page-header title (page-root layout only). */
  title?: string;
  /**
   * Reports whether Athena is currently generating a reply. Used by embedded
   * surfaces (e.g. the Think metadata sidebar) that want to show a live
   * status indicator in their own outer header instead of duplicating one
   * inside this component.
   */
  onBusyChange?: ((busy: boolean) => void) | undefined;
  /** Floating chat: the selected item ('<type>:<id>'); each item keeps its own conversation. */
  itemKey?: string | undefined;
  /** Pins the chat to one existing conversation (e.g. a podcast episode's prep), without New chat or shared storage. */
  fixedSessionId?: string | undefined;
  hideToolbar?: boolean;
}

// Send filtered 16kHz mono WAV to full-recording transcription.
// Cap on how much of an attached file's text we send as pageContext.detail.
// Was 12,000 chars — far too small for meeting transcripts (a ~52KB transcript
// got cut off before the Q&A section, so Athena answered as if no questions had
// been asked at all). 100,000 chars (~25k tokens) comfortably covers most
// documents/transcripts while staying well under the backend's 1mb JSON body limit.
const ATTACHED_FILE_CONTEXT_CHAR_LIMIT = 100000;



// Relative time for messages sent today, absolute date prefix otherwise —
// keeps the timeline scannable without seconds-level noise.
function formatMessageTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  if (isToday) return time;
  const datePart = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `${datePart}, ${time}`;
}

function stripMarkdownForTitle(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>#-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function deriveThinkTitle(response: string, projectName?: string): string {
  const heading = response
    .split('\n')
    .map((line) => line.trim())
    .find((line) => /^#{1,3}\s+\S/.test(line));
  const source = stripMarkdownForTitle(heading ?? response).split(/[.!?\n]/)[0]?.trim() ?? '';
  const title = source === '' ? 'Athena response' : source.slice(0, 90);
  return projectName && projectName !== 'personal' ? `${projectName}: ${title}` : title;
}

const ATHENA_DEFAULT_PROJECT_ID = 'ibm-thought-leadership';

function inferAthenaContentType(response: string, prompt: string, title: string): AthenaThinkContentType | null {
  const titleText = stripMarkdownForTitle(title).toLowerCase();
  const combined = `${title}\n${prompt}\n${response}`.toLowerCase();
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

function parseAthenaThinkContentTypeChoice(text: string): AthenaThinkContentType | null {
  const normalised = text.trim().toLowerCase();
  if (/\bnewsletter\b/.test(normalised)) return 'newsletter';
  if (/\bblog\b/.test(normalised)) return 'blog';
  return null;
}


// Persisted so a page reload or reopening the standalone Athena PWA window
// restores the same conversation instead of starting blank — the backend
// now keeps history in Postgres (ai_chat_sessions/messages), so this just
// needs to remember which session ID to ask for.
//
// The floating in-app widget and the standalone /chat window are separate
// contexts (quick lookup vs a dedicated deep-work session) and each gets its
// own storage key so they no longer show the same conversation.
// Starter prompts offered in an empty chat — grounded in the user's own data
// so a blank window suggests what Athena is actually good at.
const STARTER_PROMPTS: readonly string[] = [
  "What's overdue or due this week?",
  'What should I focus on today?',
  'Summarise my notes from this week',
  'Draft a blog post outline from my latest notes',
];

const SESSION_STORAGE_KEY_STANDALONE = 'kh-athena-session-id-standalone';
const SESSION_STORAGE_KEY_WIDGET = 'kh-athena-session-id-widget';
const SESSION_STORAGE_KEY_PAGE = 'kh-athena-session-id-page';
const LAST_SHARE_STORAGE_KEY = 'kh-athena-last-share';
/** A second delivery of the same share within this window is treated as a duplicate. */
const REPEAT_SHARE_WINDOW_MS = 2 * 60_000;

interface SharedLink { title: string; url: string; text: string }

/** A request Athena carries on with in the background while the chat takes new messages. */
interface BackgroundTask {
  turnId: string;
  sessionId: string;
  /** The user message it sits under (the card shows at the bottom if that message isn't shown). */
  anchor: string;
  startedAt: number;
  activity: string;
  stopping: boolean;
}

function hasShareParams(params: URLSearchParams): boolean {
  return ['title', 'url', 'text'].some((key) => (params.get(key) ?? '').trim() !== '');
}

/** Share params, with the link pulled out of `text` when the sharing app puts it there (Android usually does). */
function readSharedLink(params: URLSearchParams): SharedLink {
  const title = (params.get('title') ?? '').trim();
  let url = (params.get('url') ?? '').trim();
  let text = (params.get('text') ?? '').trim();
  if (url === '') {
    const found = /https?:\/\/\S+/.exec(text);
    if (found !== null) {
      url = found[0];
      text = text.replace(found[0], '').trim();
    }
  }
  if (text === url || text === title) text = '';
  return { title, url, text };
}

function isRepeatShare(share: SharedLink): boolean {
  const key = `${share.url}|${share.title}|${share.text}`;
  try {
    const previous = JSON.parse(window.sessionStorage.getItem(LAST_SHARE_STORAGE_KEY) ?? 'null') as { key: string; at: number } | null;
    const repeat = previous !== null && previous.key === key && Date.now() - previous.at < REPEAT_SHARE_WINDOW_MS;
    window.sessionStorage.setItem(LAST_SHARE_STORAGE_KEY, JSON.stringify({ key, at: Date.now() }));
    return repeat;
  } catch {
    return false;
  }
}

// Mobile breakpoint shared with the CSS in global.scss (.kh-chat-sidebar,
// .ai-float-panel mobile rules) — keep these in sync.
const MOBILE_BREAKPOINT_QUERY = '(max-width: 640px)';

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState(() => (
    typeof window !== 'undefined' && window.matchMedia(MOBILE_BREAKPOINT_QUERY).matches
  ));
  useEffect(() => {
    const mql = window.matchMedia(MOBILE_BREAKPOINT_QUERY);
    const onChange = (): void => setIsMobile(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);
  return isMobile;
}


/** The Outputs / Decisions panel beside the standalone chat. */
const CHAT_PANEL_WIDTH: PaneWidthOptions = { compact: 380, wide: 460, min: 300, max: (viewport) => Math.round(viewport * 0.45) };
type ReflectionPhase = 'ready' | 'dump' | 'conversation' | 'finishing' | 'complete';
const REFLECTION_PHASE_PREFIX = 'athena-evening-reflection-phase-';

function readReflectionPhase(date: string): ReflectionPhase {
  try {
    const saved = window.localStorage.getItem(`${REFLECTION_PHASE_PREFIX}${date}`);
    return saved === 'conversation' || saved === 'complete' ? saved : 'ready';
  } catch {
    return 'ready';
  }
}

let desktopVoiceOwner: symbol | null = null;
export const AIChatPage: React.FC<AIChatPageProps> = ({
  compact = false,
  compactVariant = 'default',
  standalone = false,
  pageContext: pageContextProp,
  initialPersona,
  promptRequest,
  title,
  onBusyChange,
  itemKey,
  fixedSessionId,
  hideToolbar = false,
}) => {
  const { backgroundWork } = useAthenaContext();
  const [searchParams, setSearchParams] = useSearchParams();
  const reflectionDateValue = standalone ? searchParams.get('reflectionDate') : null;
  const reflectionDate = reflectionDateValue !== null && /^\d{4}-\d{2}-\d{2}$/.test(reflectionDateValue) ? reflectionDateValue : null;
  const [reflectionStatus, setReflectionStatus] = useState<EveningReflectionStatus | null>(null);
  const [reflectionStatusError, setReflectionStatusError] = useState<string | null>(null);
  const [reflectionPhase, setReflectionPhase] = useState<ReflectionPhase>(() =>
    reflectionDate === null ? 'ready' : readReflectionPhase(reflectionDate));
  const reflectionPhaseRef = useRef(reflectionPhase);
  reflectionPhaseRef.current = reflectionPhase;
  const reflectionTranscriptRef = useRef('');
  const [reflectionTranscript, setReflectionTranscript] = useState('');
  const reflectionHandoffSubmittedRef = useRef(false);
  const [reflectionStatusRefresh, setReflectionStatusRefresh] = useState(0);
  const setReflectionStage = useCallback((phase: ReflectionPhase): void => {
    reflectionPhaseRef.current = phase;
    setReflectionPhase(phase);
    if (reflectionDate !== null) {
      try { window.localStorage.setItem(`${REFLECTION_PHASE_PREFIX}${reflectionDate}`, phase); }
      catch { /* The active chat still retains the current reflection stage. */ }
    }
  }, [reflectionDate]);
  const [reflectionStatusLoading, setReflectionStatusLoading] = useState(false);
  useEffect(() => {
    reflectionTranscriptRef.current = '';
    setReflectionTranscript('');
    reflectionHandoffSubmittedRef.current = false;
    setReflectionStage(reflectionDate === null ? 'ready' : readReflectionPhase(reflectionDate));
  }, [reflectionDate, setReflectionStage]);
  useEffect(() => {
    setReflectionStatus(null);
    setReflectionStatusError(null);
    if (reflectionDate === null) {
      setReflectionStatusLoading(false);
      return;
    }
    setReflectionStatusLoading(true);
    let active = true;
    void api.getEveningReflectionStatus(reflectionDate).then(response => {
      if (!response.success) throw new Error('Daily Insights status could not be loaded.');
      if (response.data.date !== reflectionDate) throw new Error('Reflection details for this date could not be loaded.');
      if (active) setReflectionStatus(response.data);
    }).catch((error: unknown) => {
      if (active) setReflectionStatusError(describeApiError(error));
    }).finally(() => {
      if (active) setReflectionStatusLoading(false);
    });
    return () => { active = false; };
  }, [reflectionDate, reflectionStatusRefresh]);
  // Mobile chat app: a Tasks tab beside Chat. Ask Athena on a task attaches it as this chat's context.
  const [mobileView, setMobileView] = useState<'chat' | 'tasks'>('chat');
  const [mobileTaskContext, setMobileTaskContext] = useState<AthenaPageContext | undefined>(undefined);
  const reflectionContext: AthenaPageContext | undefined = reflectionDate === null ? undefined : {
    type: 'daily reflection',
    id: reflectionDate,
    title: `Evening reflection — ${reflectionDate}`,
    detail: reflectionStatus?.date === reflectionDate ? JSON.stringify({
      date: reflectionStatus.date,
      importedAt: reflectionStatus.importedAt,
      dailyInsightsImported: reflectionStatus.dailyInsightsImported,
      meetingInProgress: reflectionStatus.meetingInProgress,
      todayBackground: reflectionStatus.plan,
      previousReflection: reflectionStatus.previousReflection,
      savedReflectionNoteId: reflectionStatus.reflectionNoteId,
    }) : `Daily Insights status for ${reflectionDate} is still loading or unavailable.`,
  };
  // He can close the reflection by asking Athena as well as with the Finish button.
  useEffect(() => {
    if (reflectionStatus?.date === reflectionDate && reflectionStatus.reflectionNoteId !== null
      && reflectionPhaseRef.current === 'conversation') setReflectionStage('complete');
  }, [reflectionStatus, reflectionDate, setReflectionStage]);
  /** Quietly rechecks whether today's reflection note now exists, without the loading state. */
  function checkReflectionSaved(): void {
    if (reflectionDate === null || reflectionPhaseRef.current !== 'conversation') return;
    void api.getEveningReflectionStatus(reflectionDate).then(response => {
      if (response.success && response.data.date === reflectionDate) setReflectionStatus(response.data);
    }).catch(() => { /* The next reply checks again. */ });
  }
  const pageContext = reflectionContext ?? pageContextProp ?? mobileTaskContext;
  // The Think-embedded panel manages its own per-note session (see the
  // note-linking effect below) instead of sharing localStorage-persisted
  // session state with the floating widget / full-page chat.
  const isNoteLinkedPanel = compact && compactVariant === 'narrow';
  // The floating chat keeps one conversation per selected task, project, Discover item or email.
  const linkedItemKey = !isNoteLinkedPanel && !standalone && fixedSessionId === undefined ? itemKey : undefined;
  const isItemLinked = linkedItemKey !== undefined;
  // Think notes and Library documents each keep their own linked conversation.
  // Canvases too (id "map:<id>"), so each canvas keeps its own chat and Athena can propose changes to it.
  const currentNoteId = isNoteLinkedPanel && (pageContext?.type === 'note' || pageContext?.type === 'document' || pageContext?.type === 'canvas') ? pageContext.conversationId ?? pageContext.id : undefined;
  // In Think, the open note's project grounds the chat (no project chip there).
  const noteProjectId = isNoteLinkedPanel ? pageContext?.projectId : undefined;

  // Dismissing the context chip opts this chat out of sending the page's
  // content. Keyed by the dismissed context rather than a plain boolean, so
  // opening a *different* note re-arms grounding automatically — a sticky
  // flag would silently leave every later note ungrounded too.
  const [dismissedContextKey, setDismissedContextKey] = useState<string | null>(null);
  const pageContextKey = pageContext !== undefined
    ? `${pageContext.type}:${pageContext.id ?? ''}:${pageContext.title}`
    : null;
  const isContextDismissed = pageContextKey !== null && dismissedContextKey === pageContextKey;
  const SESSION_STORAGE_KEY = fixedSessionId !== undefined ? ''
    : standalone
    ? reflectionDate === null ? SESSION_STORAGE_KEY_STANDALONE : `${SESSION_STORAGE_KEY_STANDALONE}-reflection-${reflectionDate}`
    : isNoteLinkedPanel || isItemLinked
      ? '' // no shared localStorage session for the Think-embedded panel — its session is driven entirely by the note-linking effect below.
      : compact
        ? SESSION_STORAGE_KEY_WIDGET
        : `${SESSION_STORAGE_KEY_PAGE}-${initialPersona ?? 'general'}`;
  const isMobile = useIsMobile();
  const hasMobileTasks = standalone && isMobile;
  const showMobileTasks = hasMobileTasks && mobileView === 'tasks';
  const askAthenaAboutTask = (task: PlanTask): void => {
    setMobileTaskContext({
      type: 'task', id: task.id, title: task.title,
      ...(task.projectId && task.projectId !== 'personal' ? { projectId: task.projectId } : {}),
      detail: `Task opened from the Tasks tab of the mobile Athena app (Focus view). Current saved task:\n${JSON.stringify(task)}`,
    });
    setDismissedContextKey(null);
    setMobileView('chat');
    // Only raise the keyboard on an empty chat; otherwise let the user see the attached task first.
    if (messages.length === 0) window.requestAnimationFrame(() => { textareaRef.current?.focus(); });
  };
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isMobileMoreOpen, setIsMobileMoreOpen] = useState(false);
  const mobileMoreRef = useRef<HTMLDivElement>(null);
  const showMobileMore = hasMobileTasks && !showMobileTasks && isMobileMoreOpen;
  useBackDismiss(showMobileTasks, () => { setMobileView('chat'); });
  useBackDismiss(hasMobileTasks && isMobileSidebarOpen, () => { setIsMobileSidebarOpen(false); });
  useBackDismiss(showMobileMore, () => { setIsMobileMoreOpen(false); });
  useEffect(() => {
    if (!showMobileMore) return undefined;
    const dismiss = (event: PointerEvent): void => {
      if (!mobileMoreRef.current?.contains(event.target as Node)) setIsMobileMoreOpen(false);
    };
    const escape = (event: KeyboardEvent): void => { if (event.key === 'Escape') setIsMobileMoreOpen(false); };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape); };
  }, [showMobileMore]);
  const [isDesktopSidebarCollapsed, setIsDesktopSidebarCollapsed] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [savingResponseIndex, setSavingResponseIndex] = useState<number | null>(null);
  // A link shared from the phone or browser (manifest share_target → /chat?title&text&url) always starts a new chat.
  const [isShareLaunch] = useState(() => standalone && hasShareParams(new URLSearchParams(window.location.search)));
  const [skillLaunch] = useState(() => standalone ? new URLSearchParams(window.location.search).get('skill') : null);
  const [sessionId, setSessionId] = useState<string | null>(() => {
    if (fixedSessionId !== undefined) return fixedSessionId;
    if (isNoteLinkedPanel || isItemLinked || isShareLaunch || skillLaunch) return null;
    try {
      // /chat?session=<id> — opens that chat (e.g. from a Plan task's linked chat).
      const linked = standalone ? new URLSearchParams(window.location.search).get('session') : null;
      if (linked !== null && linked !== '') {
        window.localStorage.setItem(SESSION_STORAGE_KEY, linked);
        return linked;
      }
      return window.localStorage.getItem(SESSION_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [isRestoringHistory, setIsRestoringHistory] = useState(sessionId !== null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [noteSummary, setNoteSummary] = useState<string | null>(null);
  const [isNoteSummaryLoading, setIsNoteSummaryLoading] = useState(false);
  const [noteSummaryError, setNoteSummaryError] = useState<string | null>(null);
  const noteSummaryRequest = useRef(0);
  const noteSummaryIdentity = useRef(currentNoteId);
  noteSummaryIdentity.current = currentNoteId;
  useEffect(() => () => { noteSummaryRequest.current++; }, []);
  const [chatSessions, setChatSessions] = useState<ChatSessionSummary[]>([]);
  usePageTitle({ item: standalone ? chatSessions.find((s) => s.id === sessionId)?.title : null });
  // Shown once the user has scrolled well up from the latest message.
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const draftPrefix = isNoteLinkedPanel
    ? `kh-athena-draft-note-${currentNoteId ?? 'unlinked'}`
    : isItemLinked ? `kh-athena-draft-item-${linkedItemKey}`
    : `${SESSION_STORAGE_KEY}-draft`;
  const draftKeyForSession = (id: string | null): string => isNoteLinkedPanel || isItemLinked ? draftPrefix : `${draftPrefix}-${id ?? 'new'}`;
  const [input, setInput, moveDraft] = useChatDraft(draftKeyForSession(sessionId));
  const hasUserWorkRef = useRef(false);
  hasUserWorkRef.current = sessionId !== null || input !== '' || messages.length > 0;
  const [persona, setPersona] = useState<AthenaPersona>(initialPersona ?? 'general');
  const [selectedSkillId, setSelectedSkillId] = useState<string | null>(skillLaunch);
  const [skillPickerOpen, setSkillPickerOpen] = useState(false);
  const [skillBusy, setSkillBusy] = useState(false);
  const [skillError, setSkillError] = useState<string | null>(null);
  const skillQuery = useQuery({ queryKey: ['skill-catalogue'], queryFn: async () => requireApiData(await api.skillCatalogue()), refetchInterval: 30_000 });
  const [activeProjectId, setActiveProjectId] = useState('');
  // Per-message chip override. 'none' = user cleared the action chip, null = let
  // the parser/inference decide. Deliberately separate from `persona`, which is
  // thread-scoped and drives backend model routing.
  const [actionOverride, setActionOverride] = useState<ComposerAction | 'none' | null>(null);
  const [projectError, setProjectError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [pendingActions, setPendingActions] = useState<WriteActionProposal[]>([]);
  const [pendingThinkSave, setPendingThinkSave] = useState<PendingThinkSave | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingImagePreviewUrl, setPendingImagePreviewUrl] = useState<string | null>(null);
  // The screenshot this chat is about, with the chat it belongs to — it is only ever sent with that chat's messages.
  const [activeImage, setActiveImage] = useState<{ chatId: string; context: AthenaPageContext } | null>(null);
  const [uploadProgress, setUploadProgress] = useState<{ filename: string; percent: number; startedAt?: number } | null>(null);
  // A pasted screenshot is stored with the chat and read as soon as it's
  // attached (while the question is typed) rather than on Send — Demo
  // Designer's detailed read takes ~20s.
  const imageReadRef = useRef<{ file: File; persona: string; startedAt: number; result: ReturnType<typeof api.uploadChatScreen> } | null>(null);
  // A new chat's id, chosen here when a screenshot is stored before the first message.
  const pendingSessionIdRef = useRef<string | null>(null);
  const [nowTick, setNowTick] = useState(Date.now());
  const [uploadProjectId, setUploadProjectId] = useState('personal');
  /** Live Voice Live session: a hands-free conversation or dictation into the composer. */
  const [voiceMode, setVoiceMode] = useState<'off' | 'connecting' | 'conversation' | 'dictation'>('off');
  const [athenaSpeaking, setAthenaSpeaking] = useState(false);
  const isRecording = voiceMode === 'conversation' || voiceMode === 'dictation';
  const isTranscribing = voiceMode === 'connecting';
  const [voiceOutputOn, setVoiceOutputOn] = useState(false);
  const [voiceVolume, setVoiceVolume] = useVoiceVolume();
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const promptScrollFrameRef = useRef(0);
  useEffect(() => () => { window.cancelAnimationFrame(promptScrollFrameRef.current); }, []);
  const conversationRef = useRef<HTMLDivElement>(null);
  const [presenceDock, setPresenceDock] = useState<HTMLSpanElement | null>(null);
  const [presenceThinker, setPresenceThinker] = useState<HTMLSpanElement | null>(null);
  const [replyArrival, setReplyArrival] = useState<{ startedAt: number; complete: boolean } | null>(null);
  const [revealingAnswer, setRevealingAnswer] = useState(false);
  const [promptArrivalAt, setPromptArrivalAt] = useState<number | null>(null);
  const [inputFocused, setInputFocused] = useState(false);
  const [typingActive, setTypingActive] = useState(false);
  const typingTimerRef = useRef<number>();
  const voiceLevelRef = useRef(0);
  const noteTyping = (): void => {
    setTypingActive(true);
    window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => { setTypingActive(false); }, ATHENA_TYPING_IDLE_MS);
  };
  useEffect(() => () => { window.clearTimeout(typingTimerRef.current); }, []);
  useEffect(() => {
    if (replyArrival === null) {
      setRevealingAnswer(false);
      return;
    }
    if (replyArrival === null || revealingAnswer) return;
    const timer = window.setTimeout(() => { setReplyArrival(null); },
      Math.max(0, replyArrival.startedAt + ATHENA_ANSWER_MS - Date.now()));
    return () => { window.clearTimeout(timer); };
  }, [replyArrival, revealingAnswer]);
  /** After he sends, room below the thread so his prompt can sit at the top while the reply comes in. */
  const [holdPromptTop, setHoldPromptTop] = useState(false);
  const promptRoomRef = useRef<HTMLDivElement>(null);
  const voiceSessionRef = useRef<VoiceLiveSession | null>(null);
  /** Read-aloud session for typed messages while voice replies are on and no conversation is running. */
  const speakSessionRef = useRef<VoiceLiveSession | null>(null);
  /** The reply being spoken sentence by sentence while it streams. */
  const streamedSpeechRef = useRef<StreamedSpeech | null>(null);
  const speakStartRef = useRef<Promise<VoiceLiveSession> | null>(null);
  const voiceTranscriptRef = useRef<(mode: VoiceLiveMode, text: string) => void>(() => undefined);
  useEffect(() => {
    voiceSessionRef.current?.setVolume(voiceVolume / MAX_VOICE_VOLUME);
    speakSessionRef.current?.setVolume(voiceVolume / MAX_VOICE_VOLUME);
  }, [voiceVolume]);
  useEffect(() => () => {
    voiceSessionRef.current?.close();
    speakSessionRef.current?.close();
  }, []);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const appliedPromptRef = useRef<number | null>(null);
  useEffect(() => {
    if (promptRequest === undefined || isRestoringHistory || appliedPromptRef.current === promptRequest.sequence) return;
    appliedPromptRef.current = promptRequest.sequence;
    setInput(promptRequest.prompt);
    setActiveProjectId(pageContext?.projectId ?? '');
    textareaRef.current?.focus();
  }, [promptRequest, pageContext?.projectId, isRestoringHistory]);
  const chatAbortControllerRef = useRef<AbortController | null>(null);
  /** The message of the turn in flight, so a voice barge-in can carry it forward instead of losing it. */
  const pendingTurnTextRef = useRef<string | null>(null);
  // The reply being worked on server-side: live activity line + streamed text.
  const [liveTurn, setLiveTurn] = useState<{ activity: string; startedAt: number } | null>(null);
  const liveTurnIdRef = useRef<string | null>(null);
  const turnRunRef = useRef(0);
  const [backgroundTasks, setBackgroundTasks] = useState<BackgroundTask[]>([]);
  const specialistJobs = useBackgroundJobs();
  const backgroundFollowersRef = useRef(new Map<string, AbortController>());
  const latestMessagesRef = useRef(messages);
  latestMessagesRef.current = messages;
  const backgroundSettledRef = useRef<(turnId: string, turnSessionId: string, owner: AbortController, outcome: { result: ApiResponse<ChatResponse> } | { error: unknown }) => void>(() => { /* set below */ });
  useEffect(() => () => {
    for (const controller of backgroundFollowersRef.current.values()) controller.abort();
    backgroundFollowersRef.current.clear();
  }, []);
  // Outputs / Decisions side panel: refresh after replies, open on a changed output.
  const [panelRefresh, setPanelRefresh] = useState(0);
  const [outputFocus, setOutputFocus] = useState<{ id: string; seq: number } | undefined>(() => {
    const output = standalone ? new URLSearchParams(window.location.search).get('output') : null;
    return output ? { id: output, seq: 1 } : undefined;
  });
  const [panelTab, setPanelTab] = useState<{ id: string; seq: number } | undefined>(() =>
    standalone && new URLSearchParams(window.location.search).get('output') ? { id: 'outputs', seq: 1 } : undefined);
  // Second opinions: other models' answers per reply, and the "Compare with…" box.
  const [alternatesByMessage, setAlternatesByMessage] = useState<Record<string, ChatAlternate[]>>({});
  const [modelChoices, setModelChoices] = useState<ModelChoiceApi[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  // "Don't use this" items for the open chat.
  const [excludedIds, setExcludedIds] = useState<Set<string>>(new Set());
  // A message whose turn was cut off by a server restart (offered for resend).
  const [interruptedTurn, setInterruptedTurn] = useState<{ sessionId: string; message: string } | null>(null);

  const projectsQuery = useProjects();
  const uploadProjectOptions: ProjectPickerItem[] = [...(projectsQuery.data ?? [])];
  if (!uploadProjectOptions.some((project) => project.id === 'personal')) {
    uploadProjectOptions.unshift({ id: 'personal', name: 'Personal / unassigned', groupName: 'Personal' });
  }
  for (const id of [uploadProjectId, activeProjectId]) {
    if (id !== '' && !uploadProjectOptions.some((project) => project.id === id)) {
      uploadProjectOptions.push({ id, name: `Legacy / unknown workstream: ${id}` });
    }
  }
  const uploadProjectName = uploadProjectOptions.find((p) => p.id === uploadProjectId)?.name ?? uploadProjectId;

  // Auto-grow the message textarea up to a max height, then let it scroll —
  // Recalculate on text changes and when a hidden/narrow panel becomes visible.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    let width = -1;
    const resize = (): void => {
      if (el.clientWidth === 0) return;
      el.style.height = 'auto';
      el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
      if (el.value === '') el.scrollTop = 0;
    };
    resize();
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      resize();
    });
    observer.observe(el);
    return () => { observer.disconnect(); };
  }, [input]);

  useEffect(() => {
    if (pendingFile === null || !isChatImage(pendingFile)) {
      setPendingImagePreviewUrl(null);
      return;
    }
    const previewUrl = URL.createObjectURL(pendingFile);
    setPendingImagePreviewUrl(previewUrl);
    return () => { URL.revokeObjectURL(previewUrl); };
  }, [pendingFile]);

  useEffect(() => {
    if (pendingFile === null || !isChatImage(pendingFile)) return;
    if (imageReadRef.current?.file === pendingFile) return;
    const result = api.uploadChatScreen(chatIdForUploads(), pendingFile, persona);
    result.catch(() => { /* surfaced when the message is sent */ });
    imageReadRef.current = { file: pendingFile, persona, startedAt: Date.now(), result };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingFile]);

  useEffect(() => {
    if (uploadProgress?.startedAt === undefined) return;
    setNowTick(Date.now());
    const timer = window.setInterval(() => { setNowTick(Date.now()); }, 1000);
    return () => { window.clearInterval(timer); };
  }, [uploadProgress?.startedAt]);
  /** Prevents the Android Share auto-send from firing more than once per page load. */
  const shareProcessedRef = useRef(false);
  /** Tracks the last pageContext payload we've already injected into a message, so
   *  switching notes or receiving updated note image/OCR context re-primes Athena
   *  instead of only ever doing it once for a brand new session. */
  const lastInjectedContextKeyRef = useRef<string | null>(null);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const firstLocationKeyRef = useRef(location.key);

  // Restore persisted history for a stored session ID once on mount, so a
  // reload or reopening the standalone Athena window continues the same
  // conversation instead of starting blank. The Think-embedded panel skips
  // this entirely — its session/history is restored per-note by the
  // note-linking effect further down instead.
  useEffect(() => {
    if (isNoteLinkedPanel || isItemLinked) return;
    if (sessionId === null) return;
    let cancelled = false;
    void api.getSessionHistory(sessionId).then((result) => {
      if (cancelled) return;
      if (!result.success) throw new Error(result.error.message);
      if (result.success && result.data.messages.length > 0) {
        setMessages(stripHistoryContextPrefixes(result.data.messages));
      }
      if (result.success && result.data.persona) {
        setPersona(result.data.persona);
      }
      if (result.success) setSelectedSkillId(result.data.skillId);
      if (result.success) setActiveProjectId(result.data.projectId ?? '');
      setIsRestoringHistory(false);
      resumeSessionTurn(sessionId);
    }).catch((error: unknown) => {
      if (!cancelled) reportHistoryError(error);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Generates (or regenerates) the on-demand note summary card shown when
   * the currently-linked note has no chat started yet.
   */
  async function loadNoteSummary(noteTitle: string, noteDetail: string): Promise<void> {
    const request = ++noteSummaryRequest.current;
    const noteId = currentNoteId;
    const isCurrent = (): boolean => request === noteSummaryRequest.current && noteSummaryIdentity.current === noteId;
    setNoteSummary(null);
    setNoteSummaryError(null);
    setIsNoteSummaryLoading(true);
    try {
      const result = requireApiData(await api.summarizeNote(noteTitle, noteDetail));
      if (isCurrent()) setNoteSummary(result.summary);
    } catch (error) {
      if (isCurrent()) setNoteSummaryError(describeApiError(error));
    } finally {
      if (isCurrent()) setIsNoteSummaryLoading(false);
    }
  }

  /** Tracks the note id the panel is currently showing a chat/summary for, so switching notes is only handled once per note. */
  const noteSwitchTrackingRef = useRef<string | null>(null);

  // Think-embedded panel only: whenever the user switches to a different
  // note, load that note's existing chat if one was already started, or
  // clear to a fresh chat and show an on-demand summary card if not —
  // instead of always showing whatever chat happened to be open before.
  useEffect(() => {
    if (!isNoteLinkedPanel || currentNoteId === undefined) return;
    if (noteSwitchTrackingRef.current === currentNoteId) return;
    noteSwitchTrackingRef.current = currentNoteId;
    noteSummaryRequest.current++;

    let cancelled = false;
    detachLiveTurn();
    setMessages([]);
    setSessionId(null);
    setPendingActions([]);
    // Reset to the default persona; a linked chat's own persona is restored
    // below. Without this, a fresh chat kept the previous note's persona
    // (e.g. Blog post) instead of starting as General.
    setPersona(initialPersona ?? 'general');
    setSelectedSkillId(null);
    setNoteSummary(null);
    setNoteSummaryError(null);
    setIsNoteSummaryLoading(false);
    setIsRestoringHistory(true);
    setHistoryError(null);

    void api.getSessionIdForNote(currentNoteId).then(async (result) => {
      if (cancelled) return;
      if (!result.success) throw new Error(result.error.message);
      const linkedSessionId = result.success ? result.data.sessionId : null;
      if (linkedSessionId !== null) {
        setSessionId(linkedSessionId);
        const history = await api.getSessionHistory(linkedSessionId);
        if (cancelled) return;
        if (!history.success) throw new Error(history.error.message);
        if (history.success) {
          setMessages(stripHistoryContextPrefixes(history.data.messages));
          if (history.data.persona) setPersona(history.data.persona);
          setSelectedSkillId(history.data.skillId);
          setActiveProjectId(history.data.projectId ?? '');
        }
        setIsRestoringHistory(false);
        resumeSessionTurn(linkedSessionId);
      } else {
        setIsRestoringHistory(false);
        // Canvas detail is metadata only; the server reads its saved structure on each chat turn.
        if (pageContext?.type !== 'canvas') await loadNoteSummary(pageContext?.title ?? 'Untitled', pageContext?.detail ?? '');
      }
    }).catch((error: unknown) => {
      if (!cancelled) reportHistoryError(error);
    });

    return () => {
      cancelled = true;
      // If this run is cancelled (the effect re-runs, or the panel is remounted on the same note), the next run
      // must load the conversation again — otherwise the "already handled this note" guard leaves it stuck.
      if (noteSwitchTrackingRef.current === currentNoteId) noteSwitchTrackingRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentNoteId]);

  // Floating chat: switching to another task, project, Discover item or email loads that item's own
  // conversation, or starts a fresh one for it. An answer still being written carries on in its chat.
  const itemSwitchRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (linkedItemKey === undefined || itemSwitchRef.current === linkedItemKey) return;
    itemSwitchRef.current = linkedItemKey;
    let cancelled = false;
    detachLiveTurn();
    setMessages([]);
    setSessionId(null);
    setPendingActions([]);
    // Same reset as the note-linked panel: don't leak the previous item's persona into a fresh chat.
    setPersona(initialPersona ?? 'general');
    setSelectedSkillId(null);
    setIsRestoringHistory(true);
    setHistoryError(null);
    void api.getSessionIdForItem(linkedItemKey).then(async (result) => {
      if (cancelled) return;
      if (!result.success) throw new Error(result.error.message);
      const linkedSessionId = result.data.sessionId;
      if (linkedSessionId !== null) {
        setSessionId(linkedSessionId);
        const history = await api.getSessionHistory(linkedSessionId);
        if (cancelled) return;
        if (!history.success) throw new Error(history.error.message);
        setMessages(stripHistoryContextPrefixes(history.data.messages));
        if (history.data.persona) setPersona(history.data.persona);
        setSelectedSkillId(history.data.skillId);
        setActiveProjectId(history.data.projectId ?? '');
        setIsRestoringHistory(false);
        resumeSessionTurn(linkedSessionId);
      } else {
        setIsRestoringHistory(false);
      }
    }).catch((error: unknown) => {
      if (!cancelled) reportHistoryError(error);
    });
    return () => {
      cancelled = true;
      if (itemSwitchRef.current === linkedItemKey) itemSwitchRef.current = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedItemKey]);

  function persistSessionId(id: string, creating = false): void {
    if (sessionId === null && creating) moveDraft(draftKeyForSession(id));
    setSessionId(id);
    if (SESSION_STORAGE_KEY === '') return; // Think-embedded panel — session tracked via note-linking, not localStorage.
    try {
      window.localStorage.setItem(SESSION_STORAGE_KEY, id);
    } catch {
      // localStorage can be unavailable (private browsing) — session still works in-memory.
    }
  }

  // Share Target handler (phone or installed browser app). The page was opened
  // with no stored session (see isShareLaunch), so the share always lands in a
  // brand-new chat rather than an unrelated existing one. Params come from the
  // manifest share_target GET action: /chat?title=...&text=...&url=...
  useEffect(() => {
    if (!isShareLaunch) return;
    if (shareProcessedRef.current) return;
    shareProcessedRef.current = true;
    // Clean the share params from the URL so a reload doesn't re-trigger.
    setSearchParams({}, { replace: true });
    const share = readSharedLink(searchParams);
    // The OS sometimes delivers the same share twice; send it once.
    if (isRepeatShare(share)) return;
    const { title: sharedTitle, url: sharedUrl, text: sharedText } = share;

    const contextLines: string[] = ['[Shared link]'];
    if (sharedTitle) contextLines.push(`Title: ${sharedTitle}`);
    if (sharedUrl)   contextLines.push(`URL: ${sharedUrl}`);
    if (sharedText) contextLines.push(`Description: ${sharedText}`);

    // The user-visible bubble is a short label; the message Athena receives
    // has full context and the question — mirrors the file-upload pattern.
    const displayLabel = `📤 Shared: ${sharedTitle || sharedUrl || sharedText.slice(0, 60)}`;
    const athenaMessage = [
      contextLines.join('\n'),
      '',
      'The user has shared a link from their phone or browser. This is a new chat about this link only.',
      'First, ask a concise clarification question and wait for their reply.',
      'Offer these options: Spark, blog source, Think note, Discover item, or chat-only.',
      'Do not create, update, or file anything until the user explicitly chooses one option.',
    ].join('\n');

    appendMessage('user', displayLabel);
    chatMutation.mutate({ text: athenaMessage });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isRestoringHistory]);

  // The chat history sidebar is only shown in the standalone window (see JSX
  // below) — the floating widget stays compact rather than growing a sidebar.
  function refreshSessionList(): void {
    if (!standalone) return;
    void api.listChatSessions().then((result) => {
      // Titles written before the context marker was kept out of them can
      // still start with "[Viewing …]"; strip it for display rather than
      // rewriting stored rows.
      if (result.success) {
        setChatSessions(result.data.sessions.map((session) => ({
          ...session,
          title: stripContextPrefix(session.title),
          preview: stripContextPrefix(session.preview),
        })));
      }
    }).catch(() => {
      // Non-fatal — sidebar just won't update until the next successful load.
    });
  }

  useEffect(() => {
    refreshSessionList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A history load that failed because the sign-in lapsed retries itself once the user is signed in again.
  useEffect(() => {
    if (historyError === null || sessionId === null) return;
    return authSession.subscribe(() => {
      if (!authSession.isExpired()) handleSelectSession(sessionId, true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyError, sessionId]);

  function reportHistoryError(error: unknown): void {
    setIsRestoringHistory(false);
    setHistoryError(`Could not load the saved conversation. It has not been deleted. ${error instanceof Error ? error.message : String(error)}`);
  }

  function handleSelectSession(id: string, retry = false): void {
    setIsMobileSidebarOpen(false);
    setMobileView('chat');
    if (id !== sessionId) setMobileTaskContext(undefined);
    if (id === sessionId && !retry) return;
    stopTts();
    detachLiveTurn();
    setActiveImage(null);
    pendingSessionIdRef.current = null;
    persistSessionId(id);
    setMessages([]);
    setPendingActions([]);
    setPendingThinkSave(null);
    setIsRestoringHistory(true);
    setHistoryError(null);
    const view = turnRunRef.current;
    void api.getSessionHistory(id).then((result) => {
      if (view !== turnRunRef.current) return;
      if (!result.success) throw new Error(result.error.message);
      if (result.success) setMessages(stripHistoryContextPrefixes(result.data.messages));
      if (result.success && result.data.persona) setPersona(result.data.persona);
      if (result.success) setSelectedSkillId(result.data.skillId);
      if (result.success) setActiveProjectId(result.data.projectId ?? '');
      setIsRestoringHistory(false);
      resumeSessionTurn(id);
    }).catch((error: unknown) => {
      if (view === turnRunRef.current) reportHistoryError(error);
    });
  }

  // A chat link opened while this window is already open (ChatLinkReceiver navigates here): switch in place.
  // The first location is handled by the initial state above.
  useEffect(() => {
    if (!standalone || location.key === firstLocationKeyRef.current) return;
    const skill = searchParams.get('skill');
    if (skill) {
      handleNewChat();
      setSelectedSkillId(skill);
      return;
    }
    const linked = searchParams.get('session');
    if (linked === null || linked === '') return;
    handleSelectSession(linked);
    const output = searchParams.get('output');
    if (output) openOutput(output);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);

  const lastSparkJump = useRef('');
  useEffect(() => {
    const id = searchParams.get('message');
    if (!standalone || !id || !/^\d+$/.test(id) || searchParams.get('session') !== sessionId) return;
    const key = `${location.key}:${id}`;
    const target = messagesRef.current?.querySelector<HTMLElement>(`[data-user-message-id="${id}"]`);
    if (target && lastSparkJump.current !== key) {
      lastSparkJump.current = key;
      scrollMessagesTo(target);
    }
  }, [standalone, searchParams, sessionId, location.key, messages]);

  // Opening a chat reads any answer that finished there while no chat was showing it.
  useEffect(() => {
    if (sessionId) readSession(sessionId);
  }, [sessionId]);

  // The first time Athena is opened each day she opens on the morning briefing
  // (not in the per-note/canvas panels, which keep their own chats).
  useEffect(() => {
    if (isNoteLinkedPanel || isItemLinked || promptRequest !== undefined || fixedSessionId !== undefined) return undefined;
    // Opened on a specific chat (e.g. from a Plan task) — that chat wins.
    if (standalone && (new URLSearchParams(window.location.search).get('session') || skillLaunch)) return undefined;
    let cancelled = false;
    void api.getMorningBriefing().then((r) => {
      if (cancelled || hasUserWorkRef.current || !r.success || r.data === null || briefingSeenToday(r.data.date)) return;
      markBriefingSeen(r.data.date);
      if (r.data.sessionId !== sessionId) handleSelectSession(r.data.sessionId);
    }).catch(() => { /* no briefing — open as usual */ });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleDeleteSession(id: string, e: React.MouseEvent): Promise<void> {
    e.stopPropagation();
    if (!await confirmDialog('Delete this chat? This cannot be undone.', { title: 'Delete chat', confirmLabel: 'Delete', tone: 'danger' })) return;
    void api.deleteChatSession(id).then(() => {
      setChatSessions((prev) => prev.filter((s) => s.id !== id));
      if (id === sessionId) handleNewChat();
    }).catch(() => {
      void alertDialog('Could not delete this chat. Please try again.', { title: 'Delete failed', tone: 'danger' });
    });
  }

  function stopTts(): void {
    streamedSpeechRef.current?.silence();
    voiceSessionRef.current?.stopSpeaking();
    speakSessionRef.current?.stopSpeaking();
    setVoiceError(null);
  }

  function closeSpeakSession(): void {
    speakStartRef.current = null;
    const session = speakSessionRef.current;
    speakSessionRef.current = null;
    session?.close();
  }

  function speakSession(): Promise<VoiceLiveSession> {
    const open = speakSessionRef.current;
    if (open?.isOpen) return Promise.resolve(open);
    if (speakStartRef.current) return speakStartRef.current;
    const session = new VoiceLiveSession('speak', {
      onSpeakingChange: setAthenaSpeaking,
      onError: message => { setVoiceError(`Spoken reply stopped. The full reply is still available as text. ${message}`); },
      onClosed: () => {
        if (speakSessionRef.current === session) speakSessionRef.current = null;
        setAthenaSpeaking(false);
      },
    }, getVoiceVolumeFraction());
    const starting = session.start().then(() => {
      if (speakStartRef.current !== starting) { session.close(); throw new Error('Voice replies were turned off.'); }
      speakSessionRef.current = session;
      speakStartRef.current = null;
      return session;
    }, (error: unknown) => {
      if (speakStartRef.current === starting) speakStartRef.current = null;
      throw error;
    });
    speakStartRef.current = starting;
    return starting;
  }

  function getVoiceVolumeFraction(): number {
    return voiceVolume / MAX_VOICE_VOLUME;
  }

  /** Where Athena's spoken replies go: the open conversation, or the read-aloud session when voice replies are on. */
  function speechTarget(): Promise<VoiceLiveSession> | null {
    const conversation = voiceSessionRef.current;
    if (conversation?.mode === 'conversation' && conversation.isOpen) return Promise.resolve(conversation);
    if (!voiceOutputOn) return null;
    return speakSession();
  }

  function speaksReplies(): boolean {
    const conversation = voiceSessionRef.current;
    return (conversation?.mode === 'conversation' && conversation.isOpen) || voiceOutputOn;
  }

  /** Speaks the reply sentence by sentence as it streams, ready for `playReply` to finish. */
  function startStreamedSpeech(): StreamedSpeech {
    streamedSpeechRef.current?.cancel();
    const speech = new StreamedSpeech({
      speak: (text, id, pauseMs) => {
        void speechTarget()?.then(session => { session.speak(text, id, pauseMs); }).catch((error: unknown) => {
          setVoiceError(`Spoken reply stopped. The full reply is still available as text. ${describeApiError(error)}`);
        });
      },
      cancelFrom: (id) => {
        voiceSessionRef.current?.cancelFrom(id);
        speakSessionRef.current?.cancelFrom(id);
      },
      heard: (id) => Boolean(voiceSessionRef.current?.hasHeard(id) || speakSessionRef.current?.hasHeard(id)),
    });
    streamedSpeechRef.current = speech;
    return speech;
  }

  /** Stops the reply being spoken while it streams (the turn failed or was stopped). */
  function cancelStreamedSpeech(): void {
    streamedSpeechRef.current?.cancel();
    streamedSpeechRef.current = null;
  }

  /** Speaks Athena's finished reply in a conversation, or when voice replies are on; finishes any streamed speech. */
  function playReply(text: string, approvalsWaiting = 0): void {
    const note = spokenReply('', approvalsWaiting);
    const markdown = [text, note].filter(part => part.trim() !== '').join('\n\n');
    const streamed = streamedSpeechRef.current ?? (speaksReplies() && speechText(markdown) !== '' ? startStreamedSpeech() : null);
    streamedSpeechRef.current = null;
    streamed?.finish(markdown);
  }

  /** Shows a finished turn's reply (live, or a background task that just finished) and refreshes what it touched. */
  function acceptTurnResult(result: ApiResponse<ChatResponse>, text: string, background: boolean): void {
    if (!result.success && result.error.code === 'TURN_GONE' && sessionId !== null) {
      // Finished while we were reconnecting (it's in the saved history), or
      // lost in a server restart (the interrupted notice offers a resend).
      const id = sessionId;
      void api.getSessionHistory(id).then((h) => {
        if (h.success) setMessages(stripHistoryContextPrefixes(h.data.messages));
        if (!background) resumeSessionTurn(id);
      });
      return;
    }
    if (!result.success) {
      appendMessage('assistant', `Error: ${result.error.message}`);
      return;
    }
    checkReflectionSaved();
    if (sessionId === null) persistSessionId(result.data.sessionId, true);
    if (!result.data.reply.trim()) {
      appendMessage('assistant', 'Error: Athena returned no answer. Please try again.');
      return;
    }
    // A background reply lands quietly if he's waiting on another answer.
    const quiet = background && chatMutation.isPending;
    if (!quiet) {
      setReplyArrival({ startedAt: Date.now(), complete: true });
      setRevealingAnswer(true);
    }
    appendMessage('assistant', result.data.reply, {
      persona: result.data.persona,
      sources: result.data.sources,
      memoriesCreated: result.data.memoriesCreated,
      noteEdits: result.data.noteEdits,
      noteEditsFor: result.data.noteEditsFor,
      noteEditResult: result.data.noteEditResult,
      mapChanges: result.data.mapChanges,
      mapChangesFor: result.data.mapChangesFor,
      localFileWrites: result.data.localFileWrites,
      outputsChanged: result.data.outputsChanged,
      id: result.data.assistantMessageId,
      contextUsed: result.data.contextUsed,
      nextSteps: result.data.nextSteps,
    });
    if (result.data.contextUsed?.warnings?.length) emote('unsure', ATHENA_ANSWER_MS);
    else if (/^(thanks|thank you|cheers)[!.\s]*$/i.test(text.trim())) emote('happy', ATHENA_ANSWER_MS);
    else if (result.data.outputsChanged?.length) emote('excited', ATHENA_ANSWER_MS);
    else if (result.data.nextSteps?.length || result.data.pendingActions.length) emote('curious', ATHENA_ANSWER_MS);
    // Athena saved or revised an output: refresh the panel and open it there.
    const changed = result.data.outputsChanged ?? [];
    setPanelRefresh((n) => n + 1);
    if (changed.length > 0) openOutput(changed[changed.length - 1]!.id);
    // The Decisions list is updated just after the reply — pick that up.
    window.setTimeout(() => { setPanelRefresh((n) => n + 1); }, 5_000);
    window.setTimeout(() => { setPanelRefresh((n) => n + 1); }, 12_000);
    if (!quiet) playReply(result.data.reply, result.data.pendingActions.length);
    refreshSessionList();
    if (result.data.pendingActions.length > 0) {
      setPendingActions((prev) => [...prev, ...result.data.pendingActions]);
    }
    if (result.data.taskStatusChanges?.length) {
      void api.reviewTaskStatusChanges(result.data.taskStatusChanges.map(change => ({
        taskId: change.taskId, status: change.to, reason: change.note, expectedStatus: change.from,
        ...(change.waitingOn !== undefined ? { waitingOn: change.waitingOn } : {}),
      }))).then(() => {
        appendMessage('assistant', 'Task status change saved with your timestamped note.');
      }).catch((error: unknown) => {
        console.error('[Athena status proposal]', error);
        appendMessage('assistant', describeApiError(error));
      }).finally(() => {
        void queryClient.invalidateQueries({ queryKey: ['tasks'] });
        void queryClient.invalidateQueries({ queryKey: ['task-assistance'] });
        void queryClient.invalidateQueries({ queryKey: ['task-notes'] });
      });
    }
    // The AI may have created/updated tasks, notes or Sparks via tool calls this turn —
    // refresh the relevant lists so they show up without a manual reload.
    void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    void queryClient.invalidateQueries({ queryKey: ['notes-list'] });
    void queryClient.invalidateQueries({ queryKey: ['note-tags'] });
    void queryClient.invalidateQueries({ queryKey: ['note-documents'] });
    void queryClient.invalidateQueries({ queryKey: ['taxonomy'] });
    void queryClient.invalidateQueries({ queryKey: ['graph'] });
    void queryClient.invalidateQueries({ queryKey: ['sparks'] });
    void queryClient.invalidateQueries({ queryKey: ['discovery-feeds'] });
    void queryClient.invalidateQueries({ queryKey: ['spark-clusters'] });
    void queryClient.invalidateQueries({ queryKey: ['unsurfaced-count'] });
    void queryClient.invalidateQueries({ queryKey: ['today-sparks-recent'] });
    void queryClient.invalidateQueries({ queryKey: ['today', 'clusters'] });
    // Chief-of-staff tools: "To raise" lists, key contacts, away mode, recorded meeting outcomes and status-update drafts.
    void queryClient.invalidateQueries({ queryKey: ['person-agenda'] });
    void queryClient.invalidateQueries({ queryKey: ['person'] });
    void queryClient.invalidateQueries({ queryKey: ['today', 'proactive'] });
    void queryClient.invalidateQueries({ queryKey: ['today', 'away'] });
    void queryClient.invalidateQueries({ queryKey: ['evening-reflection-status'] });
    void queryClient.invalidateQueries({ queryKey: ['meeting-outcomes'] });
    void queryClient.invalidateQueries({ queryKey: ['meeting-preparation'] });
    void queryClient.invalidateQueries({ queryKey: ['work-drafts'] });
    // No scroll here: his prompt stays at the top of the view with the reply beneath it.
  }

  /** A background task is about to save edits to this note: save his typing in it first. */
  async function flushOpenNote(noteId: string): Promise<void> {
    if (getActiveNoteId() === noteId) await runNoteAction(noteId, false, () => {});
  }

  // Latest closure each render: a background task can finish long after it started.
  backgroundSettledRef.current = (turnId, turnSessionId, owner, outcome) => {
    if (backgroundFollowersRef.current.get(turnId) !== owner) return;
    backgroundFollowersRef.current.delete(turnId);
    setBackgroundTasks((prev) => prev.filter((t) => t.turnId !== turnId));
    if ('error' in outcome && outcome.error instanceof TurnDetachedError) return;
    if ('result' in outcome && outcome.result.success) {
      const noteId = outcome.result.data.noteEditResult?.background ? outcome.result.data.noteEditsFor : null;
      if (noteId) {
        void reloadOpenNote(noteId).catch((error: unknown) => {
          console.error('[Athena] Could not show the background task\'s note changes', error);
        });
      }
    }
    // Another chat is open: the reply is saved in its own chat.
    if (turnSessionId !== sessionId) { refreshSessionList(); return; }
    // The task stopped or failed part-way through being spoken: say no more of it (unless a newer reply now owns the voice).
    if (('error' in outcome || !outcome.result.success) && !chatMutation.isPending) cancelStreamedSpeech();
    if ('result' in outcome) { acceptTurnResult(outcome.result, '', true); return; }
    const err = outcome.error;
    if (err instanceof TurnStoppedError) appendMessage('assistant', '⏹️ Stopped that one.');
    else appendMessage('assistant', `⚠️ That background task didn't finish: ${describeApiError(err)}`);
  };

  /** Follows a background task found when a chat opens (e.g. after a page reload). */
  function followBackgroundTask(id: string, task: BackgroundChatTask): void {
    if (backgroundFollowersRef.current.has(task.id)) return;
    const controller = new AbortController();
    backgroundFollowersRef.current.set(task.id, controller);
    const message = stripActionDirective(task.message);
    setBackgroundTasks((prev) => [...prev.filter((t) => t.turnId !== task.id), {
      turnId: task.id, sessionId: id, anchor: message, startedAt: Date.parse(task.startedAt), activity: task.activity, stopping: false,
    }]);
    void followChatTurn(task.id, {
      onActivity: (activity) => { setBackgroundTasks((prev) => prev.map((t) => (t.turnId === task.id ? { ...t, activity } : t))); },
      onText: () => { /* the reply shows when the task finishes */ },
      onEditsReady: flushOpenNote,
    }, controller.signal).then(
      (result) => { backgroundSettledRef.current(task.id, id, controller, { result }); },
      (error: unknown) => { backgroundSettledRef.current(task.id, id, controller, { error }); },
    );
  }

  function cancelBackgroundTask(turnId: string): void {
    setBackgroundTasks((prev) => prev.map((t) => (t.turnId === turnId ? { ...t, stopping: true } : t)));
    void api.cancelChatTurn(turnId).catch(() => {
      setBackgroundTasks((prev) => prev.map((t) => (t.turnId === turnId ? { ...t, stopping: false } : t)));
      appendMessage('assistant', 'Couldn\'t stop that task on the server, so it may still finish.');
    });
  }

  const chatMutation = useMutation({
    onMutate: ({ text, resumeTurnId }) => {
      pendingTurnTextRef.current = stripActionDirective(text);
      if (resumeTurnId === undefined) requestCompletionNotifications();
      // Fresh controller per turn — Stop only ever aborts the request that's actually in flight.
      chatAbortControllerRef.current = new AbortController();
      setReplyArrival(null);
      clearEmotion();
    },
    mutationFn: async ({ text, composerDraft, pageContext: ctx, resumeTurnId, resumeStartedAt, screenReview }: { text: string; composerDraft?: string; pageContext?: AthenaPageContext; resumeTurnId?: string; resumeStartedAt?: string; screenReview?: ChatRequest['screenReview'] }): Promise<ApiResponse<ChatResponse> | 'background'> => {
      const uiContext = captureUiContext();
      const background = isContextDismissed ? null : backgroundWork;
      // Runs on the server in the background; this view follows it live and
      // can let go (switching chats) without losing the answer.
      const run = ++turnRunRef.current;
      const turnController = chatAbortControllerRef.current ?? new AbortController();
      const signal = turnController.signal;
      const startedAt = resumeStartedAt !== undefined ? Date.parse(resumeStartedAt) : Date.now();
      let notificationTurnId = resumeTurnId;
      // Remember the destination before token renewal/network I/O, not only
      // after the server response (which a refresh may never receive).
      const requestSessionId = sessionId ?? pendingSessionIdRef.current ?? crypto.randomUUID();
      if (resumeTurnId === undefined && sessionId === null) persistSessionId(requestSessionId, true);
      setLiveTurn({ activity: 'Sending', startedAt });
      liveTurnIdRef.current = resumeTurnId ?? null;
      const streamedSpeech = resumeTurnId === undefined && speaksReplies() ? startStreamedSpeech() : null;
      // Connect the read-aloud voice while Athena thinks; errors surface when she speaks.
      if (streamedSpeech) void speechTarget()?.catch(() => undefined);
      // Set once the server moves this turn to the background: the chat is free again and
      // this follower carries on behind a task card (see backgroundSettledRef).
      let promoted = false;
      let turnSessionId = requestSessionId;
      let latestActivity = 'Sending';
      let moveToBackground: () => void = () => { /* set below */ };
      const movedToBackground = new Promise<'background'>((resolve) => { moveToBackground = () => { resolve('background'); }; });
      const handlers: LiveTurnHandlers = {
        onStarted: (turnId, newSessionId) => {
          notificationTurnId = turnId;
          turnSessionId = newSessionId;
          if (turnRunRef.current !== run) return;
          liveTurnIdRef.current = turnId;
          if (sessionId === null) persistSessionId(newSessionId, true);
          if (standalone && searchParams.has('skill')) {
            const next = new URLSearchParams(searchParams);
            next.delete('skill');
            setSearchParams(next, { replace: true });
          }
          if (composerDraft !== undefined) setInput((current) => current === composerDraft ? '' : current);
        },
        onActivity: (activity) => {
          latestActivity = activity;
          if (promoted) setBackgroundTasks((prev) => prev.map((t) => (t.turnId === notificationTurnId ? { ...t, activity } : t)));
          else if (turnRunRef.current === run) setLiveTurn((t) => (t === null ? t : { ...t, activity }));
        },
        onEditsReady: flushOpenNote,
        onBackground: () => {
          const turnId = notificationTurnId;
          if (promoted || turnId === undefined) return;
          promoted = true;
          if (chatAbortControllerRef.current === turnController) chatAbortControllerRef.current = null;
          if (backgroundFollowersRef.current.has(turnId)) {
            // Already followed (restored after a reload): let that card carry it.
            turnController.abort();
          } else {
            backgroundFollowersRef.current.set(turnId, turnController);
            const lastUser = [...latestMessagesRef.current].reverse().find((m) => m.role === 'user');
            setBackgroundTasks((prev) => [...prev, {
              turnId, sessionId: turnSessionId, anchor: lastUser?.content ?? stripActionDirective(text),
              startedAt, activity: latestActivity, stopping: false,
            }]);
          }
          if (turnRunRef.current === run) liveTurnIdRef.current = null;
          // A spoken reply carries on while the turn runs behind its task card. Stopping it here left a long
          // silence, then said the opening again when the reply finished.
          moveToBackground();
        },
        // Deltas are provisional: tool rounds and evidence repairs can reset them.
        // Only the successful turn result is an accepted answer to reveal; speech
        // starts early and corrects itself if the final reply differs.
        // A newer turn or another chat replaces the speech, so this turn then says nothing more.
        onText: (text) => { if (turnRunRef.current === run && streamedSpeechRef.current === streamedSpeech) streamedSpeech?.update(text); },
      };
      const work = (async (): Promise<ApiResponse<ChatResponse>> => {
      let finishDesign: ((changed: boolean) => Promise<void>) | undefined;
      let designChanged = true;
      try {
        if (resumeTurnId === undefined && isNoteLinkedPanel && currentNoteId && getActiveNoteId() === currentNoteId) {
          await runNoteAction(currentNoteId, false, () => {});
        }
        if (currentNoteId?.startsWith('map:')) finishDesign = await prepareDiagramChat(currentNoteId);
        if (!finishDesign) {
          if (ctx?.workContentId) finishDesign = await prepareWorkChat(ctx.workContentId);
          else if (ctx?.podcastEpisodeId) finishDesign = await preparePodcastChat(ctx.podcastEpisodeId);
          else if (ctx?.type === 'task' && ctx.id) finishDesign = await prepareTaskChat(ctx.id);
          else if (ctx?.buildSpecId) finishDesign = await prepareBuildChat(ctx.buildSpecId);
          else if (ctx?.type === 'use-case' && (ctx.useCaseId ?? ctx.id)) finishDesign = await prepareUseCaseChat((ctx.useCaseId ?? ctx.id)!);
          else if (ctx?.conversationId && isNoteLinkedPanel) finishDesign = await prepareDesignChat(ctx.conversationId);
        }
        // In Athena Desktop, Athena may read and propose changes to the folders he chose on this PC.
      const desktop = getDesktop();
      let localFolders: Array<{ name: string; path: string }> = [];
      if (desktop !== null && resumeTurnId === undefined) {
        try {
          localFolders = (await desktop.listFolders()).map((f) => ({ name: f.name, path: f.path }));
        } catch (err) {
          throw new Error(`Could not read the folders on this PC: ${desktopErrorMessage(err)}`);
        }
      }
      const result = resumeTurnId !== undefined
          ? await followChatTurn(resumeTurnId, handlers, signal)
          : await sendChatTurn(
          {
            message: text,
            persona,
            skillId: selectedSkillId,
            projectId: conversationProjectId(isNoteLinkedPanel, noteProjectId, activeProjectId),
            sessionId: requestSessionId,
            uiContext,
            ...(background && { backgroundWork: background }),
            ...(ctx && { pageContext: ctx }),
            ...(isNoteLinkedPanel && currentNoteId !== undefined && { noteId: currentNoteId }),
            ...(linkedItemKey !== undefined && { itemKey: linkedItemKey }),
            ...(screenReview !== undefined && { screenReview }),
            outputsPanel: standalone && !isMobile,
            ...(streamedSpeech !== null && { spokenReply: true }),
            ...(localFolders.length > 0 && { localFolders }),
          },
          handlers,
          signal,
        );
        if (result.success) designChanged = result.data.designChanged !== undefined || result.data.podcastChanged !== undefined
          || result.data.workChanged !== undefined || result.data.buildChanged !== undefined || result.data.useCaseChanged !== undefined;
        if (result.success && result.data.publishingChanged) {
          void queryClient.invalidateQueries({ queryKey: ['publishing'] });
          void queryClient.invalidateQueries({ queryKey: ['podcast-campaign'] });
        }
        if (result.success) {
          const remaining = ATHENA_MIN_THINK_MS - (Date.now() - startedAt);
          if (remaining > 0) await new Promise<void>(resolve => { window.setTimeout(resolve, remaining); });
          if (signal.aborted) throw new axios.CanceledError('Stopped');
        }
        if (!promoted && turnRunRef.current !== run) throw new TurnDetachedError();
        // A background task saved its edits on the server (noteEditResult is already set).
        if (result.success && !result.data.noteEditResult && result.data.noteEdits?.length && result.data.noteEditsFor
          && result.data.noteEdits.every(edit => edit.delivery !== 'preview')) {
          result.data.noteEditResult = await deliverNoteEdits(result.data.assistantMessageId, result.data.noteEditsFor, result.data.noteEdits);
          const receiptFor = result.data.assistantMessageId;
          if (receiptFor !== undefined && receiptFor !== '') {
            void api.recordNoteEditReceipt(receiptFor, result.data.noteEditResult)
              .catch((error: unknown) => { console.error('[Athena note edit receipt]', error); });
          }
        }
        if (result.success && result.data.reply.trim() && notificationTurnId !== undefined) {
          notifyPromptCompleted(notificationTurnId, startedAt, result.data.sessionId,
            isNoteLinkedPanel ? currentNoteId : undefined);
        }
        // He switched chats while it finished: it's saved in its own chat — never show it in this one.
        if (!promoted && turnRunRef.current !== run) throw new TurnDetachedError();
        return result;
      } finally {
        try {
          await finishDesign?.(designChanged);
        } catch (error) {
          console.error('[Athena] Could not reconcile the open editor after the turn', error);
          void alertDialog(`Could not refresh the open editor: ${describeApiError(error)}. This does not undo saved changes or establish that Athena's action failed. Check the saved results and resolve any editor conflict before repeating an edit.`,
            { title: 'Editor refresh failed', tone: 'danger' });
        }
        if (!promoted && turnRunRef.current === run) {
          liveTurnIdRef.current = null;
        }
      }
      })();
      work.then(
        (result) => { if (promoted && notificationTurnId !== undefined) backgroundSettledRef.current(notificationTurnId, turnSessionId, turnController, { result }); },
        (error: unknown) => { if (promoted && notificationTurnId !== undefined) backgroundSettledRef.current(notificationTurnId, turnSessionId, turnController, { error }); },
      );
      return Promise.race([work, movedToBackground]);
    },
    onSuccess: (result, { text }) => {
      pendingTurnTextRef.current = null;
      setLiveTurn(null);
      if (reflectionPhaseRef.current === 'finishing') {
        setReflectionStage(result !== 'background' && result.success ? 'complete'
          : result === 'background' ? 'finishing' : 'conversation');
      }
      if (result === 'background') {
        // Still running as a task card; the chat is free for the next message.
        setReplyArrival(null);
        setPromptArrivalAt(null);
        return;
      }
      if (!result.success || !result.data.reply.trim()) cancelStreamedSpeech();
      if (!result.success) setReplyArrival(null);
      acceptTurnResult(result, text, false);
    },
    onError: (err: unknown, { pageContext: sentContext }) => {
      pendingTurnTextRef.current = null;
      cancelStreamedSpeech();
      if (reflectionPhaseRef.current === 'finishing') setReflectionStage('conversation');
      // This view let go of the turn (switched chats) — it finishes in its own chat.
      if (err instanceof TurnDetachedError) return;
      // A stopped or failed turn is never saved, so its page context never reached Athena: send it again next time.
      if (sentContext !== undefined) lastInjectedContextKeyRef.current = null;
      setLiveTurn(null);
      setReplyArrival(null);
      // User pressed Stop — the request was deliberately aborted client-side. Not a real
      // failure, but confirm it visibly so it's clear Stop actually did something. The reply
      // (if the backend finishes generating it anyway) is simply discarded from here on.
      if (axios.isCancel(err) || (err instanceof Error && err.name === 'CanceledError')) {
        appendMessage('assistant', '⏹️ Stopped.');
        return;
      }
      const isTimeout =
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        (err as { code?: string }).code === 'ECONNABORTED';
      console.error('[Athena] Could not send message:', describeApiError(err));
      appendMessage(
        'assistant',
        isTimeout
          ? "⚠️ That took too long and timed out. The backend may still be working on it — try again in a moment, or ask a more specific question."
          : `⚠️ Could not send that message: ${describeApiError(err)}`,
      );
    },
  });

  /** Stops the entire background turn, including context preparation. */
  function handleStopGenerating(): void {
    const turnId = liveTurnIdRef.current;
    if (turnId === null) {
      // Not accepted by the server yet — just stop waiting.
      chatAbortControllerRef.current?.abort();
      appendMessage('assistant', '⏹️ Stopped.');
      return;
    }
    void api.cancelChatTurn(turnId).catch(() => {
      chatAbortControllerRef.current?.abort();
      appendMessage('assistant', 'Could not stop Athena on the server. Reopen this chat to check its status.');
    });
  }

  /** Stop (button or Esc): ends the reply in progress and silences her; voice replies stay on for the next one. */
  const athenaStoppable = chatMutation.isPending || athenaSpeaking;
  function handleStopAthena(): void {
    if (chatMutation.isPending) handleStopGenerating();
    stopTts();
  }
  const stopAthenaRef = useRef(handleStopAthena);
  stopAthenaRef.current = handleStopAthena;
  useEffect(() => {
    if (!athenaStoppable) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      stopAthenaRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); };
  }, [athenaStoppable]);

  /** The chat id to store screenshots under — chosen now for a chat that hasn't started yet. */
  function chatIdForUploads(): string {
    if (sessionId !== null) return sessionId;
    pendingSessionIdRef.current ??= crypto.randomUUID();
    return pendingSessionIdRef.current;
  }

  /**
   * The chat a message is being sent from, captured before any wait (upload,
   * screenshot read, project change). If he switches chats during the wait,
   * the message still goes to — and is answered in — the chat it was written in.
   */
  function captureUiContext(): NonNullable<ChatRequest['uiContext']> {
    return {
      dismissed: isContextDismissed,
      activeItem: pageContext ? {
        id: pageContext.id ?? null, type: pageContext.type, title: pageContext.title,
        conversationId: pageContext.conversationId ?? null,
        designId: pageContext.designId ?? null, designTab: pageContext.designTab ?? null,
        revision: pageContext.revision ?? null, selectedId: pageContext.selectedId ?? null,
        selectedIds: pageContext.selectedIds ?? null, saveState: pageContext.saveState ?? null,
      } : null,
    };
  }

  function captureSendTarget(): { view: number; request: Pick<ChatRequest, 'persona' | 'projectId' | 'sessionId' | 'uiContext' | 'backgroundWork' | 'skillId'> } {
    return {
      view: turnRunRef.current,
      request: { persona, skillId: selectedSkillId, projectId: conversationProjectId(isNoteLinkedPanel, noteProjectId, activeProjectId), sessionId: chatIdForUploads(), uiContext: captureUiContext(),
        ...(!isContextDismissed && backgroundWork ? { backgroundWork } : {}) },
    };
  }

  /** True (and the turn is started in its own chat, in the background) when he has switched chats since `target` was captured. */
  function sentFromAnotherChat(target: ReturnType<typeof captureSendTarget>, message: string, ctx?: AthenaPageContext): boolean {
    if (turnRunRef.current === target.view) return false;
    void api.startChatTurn({ ...target.request, message, ...(ctx && { pageContext: ctx }) })
      .then(() => { refreshSessionList(); })
      .catch(() => { /* the chat shows nothing new; he can resend there */ });
    return true;
  }

  /** Removes the pending attachment; a screenshot already stored for it is deleted. */
  function discardPendingFile(): void {
    const early = imageReadRef.current;
    imageReadRef.current = null;
    if (early !== null && early.file === pendingFile) {
      void early.result.then((r) => { if (r.success) void api.deleteChatScreen(r.data.screen.id); }).catch(() => { /* nothing stored */ });
    }
    setPendingFile(null);
  }

  /** Other models' answers for this chat's replies (tabs under each reply). */
  function loadAlternates(id: string): void {
    setAlternatesByMessage({});
    void api.listAlternates(id).then((r) => {
      if (!r.success) return;
      const byMessage: Record<string, ChatAlternate[]> = {};
      for (const a of r.data) (byMessage[a.messageId] ??= []).push(a);
      setAlternatesByMessage(byMessage);
    }).catch(() => { /* none */ });
  }

  /** "Compare with…": the other AI's answer goes in as the document in view. */
  function handleCompare(source: string, answer: string): void {
    setCompareOpen(false);
    appendMessage('user', `⚖️ Compare with ${source}`);
    chatMutation.mutate({
      text: [
        `Compare your previous answer with ${source}'s answer (the document in view). Be specific and fair:`,
        '1. What both caught.',
        `2. What only ${source} caught that you missed, and whether it matters.`,
        '3. What only you caught.',
        '4. Where you disagree, who is right, and why.',
        '5. A merged best version that keeps the best of both. If it is a deliverable (a prompt, spec, user stories, ' +
          'script …), save it with save_output — as a new version of the existing output if there is one.',
      ].join('\n'),
      pageContext: { type: 'comparison', title: `${source}'s answer`, detail: answer },
    });
  }

  /** "Review this journey" in the Screens panel. */
  function handleReviewJourney(question: string): void {
    const text = question.trim() !== '' ? question.trim() : 'Review this journey: what should change between the steps, and what doesn’t?';
    appendMessage('user', `🧭 ${text}`);
    chatMutation.mutate({ text, screenReview: { mode: 'journey' } });
  }

  /** "Ask about the marked areas" on a screen. */
  function handleAskAboutMarked(screen: ChatScreen): void {
    const text = `Look at the areas I marked on "${screen.name}"${screen.annotationNote !== null ? `: ${screen.annotationNote}` : ''}`;
    appendMessage('user', `🔍 ${text}`);
    chatMutation.mutate({ text, screenReview: { mode: 'focus', screenIds: [screen.id] } });
  }

  /** Opens the side panel on an output (a reply's chip, or after Athena saves one). */
  function openOutput(id: string): void {
    setOutputFocus((f) => ({ id, seq: (f?.seq ?? 0) + 1 }));
    setPanelTab((t) => ({ id: 'outputs', seq: (t?.seq ?? 0) + 1 }));
  }

  /** Stops following the current turn without stopping it (it lands in its own chat). */
  function detachLiveTurn(): void {
    turnRunRef.current += 1;
    chatAbortControllerRef.current?.abort();
    setLiveTurn(null);
    setReplyArrival(null);
    setPromptArrivalAt(null);
    liveTurnIdRef.current = null;
    setInterruptedTurn(null);
  }

  /** After opening a chat: reattach to a turn still running there, or offer to resend one cut off by a restart. */
  function resumeSessionTurn(id: string): void {
    loadAlternates(id);
    void api.listSessionTasks(id).then((r) => {
      if (r.success) for (const task of r.data) followBackgroundTask(id, task);
    }).catch(() => { /* no tasks to show */ });
    setExcludedIds(new Set());
    void api.listExclusions(id).then((r) => { if (r.success) setExcludedIds(new Set(r.data.map((x) => x.id))); }).catch(() => { /* none */ });
    void api.getSessionTurn(id).then((r) => {
      if (!r.success || r.data === null) return;
      if (r.data.status === 'running') {
        appendMessage('user', stripActionDirective(r.data.message));
        chatMutation.mutate({ text: r.data.message, resumeTurnId: r.data.turnId, resumeStartedAt: r.data.startedAt });
      } else {
        setInterruptedTurn({ sessionId: id, message: r.data.message });
      }
    }).catch(() => { /* nothing to resume */ });
  }

  function handleResendInterrupted(): void {
    if (interruptedTurn === null) return;
    const { sessionId: id, message } = interruptedTurn;
    setInterruptedTurn(null);
    void api.dismissSessionTurn(id).catch(() => { /* cosmetic */ });
    appendMessage('user', stripActionDirective(message));
    chatMutation.mutate({ text: message });
  }

  function handleDismissInterrupted(): void {
    if (interruptedTurn === null) return;
    void api.dismissSessionTurn(interruptedTurn.sessionId).catch(() => { /* cosmetic */ });
    setInterruptedTurn(null);
  }

  useEffect(() => {
    void api.listModelChoices(persona).then((r) => { if (r.success) setModelChoices(r.data); }).catch(() => { /* menu stays empty */ });
  }, [persona]);

  useEffect(() => {
    onBusyChange?.(chatMutation.isPending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatMutation.isPending]);
  const busyChangeRef = useRef(onBusyChange);
  busyChangeRef.current = onBusyChange;
  useEffect(() => () => { busyChangeRef.current?.(false); }, []);

  useEffect(() => {
    if (!isNoteLinkedPanel || !currentNoteId) return;
    let active = true;
    const reload = (event: Event): void => {
      if (!(event instanceof CustomEvent) || (event.detail as { noteId?: string } | null)?.noteId !== currentNoteId || chatMutation.isPending || isRestoringHistory) return;
      void api.getSessionIdForNote(currentNoteId).then(async result => {
        if (!result.success) throw new Error(result.error.message);
        if (!result.data.sessionId || !active) return;
        const history = await api.getSessionHistory(result.data.sessionId);
        if (!active) return;
        if (!history.success) throw new Error(history.error.message);
        setSessionId(result.data.sessionId);
        setMessages(stripHistoryContextPrefixes(history.data.messages));
      }).catch((error: unknown) => { if (active) reportHistoryError(error); });
    };
    window.addEventListener('athena-conversation-updated', reload);
    return () => { active = false; window.removeEventListener('athena-conversation-updated', reload); };
  }, [currentNoteId, isNoteLinkedPanel, chatMutation.isPending, isRestoringHistory]);

  // A specialist reported back into this conversation.
  useEffect(() => {
    if (!sessionId) return;
    let active = true;
    const reload = (event: Event): void => {
      if (!(event instanceof CustomEvent) || (event.detail as { sessionId?: string } | null)?.sessionId !== sessionId || chatMutation.isPending || isRestoringHistory) return;
      void api.getSessionHistory(sessionId).then(history => {
        if (!active) return;
        if (!history.success) throw new Error(history.error.message);
        setMessages(stripHistoryContextPrefixes(history.data.messages));
      }).catch((error: unknown) => { if (active) reportHistoryError(error); });
    };
    window.addEventListener('athena-conversation-updated', reload);
    return () => { active = false; window.removeEventListener('athena-conversation-updated', reload); };
  }, [sessionId, chatMutation.isPending, isRestoringHistory]);

  const confirmMutation = useMutation({
    mutationFn: (id: string) => api.confirmAction(id),
    onSuccess: (result, id) => {
      if (result.success) {
        setPendingActions((prev) => prev.filter((a) => a.id !== id));
        appendMessage('assistant', '✅ Action confirmed and executed.');
      }
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => api.cancelAction(id),
    onSuccess: (_, id) => {
      setPendingActions((prev) => prev.filter((a) => a.id !== id));
    },
  });

  function appendMessage(
    role: 'user' | 'assistant',
    content: string,
    meta: {
      persona?: AthenaPersona | undefined;
      sources?: string[] | undefined;
      memoriesCreated?: SavedMemory[] | undefined;
      noteEdits?: NoteEdit[] | undefined;
      noteEditsFor?: string | null | undefined;
      noteEditResult?: ChatMessage['noteEditResult'];
      mapChanges?: MapChange[] | undefined;
      mapChangesFor?: string | null | undefined;
      localFileWrites?: LocalFileWrite[] | undefined;
      outputsChanged?: OutputChange[] | undefined;
      id?: string | undefined;
      contextUsed?: ContextUsedApi | undefined;
      nextSteps?: string[] | undefined;
    } = {},
  ): void {
    if (role === 'user') clearEmotion();
    else if (/^(Error:|⚠️)/.test(content)) emote('sorry');
    else if (content.startsWith('✅')) emote('excited');
    setMessages((prev) => [
      ...prev,
      {
        role,
        content,
        timestamp: new Date().toISOString(),
        ...(meta.persona !== undefined && { persona: meta.persona }),
        ...(meta.sources !== undefined && meta.sources.length > 0 && { sources: meta.sources }),
        ...(meta.memoriesCreated !== undefined && meta.memoriesCreated.length > 0 && { memoriesCreated: meta.memoriesCreated }),
        ...(meta.noteEdits !== undefined && meta.noteEdits.length > 0 && typeof meta.noteEditsFor === 'string' && { noteEdits: meta.noteEdits, noteEditsFor: meta.noteEditsFor }),
        ...(meta.noteEditResult !== undefined && { noteEditResult: meta.noteEditResult }),
        ...(meta.mapChanges !== undefined && meta.mapChanges.length > 0 && typeof meta.mapChangesFor === 'string' && { mapChanges: meta.mapChanges, mapChangesFor: meta.mapChangesFor }),
        ...(meta.localFileWrites !== undefined && meta.localFileWrites.length > 0 && { localFileWrites: meta.localFileWrites }),
        ...(meta.outputsChanged !== undefined && meta.outputsChanged.length > 0 && { outputsChanged: meta.outputsChanged }),
        ...(meta.id !== undefined && meta.id !== '' && { id: meta.id }),
        ...(meta.contextUsed !== undefined && { contextUsed: meta.contextUsed }),
        ...(meta.nextSteps !== undefined && meta.nextSteps.length > 0 && { nextSteps: meta.nextSteps }),
      },
    ]);
    if (role === 'user') {
      setPromptArrivalAt(Date.now());
      // Bring his prompt to the top of the view and keep it there while the reply
      // arrives beneath it (the space below the thread makes room for that).
      setHoldPromptTop(true);
      window.setTimeout(() => {
        const prompts = messagesRef.current?.querySelectorAll<HTMLElement>('.ai-bubble--user');
        const last = prompts !== undefined && prompts.length > 0 ? prompts[prompts.length - 1] : undefined;
        if (last !== undefined) scrollMessagesTo(last);
      }, 80);
    }
  }

  /** Scrolls the thread so `el` sits just below its top edge. */
  function scrollMessagesTo(el: HTMLElement): void {
    const box = messagesRef.current;
    if (box === null) return;
    const transform = getComputedStyle(el).transform;
    const entranceOffset = transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m42;
    const top = el.getBoundingClientRect().top - entranceOffset - box.getBoundingClientRect().top + box.scrollTop - 8;
    window.cancelAnimationFrame(promptScrollFrameRef.current);
    const target = Math.max(0, top);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      box.scrollTop = target;
      return;
    }
    const from = box.scrollTop, started = performance.now();
    const scroll = (now: number): void => {
      const progress = Math.min(1, (now - started) / 400);
      box.scrollTop = from + (target - from) * athenaExpressiveEase(progress);
      promptScrollFrameRef.current = progress < 1 ? window.requestAnimationFrame(scroll) : 0;
    };
    promptScrollFrameRef.current = window.requestAnimationFrame(scroll);
  }

  /** Jumps to the previous or next of his own messages in the thread. */
  function jumpToPrompt(direction: 'prev' | 'next'): void {
    const box = messagesRef.current;
    if (box === null) return;
    const prompts = [...box.querySelectorAll<HTMLElement>('.ai-bubble--user')];
    const boxTop = box.getBoundingClientRect().top;
    const offsets = prompts.map((el) => el.getBoundingClientRect().top - boxTop);
    const target = direction === 'prev'
      ? prompts.filter((_el, i) => offsets[i]! < -4).pop()
      : prompts.find((_el, i) => offsets[i]! > 12);
    if (target !== undefined) scrollMessagesTo(target);
  }

  // Alt+↑ / Alt+↓ jump between his prompts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      jumpToPrompt(e.key === 'ArrowUp' ? 'prev' : 'next');
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, []);

  const promptCount = messages.filter((m) => m.role === 'user').length;
  const lastAssistantIndex = messages.reduce((last, m, idx) => (m.role === 'assistant' ? idx : last), -1);
  const lastUserIndex = messages.reduce((last, m, idx) => (m.role === 'user' ? idx : last), -1);
  // Each background task's card sits under the message that asked for it.
  const tasksByMessage = new Map<number, BackgroundTask[]>();
  const unanchoredTasks: BackgroundTask[] = [];
  for (const task of backgroundTasks) {
    if (task.sessionId !== sessionId) continue;
    let at = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]!.role === 'user' && messages[i]!.content === task.anchor) { at = i; break; }
    }
    if (at < 0) unanchoredTasks.push(task);
    else tasksByMessage.set(at, [...(tasksByMessage.get(at) ?? []), task]);
  }
  const renderTaskCard = (task: BackgroundTask): React.ReactElement => (
    <BackgroundTaskCard key={task.turnId} activity={task.activity} startedAt={task.startedAt} stopping={task.stopping}
      onCancel={() => { cancelBackgroundTask(task.turnId); }} />
  );
  const activeSpecialists = specialistJobs.filter(job => sessionId !== null && job.conversationId === sessionId
    && isActiveAgentJob(job) && (!job.isStep || job.status === 'running'));
  const specialistByMessage = new Map<string, typeof activeSpecialists>();
  const unanchoredSpecialists = activeSpecialists.filter(job => {
    if (!job.specialistName.startsWith('Iris') || !job.originMessageId
      || !messages.some(message => message.role === 'assistant' && message.id === job.originMessageId)) return true;
    specialistByMessage.set(job.originMessageId, [...(specialistByMessage.get(job.originMessageId) ?? []), job]);
    return false;
  });
  const renderSpecialist = (job: (typeof activeSpecialists)[number], subordinate = false): React.ReactElement => (
    <BackgroundTaskCard key={job.id} activity={job.progress.at(-1) ?? 'Waiting for a worker'}
      startedAt={Date.parse(job.startedAt ?? job.createdAt)} stopping={false} specialistName={job.specialistName}
      subordinate={subordinate} />
  );

  // Size the room below the thread to just what keeps his last prompt at the top of
  // the view — it shrinks to nothing as the reply fills the screen.
  useLayoutEffect(() => {
    const box = messagesRef.current;
    const room = promptRoomRef.current;
    if (!holdPromptTop || box === null || room === null) return;
    const sizeRoom = (): void => {
      const prompts = box.querySelectorAll<HTMLElement>('.ai-bubble--user');
      const last = prompts.length > 0 ? prompts[prompts.length - 1] : undefined;
      const bottom = bottomRef.current;
      if (last === undefined || bottom === null || box.clientHeight === 0) return;
      const style = getComputedStyle(box);
      const gap = Number.parseFloat(style.rowGap) || 0;
      const paddingBottom = Number.parseFloat(style.paddingBottom) || 0;
      const borderTop = Number.parseFloat(style.borderTopWidth) || 0;
      const boxTop = box.getBoundingClientRect().top + borderTop;
      const roomVisible = getComputedStyle(room).display !== 'none';
      const contentBottom = bottom.getBoundingClientRect().bottom - boxTop + box.scrollTop
        - room.offsetHeight - (roomVisible ? gap : 0) + paddingBottom;
      // Do not create a scroll range just to pin a prompt in an otherwise short conversation.
      if (contentBottom <= box.clientHeight) {
        room.style.display = 'none';
        room.style.height = '0px';
        return;
      }
      room.style.display = '';
      const promptTop = last.getBoundingClientRect().top - boxTop + box.scrollTop;
      const roomTop = room.getBoundingClientRect().top - boxTop + box.scrollTop;
      room.style.height = `${Math.max(0, box.clientHeight - (roomTop - promptTop) - paddingBottom - gap - 8)}px`;
    };
    sizeRoom();
    const observer = new ResizeObserver(sizeRoom);
    observer.observe(box);
    return () => { observer.disconnect(); };
  });

  // Opening a chat (its history just loaded): jump straight to the last message.
  const wasRestoringRef = useRef(isRestoringHistory);
  useEffect(() => {
    if (wasRestoringRef.current && !isRestoringHistory) {
      setHoldPromptTop(false);
      const toEnd = (): void => {
        const box = messagesRef.current;
        if (box !== null) box.scrollTop = box.scrollHeight;
      };
      // Once rendered, and again shortly after in case late content (images, cards) changes the height.
      window.setTimeout(toEnd, 0);
      window.setTimeout(toEnd, 400);
    }
    wasRestoringRef.current = isRestoringHistory;
  }, [isRestoringHistory]);

  function handleSend(e: React.FormEvent): void {
    e.preventDefault();
    void submitMessage();
  }

  async function handleCopyMessage(content: string, index: number): Promise<void> {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedIndex(index);
      setTimeout(() => setCopiedIndex((current) => (current === index ? null : current)), 1800);
    } catch {
      // Clipboard access denied/unavailable — silently ignore, nothing else we can do.
    }
  }

  /** Shift+Enter submits from the textarea — Enter and Ctrl+Enter just insert a newline (native textarea behaviour). */
  function handleInputKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): void {
    if (e.key === 'ArrowUp' && input === '') {
      const lastUser = [...messages].reverse().find((m) => m.role === 'user');
      if (lastUser !== undefined) {
        e.preventDefault();
        setInput(lastUser.content);
      }
      return;
    }
    // Enter sends; Shift+Enter adds a new line. (Skip while an IME is
    // composing, e.g. accented/CJK input, where Enter confirms a character.)
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitMessage();
    }
  }

  async function submitMessage(inputOverride?: string): Promise<void> {
    if (reflectionDate !== null && reflectionPhaseRef.current === 'dump') return;
    if (chatMutation.isPending || isRestoringHistory || historyError !== null || uploadProgress !== null || skillBusy) return;
    const composerDraft = inputOverride ?? input;
    const skillCommand = /^\/skill(?:\s+(.+?))?\s*$/i.exec(composerDraft.trim());
    if (skillCommand) {
      const name = skillCommand[1]?.trim().toLowerCase();
      if (!name) { setSkillPickerOpen(true); setInput(''); return; }
      if (name === 'auto' || name === 'none') {
        if (await handleSkillChange(null)) setInput('');
        return;
      }
      const matches = (skillQuery.data?.skills ?? []).filter(skill => skill.status === 'active'
        && (skill.id.toLowerCase() === name || skill.config.name.toLowerCase() === name));
      if (matches.length !== 1) {
        setSkillError(skillQuery.isError ? describeApiError(skillQuery.error) : skillQuery.isLoading
          ? 'Skills are still loading.' : matches.length > 1 ? 'More than one skill has that name. Use its ID or /skill to choose one.' : 'Skill not found. Use /skill to choose one.');
        return;
      }
      if (await handleSkillChange(matches[0]!.id)) setInput('');
      return;
    }
    const intent = buildComposerIntent({
      input: composerDraft,
      projects: uploadProjectOptions,
      activeProjectId,
      actionOverride,
    });
    const text = intent.rawText || (pendingFile !== null && isChatImage(pendingFile)
      ? 'What is shown in this image?'
      : '');
    if (text === '') return;

    if (pendingThinkSave !== null) {
      appendMessage('user', text);
      setInput('');
      const contentType = parseAthenaThinkContentTypeChoice(text);
      if (contentType === null) {
        appendMessage('assistant', 'Please reply with either **blog** or **newsletter** so I can save the pending Athena response to Think.');
        emote('unsure');
        return;
      }
      const save = pendingThinkSave;
      setPendingThinkSave(null);
      await persistResponseToThink(save, contentType);
      return;
    }

    if (pendingFile !== null) {
      await uploadAttachedFile(pendingFile, text);
      return;
    }

    // An `@project` mention grounds the whole conversation, so persist it via the
    // same path the project chip uses before the turn goes out.
    const outgoing = composeMessageText(text, intent.effectiveAction);
    if (intent.explicitProjectId !== undefined && intent.explicitProjectId !== activeProjectId) {
      const target = captureSendTarget();
      await handleProjectChange(intent.explicitProjectId);
      if (sentFromAnotherChat({ ...target, request: { ...target.request, projectId: intent.explicitProjectId } }, outgoing)) return;
    }

    appendMessage('user', outgoing);
    setActionOverride(null);
    // Tell Athena what the user is currently viewing on the first message of a
    // session, or whenever they've navigated to a different note/canvas/item
    // since we last told her about one — otherwise she keeps answering with
    // stale or no context. Sent as a separate `pageContext` field (not glued
    // into the message text) so the backend can search using only what the
    // user actually typed, rather than running full-text search using an
    // entire note's body as the query — which used to drag in unrelated
    // same-project documents as "background context".
    const isFirstMessage = messages.length === 0 && sessionId === null;
    const contextKey = pageContext !== undefined
      ? `${pageContext.type}:${pageContext.id ?? ''}:${pageContext.title}:${pageContext.detail ?? ''}:${pageContext.images ?? ''}`
      : null;
    const contextChanged = contextKey !== null && lastInjectedContextKeyRef.current !== contextKey;
    // In Think the chat is about the open note, so send it with every message
    // — otherwise follow-up questions reached Athena without the note (or its
    // images) at all, since history only keeps a short "[Viewing …]" marker.
    // An evening reflection likewise needs its background, previous
    // reflection and reflection rules on every turn, including the summary.
    const activeImageContext = activeImage !== null && activeImage.chatId === (sessionId ?? pendingSessionIdRef.current) ? activeImage.context : null;
    const sendsContextEveryTurn = isNoteLinkedPanel || pageContext?.type === 'daily reflection' || pageContext?.watchlistDraft !== undefined;
    if (activeImageContext !== null) {
      chatMutation.mutate({ text: outgoing, composerDraft, pageContext: activeImageContext });
    } else if ((isFirstMessage || contextChanged || sendsContextEveryTurn) && pageContext && !isContextDismissed) {
      lastInjectedContextKeyRef.current = contextKey;
      chatMutation.mutate({ text: outgoing, composerDraft, pageContext });
    } else {
      chatMutation.mutate({ text: outgoing, composerDraft });
    }
  }

  function handleAttachClick(): void {
    fileInputRef.current?.click();
  }

  function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>): void {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-selecting the same file later
    if (!file) return;

    if (!isChatImage(file) && !/\.(md|markdown|txt|docx|xlsx|csv|pptx|pdf)$/i.test(file.name)) {
      appendMessage(
        'assistant',
        '⚠️ Please attach an image (PNG, JPEG, WebP, or GIF), Markdown, text, Word, Excel, CSV, PowerPoint, or PDF file.',
      );
      return;
    }

    setPendingFile(file);
    textareaRef.current?.focus();
  }

  function handleInputPaste(e: React.ClipboardEvent<HTMLTextAreaElement>): void {
    const imageItem = Array.from(e.clipboardData.items).find(
      (item) => item.kind === 'file' && item.type.startsWith('image/'),
    );
    if (imageItem === undefined) return;

    const imageBlob = imageItem.getAsFile();
    if (imageBlob === null || !CHAT_IMAGE_TYPES.has(imageBlob.type.toLowerCase())) {
      appendMessage('assistant', '⚠️ Pasted images must be PNG, JPEG, WebP, or GIF.');
      return;
    }

    e.preventDefault();
    const imageFile = new File(
      [imageBlob],
      clipboardImageName(imageBlob.type),
      { type: imageBlob.type, lastModified: Date.now() },
    );
    setPendingFile(imageFile);
    textareaRef.current?.focus();
  }

  async function uploadAttachedFile(file: File, question: string): Promise<void> {
    setUploadProgress({ filename: file.name, percent: 0 });
    const target = captureSendTarget();
    try {
      let fileText: string;
      let storedIn: string;
      let extraNote = '';

      if (isChatImage(file)) {
        const early = imageReadRef.current;
        const useEarly = early?.file === file;
        setUploadProgress({ filename: file.name, percent: 0, startedAt: useEarly ? early.startedAt : Date.now() });
        const res = await (useEarly ? early.result : api.uploadChatScreen(chatIdForUploads(), file, persona, question));
        if (imageReadRef.current?.file === file) imageReadRef.current = null;
        if (!res.success) throw new Error(res.error?.message ?? 'image analysis failed');
        fileText = res.data.reading;
        storedIn = `this chat's Screens panel as "${res.data.screen.name}"`;
        setPanelRefresh((n) => n + 1);
      } else if (/\.(md|markdown)$/i.test(file.name)) {
        fileText = (await file.text()).trim();
        if (fileText === '') throw new Error('the file is empty');
        setUploadProgress({ filename: file.name, percent: 60 });
        const title = file.name.replace(/\.(md|markdown)$/i, '');
        const note = await createNote({
          title,
          contentType: 'note',
          contentJson: JSON.stringify((await import('../notes/markdownToBlocks')).markdownToNoteBlocks(fileText)),
        }, uploadProjectId);
        if (!note) throw new Error('could not save the file to Think');
        storedIn = `Think under ${uploadProjectName}`;
      } else {
        // Spreadsheets are linked to the chat, so Athena can calculate with them.
        const isSheet = /\.(xlsx|csv)$/i.test(file.name);
        const onProgress = (percent: number): void => { setUploadProgress({ filename: file.name, percent }); };
        const sheetChat = isSheet ? chatIdForUploads() : undefined;
        const calc = isSheet ? ' (and loaded into the calculator for this chat)' : '';
        // OneDrive first (Athena/Chat uploads/<Project>); the Documents library only
        // when OneDrive can't take it, saying so rather than hiding it.
        const drive = /\.(pdf|docx|pptx|xlsx|csv)$/i.test(file.name)
          ? await api.uploadChatDocument(file, uploadProjectId, uploadProjectName, onProgress, sheetChat)
          : null;
        if (drive?.success === true) {
          fileText = drive.data.text;
          storedIn = `OneDrive at ${drive.data.path}, filed under ${drive.data.projectName}${calc}`;
          if (drive.data.truncated) extraNote = ' The extract below is truncated because the file is large.';
        } else {
          if (drive !== null && drive.error?.code !== 'ONEDRIVE_UNAVAILABLE') throw new Error(drive.error?.message ?? 'upload failed');
          const res = await api.uploadDocument(file, uploadProjectId, undefined, uploadProjectName, onProgress, sheetChat);
          if (!res.success) throw new Error(res.error?.message ?? 'upload failed');
          fileText = res.data.text;
          storedIn = `the Documents library under ${res.data.projectName}${calc}`;
          if (drive !== null) extraNote = ` It was not saved to OneDrive: ${drive.error?.message ?? 'OneDrive is unavailable.'} Tell the user this.`;
          if (res.data.truncated) extraNote += ' The extract below is truncated because the file is large.';
        }
      }

      setUploadProgress({ filename: file.name, percent: 100 });
      setPendingFile(null);
      // Send the attached file's content as pageContext (not glued into the message
      // text) for the same reason as viewed-note context: gluing a large document
      // into the message meant the auto-RAG search ran full-text search using the
      // whole file as the query, dragging in unrelated matches.
      if (fileText.length > ATTACHED_FILE_CONTEXT_CHAR_LIMIT) {
        extraNote += ' The content below is truncated because the file is very large.';
      }
      const attachedContext: AthenaPageContext = {
        type: isChatImage(file) ? 'image' : 'document',
        title: file.name,
        detail: isChatImage(file)
          ? `Screenshot pasted into this chat, kept in ${storedIn}. Visual analysis:\n\n${fileText}`
          : `Stored in ${storedIn}.${extraNote} Full content:\n\n${fileText.slice(0, ATTACHED_FILE_CONTEXT_CHAR_LIMIT)}`,
      };
      // Switched chats while it uploaded/read: answer it in the chat it was sent from.
      if (sentFromAnotherChat(target, question, attachedContext)) return;
      appendMessage('user', `${question}\n\n${isChatImage(file) ? '🖼️' : '📎'} ${file.name}`);
      if (isChatImage(file) && target.request.sessionId !== undefined && target.request.sessionId !== null) {
        setActiveImage({ chatId: target.request.sessionId, context: attachedContext });
      }
      chatMutation.mutate({
        text: question,
        composerDraft: input,
        pageContext: attachedContext,
      });
    } catch (err) {
      if (imageReadRef.current?.file === file) imageReadRef.current = null;
      const message = describeApiError(err);
      appendMessage('assistant', `⚠️ Couldn't upload "${file.name}" — ${message}.`);
    } finally {
      setUploadProgress(null);
    }
  }


  function handleNewChat(): void {
    stopTts();
    setHistoryError(null);
    setIsMobileSidebarOpen(false);
    setMobileView('chat');
    setMobileTaskContext(undefined);
    detachLiveTurn();
    pendingSessionIdRef.current = null;
    setCompareOpen(false);
    setAlternatesByMessage({});
    setMessages([]);
    setSessionId(null);
    setPendingActions([]);
    setPendingThinkSave(null);
    setPersona(initialPersona ?? 'general');
    setSelectedSkillId(null);
    setSkillPickerOpen(false);
    setSkillError(null);
    setActiveProjectId('');
    setActionOverride(null);
    setProjectError(null);
    discardPendingFile();
    setActiveImage(null);
    if (SESSION_STORAGE_KEY !== '') {
      try {
        window.localStorage.removeItem(SESSION_STORAGE_KEY);
      } catch {
        // Non-fatal — worst case the old session ID lingers until overwritten by a new one.
      }
    }
    // Starting a new chat for a note that already has one abandons the old
    // note→session link (the next message re-links to a fresh session) — so
    // show a freshly-regenerated summary card again instead of an empty state.
    if (isNoteLinkedPanel && currentNoteId !== undefined) {
      void loadNoteSummary(pageContext?.title ?? 'Untitled', pageContext?.detail ?? '');
    }
  }

  async function handleProjectChange(nextProjectId: string): Promise<void> {
    const previousProjectId = activeProjectId;
    setActiveProjectId(nextProjectId);
    setProjectError(null);
    if (sessionId === null) return;

    try {
      const result = await api.setSessionProject(sessionId, nextProjectId !== '' ? nextProjectId : null);
      if (!result.success) throw new Error(result.error.message);
      setChatSessions((current) => current.map((session) =>
        session.id === sessionId
          ? { ...session, projectId: result.data.projectId }
          : session,
      ));
    } catch (error) {
      setActiveProjectId(previousProjectId);
      setProjectError(error instanceof Error ? error.message : 'Could not update the conversation workstream');
    }
  }

  /** Switches persona for the current chat. Persists to the session immediately (if one exists) so the next turn — and a reload — picks it up. */
  function handlePersonaChange(next: AthenaPersona): void {
    if (next === persona) return;
    setPersona(next);
    if (sessionId !== null) {
      void api.setSessionPersona(sessionId, next).catch(() => {
        // Non-fatal — the next chat() call also carries the persona, so it still takes effect.
      });
    }
  }

  async function handleSkillChange(id: string | null): Promise<boolean> {
    if (chatMutation.isPending || skillBusy) return false;
    setSkillBusy(true); setSkillError(null);
    try {
      if (sessionId !== null) requireApiData(await api.setSessionSkill(sessionId, id));
      setSelectedSkillId(id); setSkillPickerOpen(false);
      return true;
    } catch (error) { setSkillError(describeApiError(error)); return false; }
    finally { setSkillBusy(false); }
  }

  const exportMutation = useMutation({
    mutationFn: () => {
      if (sessionId === null) throw new Error('No active session to export');
      return api.exportSessionToThink(sessionId);
    },
    onMutate: () => setIsExporting(true),
    onSettled: () => setIsExporting(false),
    onSuccess: (result) => {
      if (!result.success) {
        appendMessage('assistant', `⚠️ Couldn't export to Think: ${result.error.message}`);
        return;
      }
      void alertDialog(`"${result.data.title}" has been saved to Think.`, { title: 'Saved to Think', tone: 'success' });
      void queryClient.invalidateQueries({ queryKey: ['notes-list'] });
    },
    onError: () => {
      appendMessage('assistant', "⚠️ Couldn't export this chat to Think. Please try again.");
    },
  });

  function handleExportToThink(): void {
    if (sessionId === null || messages.length === 0 || isExporting) return;
    exportMutation.mutate();
  }

  function getPreviousUserPrompt(messageIndex: number): string {
    for (let i = messageIndex - 1; i >= 0; i -= 1) {
      const candidate = messages[i];
      if (candidate?.role === 'user') return candidate.content;
    }
    return '';
  }

  async function persistResponseToThink(save: PendingThinkSave, contentType: AthenaThinkContentType): Promise<void> {
    setSavingResponseIndex(save.messageIndex);
    try {
      const contextLines = [
        'Source: Athena response',
        `Captured: ${new Date().toLocaleString()}`,
        `Persona: ${persona.replace(/_/g, ' ')}`,
        `Workstream: ${save.projectName}`,
        `Content type: ${contentType === 'newsletter' ? 'Newsletter edition' : 'Blog draft'}`,
        pageContext ? `Page context: ${pageContext.title}` : '',
      ].filter((line) => line !== '');
      const noteMarkdown = [
        `# ${save.title}`,
        contextLines.join('\n'),
        save.prompt !== '' ? `## User question\n\n${save.prompt}` : '',
        `## Athena response\n\n${save.response.content}`,
      ].filter((block) => block !== '').join('\n\n');

      const note = await createNote({
        title: save.title,
        contentType,
        contentJson: JSON.stringify((await import('../notes/markdownToBlocks')).markdownToNoteBlocks(noteMarkdown)),
      }, save.projectId);
      if (note === null) throw new Error('Could not save response to Think');
      await queryClient.invalidateQueries({ queryKey: ['notes-list'] });
      appendMessage('assistant', `✅ Saved to Think under **${save.projectName}** as **${contentType === 'newsletter' ? 'Newsletter edition' : 'Blog draft'}**.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not save response to Think';
      appendMessage('assistant', `⚠️ ${message}`);
    } finally {
      setSavingResponseIndex(null);
    }
  }

  /** Places a generated picture in a new Think note, filed like a saved reply; the H1 keeps its title through autosave. */
  async function addImageToNote(image: ChatImage): Promise<string> {
    const stored = await api.getImage(image.id);
    if (!stored.success) throw new Error(stored.error.message);
    const projectId = noteProjectId ?? (activeProjectId !== '' ? activeProjectId : ATHENA_DEFAULT_PROJECT_ID);
    const note = await createNote({
      title: image.title,
      contentType: 'note',
      contentJson: JSON.stringify([
        { type: 'heading', props: { level: 1 }, content: image.title },
        { type: 'image', props: { url: stored.data.blobUrl, name: image.title } },
      ]),
    }, projectId);
    if (note === null) throw new Error('The note could not be created.');
    await queryClient.invalidateQueries({ queryKey: ['notes-list'] });
    return note.id;
  }

  async function handleSaveResponseToThink(response: ChatMessage, messageIndex: number): Promise<void> {
    if (response.role !== 'assistant' || savingResponseIndex !== null) return;
    const projectId = noteProjectId ?? (activeProjectId !== '' ? activeProjectId : ATHENA_DEFAULT_PROJECT_ID);
    const projectName = projectNameById.get(projectId) ?? projectId;
    const title = deriveThinkTitle(response.content);
    const prompt = getPreviousUserPrompt(messageIndex);
    const save: PendingThinkSave = { response, messageIndex, projectId, projectName, title, prompt };
    const contentType = inferAthenaContentType(response.content, prompt, title);
    if (contentType === null) {
      setPendingThinkSave(save);
      appendMessage(
        'assistant',
        'I can save this to Think, but I need one detail first: should this be saved as a **blog draft** or a **newsletter edition**?',
      );
      return;
    }
    await persistResponseToThink(save, contentType);
  }

  const sendVoiceTranscript = useRef<(transcript: string) => Promise<void>>(async () => {});
  sendVoiceTranscript.current = transcript => submitVoiceTranscript(transcript, input,
    !chatMutation.isPending && !isRestoringHistory && historyError === null && uploadProgress === null,
    setInput, submitMessage);
  voiceTranscriptRef.current = (mode, text) => {
    if (mode === 'dictation') {
      hasUserWorkRef.current = true;
      setInput(current => appendVoiceTranscript(current, text));
      return;
    }
    if (reflectionDate !== null && reflectionPhaseRef.current === 'dump') {
      const transcript = [reflectionTranscriptRef.current, text].filter(Boolean).join(' ').trim();
      reflectionTranscriptRef.current = transcript;
      setReflectionTranscript(transcript);
      return;
    }
    setVoiceError(null);
    // Speaking over Athena interrupts her: stop the reply in progress, then send once the turn has ended.
    // A cancelled turn is never saved, so its message is carried into what is sent next instead of being lost.
    if (chatMutation.isPending) {
      if (queuedVoiceRef.current === null) {
        const interrupted = pendingTurnTextRef.current?.trim() ?? '';
        pendingTurnTextRef.current = null;
        handleStopAthena();
        chatAbortControllerRef.current?.abort();
        queuedVoiceRef.current = interrupted === '' ? text : `${interrupted} ${text}`;
      } else {
        queuedVoiceRef.current = `${queuedVoiceRef.current} ${text}`;
      }
      setQueuedVoice(queuedVoiceRef.current);
      return;
    }
    void sendVoiceTranscript.current(text).catch((error: unknown) => {
      setVoiceError(describeApiError(error));
    });
  };
  const [queuedVoice, setQueuedVoice] = useState<string | null>(null);
  const queuedVoiceRef = useRef<string | null>(null);
  useEffect(() => {
    if (queuedVoice === null || chatMutation.isPending) return;
    queuedVoiceRef.current = null;
    setQueuedVoice(null);
    void sendVoiceTranscript.current(queuedVoice).catch((error: unknown) => {
      setVoiceError(describeApiError(error));
    });
  }, [queuedVoice, chatMutation.isPending]);
  const desktopVoiceBusyRef = useRef(false);
  const desktopVoiceId = useRef(Symbol('desktop-voice'));
  const chatRootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const owner = desktopVoiceId.current;
    return () => {
      if (desktopVoiceOwner === owner) {
        desktopVoiceOwner = null;
        void getDesktop()?.voiceState?.({ recording: false, transcribing: false }).catch(error => {
          console.error('[Stream Deck] Could not clear voice state:', error);
        });
      }
    };
  }, []);
  const desktopThinking = isTranscribing || (voiceMode === 'conversation' && chatMutation.isPending);
  useEffect(() => {
    if (desktopVoiceOwner !== desktopVoiceId.current) return;
    void getDesktop()?.voiceState?.({ recording: isRecording, transcribing: desktopThinking }).catch(error => {
      console.error('[Stream Deck] Could not publish voice state:', error);
    });
  }, [isRecording, desktopThinking]);
  // The desktop/Stream Deck "speak" button starts and ends a hands-free conversation.
  useDesktopCommand('speak', async () => {
    if (desktopVoiceBusyRef.current || isTranscribing) throw new Error('Voice is still connecting. Try again in a moment.');
    desktopVoiceOwner = desktopVoiceId.current;
    desktopVoiceBusyRef.current = true;
    try {
      if (voiceMode === 'conversation') stopVoice();
      else if (!(await startVoice('conversation'))) throw new Error('Voice conversation did not start. Check the Athena window for details.');
    } finally { desktopVoiceBusyRef.current = false; }
  }, () => !standalone && chatRootRef.current?.isConnected === true && chatRootRef.current.getClientRects().length > 0);

  /** Starts a Voice Live conversation or dictation, ending any other voice session first. */
  async function startVoice(mode: 'conversation' | 'dictation'): Promise<boolean> {
    voiceSessionRef.current?.close();
    closeSpeakSession();
    setVoiceError(null);
    const session = new VoiceLiveSession(mode, {
      onTranscript: text => { voiceTranscriptRef.current(mode, text); },
      onSpeechStarted: () => { streamedSpeechRef.current?.silence(); },
      onSpeakingChange: speaking => { if (voiceSessionRef.current === session) setAthenaSpeaking(speaking); },
      onLevel: level => { voiceLevelRef.current = level; },
      onError: message => { setVoiceError(message); },
      onClosed: () => {
        if (voiceSessionRef.current !== session) return;
        voiceSessionRef.current = null;
        voiceLevelRef.current = 0;
        setAthenaSpeaking(false);
        setVoiceMode('off');
      },
    }, getVoiceVolumeFraction());
    voiceSessionRef.current = session;
    setVoiceMode('connecting');
    try {
      await session.start();
      if (voiceSessionRef.current !== session) return false;
      setVoiceMode(mode);
      if (mode === 'dictation') textareaRef.current?.focus();
      return true;
    } catch (error) {
      if (voiceSessionRef.current === session) {
        voiceSessionRef.current = null;
        setVoiceMode('off');
      }
      session.close();
      setVoiceError(describeApiError(error));
      return false;
    }
  }

  function stopVoice(): void {
    voiceSessionRef.current?.close();
  }

  function reflectionIsReady(): boolean {
    return reflectionDate !== null && reflectionStatus?.date === reflectionDate
      && reflectionStatus.dailyInsightsImported && reflectionStatus.plan !== null && reflectionStatus.meetingInProgress === false;
  }

  function startReflectionDump(): void {
    if (!reflectionIsReady() || reflectionPhaseRef.current !== 'ready') return;
    reflectionTranscriptRef.current = '';
    setReflectionTranscript('');
    setVoiceError(null);
    setReflectionStage('dump');
    void startVoice('conversation').then(started => {
      if (!started && reflectionPhaseRef.current === 'dump') setReflectionStage('ready');
    });
  }

  function resumeReflectionConversation(): void {
    if (!reflectionIsReady() || reflectionPhaseRef.current !== 'conversation') return;
    setVoiceError(null);
    void startVoice('conversation');
  }

  function handoffReflectionDump(): void {
    if (reflectionDate === null || reflectionPhaseRef.current !== 'dump' || reflectionHandoffSubmittedRef.current
      || chatMutation.isPending || isRestoringHistory || historyError !== null) return;
    const transcript = reflectionTranscriptRef.current.trim();
    if (transcript === '') {
      setVoiceError('I haven’t captured any words yet. Keep speaking, then choose “I’m done — let’s talk”.');
      return;
    }
    reflectionHandoffSubmittedRef.current = true;
    setReflectionStage('conversation');
    setVoiceError(null);
    void submitMessage(`Opening brain dump for ${reflectionDate}:\n\n${transcript}`).catch((error: unknown) => {
      reflectionHandoffSubmittedRef.current = false;
      setVoiceError(describeApiError(error));
    });
  }

  function finishReflection(): void {
    if (reflectionDate === null || !reflectionIsReady() || reflectionPhaseRef.current !== 'conversation'
      || chatMutation.isPending || isRestoringHistory || historyError !== null
      || !messages.some(message => message.role === 'user')) return;
    setVoiceError(null);
    stopVoice();
    setReflectionStage('finishing');
    void submitMessage(
      `I’m finished with my evening reflection for ${reflectionDate}. Please create one dated Think daily summary from this conversation using dailyReflectionDate="${reflectionDate}", with the sections What came up, Decisions, Follow-ups, Impact on ongoing projects, Concerns and Next steps. Then list anything you judge to be a task that is not already in Plan and offer to create those tasks for me. Do not create any task or other artifact unless I explicitly agree to it.`,
    ).catch((error: unknown) => {
      setReflectionStage('conversation');
      setVoiceError(describeApiError(error));
    });
  }

  function handleMicClick(): void {
    if (voiceMode === 'dictation') stopVoice();
    else void startVoice('dictation');
  }

  function handleConversationClick(): void {
    if (voiceMode === 'conversation') stopVoice();
    else void startVoice('conversation');
  }

  const projectNameById = new Map(uploadProjectOptions.map((project) => [project.id, project.name]));

  /** Delegated clicks inside rendered replies: Athena page links, code "Copy" and task-card actions. */
  function handleThreadClick(e: React.MouseEvent<HTMLElement>): void {
    const anchor = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');
    if (anchor && !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
      const path = inAppPath(anchor.href);
      if (path !== null) {
        e.preventDefault();
        // The chat window keeps the conversation: the page opens in the one main app window (or tab), never a new one each time.
        if (standalone) window.open(path, 'athena-app');
        else void navigate(path);
        return;
      }
    }
    handleCodeCopyClick(e);
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-task-action]');
    if (!btn || btn.disabled) return;
    const taskId = btn.dataset['taskId'];
    const action = btn.dataset['taskAction'];
    if (taskId === undefined || (action !== 'done' && action !== 'snooze')) return;
    const actionsRow = btn.closest<HTMLElement>('.kh-task-card__actions');
    actionsRow?.querySelectorAll<HTMLButtonElement>('button').forEach((b) => { b.disabled = true; });
    const snoozeDate = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
    const input = action === 'done' ? { status: 'completed' } : { dueDate: snoozeDate };
    void api.updateTask(taskId, input).then((r) => {
      if (!r.success) throw new Error('update failed');
      if (action === 'done') emote('excited');
      void queryClient.invalidateQueries({ queryKey: ['today-tasks'] });
      void queryClient.invalidateQueries({ queryKey: ['tasks'] });
      if (actionsRow) {
        actionsRow.querySelectorAll('button').forEach((b) => { b.remove(); });
        const note = document.createElement('span');
        note.className = 'kh-task-card__status-note';
        note.textContent = action === 'done'
          ? '✓ Marked done'
          : `✓ Snoozed to ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(snoozeDate))}`;
        actionsRow.appendChild(note);
      }
    }).catch(() => {
      emote('sorry');
      actionsRow?.querySelectorAll<HTMLButtonElement>('button').forEach((b) => { b.disabled = false; });
      btn.textContent = 'Failed — retry';
    });
  }
  const composerIntent = buildComposerIntent({
    input,
    projects: uploadProjectOptions,
    activeProjectId,
    actionOverride,
  });
  const chipProjectId = composerIntent.effectiveProjectId ?? '';
  const chipProjectName = chipProjectId !== '' ? projectNameById.get(chipProjectId) ?? chipProjectId : '';
  const isProjectInferred = chipProjectId !== '' && chipProjectId !== activeProjectId;
  const isActionInferred =
    composerIntent.effectiveAction !== undefined
    && actionOverride === null
    && composerIntent.explicitAction === undefined;


  /**
   * Project chip edits are authoritative: any stale `@project` mention still in
   * the input is cleared first, so the chip never appears to ignore the pick.
   */
  function handleProjectChipChange(nextProjectId: string): void {
    if (composerIntent.explicitProjectId !== undefined) {
      setInput((current) => stripProjectMentions(current, uploadProjectOptions));
    }
    void handleProjectChange(nextProjectId);
  }

  const activePersona = getPersona(persona);
  const PersonaChipIcon = activePersona.Icon;
  const selectedSkill = skillQuery.data?.skills.find(skill => skill.id === selectedSkillId);

  const composerChipBar = (
    <div className="kh-composer-chips">
      <ComposerControl label={`Persona: ${activePersona.label}`} icon={<PersonaChipIcon size={16} />} active={persona !== 'general'}>
      <div className="kh-composer-chip kh-composer-chip--persona" title={`Persona: ${activePersona.description}`}>
        <PersonaChipIcon size={14} className="kh-composer-chip__icon" />
        <span className="kh-composer-chip__value">{activePersona.label}</span>
        <select
          className="kh-composer-chip__select"
          aria-label="Athena persona"
          value={persona}
          onChange={(event) => { handlePersonaChange(event.target.value as AthenaPersona); }}
        >
          {PERSONAS.map((p) => (
            <option key={p.id} value={p.id}>{p.label}</option>
          ))}
        </select>
      </div>
      </ComposerControl>
      <ComposerControl label={`Skill: ${selectedSkill?.config.name ?? (selectedSkillId ? selectedSkillId : 'Automatic')}`} icon={<Idea size={16} />} active={selectedSkillId !== null}>
        <div className="kh-composer-chip kh-composer-chip--persona">
          <Idea size={14} className="kh-composer-chip__icon" />
          <span className="kh-composer-chip__value">{selectedSkill?.config.name ?? (selectedSkillId ? selectedSkillId : 'Automatic skill')}</span>
          <select className="kh-composer-chip__select" aria-label="Athena skill" value={selectedSkillId ?? ''} disabled={chatMutation.isPending || skillBusy || skillQuery.isLoading || skillQuery.isError}
            onChange={event => { void handleSkillChange(event.target.value || null); }}>
            <option value="">Automatic</option>
            {skillQuery.data?.skills.filter(skill => skill.status === 'active').map(skill => <option key={skill.id} value={skill.id}>{skill.config.name}</option>)}
          </select>
        </div>
      </ComposerControl>
      {pageContext !== undefined && !isContextDismissed && (
        <ComposerControl label={`Context: ${pageContext.title}`} icon={<View size={16} />} active>
        <div className="kh-composer-chip kh-composer-chip--context">
          <View size={14} className="kh-composer-chip__icon" />
          <span className="kh-composer-chip__value" title={pageContext.title}>
            Viewing: {pageContext.title}
          </span>
          {pageContext.type !== 'daily reflection' && (
            <button
              type="button"
              className="kh-composer-chip__remove"
              aria-label="Stop using this page as context"
              onClick={() => { setDismissedContextKey(pageContextKey); }}
            >
              <Close size={12} />
            </button>
          )}
        </div>
        </ComposerControl>
      )}

      <ComposerControl label={`Action: ${composerIntent.effectiveAction ? COMPOSER_ACTION_LABELS[composerIntent.effectiveAction] : 'Any action'}`}
        icon={<Idea size={16} />} active={composerIntent.effectiveAction !== undefined}>
      <div className={`kh-composer-chip kh-composer-chip--action${composerIntent.effectiveAction === undefined ? ' kh-composer-chip--empty' : ''}${isActionInferred ? ' kh-composer-chip--inferred' : ''}`}
        title={`Action for this message. Shortcut: start your message with ${COMPOSER_ACTIONS.map((a) => `/${a}`).join(', ')}`}
      >
        <Idea size={14} className="kh-composer-chip__icon" />
        <span className="kh-composer-chip__value">
          {composerIntent.effectiveAction !== undefined
            ? COMPOSER_ACTION_LABELS[composerIntent.effectiveAction]
            : 'Any action'}
          {isActionInferred && <span className="kh-composer-chip__hint">suggested</span>}
        </span>
        <select
          className="kh-composer-chip__select"
          aria-label="Action for this message"
          value={composerIntent.effectiveAction ?? ''}
          onChange={(event) => {
            const next = event.target.value;
            setActionOverride(next === '' ? 'none' : (next as ComposerAction));
          }}
        >
          <option value="">Any action</option>
          {COMPOSER_ACTIONS.map((action) => (
            <option key={action} value={action}>{COMPOSER_ACTION_LABELS[action]}</option>
          ))}
        </select>
        {composerIntent.effectiveAction !== undefined && (
          <button
            type="button"
            className="kh-composer-chip__remove"
            aria-label="Clear action"
            onClick={() => { setActionOverride('none'); }}
          >
            <Close size={12} />
          </button>
        )}
      </div>
      </ComposerControl>

      {!isNoteLinkedPanel && (
      <ComposerControl label={`Workstream: ${chipProjectName || 'No workstream'}`} icon={<Notebook size={16} />} active={chipProjectId !== ''}>
      <div title="Workstream to ground this chat in. Shortcut: type @project anywhere in your message" className={`kh-composer-chip kh-composer-chip--project${chipProjectId === '' ? ' kh-composer-chip--empty' : ''}${isProjectInferred ? ' kh-composer-chip--inferred' : ''}`}>
        <Notebook size={14} className="kh-composer-chip__icon" />
        <span className="kh-composer-chip__value">
          {chipProjectId !== '' ? chipProjectName : 'No workstream'}
          {isProjectInferred && <span className="kh-composer-chip__hint">suggested</span>}
        </span>
        <select
          className="kh-composer-chip__select"
          aria-label="Conversation workstream"
          value={chipProjectId}
          onChange={(event) => { handleProjectChipChange(event.target.value); }}
        >
          <option value="">No workstream</option>
          <ProjectOptions projects={uploadProjectOptions} selected={chipProjectId} />
        </select>
        {chipProjectId !== '' && (
          <button
            type="button"
            className="kh-composer-chip__remove"
            aria-label="Clear workstream grounding"
            onClick={() => { handleProjectChipChange(''); }}
          >
            <Close size={12} />
          </button>
        )}
      </div>
      </ComposerControl>
      )}

    </div>
  );

  const promptNavigation = promptCount > 1 && (
    <div className="ai-prompt-nav" role="group" aria-label="Jump between your messages">
      <button type="button" onClick={() => { jumpToPrompt('prev'); }} title="Previous message you sent (Alt+↑)" aria-label="Previous message you sent">↑</button>
      <button type="button" onClick={() => { jumpToPrompt('next'); }} title="Next message you sent (Alt+↓)" aria-label="Next message you sent">↓</button>
    </div>
  );

  const actionButtons = (
    <>
      {composerChipBar}
      {messages.length > 0 && sessionId !== null && (
        <MoveToThink
          sessionId={sessionId}
          projectId={activeProjectId}
          disabled={isExporting || chatMutation.isPending}
          onExportSummary={handleExportToThink}
          linkConversation={!isNoteLinkedPanel}
        />
      )}
      {messages.length > 0 && !standalone && fixedSessionId === undefined && (
        <Button
          size="sm"
          kind="ghost"
          hasIconOnly
          renderIcon={Renew}
          iconDescription="New chat"
          tooltipPosition="bottom"
          onClick={handleNewChat}
          disabled={chatMutation.isPending}
        />
      )}
      <Button
        size="sm"
        kind="ghost"
        hasIconOnly
        renderIcon={voiceOutputOn ? VolumeUp : VolumeMute}
        iconDescription={voiceOutputOn ? 'Voice replies on — click to mute' : 'Voice replies off — click to enable'}
        tooltipPosition="bottom"
        className="ai-voice-toggle"
        onClick={() => { stopTts(); if (voiceOutputOn) closeSpeakSession(); setVoiceOutputOn((v) => !v); }}
      />
      <VoiceVolumeControl value={voiceVolume} onChange={setVoiceVolume} />
    </>
  );

  const motionPhase = athenaMotionPhase({
    pending: chatMutation.isPending,
    activity: liveTurn?.activity ?? 'Sending',
    recording: isRecording,
    transcribing: isTranscribing,
    summarizing: messages.length === 0 && !isRestoringHistory && isNoteLinkedPanel && isNoteSummaryLoading,
    typing: inputFocused && typingActive && input.trim() !== '',
    answered: replyArrival !== null,
  });
  const { mood, emote, clearEmotion } = useAthenaMood(motionPhase, currentNoteId ?? sessionId ?? 'new');
  const latestMessage = messages[messages.length - 1];
  const composerNextSteps = composerSuggestions(
    latestMessage?.role === 'assistant' ? latestMessage.nextSteps : undefined,
    pageContext?.type,
    messages.length ? ['Summarise our conversation', 'What should we do next?', 'Explain the key points in more detail'] : STARTER_PROMPTS,
  );

  const voiceStatus = isTranscribing ? 'Connecting voice…'
    : voiceMode === 'dictation' ? 'Dictating — speak and your words appear below'
      : voiceMode === 'conversation' ? (athenaSpeaking ? 'Speaking — talk to interrupt' : chatMutation.isPending ? 'Thinking…' : 'Listening — just talk')
        : athenaSpeaking ? 'Speaking…' : '';
  const responsePresence = (
    <div className="ai-presence-dock ai-presence-dock--response">
      <span ref={setPresenceDock} className="ai-presence-anchor" aria-hidden="true" />
      {motionPhase === 'typing' && <span className="ai-presence-typing" role="status">Reading your message…</span>}
      <span className="ai-presence-dock__status" role="status">{voiceStatus}</span>
      {motionPhase === 'idle' && input.trim() === '' && !isRestoringHistory
        && composerNextSteps.length > 0 && (
        <ComposerSuggestion key={`${currentNoteId ?? sessionId ?? 'new'}:${messages.length}`} steps={composerNextSteps}
          onChoose={step => {
            hasUserWorkRef.current = true;
            setInput(step);
            noteTyping();
            textareaRef.current?.focus();
          }} />
      )}
    </div>
  );

  if (fixedSessionId !== undefined && isRestoringHistory) {
    return <div className="kh-view-status" role="status" aria-live="polite">Loading prep conversation...</div>;
  }
  if (fixedSessionId !== undefined && historyError !== null) {
    return <div className="ai-history-error" role="alert">
      <p>{historyError}</p>
      <Button kind="ghost" size="sm" onClick={() => handleSelectSession(fixedSessionId, true)}>Retry loading prep</Button>
    </div>;
  }

  return (
    <div ref={chatRootRef} className={standalone ? 'ai-chat-standalone' : compact ? `ai-chat-compact ai-chat-compact--${compactVariant}` : 'page-root'}>
      {standalone && (
        <ChatSidebar
          sessions={chatSessions}
          activeSessionId={sessionId}
          projectNameById={projectNameById}
          onSelect={handleSelectSession}
          onNewChat={handleNewChat}
          newChatDisabled={chatMutation.isPending}
          onDelete={handleDeleteSession}
          onSessionPatched={(id, patch) => {
            setChatSessions((prev) => {
              const next = prev.map((c) => (c.id === id ? { ...c, ...patch } : c));
              // Pinned chats sort first, then most recent — mirrors the backend order.
              return next.sort((x, y) => Number(y.pinned === true) - Number(x.pinned === true)
                || new Date(y.updatedAt).getTime() - new Date(x.updatedAt).getTime());
            });
          }}
          collapsed={isDesktopSidebarCollapsed}
          onToggleCollapsed={() => { setIsDesktopSidebarCollapsed((v) => !v); }}
          isMobile={isMobile}
          mobileOpen={isMobileSidebarOpen}
        />
      )}
      {standalone && isMobile && isMobileSidebarOpen && (
        <div
          className="kh-chat-sidebar__backdrop"
          role="presentation"
          onClick={() => setIsMobileSidebarOpen(false)}
        />
      )}
      <div className={standalone ? `ai-chat-standalone__main${showMobileTasks ? ' ai-chat-standalone__main--tasks' : ''}` : compact ? 'ai-chat-compact__wrap' : ''}>
      {!compact && !standalone && (
        <div className="page-header">
          <div className="page-title-group">
            <h1 className="page-title">{title ?? 'Athena'}</h1>
          </div>
        </div>
      )}
      {standalone && (
        <div className="ai-chat-standalone__topbar ai-chat-standalone__topbar--minimal">
          <Button
            size="sm"
            kind="ghost"
            hasIconOnly
            renderIcon={Menu}
            iconDescription="Chat history"
            tooltipPosition="bottom"
            className="ai-chat-standalone__menu-toggle"
            aria-expanded={isMobile ? isMobileSidebarOpen : undefined}
            onClick={() => setIsMobileSidebarOpen((open) => !open)}
          />
          {hasMobileTasks && (
            <div className="ai-chat-standalone__switch" role="tablist" aria-label="Athena view"
              onKeyDown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                const next = mobileView === 'chat' ? 'tasks' : 'chat';
                setMobileView(next);
                document.getElementById(`ai-mobile-tab-${next}`)?.focus();
              }}>
              {(['chat', 'tasks'] as const).map((id) => (
                <button key={id} type="button" role="tab" id={`ai-mobile-tab-${id}`}
                  aria-selected={mobileView === id} aria-controls={id === 'tasks' ? 'ai-mobile-tasks' : 'ai-mobile-chat'}
                  tabIndex={mobileView === id ? 0 : -1}
                  className={`ai-chat-standalone__switch-btn${mobileView === id ? ' ai-chat-standalone__switch-btn--active' : ''}`}
                  onClick={() => { setMobileView(id); setIsMobileSidebarOpen(false); setIsMobileMoreOpen(false); }}>
                  {id === 'chat' ? 'Chat' : 'Tasks'}
                </button>
              ))}
            </div>
          )}
          {hasMobileTasks ? !showMobileTasks && (
            <button type="button" className="ai-chat-standalone__more-toggle" aria-label="Chat settings"
              aria-expanded={showMobileMore} aria-controls="ai-mobile-more"
              onPointerDown={(event) => { if (showMobileMore) event.stopPropagation(); }}
              onClick={() => { setIsMobileMoreOpen((open) => !open); }}>
              <OverflowMenuVertical size={20} aria-hidden="true" />
            </button>
          ) : (
            <div className="ai-new-chat-row ai-chat-standalone__actions">
              {promptNavigation}
              {actionButtons}
            </div>
          )}
          <div className="ai-chat-standalone__updates">
            <BackgroundWork chatTasks={backgroundTasks} onCancelChatTask={cancelBackgroundTask} />
          </div>
        </div>
      )}
      {showMobileMore && (
        <div ref={mobileMoreRef} id="ai-mobile-more" className="ai-chat-standalone__more" role="group" aria-label="Chat settings">
          <ComposerControlFlat.Provider value>{composerChipBar}</ComposerControlFlat.Provider>
          {messages.length > 0 && sessionId !== null && (
            <MoveToThink
              sessionId={sessionId}
              projectId={activeProjectId}
              disabled={isExporting || chatMutation.isPending}
              onExportSummary={() => { setIsMobileMoreOpen(false); handleExportToThink(); }}
              linkConversation={!isNoteLinkedPanel}
            />
          )}
          <button type="button" className="ai-chat-standalone__more-row" aria-pressed={voiceOutputOn}
            onClick={() => { stopTts(); if (voiceOutputOn) closeSpeakSession(); setVoiceOutputOn((v) => !v); }}>
            {voiceOutputOn ? <VolumeUp size={20} aria-hidden="true" /> : <VolumeMute size={20} aria-hidden="true" />}
            <span>Voice replies</span>
            <span className="ai-chat-standalone__more-state">{voiceOutputOn ? 'On' : 'Off'}</span>
          </button>
          <VoiceVolumeControl value={voiceVolume} onChange={setVoiceVolume} />
        </div>
      )}
      {standalone && <AppUpdateBar className="kh-update-bar--chat" />}
      {showMobileTasks && (
        <div id="ai-mobile-tasks" className="ai-chat-standalone__tasks" role="tabpanel" aria-labelledby="ai-mobile-tab-tasks">
          <TasksPage mobile importOpen={false} onImportClose={() => {}} filterProject="" filterTag=""
            onAskAthenaAboutTask={askAthenaAboutTask} />
        </div>
      )}
      {!standalone && !hideToolbar && (
        <div className={compact ? 'ai-new-chat-row ai-new-chat-row--compact' : 'ai-new-chat-row'}>
          {promptNavigation}
          <div className="ai-new-chat-row__actions">
            {actionButtons}
          </div>
        </div>
      )}
      <div ref={conversationRef} className={`ai-conversation${standalone ? ' ai-chat-standalone__body' : compact ? ' ai-chat-compact__body' : ''}`}
        {...(hasMobileTasks ? { id: 'ai-mobile-chat', role: 'tabpanel', 'aria-labelledby': 'ai-mobile-tab-chat' } : {})}>
        <AthenaPresence mood={mood} phase={motionPhase} pending={chatMutation.isPending}
          dock={presenceDock} thinker={presenceThinker} voiceLevel={voiceLevelRef} />
        <JobChatConfirmations sessionId={sessionId} />
        {voiceError !== null && <div className="ai-voice-error" role="alert">{voiceError}</div>}
        {reflectionDate !== null && (
          <section className={`ai-reflection ai-reflection--${reflectionPhase}`} aria-label="Evening reflection">
            <div className="ai-reflection__copy">
              <h2 className="ai-reflection__title">Evening reflection</h2>
              <p className="ai-reflection__description">
                Athena won’t respond during your opening brain dump. Choose “I’m done — let’s talk” when you’re ready.
                Tell her anything you want left out of the Think summary before you finish.
              </p>
            </div>
            {reflectionStatusLoading && <p className="ai-reflection__status" role="status">Checking today’s Daily Insights and meeting status…</p>}
            {reflectionStatusError !== null && (
              <div className="ai-reflection__error" role="alert">
                <span>Could not confirm today’s reflection details: {reflectionStatusError}</span>
                <Button kind="ghost" size="sm" onClick={() => setReflectionStatusRefresh(value => value + 1)}>Retry</Button>
              </div>
            )}
            {!reflectionStatusLoading && reflectionStatus !== null && !reflectionStatus.dailyInsightsImported && (
              <p className="ai-reflection__status" role="status">No Daily Insights import is available for today, so Athena won’t start the reflection yet.</p>
            )}
            {!reflectionStatusLoading && reflectionStatus !== null && reflectionStatus.meetingInProgress === null && (
              <div className="ai-reflection__error" role="alert">
                <span>Meeting status could not be confirmed. Retry when the Daily Insights diary is available.</span>
                <Button kind="ghost" size="sm" onClick={() => setReflectionStatusRefresh(value => value + 1)}>Retry</Button>
              </div>
            )}
            {!reflectionStatusLoading && reflectionStatus?.dailyInsightsImported && reflectionStatus.plan === null && (
              <div className="ai-reflection__error" role="alert">
                <span>The imported plan could not be read. Retry before starting the reflection.</span>
                <Button kind="ghost" size="sm" onClick={() => setReflectionStatusRefresh(value => value + 1)}>Retry</Button>
              </div>
            )}
            {!reflectionStatusLoading && reflectionStatus?.meetingInProgress === true && (
              <p className="ai-reflection__status" role="status">A meeting is in progress. The voice reflection will be available when it ends.</p>
            )}
            {!reflectionStatusLoading && reflectionStatus?.dailyInsightsImported && reflectionStatus.plan !== null && reflectionStatus.meetingInProgress === false && (
              <>
                {reflectionPhase === 'ready' && (
                  <div className="ai-reflection__actions">
                    <Button kind="primary" size="sm" className="ai-reflection__primary" onClick={startReflectionDump}>
                      Start voice brain dump
                    </Button>
                  </div>
                )}
                {reflectionPhase === 'dump' && (
                  <>
                    <p className="ai-reflection__status" role="status">Listening. Your transcript stays on this screen and won’t enter the chat or get a response until you hand it over.</p>
                    <div className="ai-reflection__transcript" aria-live="polite">
                      {reflectionTranscript || 'Your transcript will appear here as you speak.'}
                    </div>
                    <div className="ai-reflection__actions">
                      {voiceMode === 'off' && <Button kind="ghost" size="sm" onClick={() => { void startVoice('conversation'); }}>Resume recording</Button>}
                      <Button kind="primary" size="sm" className="ai-reflection__primary" onClick={handoffReflectionDump}
                        disabled={chatMutation.isPending || isRestoringHistory || historyError !== null}>
                        I’m done — let’s talk
                      </Button>
                    </div>
                  </>
                )}
                {reflectionPhase === 'conversation' && (
                  <>
                    <p className="ai-reflection__status" role="status">
                      {voiceMode === 'conversation' ? 'Voice conversation is open. Athena will listen and reply aloud.' : 'Your reflection is saved in this chat. Resume voice when you’re ready.'}
                    </p>
                    <div className="ai-reflection__actions">
                      {voiceMode !== 'conversation' && (
                        <Button kind="primary" size="sm" className="ai-reflection__primary" onClick={resumeReflectionConversation}>
                          Resume voice conversation
                        </Button>
                      )}
                      <Button kind="ghost" size="sm" onClick={finishReflection}
                        disabled={chatMutation.isPending || isRestoringHistory || historyError !== null || !messages.some(message => message.role === 'user')}>
                        Finish reflection and create summary
                      </Button>
                    </div>
                  </>
                )}
                {reflectionPhase === 'finishing' && (
                  <p className="ai-reflection__status" role="status">Athena is preparing your dated summary. Her reply will confirm whether it was saved.</p>
                )}
                {reflectionPhase === 'complete' && (
                  <p className="ai-reflection__status" role="status">The reflection conversation is finished. Review Athena’s reply below for the Think summary link or any reported saving issue.</p>
                )}
              </>
            )}
          </section>
        )}
        {pendingActions.map((action) => (
          <Tile key={action.id} className="ai-action-banner">
            <p className="ai-action-desc">{action.description}</p>
            <div className="ai-action-buttons">
              <Button
                size="sm"
                kind="primary"
                renderIcon={Checkmark}
                iconDescription="Confirm"
                onClick={() => confirmMutation.mutate(action.id)}
                disabled={confirmMutation.isPending}
              >
                Confirm
              </Button>
              <Button
                size="sm"
                kind="ghost"
                renderIcon={Close}
                iconDescription="Cancel"
                onClick={() => cancelMutation.mutate(action.id)}
                disabled={cancelMutation.isPending}
              >
                Cancel
              </Button>
            </div>
          </Tile>
        ))}

        {isNoteLinkedPanel && currentNoteId !== undefined && (pageContext?.type === 'note' || pageContext?.type === 'document') && (
          <NoteInsightsStrip
            noteId={currentNoteId}
            onOpenFinding={(finding) => {
              void submitMessage(`Tell me more about the insight "${finding.title}" you flagged on this note. If a fix makes sense, propose the edit.`);
            }}
          />
        )}
        <div
          ref={messagesRef}
          className={`${compact ? 'ai-messages ai-messages--compact' : 'ai-messages cds--tile'}${showJumpToLatest || promptCount > 1 ? ' ai-messages--with-tools' : ''}`}
          onClick={handleThreadClick}
          onScroll={(e) => {
            const el = e.currentTarget;
            setShowJumpToLatest(el.scrollHeight - el.scrollTop - el.clientHeight > 400);
          }}
        >
          {messages.length === 0 && isRestoringHistory && (
            <div className="ai-live-activity" role="status">Restoring conversation</div>
          )}
          {messages.length === 0 && !isRestoringHistory && historyError === null && isNoteLinkedPanel && currentNoteId !== undefined && (
            <div className="ai-note-summary-card">
              <p className="ai-note-summary-card__label">Summary</p>
              {isNoteSummaryLoading ? (
                <ThinkingReply activity="Summarising this note" presenceRef={setPresenceThinker} />
              ) : noteSummaryError !== null ? (
                <div className="ai-history-error" role="alert">
                  <p>Could not summarise this note: {noteSummaryError}</p>
                  <Button kind="ghost" size="sm" onClick={() => { void loadNoteSummary(pageContext?.title ?? 'Untitled', pageContext?.detail ?? ''); }}>Retry summary</Button>
                </div>
              ) : noteSummary !== null ? (
                <p className="ai-note-summary-card__text">{noteSummary}</p>
              ) : (
                <p className="ai-note-summary-card__text ai-note-summary-card__text--muted">
                  Ask Athena anything about this {pageContext?.type === 'document' ? 'document' : 'note'} below.
                </p>
              )}
            </div>
          )}
          {messages.length === 0 && !isRestoringHistory && historyError === null && !(isNoteLinkedPanel && currentNoteId !== undefined) && (
            <div className="ai-empty">
              <AthenaRibbon mood={mood} size={240} track className="ai-empty__icon" />
              <p className="ai-empty__title">Athena</p>
              {pageContext ? (
                <p className="ai-empty__subtitle ai-empty__context">
                  <span className="ai-empty__context-label">Context:</span> {pageContext.title}
                </p>
              ) : (
                <p className="ai-empty__subtitle">Notes, tasks, commits, articles, sparks — ask anything.</p>
              )}
              <AtRiskChatCard />
            </div>
          )}
          {messages.map((msg, i) => (
            <React.Fragment key={i}>
            <ChatBubble
              role={msg.role}
              arrivalAt={msg.role === 'user' ? i === lastUserIndex ? promptArrivalAt : null
                : i === lastAssistantIndex && replyArrival?.complete ? replyArrival.startedAt : null}
            >
              {msg.role === 'assistant' && (
                <div className={`ai-reply-heading${i === lastAssistantIndex && motionPhase === 'writing' ? ' ai-reply-heading--answering' : ''}`} aria-hidden="true">
                  <span className="ai-reply-heading__mark">
                    <AthenaRibbon size={20}
                      mood={i === lastAssistantIndex && motionPhase === 'writing' ? 'answering' : 'resting'}
                      still={i !== lastAssistantIndex || motionPhase !== 'writing'} />
                  </span>
                  <span>{i === lastAssistantIndex && motionPhase === 'writing' ? 'Athena · Answering' : 'Athena'}</span>
                </div>
              )}
              {msg.role === 'user' ? (
                <div className="ai-bubble-text" data-user-message-id={msg.id}><PeopleMessageText text={msg.content} /></div>
              ) : (() => {
                const { text: withImages, bookends } = splitDemoBookends(msg.content);
                const { text, images } = splitChatImages(withImages);
                const userMessage = messages.slice(0, i).reverse().find(message => message.role === 'user')?.content ?? '';
                const htmlSourceRequested = wantsHtmlSource(userMessage, text);
                return <>
                  <AnswerText html={renderAssistantMessage(text, { projectNameById, htmlSourceRequested })}
                    arrivalAt={i === lastAssistantIndex && replyArrival?.complete ? replyArrival.startedAt : null}
                    onComplete={() => { setRevealingAnswer(false); }} />
                  {images.map(image => <ChatImageCard key={image.id} image={image} onAddToNote={addImageToNote} />)}
                  {bookends.map((b, n) => <DemoBookendsCard key={n} bookends={b} />)}
                </>;
              })()}
              {msg.role === 'assistant' && (
                <details className="ai-reply-details">
                  <summary className="ai-reply-details__toggle">Response details</summary>
                  <div className="ai-reply-references">
                  <ReplyMeta persona={msg.persona} sources={msg.sources} />
                  {msg.contextUsed !== undefined && sessionId !== null && (
                    <UsedLine
                      used={msg.contextUsed}
                      excluded={excludedIds}
                      onExclude={(source) => {
                        void api.excludeSource(sessionId, source).then((r) => { if (r.success) setExcludedIds(new Set(r.data.map((x) => x.id))); });
                      }}
                      onInclude={(sourceId) => {
                        void api.includeSource(sessionId, sourceId).then((r) => { if (r.success) setExcludedIds(new Set(r.data.map((x) => x.id))); });
                      }}
                    />
                  )}
                  </div>
                  {msg.id !== undefined && sessionId !== null && modelChoices.length > 0 && !/^(Error:|⏹️|⚠️)/.test(msg.content) && (
                    <ReplyAlternates
                      sessionId={sessionId}
                      messageId={msg.id}
                      alternates={alternatesByMessage[msg.id] ?? []}
                      models={modelChoices}
                      renderContext={{ projectNameById, htmlSourceRequested: wantsHtmlSource(messages.slice(0, i).reverse().find(message => message.role === 'user')?.content ?? '', msg.content) }}
                      onAdded={(alt) => { setAlternatesByMessage((m) => ({ ...m, [alt.messageId]: [...(m[alt.messageId] ?? []), alt] })); }}
                      onUsed={(messageId, content) => {
                        setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, content } : m)));
                        loadAlternates(sessionId);
                      }}
                    />
                  )}
                </details>
              )}
              {msg.role === 'assistant' && msg.noteEdits !== undefined && msg.noteEditsFor !== undefined && (
                <NoteEditCard edits={msg.noteEdits} noteId={msg.noteEditsFor} result={msg.noteEditResult} />
              )}
              {msg.role === 'assistant' && msg.mapChanges !== undefined && msg.mapChangesFor !== undefined && (
                <MapChangeCard changes={msg.mapChanges} mapId={msg.mapChangesFor} />
              )}
              {msg.role === 'assistant' && msg.localFileWrites !== undefined && (
                <LocalFileWriteCard writes={msg.localFileWrites} />
              )}
              {msg.role === 'assistant' && msg.outputsChanged !== undefined && (
                <div className="ai-output-chips">
                  {msg.outputsChanged.map((o) => (
                    <button
                      key={`${o.id}-${o.version.toString()}`}
                      type="button"
                      className="ai-output-chip"
                      onClick={() => {
                        if (standalone && !isMobile) openOutput(o.id);
                        else if (sessionId !== null) window.open(`/chat?session=${encodeURIComponent(sessionId)}`, '_blank', 'noopener');
                      }}
                      title={standalone && !isMobile ? 'Open in the Outputs panel' : 'Open this chat in the full Athena window, where Outputs are shown'}
                    >
                      <DocumentIcon size={14} aria-hidden="true" />
                      {o.version > 1 ? 'Updated' : 'Saved'}: {o.title} · v{o.version}
                      <span className="ai-output-chip__open">{standalone && !isMobile ? 'Open' : 'Open in Athena'}</span>
                    </button>
                  ))}
                </div>
              )}
              {msg.role === 'assistant' && msg.memoriesCreated !== undefined && <RememberedNotice memories={msg.memoriesCreated} />}
              {/* "Continue in Think" under the latest reply, where he is reading — always offered, never guessed. */}
              {msg.role === 'assistant' && i === lastAssistantIndex && sessionId !== null && !isNoteLinkedPanel && messages.length >= 3
                && !chatMutation.isPending && !/^(Error:|⏹️|⚠️|📓)/.test(msg.content) && (
                <div className="ai-reply-think">
                  <MoveToThink
                    variant="inline"
                    sessionId={sessionId}
                    projectId={activeProjectId}
                    disabled={isExporting}
                    onExportSummary={handleExportToThink}
                  />
                </div>
              )}
              <div className="ai-bubble-footer">
                {msg.role === 'assistant' && !/^(Error:|⏹️|⚠️)/.test(msg.content) && (
                  <ReplyFeedback reply={msg.content} persona={msg.persona ?? persona} sessionId={sessionId}
                    onPositive={() => { emote('happy'); }} />
                )}
                <div className="ai-bubble-time" title={formatMessageTime(msg.timestamp)}>
                  {formatMessageTime(msg.timestamp)}
                </div>
                {msg.role === 'assistant' && (
                  <div className="ai-bubble-actions">
                    <button
                      type="button"
                      className="ai-bubble-action-button"
                      aria-label={savingResponseIndex === i ? 'Saving to Think' : 'Save response to Think'}
                      title={savingResponseIndex === i ? 'Saving to Think…' : 'Save response to Think'}
                      disabled={savingResponseIndex !== null}
                      onClick={() => { void handleSaveResponseToThink(msg, i); }}
                    >
                      {savingResponseIndex === i ? <Checkmark size={14} aria-hidden="true" /> : <Notebook size={14} aria-hidden="true" />}
                    </button>
                    <button
                      type="button"
                      className="ai-bubble-action-button ai-bubble-copy-button"
                      aria-label={copiedIndex === i ? 'Copied!' : 'Copy response'}
                      title={copiedIndex === i ? 'Copied!' : 'Copy response'}
                      onClick={() => { void handleCopyMessage(msg.content, i); }}
                    >
                      {copiedIndex === i ? <Checkmark size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                    </button>
                  </div>
                )}
              </div>
              {msg.role === 'assistant' && i === lastAssistantIndex && !chatMutation.isPending && responsePresence}
            </ChatBubble>
            {msg.role === 'assistant' && msg.id && specialistByMessage.get(msg.id)?.map(job => renderSpecialist(job, true))}
            {tasksByMessage.get(i)?.map(renderTaskCard)}
            </React.Fragment>
          ))}
          {unanchoredTasks.map(renderTaskCard)}
          {unanchoredSpecialists.map(job => renderSpecialist(job))}
          {chatMutation.isPending && replyArrival?.complete !== true && (liveTurn !== null ? (
            <LiveReply activity={liveTurn.activity} startedAt={liveTurn.startedAt} thinkerRef={setPresenceThinker} />
          ) : (
            <ThinkingReply activity="Athena is thinking" presenceRef={setPresenceThinker} />
          ))}
          {(lastAssistantIndex < 0 || chatMutation.isPending) && responsePresence}
          {holdPromptTop && <div ref={promptRoomRef} className="ai-prompt-room" aria-hidden="true" />}
          <div ref={bottomRef} />
        </div>

        {showJumpToLatest && (
          <div className="ai-scroll-tools">
            {showJumpToLatest && (
              <button
                type="button"
                className="ai-jump-latest"
                onClick={() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }}
              >
                ↓ Latest
              </button>
            )}
          </div>
        )}

        <div className={`ai-composer${motionPhase === 'listening' || motionPhase === 'typing' ? ' ai-composer--asking' : ''}${isRecording ? ' ai-composer--listening' : ''}${voiceMode === 'conversation' ? ' ai-composer--conversation' : ''}`}>
        {compareOpen && <CompareWithPanel onSend={handleCompare} onClose={() => { setCompareOpen(false); }} />}
        {interruptedTurn !== null && interruptedTurn.sessionId === sessionId && !chatMutation.isPending && (
          <div className="ai-interrupted" role="status">
            <span className="ai-interrupted__text">
              Your last message didn&apos;t get an answer — the server restarted while Athena was working on it.
            </span>
            <button type="button" className="ai-interrupted__btn" onClick={handleResendInterrupted}>Resend</button>
            <button type="button" className="ai-interrupted__btn ai-interrupted__btn--quiet" onClick={handleDismissInterrupted}>Dismiss</button>
          </div>
        )}
        {uploadProgress && (
          <div className="ai-upload-progress" role="status">
            <div className="ai-upload-progress-label">
              {uploadProgress.startedAt !== undefined
                ? `Reading the screenshot in detail (usually 15–30s) ${uploadProgress.filename}… ${Math.max(0, Math.round((nowTick - uploadProgress.startedAt) / 1000)).toString()}s`
                : `Uploading ${uploadProgress.filename}… ${uploadProgress.percent.toString()}%`}
            </div>
            <div className="ai-upload-progress-track">
              <div className="ai-upload-progress-fill" style={{ width: `${uploadProgress.startedAt !== undefined ? Math.min(90, (nowTick - uploadProgress.startedAt) / 300).toString() : uploadProgress.percent.toString()}%` }} />
            </div>
          </div>
        )}

        {pendingFile !== null && uploadProgress === null && (
          <div className={`ai-pending-file${isChatImage(pendingFile) ? ' ai-pending-file--image' : ''}`} role="status">
            {pendingImagePreviewUrl !== null && (
              <img
                className="ai-pending-file__preview"
                src={pendingImagePreviewUrl}
                alt="Pasted image preview"
              />
            )}
            {!isChatImage(pendingFile) && <Attachment size={16} className="ai-pending-file__icon" />}
            <span className="ai-pending-file__name">{pendingFile.name}</span>
            <span className="ai-pending-file__hint">
              {isChatImage(pendingFile) ? 'Ready — ask about the image or send to describe it' : 'Ready — type your question, then send'}
            </span>
            {!isChatImage(pendingFile) && <label className="ai-pending-file__project">
              <span className="ai-pending-file__project-label">Save to</span>
              <select
                className="ai-pending-file__project-select"
                value={uploadProjectId}
                onChange={(e) => { setUploadProjectId(e.target.value); }}
                aria-label="Workstream for attached file"
              >
                <ProjectOptions projects={uploadProjectOptions} selected={uploadProjectId} />
              </select>
            </label>}
            <button
              type="button"
              className="ai-pending-file__remove"
              aria-label={`Remove ${pendingFile.name}`}
              onClick={() => { discardPendingFile(); }}
            >
              <Close size={14} />
            </button>
          </div>
        )}

        {historyError !== null && <div className="ai-history-error" role="alert">
          <p>{historyError}</p>
          {sessionId !== null && <Button kind="ghost" size="sm" onClick={() => handleSelectSession(sessionId, true)}>Retry loading conversation</Button>}
        </div>}

        {projectsQuery.error !== null && <DataNotice title="Workstream choices could not be refreshed." error={projectsQuery.error}
          onRetry={() => { void projectsQuery.refetch(); }} />}
        {hasMobileTasks && pageContext !== undefined && !isContextDismissed && (
          <div className="ai-mobile-context">
            <View size={16} aria-hidden="true" className="ai-mobile-context__icon" />
            <span className="ai-mobile-context__text"><span className="ai-mobile-context__label">Viewing</span> {pageContext.title}</span>
            {pageContext.type !== 'daily reflection' && (
              <button type="button" className="ai-mobile-context__remove" aria-label={`Stop using ${pageContext.title} as context`}
                onClick={() => { setDismissedContextKey(pageContextKey); }}>
                <Close size={16} />
              </button>
            )}
          </div>
        )}
        {skillPickerOpen && <div className="ai-skill-picker" role="group" aria-label="Choose a skill">
          <button type="button" disabled={chatMutation.isPending || skillBusy} onClick={() => { void handleSkillChange(null); }}>Automatic</button>
          {skillQuery.data?.skills.filter(skill => skill.status === 'active').map(skill =>
            <button type="button" key={skill.id} disabled={chatMutation.isPending || skillBusy} onClick={() => { void handleSkillChange(skill.id); }}>{skill.config.name}</button>)}
          <button type="button" onClick={() => setSkillPickerOpen(false)}>Close</button>
        </div>}
        <form onSubmit={handleSend} className="ai-input-row">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,.md,.markdown,.txt,text/markdown,text/plain,.docx,.xlsx,.csv,text/csv,.pptx,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/pdf"
            className="ai-file-input-hidden"
            onChange={handleFileSelected}
          />
          <div className="ai-input-field">
            <ChatMentionSuggestions input={input} textarea={textareaRef} onChange={value => { hasUserWorkRef.current = true; setInput(value); noteTyping(); }} onProject={handleProjectChipChange} />
            <Button
              type="button"
              kind="ghost"
              hasIconOnly
              size="sm"
              renderIcon={Attachment}
              iconDescription="Attach an image or document"
              tooltipPosition="top"
              className="ai-attach-button ai-attach-button--inline"
              onClick={handleAttachClick}
              disabled={chatMutation.isPending || reflectionPhase === 'dump'}
            />
            {messages.some((m) => m.role === 'assistant') && (
              <Button
                type="button"
                kind="ghost"
                hasIconOnly
                size="sm"
                renderIcon={Compare}
                iconDescription="Compare with another AI's answer"
                tooltipPosition="top"
                className="ai-attach-button ai-attach-button--inline"
                onClick={() => { setCompareOpen((o) => !o); }}
                disabled={chatMutation.isPending || reflectionPhase === 'dump'}
              />
            )}
            <textarea
              ref={textareaRef}
              id="ai-chat-input"
              className="ai-input-textarea"
              rows={1}
              placeholder={reflectionPhase === 'dump' ? 'Listening — choose “I’m done — let’s talk” when ready' : voiceMode === 'dictation' ? 'Dictating…' : voiceMode === 'conversation' ? 'In voice conversation — or type here' : isTranscribing ? 'Connecting voice…' : pendingFile !== null ? 'Ask a question about the attached file…' : 'Ask Athena…'}
              value={input}
              onChange={(e) => { hasUserWorkRef.current = true; setInput(e.target.value); noteTyping(); }}
              onFocus={() => { setInputFocused(true); }}
              onBlur={() => { setInputFocused(false); }}
              onKeyDown={handleInputKeyDown}
              onPaste={handleInputPaste}
              // On a phone, disabling the box while Athena replies would drop the keyboard after every send.
              disabled={(chatMutation.isPending && !hasMobileTasks) || reflectionPhase === 'dump'}
              readOnly={chatMutation.isPending || reflectionPhase === 'dump'}
              autoFocus
            />
            {reflectionDate === null && (
              <>
                <Button
                  type="button"
                  kind={voiceMode === 'dictation' ? 'danger' : 'ghost'}
                  hasIconOnly
                  size="sm"
                  renderIcon={voiceMode === 'dictation' ? StopFilled : Microphone}
                  iconDescription={voiceMode === 'dictation' ? 'Stop dictating' : 'Dictate into the message'}
                  tooltipPosition="top"
                  className="ai-mic-button ai-mic-button--inline"
                  aria-pressed={voiceMode === 'dictation'}
                  onClick={handleMicClick}
                  disabled={isTranscribing || voiceMode === 'conversation'}
                />
                <Button
                  type="button"
                  kind="ghost"
                  hasIconOnly
                  size="sm"
                  renderIcon={voiceMode === 'conversation' ? StopFilled : VoiceActivate}
                  iconDescription={voiceMode === 'conversation' ? 'End voice conversation' : 'Talk with Athena hands-free'}
                  tooltipPosition="top"
                  className={`ai-voice-chat-button${voiceMode === 'conversation' ? ' ai-voice-chat-button--active' : ''}${athenaSpeaking && voiceMode === 'conversation' ? ' ai-voice-chat-button--speaking' : ''}`}
                  aria-pressed={voiceMode === 'conversation'}
                  onClick={handleConversationClick}
                  disabled={isTranscribing || voiceMode === 'dictation'}
                />
              </>
            )}
          </div>
          {athenaStoppable ? (
            <Button
              type="button"
              hasIconOnly
              kind="danger"
              renderIcon={StopFilled}
              iconDescription={chatMutation.isPending ? 'Stop (Esc)' : 'Stop speaking (Esc)'}
              tooltipPosition="top"
              className="ai-send-button ai-send-button--stop"
              onClick={handleStopAthena}
            />
          ) : (
            <Button
              type="submit"
              hasIconOnly
              renderIcon={Send}
              iconDescription="Send"
              tooltipPosition="top"
              className="ai-send-button"
              disabled={isRestoringHistory || historyError !== null || uploadProgress !== null || reflectionPhase === 'dump' || (input.trim() === '' && pendingFile === null)}
            />
          )}
        </form>
        {projectError !== null && <p className="kh-composer-chips__error" role="alert">{projectError}</p>}
        {(skillError || skillQuery.isError) && <p className="kh-composer-chips__error" role="alert">{skillError ?? describeApiError(skillQuery.error)}</p>}
        <p className="ai-composer__hint">@ references · /spec specification · /skill</p>
        </div>
      </div>
      </div>
      {standalone && !isMobile && (
        <SideTabsPanel
          storageKey="athena-chat-side"
          label="Outputs and decisions"
          defaultTab="outputs"
          defaultCollapsed
          width={CHAT_PANEL_WIDTH}
          selectTab={panelTab}
          tabs={[
            { id: 'outputs', label: 'Outputs', content: <ChatOutputsTab sessionId={sessionId} refreshKey={panelRefresh} focus={outputFocus} /> },
            { id: 'decisions', label: 'Decisions', content: <ChatDecisionsTab sessionId={sessionId} refreshKey={panelRefresh} /> },
            {
              id: 'screens', label: 'Screens',
              content: (
                <ChatScreensTab
                  sessionId={sessionId}
                  refreshKey={panelRefresh}
                  busy={chatMutation.isPending}
                  onReviewJourney={handleReviewJourney}
                  onAskAboutMarked={handleAskAboutMarked}
                />
              ),
            },
          ]}
        />
      )}
    </div>
  );
};
