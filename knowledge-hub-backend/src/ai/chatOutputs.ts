/**
 * ai/chatOutputs.ts — deliverables kept with a chat (the Outputs panel):
 * named documents with versions. Athena saves them with the save_output
 * tool; the user can edit them (a new version Athena then builds on).
 */
import type { Pool, PoolClient } from 'pg';
import { transaction } from '../db/transaction.js';
import { currentAgent, recordAiAuthored, recordUserEdit } from './aiLedger.js';
import { getFoundryClient } from './foundryClient.js';
import { validateImagineDemoBrief } from './imagineDemoBriefSkill.js';
import { getSkill } from './skills.js';
import { ConflictError } from '../types/errors.js';

export type OutputFormat = 'markdown' | 'text' | 'html';

export interface ChatOutputSummary {
  id: string;
  sessionId: string;
  title: string;
  kind: string;
  format: OutputFormat;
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

const KINDS = new Set(['prompt', 'spec', 'stories', 'screens', 'script', 'document', 'mockup']);

function toSummary(r: Record<string, unknown>): ChatOutputSummary {
  return {
    id: r['id'] as string,
    sessionId: r['session_id'] as string,
    title: r['title'] as string,
    kind: r['kind'] as string,
    format: r['format'] as OutputFormat,
    version: Number(r['version'] ?? 0),
    updatedAt: (r['updated_at'] as Date).toISOString(),
  };
}

const SUMMARY_SQL = `
  SELECT o.id::text, o.session_id::text, o.title, o.kind, o.format, o.updated_at,
         (SELECT MAX(v.version) FROM chat_output_versions v WHERE v.output_id = o.id) AS version
  FROM chat_outputs o`;

export async function listOutputs(db: Pool | PoolClient, sessionId: string): Promise<ChatOutputSummary[]> {
  const { rows } = await db.query(`${SUMMARY_SQL} WHERE o.session_id = $1 ORDER BY o.updated_at DESC`, [sessionId]);
  return rows.map(toSummary);
}

/** Hold the session against inserts and all current Outputs against edits until the batch commits. */
export async function lockShowNotesSnapshot(tx: PoolClient, sessionId: string, expected: readonly Pick<ChatOutputSummary, 'id' | 'version' | 'title'>[]): Promise<void> {
  const session = await tx.query(`SELECT id FROM ai_chat_sessions WHERE id=$1
    AND COALESCE(jsonb_array_length(excluded_sources),0)=0 FOR UPDATE`, [sessionId]);
  if (session.rows.length !== 1) throw new ConflictError('The Show Notes session or its source scope changed.', 'PODCAST_SHOW_NOTES_CHANGED');
  await tx.query('SELECT id FROM chat_outputs WHERE session_id=$1 ORDER BY id FOR UPDATE', [sessionId]);
  const current = await listOutputs(tx, sessionId);
  if (current.length !== expected.length || expected.some(item => !current.some(other => other.id === item.id && other.version === item.version && other.title === item.title))) {
    throw new ConflictError('The Show Notes outputs changed during drafting. No batch was saved.', 'PODCAST_SHOW_NOTES_CHANGED');
  }
}

export async function getOutput(db: Pool, outputId: string): Promise<ChatOutput | null> {
  const { rows } = await db.query(`${SUMMARY_SQL} WHERE o.id = $1`, [outputId]);
  if (rows[0] === undefined) return null;
  const versions = await db.query<{ version: number; content: string; author: 'athena' | 'user'; note: string | null; created_at: Date }>(
    `SELECT version, content, author, note, created_at FROM chat_output_versions WHERE output_id = $1 ORDER BY version`,
    [outputId],
  );
  return {
    ...toSummary(rows[0] as Record<string, unknown>),
    versions: versions.rows.map((v) => ({ version: v.version, content: v.content, author: v.author, note: v.note, createdAt: v.created_at.toISOString() })),
  };
}

/**
 * Saves a deliverable: a new output, or (with outputId) a new version of an
 * existing one in the same chat. Returns its id and the version written.
 */
export async function saveOutputVersion(
  db: Pool,
  sessionId: string,
  input: { outputId?: string | undefined; expectedVersion?: number | undefined; title?: string | undefined; kind?: string | undefined; format?: string | undefined; content: string; author: 'athena' | 'user'; note?: string | undefined },
  batch?: { client: PoolClient; afterCommit: Array<() => void> },
): Promise<{ id: string; version: number; title: string }> {
  let content = input.content.trim();
  if (content === '') throw new Error('content is empty');
  if (input.author === 'athena' && /^# IMAGINE demo brief:/m.test(content)) {
    const contract = (await getSkill(db, 'imagine-demo-brief')).config.contract;
    if (!contract) throw new Error('The IMAGINE skill output contract is unavailable.');
    validateImagineDemoBrief(content, contract);
  }
  const write = async (client: PoolClient): Promise<{ id: string; version: number; title: string }> => {
    let id = input.outputId;
    let title = input.title?.trim() ?? '';
    if (id !== undefined && id !== '') {
      const existing = await client.query<{ title: string; format: OutputFormat }>(
        `UPDATE chat_outputs SET updated_at = NOW()${title !== '' ? ', title = $3' : ''}
         WHERE id = $1 AND session_id = $2 RETURNING title, format`,
        title !== '' ? [id, sessionId, title] : [id, sessionId],
      );
      if (existing.rows[0] === undefined) throw new Error(`No output ${id} in this chat`);
      if (input.expectedVersion !== undefined) {
        const latest = await client.query<{ version: number }>('SELECT MAX(version) AS version FROM chat_output_versions WHERE output_id=$1', [id]);
        if (latest.rows[0]?.version !== input.expectedVersion) throw new ConflictError('The Output changed since it was read. The draft was not saved.', 'CHAT_OUTPUT_CHANGED');
      }
      title = existing.rows[0].title;
      if (existing.rows[0].format !== 'markdown') content = unwrapFence(content);
    } else {
      if (title === '') throw new Error('title is required for a new output');
      const kind = input.kind !== undefined && KINDS.has(input.kind) ? input.kind : 'document';
      const format: OutputFormat = input.format === 'text' || input.format === 'html' ? input.format : 'markdown';
      if (format !== 'markdown') content = unwrapFence(content);
      await client.query(`INSERT INTO ai_chat_sessions (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`, [sessionId]);
      const created = await client.query<{ id: string }>(
        `INSERT INTO chat_outputs (session_id, title, kind, format) VALUES ($1, $2, $3, $4) RETURNING id::text`,
        [sessionId, title, kind, format],
      );
      if (!created.rows[0]?.id) throw new Error('The new Output was not recorded.');
      id = created.rows[0].id;
    }
    const next = await client.query<{ version: number }>(
      `INSERT INTO chat_output_versions (output_id, version, content, author, note)
       SELECT $1, COALESCE(MAX(version), 0) + 1, $2, $3, $4 FROM chat_output_versions WHERE output_id = $1
       RETURNING version`,
      [id, content, input.author, input.note?.trim() || null],
    );
    const version = next.rows[0]?.version;
    if (!version || !Number.isSafeInteger(version) || version < 1) throw new Error('The Output version was not recorded.');
    return { id, version, title };
  };
  const saved = await (batch ? write(batch.client) : transaction(db, write));
  const who = currentAgent() ?? 'athena';
  const record = (): void => input.author === 'athena'
    ? recordAiAuthored(db, 'chat-output', saved.id, content, who)
    : recordUserEdit(db, 'chat-output', saved.id, content);
  if (batch) batch.afterCommit.push(record);
  else record();
  return saved;
}

/** A copy-paste output shown as one block doesn't need the code fence models wrap it in. */
function unwrapFence(content: string): string {
  const m = /^```[\w-]*\n([\s\S]*?)\n```$/.exec(content);
  return m?.[1] !== undefined && !m[1].includes('\n```') ? m[1].trim() : content;
}

export async function renameOutput(db: Pool, outputId: string, title: string): Promise<void> {
  await db.query(`UPDATE chat_outputs SET title = $2, updated_at = NOW() WHERE id = $1`, [outputId, title.trim()]);
}

export async function deleteOutput(db: Pool, outputId: string): Promise<void> {
  await db.query(`DELETE FROM chat_outputs WHERE id = $1`, [outputId]);
}

/** Outputs saved or revised in a chat since a time (the turn's start) — shown as chips on the reply. */
export async function outputsChangedSince(db: Pool, sessionId: string, since: Date): Promise<ChatOutputSummary[]> {
  const { rows } = await db.query(`${SUMMARY_SQL} WHERE o.session_id = $1 AND o.updated_at >= $2 ORDER BY o.updated_at`, [sessionId, since]);
  return rows.map(toSummary);
}

const OUTPUT_READ_CHARS = 12_000;
const MAX_OUTPUT_READ_OFFSET = 2_147_483_646;

export interface ChatOutputPage {
  id: string;
  title: string;
  format: OutputFormat;
  version: number;
  content: string;
  totalChars: number;
  offset: number;
  nextOffset: number | null;
}

export async function readOutputForChat(
  db: Pool, sessionId: string, outputId: string, offset = 0, expectedVersion?: number,
): Promise<ChatOutputPage | null> {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > MAX_OUTPUT_READ_OFFSET) {
    throw new Error(`offset must be an integer between 0 and ${MAX_OUTPUT_READ_OFFSET}.`);
  }
  const { rows } = await db.query<{ id: string; title: string; format: OutputFormat; version: number; content: string; total_chars: number }>(
    `SELECT o.id::text, o.title, o.format, v.version,
       substring(v.content FROM $3::integer + 1 FOR $4::integer) AS content,
       length(v.content) AS total_chars
     FROM chat_outputs o
     JOIN LATERAL (
       SELECT version, content FROM chat_output_versions
       WHERE output_id = o.id ORDER BY version DESC LIMIT 1
     ) v ON true
     WHERE o.id = $1 AND o.session_id = $2`,
    [outputId, sessionId, offset, OUTPUT_READ_CHARS],
  );
  const row = rows[0];
  if (row === undefined) return null;
  if (expectedVersion !== undefined && row.version !== expectedVersion) {
    throw new Error('This output changed while being read. Start again at offset 0 before revising it.');
  }
  const nextOffset = offset + OUTPUT_READ_CHARS;
  return {
    id: row.id, title: row.title, format: row.format, version: row.version,
    content: row.content, totalChars: row.total_chars, offset,
    nextOffset: nextOffset < row.total_chars ? nextOffset : null,
  };
}

/**
 * Metadata only. Bodies are read on demand so unrelated deliverables are not
 * replayed in every turn; read_output always returns the latest saved version.
 */
export async function buildOutputsBlock(db: Pool, sessionId: string): Promise<string> {
  const outputs = await listOutputs(db, sessionId);
  if (outputs.length === 0) return '';
  const parts: string[] = [
    '## Outputs in this chat (index only; contents not loaded)',
    'Before discussing or revising an output, call read_output with its output_id. Read all pages before a full rewrite; ' +
      'the latest saved version includes the user\'s edits. Never infer its contents from its title or an older reply. ' +
      'To revise it, call save_output with the same output_id and the FULL new content.',
  ];
  for (const o of outputs) {
    parts.push(`### ${o.title} — output_id ${o.id}, ${o.kind}, v${o.version.toString()}`);
  }
  return parts.join('\n\n');
}

/** Personas whose deliverables belong in the Outputs panel. */
const OUTPUT_PERSONAS = new Set(['demo_designer', 'blog_post', 'podcast_prep', 'web_designer', 'podcast_show_notes']);
const MIN_FENCED_CHARS = 400;
/** The user asked for a copy-paste prompt (the only non-page deliverable moved out of a reply). */
const PROMPT_ASK = /\b(prompts?|ghcp)\b/i;
/** A fenced block that is a whole web page (a mock-up) — always belongs in Outputs. */
const HTML_PAGE = /```html\n\s*(<!doctype html|<html)/i;

/**
 * Names a deliverable found in a reply and decides whether it revises one of
 * this chat's existing outputs (same deliverable, updated) or is a new one.
 * A small gpt-4o call; falls back to a plain title if it fails or is slow.
 */
const OUTPUT_NAME_TOKENS = 200;
const OUTPUT_NAME_TIMEOUT_MS = 8_000;

async function nameDeliverable(
  userMessage: string,
  content: string,
  kind: string,
  existing: ChatOutputSummary[],
  signal?: AbortSignal,
): Promise<{ title: string; reviseId: string | undefined }> {
  const fallbackHeading = /^#{1,3} (.+)$/m.exec(content)?.[1]?.trim();
  const fallback = { title: (kind === 'prompt' ? 'GHCP prompt' : fallbackHeading ?? 'Spec').slice(0, 100), reviseId: undefined };
  try {
    const list = existing.map((o, i) => `o${(i + 1).toString()}: ${o.title}`).join('\n') || '(none)';
    const raw = await getFoundryClient('output-title').chat('standard', [
        {
          role: 'system',
          content: 'You name deliverables saved to a chat\'s Outputs panel. Return ONLY JSON: {"title": "...", "revises": "o2" | null}. ' +
            'title: specific, under 70 characters, naming what it is for (for a coding prompt: "GHCP prompt: <screen or feature>"). ' +
            'revises: the id of an existing output ONLY if this is an updated version of that same deliverable (same screen/feature and purpose); otherwise null.',
        },
        { role: 'user', content: `Existing outputs:\n${list}\n\nHis request: ${userMessage.slice(0, 500)}\n\nKind: ${kind}\n\nDeliverable (start):\n${content.slice(0, 2_500)}` },
      ], OUTPUT_NAME_TOKENS, OUTPUT_NAME_TIMEOUT_MS, signal);
    const parsed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as { title?: string; revises?: string | null };
    const index = typeof parsed.revises === 'string' ? Number(parsed.revises.replace(/\D/g, '')) - 1 : -1;
    const revise = index >= 0 ? existing[index] : undefined;
    const title = (parsed.title ?? '').trim();
    return { title: revise?.title ?? (title !== '' ? title.slice(0, 100) : fallback.title), reviseId: revise?.id };
  } catch (err) {
    signal?.throwIfAborted();
    console.warn('[outputs] naming failed; using a plain title:', err);
    return fallback;
  }
}

/**
 * Safety net for when the model writes a deliverable the user asked for into its
 * reply instead of saving it: the deliverable (a sizeable copy-paste block,
 * such as a GHCP prompt, or an HTML mock-up page) is saved to Outputs — as a new version of the
 * same deliverable or a new output — and taken out of the reply, which keeps
 * any short framing plus a line saying where it went. Returns the reply to
 * show and store (unchanged when nothing was saved).
 */
export async function moveDeliverableToOutputs(db: Pool, sessionId: string, persona: string, userMessage: string, reply: string, signal?: AbortSignal): Promise<string> {
  if (/\bhtml\b/i.test(userMessage)
    && (/\b(?:source|literal|plain[ -]text|code block|tags visible)\b/i.test(userMessage)
      || !/\b(?:preview|rendered|mock-?up)\b/i.test(userMessage))
    && !/\b(?:save|store|put)\b.{0,40}\boutputs?\b/i.test(userMessage)) return reply;
  const isPage = HTML_PAGE.test(reply);
  if (!OUTPUT_PERSONAS.has(persona) || (!isPage && !PROMPT_ASK.test(userMessage))) return reply;
  const blocks = [...reply.matchAll(/```([\w-]*)\n([\s\S]*?)\n```/g)].map((m) => Object.assign([m[0], m[2]] as [string, string], { lang: m[1] ?? '' }));
  const biggest = blocks.sort((a, b) => b[1].length - a[1].length)[0];
  let content: string;
  let format: OutputFormat;
  let rest: string;
  if (biggest !== undefined && biggest[1].trim().length >= MIN_FENCED_CHARS) {
    content = biggest[1].trim();
    format = biggest.lang.toLowerCase() === 'html' && /^(<!doctype html|<html)/i.test(content) ? 'html' : 'text';
    // A code example in an ordinary answer stays put unless the user asked for a prompt.
    if (format === 'text' && !PROMPT_ASK.test(userMessage)) return reply;
    rest = reply.replace(biggest[0], '').trim();
  } else {
    // Long answers stay in the chat, however structured — only copy-paste blocks and pages are moved.
    return reply;
  }
  const wantsPrompt = format !== 'html' && /\b(prompt|ghcp|copilot)\b/i.test(userMessage);
  const kind = format === 'html' ? 'mockup' : wantsPrompt ? 'prompt' : persona === 'demo_designer' ? 'spec' : 'document';
  const { title, reviseId } = await nameDeliverable(userMessage, content, kind, await listOutputs(db, sessionId), signal);
  signal?.throwIfAborted();
  const saved = await saveOutputVersion(db, sessionId, { outputId: reviseId, title, kind, format, content, author: 'athena', note: 'Saved from the reply' });
  const where = `Saved **${saved.title}** in Outputs${saved.version > 1 ? ` as version ${saved.version.toString()}` : ''} — open it there to copy or edit.`;
  // Keep a short lead-in (what it covers); drop long leftovers that would repeat it.
  const lead = rest.length > 0 && rest.length <= 1_200 ? `${rest}\n\n` : '';
  return `${lead}${where}`;
}

/**
 * Athena saved to Outputs this turn but also pasted the deliverable into her
 * reply: take the pasted copy out (any sizeable copy-paste block, and the text
 * of anything saved this turn), so the reply only says what was saved.
 * Returns the reply to show and store.
 */
export async function removeSavedCopiesFromReply(db: Pool, sessionId: string, since: Date, reply: string): Promise<string> {
  const { rows } = await db.query<{ title: string; version: number; content: string }>(
    `SELECT o.title, v.version, v.content FROM chat_output_versions v JOIN chat_outputs o ON o.id = v.output_id
      WHERE o.session_id = $1 AND v.created_at >= $2 ORDER BY v.created_at`,
    [sessionId, since],
  );
  if (rows.length === 0) return reply;
  let out = reply.replace(/```[\w-]*\n([\s\S]*?)\n```/g, (block, inner: string) => (inner.trim().length >= MIN_FENCED_CHARS ? '' : block));
  // An unfenced copy of a saved deliverable: cut from where it starts.
  for (const r of rows) {
    const start = r.content.trim().slice(0, 160);
    const at = start.length >= 60 ? out.indexOf(start) : -1;
    if (at >= 0) out = out.slice(0, at);
  }
  out = out.replace(/\n{3,}/g, '\n\n').trim();
  if (out === reply.trim()) return reply;
  const saved = rows[rows.length - 1]!;
  const line = `Saved **${saved.title}** in Outputs${saved.version > 1 ? ` as version ${saved.version.toString()}` : ''} — open it there to copy or edit.`;
  if (out.length > 1_200) out = out.slice(0, 1_200).replace(/\s+\S*$/, '…');
  return out === '' ? line : /outputs/i.test(out) ? out : `${out}\n\n${line}`;
}
