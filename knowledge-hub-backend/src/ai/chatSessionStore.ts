/**
 * chatSessionStore.ts — Postgres-backed AI chat session/history persistence.
 *
 * Replaces the old in-memory `Map` in routes/ai.ts, which lost every
 * conversation on backend restart or redeploy. Athena's standalone chat
 * window is meant to be a daily-driver surface, so history now survives
 * restarts and can be restored by the frontend after a page reload.
 *
 * Also backs the chat history sidebar (multiple named sessions, like a
 * ChatGPT/Claude sidebar) and rolling mid-conversation summarisation, so a
 * long-running session doesn't replay unbounded history — and cost — to the
 * model on every turn.
 */

import type { Pool } from 'pg';
import { ConflictError, ValidationError } from '../types/errors.js';
import {
  AI_ROLLING_SUMMARY_TRIGGER_MESSAGES,
  AI_ROLLING_SUMMARY_KEEP_TAIL,
  AI_SESSION_TITLE_MAX_LENGTH,
} from '../config/constants.js';
import type { ConversationMessage } from '../types/aiContext.js';
import { excludedSafeUserContent } from '../services/knowledge/historyScrub.js';
import { parseRollingSummary, renderRollingSummary } from './rollingSummary.js';
import { rollupSplit } from './historyBudget.js';

export function optionalChatTurnId(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)) {
    throw new ValidationError('Expected a single chat turn ID.');
  }
  return value;
}

export interface StoredChatMessage {
  /** Row id (as text) — lets the UI refer to a reply (e.g. "Ask another model"). */
  id?: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  /** Persona that produced an assistant reply (null for user turns / older rows). */
  persona?: string;
  /** Tool names the reply drew on, e.g. ['list_tasks'] (assistant turns only). */
  sources?: string[];
  /** What the reply drew on (the "Used:" line). */
  contextUsed?: unknown;
  /** Suggested next steps shown as buttons. */
  nextSteps?: string[];
  /** History carries outcomes only, never a replayable editor operation. */
  noteEditResult?: NoteEditReceipt;
}

interface StoredChatMessageRow extends Omit<StoredChatMessage, 'id'> {
  id: number;
}

export interface SessionListItem {
  id: string;
  title: string;
  startedAt: string;
  updatedAt: string;
  preview: string;
  persona: string;
  projectId: string | null;
  pinned: boolean;
  /** Started from a Think note; still a normal chat that can be opened anywhere. */
  fromThink: boolean;
  noteId: string | null;
}

/** Ensures a session row exists, then returns its current message history. */
export async function getOrCreateSessionHistory(db: Pool, sessionId: string): Promise<StoredChatMessage[]> {
  await db.query(
    `INSERT INTO ai_chat_sessions (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`,
    [sessionId],
  );
  return getSessionHistory(db, sessionId);
}

/** Reads a session's current persona ("general" by default). */
export async function getSessionPersona(db: Pool, sessionId: string): Promise<string> {
  const { rows } = await db.query<{ persona: string }>(
    `SELECT persona FROM ai_chat_sessions WHERE id = $1`,
    [sessionId],
  );
  return rows[0]?.persona ?? 'general';
}

/** Sets a session's persona — an explicit user action (e.g. switching to "brainstorming"), never inferred. */
export async function setSessionPersona(db: Pool, sessionId: string, persona: string): Promise<void> {
  await db.query(
    `INSERT INTO ai_chat_sessions (id, persona) VALUES ($1, $2)
       ON CONFLICT (id) DO UPDATE SET persona = EXCLUDED.persona`,
    [sessionId, persona],
  );
}

export async function getSessionSkill(db: Pool, sessionId: string): Promise<string | null> {
  const { rows } = await db.query<{ selected_skill_id: string | null }>(
    'SELECT selected_skill_id FROM ai_chat_sessions WHERE id=$1', [sessionId]);
  return rows[0]?.selected_skill_id ?? null;
}

export async function setSessionSkill(db: Pool, sessionId: string, skillId: string | null): Promise<void> {
  await db.query(`INSERT INTO ai_chat_sessions (id, selected_skill_id) VALUES ($1,$2)
    ON CONFLICT (id) DO UPDATE SET selected_skill_id=EXCLUDED.selected_skill_id`, [sessionId, skillId]);
}

/** Reads the project associated with a session, if one has been assigned. */
export async function getSessionProjectId(db: Pool, sessionId: string): Promise<string | null> {
  const { rows } = await db.query<{ project_id: string | null }>(
    `SELECT project_id FROM ai_chat_sessions WHERE id = $1`,
    [sessionId],
  );
  return rows[0]?.project_id ?? null;
}

/** Assigns or clears a session's project. */
export async function setSessionProjectId(db: Pool, sessionId: string, projectId: string | null): Promise<void> {
  await db.query(
    `INSERT INTO ai_chat_sessions (id, project_id) VALUES ($1, $2)
       ON CONFLICT (id) DO UPDATE SET project_id = EXCLUDED.project_id`,
    [sessionId, projectId],
  );
}

/** A recovery read returns at most two matches so callers can reject an ambiguous receipt. */
export async function getSessionHistory(db: Pool, sessionId: string, turnId?: string): Promise<StoredChatMessage[]> {
  const { rows } = await db.query<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
    created_at: string;
    persona: string | null;
    sources: string[] | null;
    context_used: unknown;
    next_steps: string[] | null;
    note_edit_receipt: unknown;
  }>(
    `SELECT id::text, role, content, created_at, persona, sources, context_used, next_steps, note_edit_receipt FROM ai_chat_messages
      WHERE session_id = $1${turnId === undefined ? '' : " AND role = 'assistant' AND context_used->>'turnId' = $2"}
      ORDER BY created_at ASC, ai_chat_messages.id ASC${turnId === undefined ? '' : ' LIMIT 2'}`,
    turnId === undefined ? [sessionId] : [sessionId, turnId],
  );
  return rows.map(r => {
    const receipt = r.role === 'assistant' ? storedNoteEditReceipt(r.note_edit_receipt) : null;
    return {
      id: r.id,
      role: r.role,
      content: r.content,
      timestamp: r.created_at,
      ...(r.persona !== null && { persona: r.persona }),
      ...(r.sources !== null && r.sources.length > 0 && { sources: r.sources }),
      ...(r.context_used !== null && { contextUsed: r.context_used }),
      ...(r.next_steps !== null && r.next_steps.length > 0 && { nextSteps: r.next_steps }),
      ...(receipt && { noteEditResult: receipt }),
    };
  });
}

/** Appends a user/assistant message pair and bumps the session's updated_at. */
export async function appendTurn(
  db: Pool,
  sessionId: string,
  userMessage: string,
  assistantReply: string,
  replyMeta: { persona?: string; sources?: string[]; contextUsed?: unknown; topicChanged?: boolean; confidentTopicChanged?: boolean;
    confidentTopicContinuity?: boolean; awaitingNoteEdit?: boolean; withheldNotice?: { throughId: string; text: string } } = {},
): Promise<{ assistantMessageId: string; userMessageId: string; noticeAdded: boolean }> {
  const { rows } = await db.query<{ id: string; role: string; content: string; notice_added: boolean }>(
    `WITH locked AS MATERIALIZED (
       SELECT excluded_notice_through_id, excluded_sources FROM ai_chat_sessions WHERE id=$1 FOR UPDATE
     ), notice AS (
       SELECT $10::bigint IS NOT NULL AND excluded_notice_through_id < $10::bigint
         AND jsonb_array_length(COALESCE(excluded_sources, '[]'::jsonb)) > 0 AS add_notice FROM locked
     ), inserted AS (
       INSERT INTO ai_chat_messages (session_id, role, content, persona, sources, context_used, note_edit_receipt)
       SELECT $1::uuid, 'user'::text, $2::text, NULL::text, NULL::text[], NULL::jsonb, NULL::jsonb FROM notice
       UNION ALL
       SELECT $1::uuid, 'assistant'::text, $3::text || CASE WHEN add_notice THEN E'\\n\\n' || $11::text ELSE '' END,
         $4::text, $5::text[], $6::jsonb, $12::jsonb FROM notice
       RETURNING id, role, content
     ), updated AS (
       UPDATE ai_chat_sessions SET updated_at = NOW(),
         summary = CASE WHEN $7 THEN NULL ELSE summary END,
         summarized_through_id = CASE WHEN $7
           THEN (SELECT id - 1 FROM inserted WHERE role = 'user')
           ELSE summarized_through_id END,
         excluded_user_summary = CASE WHEN $7 THEN NULL ELSE excluded_user_summary END,
         excluded_user_summary_through_id = CASE WHEN $7
           THEN (SELECT id - 1 FROM inserted WHERE role = 'user')
           ELSE excluded_user_summary_through_id END,
         excluded_notice_through_id = CASE WHEN (SELECT add_notice FROM notice) THEN $10::bigint ELSE excluded_notice_through_id END,
         topic_start_message_id = CASE WHEN $7 AND $8
           THEN (SELECT id FROM inserted WHERE role = 'user')
           WHEN $7 OR NOT $9 THEN NULL
           ELSE topic_start_message_id END
       WHERE id = $1
     )
     SELECT id::text, role, content, (SELECT add_notice FROM notice) AS notice_added FROM inserted`,
    [sessionId, userMessage, assistantReply, replyMeta.persona ?? null, replyMeta.sources ?? null,
      replyMeta.contextUsed !== undefined ? JSON.stringify(replyMeta.contextUsed) : null, replyMeta.topicChanged === true,
      replyMeta.confidentTopicChanged === true, replyMeta.confidentTopicContinuity === true,
      replyMeta.withheldNotice?.throughId ?? null, replyMeta.withheldNotice?.text ?? '',
      replyMeta.awaitingNoteEdit ? PENDING_NOTE_EDIT : null],
  );
  const assistant = rows.find((r) => r.role === 'assistant');
  return { assistantMessageId: assistant?.id ?? '', userMessageId: rows.find(r => r.role === 'user')?.id ?? '', noticeAdded: assistant?.notice_added === true };
}

/** Adds a message from Athena on her own (e.g. a specialist finished) and bumps updated_at. */
export async function appendAssistantMessage(db: Pool, sessionId: string, content: string, persona = 'general'): Promise<void> {
  await db.query(
    `INSERT INTO ai_chat_messages (session_id, role, content, persona) VALUES ($1, 'assistant', $2, $3)`,
    [sessionId, content, persona],
  );
  await db.query(`UPDATE ai_chat_sessions SET updated_at = NOW() WHERE id = $1`, [sessionId]);
}

const ALTERNATE_HISTORY_MESSAGES = 20;
const TURN_PAIR_SIZE = 2;

/**
 * For re-answering one of Athena's replies: the user message it answered,
 * the conversation before that (most recent turns), and the reply's persona.
 */
export async function getTurnForAlternate(
  db: Pool,
  sessionId: string,
  assistantMessageId: string,
): Promise<{ userMessage: string; originalUserMessage: string; history: ConversationMessage[]; persona: string } | null> {
  const { rows } = await db.query<{ id: string; role: 'user' | 'assistant'; content: string; persona: string | null; note_edit_receipt: unknown }>(
    `SELECT id::text, role, content, persona, note_edit_receipt FROM ai_chat_messages
      WHERE session_id = $1 AND id <= $2 ORDER BY created_at DESC, ai_chat_messages.id DESC LIMIT $3`,
    [sessionId, assistantMessageId, ALTERNATE_HISTORY_MESSAGES + TURN_PAIR_SIZE],
  );
  const [last, user] = rows;
  if (last?.id !== assistantMessageId || last.role !== 'assistant' || user?.role !== 'user') return null;
  const history = rows.slice(TURN_PAIR_SIZE).reverse().map(r => ({
    role: r.role, content: historyContent(r.role, r.content, r.note_edit_receipt),
  }));
  return { userMessage: user.content.replace(/^\[Viewing [^\]]*\]\n/, ''), originalUserMessage: user.content,
    history, persona: last.persona ?? 'general' };
}

/** Saves the suggested next steps shown under a reply. */
export async function setNextSteps(db: Pool, messageId: string, steps: string[]): Promise<void> {
  await db.query(`UPDATE ai_chat_messages SET next_steps = $2 WHERE id = $1`, [messageId, JSON.stringify(steps)]);
}

export interface NoteEditReceipt {
  state: 'saved' | 'partial' | 'blocked';
  applied: number;
  failed: string[];
  error?: string;
  /** Saved on the server by a background task, with a "Before Athena task" version kept. */
  background?: boolean;
  versionId?: string;
  noteId?: string;
}

const MAX_RECEIPT_FAILURES = 20;
const MAX_RECEIPT_DETAIL = 400;
const MAX_RECEIPT_VERSION_ID = 64;
const PENDING_NOTE_EDIT = JSON.stringify({ state: 'pending' });

// A summary can finish before the editor replies. Keep references, not provisional
// verdicts, in the same compare-and-set write. A topic reset clears both together.
const RECEIPT_HEADER = /^\[pending-editor-replies: ([0-9]+(?:,[0-9]+)*)\]\n/;
function splitSummary(summary: string | null): { text: string | null; deferred: string[] } {
  const match = summary?.match(RECEIPT_HEADER);
  return match ? { text: summary!.slice(match[0].length), deferred: match[1]!.split(',') }
    : { text: summary, deferred: [] };
}

function joinSummary(text: string, deferred: string[]): string {
  if (deferred.length) return `[pending-editor-replies: ${deferred.join(',')}]\n${text}`;
  return RECEIPT_HEADER.test(text) ? ` ${text}` : text;
}

/** A saved reply may outlive the process or editor tasked with delivering its edits. */
function storedNoteEditReceipt(value: unknown): NoteEditReceipt | null {
  if (value === null || value === undefined) return null;
  return parseNoteEditReceipt(value) ?? {
    state: 'blocked', applied: 0, failed: [],
    error: 'No save confirmation was recorded for these edits. Check the note before repeating them.',
  };
}

export function parseNoteEditReceipt(value: unknown): NoteEditReceipt | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v['state'] !== 'saved' && v['state'] !== 'partial' && v['state'] !== 'blocked') return null;
  if (typeof v['applied'] !== 'number' || !Number.isSafeInteger(v['applied']) || v['applied'] < 0
    || !Array.isArray(v['failed']) || !v['failed'].every((f): f is string => typeof f === 'string')
    || ('error' in v && typeof v['error'] !== 'string')
    || ('background' in v && typeof v['background'] !== 'boolean')
    || ('versionId' in v && (typeof v['versionId'] !== 'string' || !v['versionId'].trim() || v['versionId'].length > MAX_RECEIPT_VERSION_ID))
    || ('noteId' in v && (v['background'] !== true || !v['versionId'] || v['state'] === 'blocked'
      || typeof v['noteId'] !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v['noteId'])))
    || (v['state'] === 'saved' && (!v['applied'] || v['failed'].length || v['error']))
    || (v['state'] === 'partial' && (!v['applied'] || !v['failed'].length))) return null;
  const failed = v['failed'].slice(0, MAX_RECEIPT_FAILURES).map(f => f.slice(0, MAX_RECEIPT_DETAIL));
  return {
    state: v['state'], applied: v['applied'], failed,
    ...(typeof v['error'] === 'string' ? { error: v['error'].slice(0, MAX_RECEIPT_DETAIL) } : {}),
    ...(v['background'] === true ? { background: true } : {}),
    ...(typeof v['versionId'] === 'string' ? { versionId: v['versionId'] } : {}),
    ...(typeof v['noteId'] === 'string' ? { noteId: v['noteId'] } : {}),
  };
}

/** The editor's verdict on a reply's edits, shown to the model so it never assumes an edit landed. */
export function noteEditReceiptText(value: unknown, compact = false): string {
  const receipt = storedNoteEditReceipt(value);
  if (receipt === null) return '';
  const detail = [...receipt.failed, ...(receipt.error !== undefined ? [receipt.error] : [])].map((f) => `- ${f}`).join('\n');
  const head = receipt.state === 'saved'
    ? `${String(receipt.applied)} edit(s) applied and saved`
    : receipt.state === 'partial'
      ? `${String(receipt.applied)} edit(s) applied, ${String(receipt.failed.length)} FAILED — the failed edits are NOT in the note`
      : receipt.applied ? 'Editor changes were attempted but saving was not confirmed' : 'No saved edit was confirmed';
  if (compact) return `\n\n[Editor receipt: ${head}.]`;
  const where = receipt.background === true && receipt.versionId && receipt.state !== 'blocked'
    ? ' (saved on the server by a background task; the previous writing is kept as a "Before Athena task" version the user can restore)'
    : '';
  return `\n\n[Editor receipt for the note edits above: ${head}${where}.${detail ? `\n${detail}` : ''}]`;
}

/** Reserve room for the editor verdict even when the answer itself must be clipped. */
function historyContent(role: string, content: string, receipt: unknown, limit?: number): string {
  const suffix = role === 'assistant' ? noteEditReceiptText(receipt, limit !== undefined) : '';
  if (limit === undefined || content.length + suffix.length <= limit) return content + suffix;
  return `${content.slice(0, limit - suffix.length - 1)}…${suffix}`;
}

/** Records what the live editor did with the edits attached to an assistant reply. */
export async function setNoteEditReceipt(db: Pick<Pool, 'query'>, messageId: string, receipt: NoteEditReceipt): Promise<boolean> {
  const { rows } = await db.query<{ id: string }>(
    `UPDATE ai_chat_messages SET note_edit_receipt = $2 WHERE id = $1 AND role = 'assistant'
       AND (note_edit_receipt IS NULL OR note_edit_receipt = $3::jsonb OR note_edit_receipt = $2::jsonb) RETURNING id`,
    [messageId, JSON.stringify(receipt), PENDING_NOTE_EDIT],
  );
  return rows.length === 1;
}

/** Converts stored history into the plain {role, content} shape the LLM/conversation service expects. */
export function toConversationMessages(history: StoredChatMessage[]): ConversationMessage[] {
  return history.map(m => ({ role: m.role, content: historyContent(m.role, m.content, m.noteEditResult) }));
}

/**
 * Sets a session's sidebar title from its first user message, if it doesn't
 * already have one. Cheap truncation, not an LLM call — matches the ChatGPT/
 * Claude default-title pattern without spending a completion on it.
 */
export async function setSessionTitleIfMissing(db: Pool, sessionId: string, firstUserMessage: string): Promise<void> {
  const trimmed = firstUserMessage.trim();
  const title = trimmed.length > AI_SESSION_TITLE_MAX_LENGTH
    ? `${trimmed.slice(0, AI_SESSION_TITLE_MAX_LENGTH).trimEnd()}…`
    : trimmed;
  await db.query(
    `UPDATE ai_chat_sessions SET title = $2 WHERE id = $1 AND title IS NULL`,
    [sessionId, title],
  );
}

/**
 * Replaces an automatic title with an AI-generated one — unless the user has
 * renamed the chat themselves (title_locked), which always wins.
 */
export async function setGeneratedSessionTitle(db: Pool, sessionId: string, title: string): Promise<void> {
  const clean = title.trim().replace(/^["'“”]+|["'“”.]+$/g, '').slice(0, AI_SESSION_TITLE_MAX_LENGTH);
  if (clean === '') return;
  await db.query(
    `UPDATE ai_chat_sessions SET title = $2 WHERE id = $1 AND title_locked = FALSE`,
    [sessionId, clean],
  );
}

/** User rename — locks the title so automatic titling never overwrites it. */
export async function renameSession(db: Pool, sessionId: string, title: string): Promise<void> {
  await db.query(
    `UPDATE ai_chat_sessions SET title = $2, title_locked = TRUE WHERE id = $1`,
    [sessionId, title.trim().slice(0, AI_SESSION_TITLE_MAX_LENGTH)],
  );
}

/** Pins or unpins a chat in the sidebar. */
export async function setSessionPinned(db: Pool, sessionId: string, pinned: boolean): Promise<void> {
  await db.query(`UPDATE ai_chat_sessions SET pinned = $2 WHERE id = $1`, [sessionId, pinned]);
}

/** Number of user turns in a session — used to decide when to (re)generate a title. */
export async function countUserTurns(db: Pool, sessionId: string): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM ai_chat_messages WHERE session_id = $1 AND role = 'user'`,
    [sessionId],
  );
  return Number(rows[0]?.n ?? '0');
}

const BRIEF_TURN_LIMIT = 8;
const BRIEF_TURN_CHARS = 12_000;
const BRIEF_HISTORY_CHARS = 20_000;

/**
 * Recovers a bounded set of user instructions previously given while viewing
 * this note. Stable IDs are used for new history; legacy title markers are
 * accepted only when the active note title is unique.
 */
export async function getNoteLinkedBriefHistory(
  db: Pool,
  noteId: string,
  currentSessionId?: string,
  current: readonly ConversationMessage[] = [],
): Promise<ConversationMessage[]> {
  const { rows: noteRows } = await db.query<{ title: string | null }>(
    `SELECT note_list_metadata(content)->>'title' AS title
       FROM notes
      WHERE id::text = $1 AND status = 'active'`,
    [noteId],
  );
  if (!noteRows.length) return [];
  const title = noteRows[0]?.title;

  const { rows: duplicateRows } = await db.query<{ duplicate: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM notes
        WHERE id::text <> $1
          AND note_list_metadata(content)->>'title' = $2
     ) AS duplicate`,
    [noteId, title],
  );
  const idSuffix = `" (id:${noteId.toLowerCase()})]`;
  const legacyPrefix = `[Viewing note: "${title}"]\n`;
  const allowLegacyTitle = Boolean(title) && duplicateRows[0]?.duplicate === false;
  const { rows } = await db.query<{ content: string }>(
    `SELECT content FROM (
       SELECT m.content, m.created_at, m.id
         FROM ai_chat_sessions s JOIN ai_chat_messages m ON m.session_id = s.id
        WHERE s.note_id::text = $1 AND m.role = 'user'
          AND ($2::text IS NULL OR m.session_id::text <> $2)
          AND NOT starts_with(m.content, '[Viewing ')
          AND char_length(m.content) <= $6
       UNION ALL
       SELECT m.content, m.created_at, m.id
         FROM ai_chat_messages m
        WHERE m.role = 'user' AND ($2::text IS NULL OR m.session_id::text <> $2)
          AND to_tsvector('english', m.content) @@ plainto_tsquery('english', 'Viewing note')
          AND starts_with(m.content, '[Viewing note: "')
          AND char_length(m.content) <= $6
          AND (lower(right(split_part(m.content, chr(10), 1), char_length($3))) = $3
            OR ($4::boolean AND starts_with(m.content, $5)))
     ) linked
      ORDER BY created_at DESC, id DESC
      LIMIT 24`,
    [noteId, currentSessionId ?? null, idSuffix, allowLegacyTitle, legacyPrefix, BRIEF_TURN_CHARS],
  );
  const chronological = rows.reverse();
  const candidates = chronological.length <= BRIEF_TURN_LIMIT
    ? chronological
    : [chronological[0]!, ...chronological.slice(1 - BRIEF_TURN_LIMIT)];
  const selected: ConversationMessage[] = [];
  let chars = 0;
  for (const row of candidates) {
    if (row.content.length > BRIEF_TURN_CHARS || chars + row.content.length > BRIEF_HISTORY_CHARS) continue;
    selected.push({ role: 'user', content: row.content });
    chars += row.content.length;
  }
  // Apply the same identity check to recent turns without filtering the ordinary chat transcript.
  const recent = current.filter(message => {
    if (message.role !== 'user') return false;
    if (!message.content.startsWith('[Viewing ')) return true;
    const [marker] = message.content.split('\n', 1);
    return marker?.startsWith('[Viewing note: "') && (marker.toLowerCase().endsWith(idSuffix)
      || allowLegacyTitle && message.content.startsWith(legacyPrefix));
  });
  return [...selected, ...recent];
}

/**
 * Sidebar search: ids of sessions whose title or any message matches the
 * query (message text uses the existing idx_ai_chat_messages_fts index).
 */
export async function searchSessionIds(db: Pool, query: string, limit = 50): Promise<string[]> {
  const q = query.trim();
  if (q === '') return [];
  const { rows } = await db.query<{ id: string }>(
    `SELECT s.id
       FROM ai_chat_sessions s
      WHERE s.title ILIKE '%' || $1 || '%'
         OR EXISTS (
              SELECT 1 FROM ai_chat_messages m
               WHERE m.session_id = s.id
                 AND (to_tsvector('english', m.content) @@ plainto_tsquery('english', $1)
                      OR m.content ILIKE '%' || $1 || '%')
            )
      ORDER BY s.updated_at DESC
      LIMIT $2`,
    [q, limit],
  );
  return rows.map((r) => r.id);
}

interface SessionListRow {
  id: string;
  title: string | null;
  started_at: string;
  updated_at: string;
  preview: string | null;
  persona: string;
  project_id: string | null;
  pinned: boolean;
  from_think: boolean;
  note_id: string | null;
}

const SESSION_LIST_COLUMNS = `s.id, s.title, s.started_at, s.updated_at, s.persona, s.project_id, s.pinned, s.from_think, s.note_id::text AS note_id,
            (SELECT content FROM ai_chat_messages m WHERE m.session_id = s.id ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS preview`;

function toSessionListItem(r: SessionListRow): SessionListItem {
  return {
    id: r.id,
    title: r.title ?? 'New chat',
    startedAt: r.started_at,
    updatedAt: r.updated_at,
    preview: (r.preview ?? '').slice(0, 140),
    persona: r.persona,
    projectId: r.project_id,
    pinned: r.pinned,
    fromThink: r.from_think,
    noteId: r.note_id,
  };
}

/** Chats for the sidebar, pinned first then most recently active; `excludeThink` leaves out chats started from a Think note. */
export async function listSessions(db: Pool, limit = SESSION_SEARCH_DEFAULT_LIMIT, excludeThink = false): Promise<SessionListItem[]> {
  const { rows } = await db.query<SessionListRow>(
    `SELECT ${SESSION_LIST_COLUMNS}
       FROM ai_chat_sessions s
      WHERE EXISTS (SELECT 1 FROM ai_chat_messages m WHERE m.session_id = s.id)
        AND ($2::boolean = false OR s.from_think = false)
      ORDER BY s.pinned DESC, s.updated_at DESC
      LIMIT $1`,
    [limit, excludeThink],
  );
  return rows.map(toSessionListItem);
}

/** Sidebar search results as full summaries, so matches older than the loaded list still appear. */
export async function searchSessions(db: Pool, query: string, limit = SESSION_SEARCH_DEFAULT_LIMIT): Promise<SessionListItem[]> {
  const ids = await searchSessionIds(db, query, limit);
  if (ids.length === 0) return [];
  const { rows } = await db.query<SessionListRow>(
    `SELECT ${SESSION_LIST_COLUMNS}
       FROM ai_chat_sessions s
      WHERE s.id = ANY($1::uuid[])
        AND EXISTS (SELECT 1 FROM ai_chat_messages m WHERE m.session_id = s.id)
      ORDER BY s.updated_at DESC`,
    [ids],
  );
  return rows.map(toSessionListItem);
}

export interface PastChatMatch {
  sessionId: string;
  title: string;
  updatedAt: string;
  fromThink: boolean;
  excerptRole: string;
  messageCount: number;
  excerpt: string;
  href: string;
}

const SEARCH_STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'am', 'was', 'were', 'be', 'been', 'i', 'you', 'he', 'she', 'it', 'we', 'they',
  'me', 'my', 'your', 'our', 'this', 'that', 'these', 'those', 'do', 'does', 'did', 'have', 'has', 'had', 'can',
  'could', 'will', 'would', 'should', 'to', 'of', 'in', 'on', 'at', 'for', 'with', 'and', 'or', 'but', 'not',
  'so', 'if', 'as', 'from', 'about', 'what', 'where', 'when', 'how', 'see', 'chat', 'conversation',
]);
const SESSION_SEARCH_DEFAULT_LIMIT = 50;
export const PAST_CHAT_SEARCH_DEFAULT_LIMIT = 8;
export const PAST_CHAT_SEARCH_MAX_LIMIT = 20;
export const PAST_CHAT_READ_DEFAULT_MESSAGES = 40;
const CHAT_SEARCH_MIN_TERM_LENGTH = 3;
const PAST_CHAT_EXCERPT_CHARS = 400;
const PAST_CHAT_MATCHED_CONTENT_CHARS = 5000;
const PAST_CHAT_RECENT_CONTENT_CHARS = 2000;

/**
 * Athena's own chat-history search: every saved conversation (main chat,
 * Think-note chats, mobile and desktop alike), matched on title or message
 * text, with the best matching excerpt.
 */
export async function searchPastChats(db: Pool, query: string, excludeSessionId: string | undefined,
  limit = PAST_CHAT_SEARCH_DEFAULT_LIMIT, excluded: ReadonlySet<string> = new Set()): Promise<PastChatMatch[]> {
  const q = query.trim();
  if (q === '') return [];
  const terms = q.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}-]/gu, '')).filter((w) => w.length > 1 && !SEARCH_STOPWORDS.has(w.toLowerCase()));
  const orQuery = terms.filter((w) => w.length >= CHAT_SEARCH_MIN_TERM_LENGTH).join(' | ');
  // A user's question is stronger evidence of the chat's topic than a later
  // assistant answer that may have repeated or misinterpreted it.
  const { rows } = await db.query<{ id: string; title: string | null; updated_at: string; from_think: boolean; message_count: number;
    excerpt: string | null; excerpt_role: string | null; note_edit_receipt: unknown }>(
    `WITH matches AS (
       SELECT m.session_id, m.content, m.role, m.note_edit_receipt,
              (SELECT count(*) FROM unnest($5::text[]) t WHERE m.content ILIKE '%' || t || '%') * 10 +
              CASE WHEN m.content ILIKE '%' || $1 || '%' THEN 20 ELSE 0 END +
              CASE WHEN $2 <> '' THEN ts_rank(to_tsvector('english', m.content), to_tsquery('english', $2)) ELSE 0 END +
              CASE WHEN m.role = 'user' THEN 6 ELSE 0 END AS rank
         FROM ai_chat_messages m
        WHERE (($2 <> '' AND to_tsvector('english', m.content) @@ to_tsquery('english', $2))
           OR m.content ILIKE '%' || $1 || '%')
          AND NOT (m.id::text=ANY($6::text[]) OR ('author-message:'||m.id::text)=ANY($6::text[]))
          AND (NOT $7::boolean OR (m.role='user' AND m.content NOT LIKE '[Viewing document:%'))
     ), best AS (
       SELECT DISTINCT ON (session_id) session_id, content, role, rank, note_edit_receipt
         FROM matches ORDER BY session_id, rank DESC, (role = 'user') DESC
     )
     SELECT s.id, s.title, s.updated_at, s.from_think, b.role AS excerpt_role,
            (SELECT count(*)::int FROM ai_chat_messages c WHERE c.session_id = s.id) AS message_count,
            b.content AS excerpt, b.note_edit_receipt
       FROM ai_chat_sessions s
       LEFT JOIN best b ON b.session_id = s.id
      WHERE (b.session_id IS NOT NULL OR (NOT $7::boolean AND s.title ILIKE '%' || $1 || '%'))
        AND ($3::text IS NULL OR s.id::text <> $3::text)
        AND NOT (s.id::text=ANY($6::text[]) OR ('chat-scope:'||s.id::text)=ANY($6::text[]))
        AND EXISTS (SELECT 1 FROM ai_chat_messages e WHERE e.session_id = s.id)
      ORDER BY COALESCE(b.rank, 0)
               + CASE WHEN $7::boolean THEN 0 ELSE (SELECT count(*) FROM unnest($5::text[]) t WHERE COALESCE(s.title, '') ILIKE '%' || t || '%') * 10 END DESC,
               s.updated_at DESC
      LIMIT $4`,
    [q, orQuery, excludeSessionId ?? null, limit, terms, [...excluded], excluded.size > 0],
  );
  return rows.map((r) => ({
    sessionId: r.id,
    title: r.title ?? 'Untitled chat',
    updatedAt: new Date(r.updated_at).toISOString(),
    fromThink: r.from_think,
    excerptRole: r.excerpt_role ?? 'assistant',
    messageCount: r.message_count,
    excerpt: historyContent(r.excerpt_role ?? 'assistant', r.excerpt ?? '', r.note_edit_receipt, PAST_CHAT_EXCERPT_CHARS),
    href: `/chat?session=${encodeURIComponent(r.id)}`,
  }));
}

/** Searches with useful phrase expansions when the user refers to a gate discussion. */
export async function searchReferencedPastChats(db: Pool, query: string, excludeSessionId?: string): Promise<PastChatMatch[]> {
  const queries = /\bdecision gates?\b/i.test(query)
    ? ['governance gate inbound outbound digital steward', 'delegation acceptance gate', query]
    : [query];
  const results = await Promise.all(queries.map((candidate) => searchPastChats(db, candidate, excludeSessionId, PAST_CHAT_SEARCH_DEFAULT_LIMIT)));
  const seen = new Set<string>();
  return results.flat().filter((match) => {
    if (seen.has(match.sessionId)) return false;
    seen.add(match.sessionId);
    return true;
  }).slice(0, PAST_CHAT_SEARCH_DEFAULT_LIMIT);
}

/** Reads a saved conversation for Athena (most recent messages last), bounded so it fits in a tool result. */
export async function readPastChat(
  db: Pool,
  sessionId: string,
  maxMessages = PAST_CHAT_READ_DEFAULT_MESSAGES,
  query?: string,
  excluded: ReadonlySet<string> = new Set(),
): Promise<{ title: string; fromThink: boolean; messages: { role: string; content: string; at: string; truncated?: boolean }[] } | null> {
  if (excluded.has(sessionId) || excluded.has(`chat-scope:${sessionId}`)) return null;
  const session = await db.query<{ title: string | null; from_think: boolean }>(
    `SELECT title, from_think FROM ai_chat_sessions WHERE id::text = $1`, [sessionId]);
  const head = session.rows[0];
  if (head === undefined) return null;
  const queryTerms = query?.trim().split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}-]/gu, ''))
    .filter((word) => word.length >= CHAT_SEARCH_MIN_TERM_LENGTH && !SEARCH_STOPWORDS.has(word.toLowerCase())) ?? [];
  type PastMessage = { role: string; content: string; created_at: string; note_edit_receipt: unknown };
  const rows = queryTerms.length > 0
    ? (await db.query<PastMessage>(
      `WITH ranked AS (
         SELECT role, content, created_at, id, note_edit_receipt,
                (SELECT count(*) FROM unnest($3::text[]) t WHERE content ILIKE '%' || t || '%') * 10
                  + CASE WHEN role = 'user' THEN 6 ELSE 0 END AS rank
           FROM ai_chat_messages
          WHERE session_id::text = $1 AND NOT (id::text=ANY($4::text[]) OR ('author-message:'||id::text)=ANY($4::text[]))
            AND (cardinality($4::text[]) = 0 OR role = 'user')
            AND EXISTS (SELECT 1 FROM unnest($3::text[]) t WHERE content ILIKE '%' || t || '%')
       )
       SELECT role, content, created_at, note_edit_receipt FROM (
         SELECT role, content, created_at, id, note_edit_receipt FROM ranked
          ORDER BY rank DESC, created_at DESC, id DESC LIMIT $2
       ) relevant
       ORDER BY created_at ASC, id ASC`,
      [sessionId, Math.min(maxMessages, PAST_CHAT_SEARCH_DEFAULT_LIMIT), queryTerms, [...excluded]],
    )).rows
    : (await db.query<PastMessage>(
      `SELECT role, content, created_at, note_edit_receipt FROM (
         SELECT role, content, created_at, id, note_edit_receipt FROM ai_chat_messages WHERE session_id::text = $1
           AND NOT (id::text=ANY($3::text[]) OR ('author-message:'||id::text)=ANY($3::text[]))
           AND (cardinality($3::text[]) = 0 OR role = 'user')
          ORDER BY created_at DESC, id DESC LIMIT $2
       ) recent ORDER BY created_at ASC, id ASC`,
      [sessionId, maxMessages, [...excluded]],
    )).rows;
  return {
    title: head.title ?? 'Untitled chat',
    fromThink: head.from_think,
    messages: rows.flatMap(r => {
      const content = excluded.size && r.role === 'user' ? excludedSafeUserContent(r.content) : r.content;
      if (content === null) return [];
      const limit = queryTerms.length > 0 || r.role === 'user' ? PAST_CHAT_MATCHED_CONTENT_CHARS : PAST_CHAT_RECENT_CONTENT_CHARS;
      const shown = historyContent(r.role, content, r.note_edit_receipt, limit);
      return [{
        role: r.role,
        content: shown, ...(content.length > limit && { truncated: true }),
        at: new Date(r.created_at).toISOString(),
      }];
    }),
  };
}

/** Deletes a session and all of its messages (ON DELETE CASCADE handles the messages). */
export async function deleteSession(db: Pool, sessionId: string): Promise<void> {
  await db.query(`DELETE FROM ai_chat_sessions WHERE id = $1`, [sessionId]);
}

/**
 * Finds the chat session already linked to a note, if any. Used by the
 * Think-embedded Athena panel to restore the right conversation when the
 * user switches notes, instead of always showing whatever session happens
 * to be globally active.
 */
export async function getSessionIdForNote(db: Pool, noteId: string): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM ai_chat_sessions WHERE note_id = $1`,
    [noteId],
  );
  return rows[0]?.id ?? null;
}

/**
 * Links a session to a note. A note has at most one linked session at a
 * time, so any prior session linked to this note is unlinked first — this
 * is what makes "start a new chat while viewing this note" replace the
 * note's remembered conversation rather than conflicting with the unique
 * index on note_id.
 */
export async function linkSessionToNote(db: Pool, sessionId: string, noteId: string): Promise<void> {
  await db.query(`UPDATE ai_chat_sessions SET note_id = NULL WHERE note_id = $1 AND id != $2`, [noteId, sessionId]);
  await db.query(
    `INSERT INTO ai_chat_sessions (id, note_id, from_think) VALUES ($1, $2, true)
       ON CONFLICT (id) DO UPDATE SET note_id = EXCLUDED.note_id, from_think = true`,
    [sessionId, noteId],
  );
}

/** Items outside Think (tasks, projects, Discover items, emails) each keep one chat, stored as note_id 'item:<type>:<id>'. */
export const ITEM_KEY_PATTERN = /^[a-z][a-z0-9-]{0,40}:[^\s]{1,200}$/;
const itemLinkId = (itemKey: string): string => `item:${itemKey}`;

export async function getSessionIdForItem(db: Pool, itemKey: string): Promise<string | null> {
  return getSessionIdForNote(db, itemLinkId(itemKey));
}

/** Links a session to an item, replacing any earlier chat for it. Unlike note links it stays a normal (non-Think) chat. */
export async function linkSessionToItem(db: Pool, sessionId: string, itemKey: string): Promise<void> {
  const linkId = itemLinkId(itemKey);
  await db.query(`UPDATE ai_chat_sessions SET note_id = NULL WHERE note_id = $1 AND id != $2`, [linkId, sessionId]);
  await db.query(
    `INSERT INTO ai_chat_sessions (id, note_id) VALUES ($1, $2)
       ON CONFLICT (id) DO UPDATE SET note_id = EXCLUDED.note_id`,
    [sessionId, linkId],
  );
}

/**
 * Builds the conversation history to send to the model: the rolling summary
 * (if one exists) as a leading system-role message, followed by every
 * message since the last summarisation point, verbatim. This is what keeps
 * a long-running session from replaying its entire history — and cost — on
 * every single turn. The summary is framed by the chat-history-summary
 * wording, passed in as its sections; with source exclusions active only the
 * summary of user messages is used, and never its read claims.
 */
export async function getModelHistory(
  db: Pool, sessionId: string, exclusionsActive = false, summaryWording: ReadonlyMap<string, string> = new Map(),
): Promise<ConversationMessage[]> {
  const { rows: sessionRows } = await db.query<{
    summary: string | null; summarized_through_id: number;
    excluded_user_summary: string | null; excluded_user_summary_through_id: number;
  }>(
    `SELECT summary, summarized_through_id, excluded_user_summary, excluded_user_summary_through_id FROM ai_chat_sessions WHERE id = $1`,
    [sessionId],
  );
  const session = sessionRows[0];
  const summarizedThroughId = exclusionsActive
    ? session?.excluded_user_summary_through_id ?? 0 : session?.summarized_through_id ?? 0;

  const summary = splitSummary(exclusionsActive ? null : session?.summary ?? null);
  const { rows: recentRows } = await db.query<{ role: 'user' | 'assistant'; content: string; note_edit_receipt: unknown; deferred: boolean; incomplete_draft: string | null }>(
    `SELECT role, content, note_edit_receipt, id <= $2 AS deferred,
            CASE WHEN role = 'assistant' AND note_edit_receipt IS NULL AND context_used->>'turnIncomplete' = 'true'
              THEN COALESCE(context_used->>'draftFailure', CASE WHEN 'draft_public_content' = ANY(sources) THEN 'other' END)
            END AS incomplete_draft
       FROM ai_chat_messages
      WHERE session_id = $1 AND (id > $2 OR (role = 'assistant' AND id = ANY($4::bigint[])))
        AND (NOT $3::boolean OR role = 'user')
      ORDER BY created_at ASC, id ASC`,
    [sessionId, summarizedThroughId, exclusionsActive, summary.deferred.slice(-AI_ROLLING_SUMMARY_KEEP_TAIL)],
  );

  const recent: ConversationMessage[] = recentRows.flatMap(r => {
    const content = exclusionsActive && r.role === 'user' ? excludedSafeUserContent(r.content)
      : historyContent(r.role, r.content, r.note_edit_receipt, r.deferred ? MAX_RECEIPT_DETAIL : undefined);
    const incompleteDraft = r.incomplete_draft === 'quote' || r.incomplete_draft === 'review' || r.incomplete_draft === 'not-queued' ? r.incomplete_draft : 'other';
    return content === null ? [] : [{ role: r.role, content, ...(r.incomplete_draft && { incompleteDraft }) }];
  });

  const stored = parseRollingSummary(exclusionsActive ? session?.excluded_user_summary : summary.text);
  if (stored !== null) {
    return [
      { role: 'system', ...(exclusionsActive && { summaryKind: 'user-only' as const }),
        content: renderRollingSummary(stored, summaryWording, exclusionsActive) },
      ...recent,
    ];
  }
  return recent;
}

/**
 * Keeps a separate summary made exclusively from user-authored messages while exclusions are active. With bySize, the
 * messages are measured as they would be sent (rollupSplit).
 */
export async function rollUpExcludedUserSummaryIfNeeded(
  db: Pool, sessionId: string, summarise: (previousSummary: string | null, batch: StoredChatMessage[]) => Promise<string>,
  bySize = false,
): Promise<void> {
  for (;;) {
    const { rows } = await db.query<{ excluded_user_summary: string | null; excluded_user_summary_through_id: number }>(
      `SELECT excluded_user_summary, excluded_user_summary_through_id FROM ai_chat_sessions WHERE id = $1`, [sessionId]);
    const session = rows[0];
    if (!session) return;
    const { rows: users } = await db.query<StoredChatMessageRow & { created_at: string }>(
      `SELECT id, role, content, created_at FROM ai_chat_messages
        WHERE session_id = $1 AND role = 'user' AND id > $2 ORDER BY created_at ASC, id ASC LIMIT $3`,
      [sessionId, session.excluded_user_summary_through_id, AI_ROLLING_SUMMARY_TRIGGER_MESSAGES + 1]);
    const split = rollupSplit(users.map(message => ({ role: 'user', content: excludedSafeUserContent(message.content) ?? '' })), bySize);
    if (split === undefined) return;
    const overflow = users.slice(0, split);
    const safeBatch: StoredChatMessage[] = overflow.flatMap(message => {
      const content = excludedSafeUserContent(message.content);
      return content === null ? [] : [{ role: 'user' as const, content, timestamp: message.created_at }];
    });
    const summary = safeBatch.length ? await summarise(session.excluded_user_summary, safeBatch) : session.excluded_user_summary;
    const throughId = overflow[overflow.length - 1]!.id;
    await db.query(
      `UPDATE ai_chat_sessions SET excluded_user_summary = $2, excluded_user_summary_through_id = $3
        WHERE id = $1 AND excluded_user_summary_through_id = $4`,
      [sessionId, summary, throughId, session.excluded_user_summary_through_id]);
  }
}

/**
 * If a session's unsummarized messages pass the trigger (rollupSplit: a message count, or with bySize their size),
 * folds the oldest overflow batch into (or alongside) the existing rolling summary via the provided summariser,
 * keeping the most recent messages verbatim. No-op otherwise.
 * The full raw history in ai_chat_messages is never deleted — this only
 * changes what gets replayed to the model on future turns.
 */
export async function rollUpSummaryIfNeeded(
  db: Pool,
  sessionId: string,
  summarise: (previousSummary: string | null, batch: StoredChatMessage[]) => Promise<string>,
  bySize = false,
): Promise<void> {
  const { rows: sessionRows } = await db.query<{ summary: string | null; summarized_through_id: number }>(
    `SELECT summary, summarized_through_id FROM ai_chat_sessions WHERE id = $1`,
    [sessionId],
  );
  const session = sessionRows[0];
  if (session === undefined) return;

  const summary = splitSummary(session.summary);
  const { rows: unsummarized } = await db.query<StoredChatMessageRow & { created_at: string; note_edit_receipt: unknown; deferred: boolean }>(
    `SELECT id, role, content, created_at, note_edit_receipt, id <= $2 AS deferred FROM ai_chat_messages
      WHERE session_id = $1 AND (id > $2 OR (role = 'assistant' AND id = ANY($3::bigint[])))
      ORDER BY id ASC`,
    [sessionId, session.summarized_through_id, summary.deferred],
  );

  const split = rollupSplit(unsummarized, bySize);
  if (split === undefined) return;
  const overflow = unsummarized.slice(0, split);

  const deferred: string[] = [];
  const batch: StoredChatMessage[] = overflow.flatMap(m => {
    if (m.role === 'assistant' && m.note_edit_receipt && typeof m.note_edit_receipt === 'object'
        && 'state' in m.note_edit_receipt && m.note_edit_receipt.state === 'pending') {
      deferred.push(String(m.id));
      return [];
    }
    const receipt = m.role === 'assistant' ? storedNoteEditReceipt(m.note_edit_receipt) : null;
    return [{ role: m.role, content: m.content, timestamp: m.created_at, ...(receipt && { noteEditResult: receipt }) }];
  });
  const updatedSummary = batch.length ? await summarise(summary.text, batch) : summary.text ?? '';
  const newSummarizedThroughId = overflow[overflow.length - 1]?.id ?? session.summarized_through_id;

  await db.query(
    `UPDATE ai_chat_sessions SET summary = $2, summarized_through_id = $3
      WHERE id = $1 AND summarized_through_id = $4`,
    [sessionId, joinSummary(updatedSummary, deferred), newSummarizedThroughId, session.summarized_through_id],
  );
}

/** A chat turn that was running on the server when last recorded (see 042_chat_pending_turn.sql). */
export interface PendingTurn {
  turnId: string;
  message: string;
  startedAt: string;
  status?: 'running' | 'interrupted';
}

export const PENDING_MESSAGE_CHARS = 2_000;

const NO_SAVED_REPLY = `NOT EXISTS (
  SELECT 1 FROM ai_chat_messages m WHERE m.session_id = s.id AND m.role = 'assistant'
    AND m.context_used->>'turnId' = s.pending_turn->>'turnId' AND btrim(m.content) <> ''
)`;

/** Resend replaces the precise interrupted marker in one claim, never a newer request. */
export async function claimInterruptedTurn(db: Pool, sessionId: string, previousId: string, turn: PendingTurn): Promise<void> {
  if (turn.message.length > PENDING_MESSAGE_CHARS) throw new ValidationError('A shortened request cannot be resent.');
  const { rows } = await db.query(
    `UPDATE ai_chat_sessions s SET pending_turn = $4
     WHERE s.id = $1 AND s.pending_turn->>'status' = 'interrupted'
       AND s.pending_turn->>'turnId' = $2 AND s.pending_turn->>'message' = $3 AND ${NO_SAVED_REPLY}
     RETURNING s.id`,
    [sessionId, previousId, turn.message, JSON.stringify({ ...turn, status: 'running' })],
  );
  if (!rows.length) throw new ConflictError('The interrupted request has changed. Reopen the chat before resending.', 'TURN_CHANGED');
}

export async function dismissInterruptedTurn(db: Pool, sessionId: string, turnId?: string): Promise<boolean> {
  const { rows } = await db.query(
    `UPDATE ai_chat_sessions SET pending_turn = NULL
     WHERE id = $1 AND pending_turn->>'status' = 'interrupted'
       AND ($2::text IS NULL OR pending_turn->>'turnId' = $2) RETURNING id`, [sessionId, turnId ?? null],
  );
  return rows.length > 0;
}

/** Records (or clears, with null) the turn currently running for a session. */
export async function setPendingTurn(db: Pool, sessionId: string, turn: PendingTurn | null, expectedTurnId?: string): Promise<void> {
  if (turn === null) {
    // UPDATE, not upsert: clearing must not recreate a chat deleted mid-turn.
    await db.query(`UPDATE ai_chat_sessions SET pending_turn = NULL WHERE id = $1
      AND ($2::text IS NULL OR pending_turn->>'turnId' = $2)`, [sessionId, expectedTurnId ?? null]);
    return;
  }
  const { rows } = await db.query(
    `INSERT INTO ai_chat_sessions (id, pending_turn) VALUES ($1, $2)
     ON CONFLICT (id) DO UPDATE SET pending_turn = EXCLUDED.pending_turn
     WHERE ai_chat_sessions.pending_turn IS NULL OR ai_chat_sessions.pending_turn->>'status' = 'interrupted'
     RETURNING id`,
    [sessionId, JSON.stringify({ ...turn, status: 'running' })],
  );
  if (rows.length === 0) throw new ConflictError('A turn is already running for this chat. Reconnect or stop it before sending again.', 'TURN_RUNNING');
}

export async function getPendingTurn(db: Pool, sessionId: string): Promise<PendingTurn | null> {
  // A restart can fall between persisting the reply and clearing its pending marker.
  const { rows } = await db.query<{ pending_turn: PendingTurn | null }>(
    `SELECT pending_turn FROM ai_chat_sessions s WHERE s.id = $1 AND s.pending_turn IS NOT NULL AND ${NO_SAVED_REPLY}`,
    [sessionId],
  );
  return rows[0]?.pending_turn ?? null;
}
