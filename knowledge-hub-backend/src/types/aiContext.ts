/**
 * AI conversation and context types.
 */

import type { ContentItem } from './contentItem.js';
import type { MemoryItem } from '../ai/memoryRetriever.js';
import type { WorkContent } from '../work/workContent.js';

// Model slots, named for the job rather than a model (the deployment behind each is set in the
// environment): 'standard' = everyday chat and writing, 'light' = small background calls (titles,
// summaries, helpers), 'reasoning' = specialist personas needing deeper critique and long-form work.
export type AiModel = 'standard' | 'light' | 'reasoning';

/**
 * Athena persona — selectable per chat session. "general" is the default
 * operational assistant (tasks, drafting, execution). "brainstorming" is the
 * ideas sounding board persona, "copilot_coach" guides Copilot usage, and
 * "blog_post" produces a CMS-ready package for The Microsoft Cloud Blog, and
 * "demo_designer" shapes application demos, user stories and UI screens, and
 * "podcast_prep" prepares the user's segments of Cloudy with a Chance of Insights, and
 * "podcast_show_notes" turns a recorded episode's transcript into its show notes and social campaign.
 */
export type AthenaPersona = 'general' | 'brainstorming' | 'copilot_coach' | 'blog_post' | 'demo_designer' | 'podcast_prep' | 'web_designer' | 'podcast_show_notes';

/**
 * What the user is currently viewing in the Knowledge Hub UI (e.g. a note,
 * canvas, or attached document), sent alongside a chat message. Kept as a
 * SEPARATE field from the message text — never glued into it — so it can be
 * injected into the prompt as a clearly-labeled, high-priority source while
 * the auto-RAG search query stays limited to what the user actually typed.
 */
export interface ChatPageContext {
  conversationId?: string;
  designId?: string;
  designTab?: 'use_case' | 'spec' | 'architecture' | 'diagram' | 'workforce' | 'blueprint' | 'build' | 'verify';
  revision?: number;
  selectedIds?: { nodes: string[]; edges: string[] };
  saveState?: string;
  workContentId?: string;
  workContent?: WorkContent;
  podcastEpisodeId?: string;
  podcastTab?: string;
  buildSpecId?: string;
  useCaseId?: string;
  watchlistDraft?: { content: string; baseRevision: number; savedRevision: number };
  /** Original document/canvas currently active inside a Design conversation. */
  id?: string;
  /** e.g. "note", "canvas", "document", "content-item" */
  type: string;
  title: string;
  detail?: string;
  /**
   * Descriptions of images embedded in the document (vision analysis / OCR).
   * Kept separate from `detail` so long-document excerpting never trims them.
   */
  images?: string;
  /** Mind map: the id of the selected idea (the map outline marks it). */
  selectedId?: string;
  /** Think's filters, tag folders and listed notes beside the open item; never part of `detail`. */
  thinkNavigation?: Readonly<Record<string, unknown>>;
  /** The open note's saved tag filing in Think. */
  noteFiling?: Readonly<Record<string, unknown>>;
}

export interface BackgroundWorkContext {
  panelOpen: boolean;
  activeFilter?: 'all' | 'running' | 'attention' | 'completed' | 'information';
  activeCount: number;
  unreadCount: number;
  incomplete: boolean;
  truncated: boolean;
  items: Array<{
    id: string; jobId?: string; assignmentId?: string; subjectId?: string; originMessageId?: string;
    title: string; status: string; unread: boolean; summary: string;
  }>;
}

export type MessageRole = 'system' | 'user' | 'assistant';

export interface ConversationMessage {
  role: MessageRole;
  content: string;
  /** Server-generated summary based only on user messages, safe with source exclusions. */
  summaryKind?: 'user-only';
  /** An incomplete specialist turn is not permission to deliver substitute copy on a clarification. */
  incompleteDraft?: 'quote' | 'review' | 'not-queued' | 'other';
}

/**
 * Three-layer context built for each conversation turn.
 * Static + project layers form the system prompt.
 * Dynamic context is injected alongside the user message.
 */
export interface AiContext {
  /** Static system context — user prefs, code standards, identity rules. */
  staticContext: string;
  /** Project context — current architecture decisions, active projects. */
  projectContext: string;
  /** Canonical external references configured on the active project. */
  projectReferences: Array<{ label: string; url: string }>;
  /** Name of the active project, used to identify project-specific questions. */
  activeProjectName: string | null;
  /**
   * Optional background items for prompt assembly. Ordinary conversation
   * turns leave this empty and retrieve additional sources through tools.
   */
  ragItems: ContentItem[];
  /** The search query the RAG items were retrieved for (used to pick relevant passages). */
  ragQuery: string;
  /**
   * Optional past-conversation excerpts. Ordinary turns leave this empty;
   * explicit recall is handled separately from automatic background context.
   */
  memoryItems: MemoryItem[];
}

/** A single conversation session stored in PostgreSQL. */
export interface ConversationSession {
  id: string;
  /** ISO 8601. */
  startedAt: string;
  /** ISO 8601 — null if session is still active. */
  endedAt: string | null;
  messages: ConversationMessage[];
  /** Path in blob storage where the session summary markdown was saved. */
  summaryBlobPath?: string;
}

/**
 * Write action payload — AI proposes a write action, user must confirm
 * before execution. Stored server-side until confirmed or cancelled.
 */
export interface WriteActionProposal {
  id: string;
  sessionId: string;
  actionType: WriteActionType;
  /** Human-readable description shown to the user for confirmation. */
  description: string;
  /** Typed payload specific to the action type. */
  payload: WriteActionPayload;
  /** ISO 8601. */
  proposedAt: string;
  status: 'pending' | 'confirmed' | 'cancelled' | 'executed' | 'failed';
}

export type WriteActionType =
  | 'cms-publish-post'
  | 'cms-update-social-push'
  | 'todo-create-task'
  | 'todo-update-task'
  | 'github-create-issue'
  | 'blob-save-markdown';

export type WriteActionPayload =
  | CmsPublishPostPayload
  | CmsUpdateSocialPushPayload
  | TodoCreateTaskPayload
  | TodoUpdateTaskPayload
  | GithubCreateIssuePayload
  | BlobSaveMarkdownPayload;

export interface CmsPublishPostPayload {
  type: 'cms-publish-post';
  postId: string;
  title: string;
  content: string;
  categories: string[];
  tags: string[];
  excerpt: string;
  slug: string;
}

export interface CmsUpdateSocialPushPayload {
  type: 'cms-update-social-push';
  postId: string;
  platform: 'linkedin' | 'x' | 'bluesky';
}

export interface TodoCreateTaskPayload {
  type: 'todo-create-task';
  title: string;
  body?: string;
  dueDateTime?: string;
  listName?: string;
}

export interface TodoUpdateTaskPayload {
  type: 'todo-update-task';
  taskId: string;
  updates: Partial<{ title: string; body: string; status: string; dueDateTime: string }>;
}

export interface GithubCreateIssuePayload {
  type: 'github-create-issue';
  repo: string;
  title: string;
  body?: string;
  labels?: string[];
}

export interface BlobSaveMarkdownPayload {
  type: 'blob-save-markdown';
  /** e.g. "2026-04-12-topic-slug.md" */
  filename: string;
  content: string;
}
