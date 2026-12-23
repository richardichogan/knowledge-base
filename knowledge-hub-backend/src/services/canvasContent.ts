/**
 * services/canvasContent.ts — the full content behind a canvas card, for the
 * Preview tab and for Athena (who reasons over everything on the canvas).
 *
 *   Think note        → the note rendered as text (images as their descriptions)
 *   document/meeting/post/article → the indexed content_items body
 *   Athena chat       → the conversation
 *   Spark             → the spark text
 *   idea              → its label and annotation
 */
import type { Pool } from 'pg';
import { CANONICAL_UUID_PARAM_SQL } from '../db/uuidSql.js';
import { renderNoteAsText } from './noteTextService.js';
import { assertBrainstorm, mapOutline, type CanvasFull, type CanvasNode } from './canvasService.js';
import { selectRelevantExcerpt } from '../ai/contextBuilder.js';
import { parseNoteContent } from '../utils/noteContent.js';
import { resolveCanonical } from './knowledge/reader.js';
import { isExcluded } from './knowledge/exclusions.js';
import { hasExcludedLinkedSources } from './knowledge/linkedNoteAccess.js';
import { scrubExcludedHistory } from './knowledge/historyScrub.js';

export interface CardContent {
  kind: string;
  title: string;
  text: string;
  url: string | null;
  date: string | null;
}

const SOURCE_KIND: Record<string, string> = {
  'graph-calendar': 'Meeting', 'cms-blog': 'Blog post', 'cms-newsletter': 'Newsletter', 'cms-podcast-show-notes': 'Podcast notes',
  'discovered-article': 'Discover article', note: 'Think note',
};
const CHAT_MESSAGE_LIMIT = 200;

export async function loadCardText(db: Pool, node: CanvasNode, excluded: ReadonlySet<string> = new Set()): Promise<CardContent> {
  const title = node.label ?? 'Untitled';
  const annotation = node.body !== null && node.body.trim() !== '' ? node.body : '';
  const idea: CardContent = { kind: node.refType === null ? 'Idea' : 'Item', title, text: annotation, url: node.url, date: null };
  if (node.refId === null) return idea;

  switch (node.refType) {
    case 'note': {
      const r = await db.query<{ content: string; updated_at: string }>(
        `SELECT content, updated_at FROM notes WHERE id::text = $1 AND status = 'active'`, [node.refId]);
      const row = r.rows[0];
      if (row === undefined) return { ...idea, kind: 'Think note', text: 'This note has been deleted or archived.' };
      if (await hasExcludedLinkedSources(db, parseNoteContent(row.content).blocks, excluded)) {
        return { ...idea, kind: 'Think note', text: 'This card was withheld because it refers to an excluded source.' };
      }
      return { kind: 'Think note', title, text: await renderNoteAsText(db, row.content), url: null, date: row.updated_at };
    }
    case 'content_item':
    case 'discover_item': {
      const r = await db.query<{ source: string; title: string | null; summary: string | null; body: string | null; url: string | null; published_at: string | null }>(
        `SELECT source, title, summary, body, url, published_at FROM content_items WHERE id = ${CANONICAL_UUID_PARAM_SQL}`, [node.refId]);
      const row = r.rows[0];
      if (row === undefined) return { ...idea, text: 'This item is no longer in the library.' };
      const text = [row.source === 'graph-calendar' ? row.summary : null, row.body ?? row.summary].filter((t): t is string => t !== null && t.trim() !== '').join('\n\n');
      return { kind: SOURCE_KIND[row.source] ?? 'Library document', title: row.title ?? title, text, url: row.url, date: row.published_at };
    }
    case 'ai_session': {
      const r = await db.query<{ role: string; content: string; created_at: string }>(
        `SELECT role, content, created_at FROM ai_chat_messages WHERE session_id::text = $1 ORDER BY created_at, id LIMIT $2`,
        [node.refId, CHAT_MESSAGE_LIMIT]);
      const history = scrubExcludedHistory(r.rows, excluded);
      const text = history.map((m) => `${m.role === 'user' ? 'User' : 'Athena'}: ${m.content}`).join('\n\n');
      return { kind: 'Athena chat', title, text, url: null, date: r.rows[r.rows.length - 1]?.created_at ?? null };
    }
    case 'spark': {
      const r = await db.query<{ body: string; created_at: string }>(`SELECT body, created_at FROM sparks WHERE id::text = $1`, [node.refId]);
      return { kind: 'Spark', title, text: r.rows[0]?.body ?? 'Spark unavailable.', url: null, date: r.rows[0]?.created_at ?? null };
    }
    default:
      return idea;
  }
}

// ── Athena's view of a canvas ─────────────────────────────────────────────────

/** Total characters of card content given to Athena for one turn. */
const CANVAS_CONTEXT_BUDGET = 40_000;
/** Every card gets at least this much, even on a crowded canvas. */
const MIN_CARD_BUDGET = 1_500;
/** A trimmed card may run to twice its share when its relevant parts are long. */
const MAX_SHARE_MULTIPLE = 2;

/**
 * The canvas for Athena: its outline (cards with aliases, connections) and
 * the full text behind every card. When everything won't fit, each card's
 * text is cut down to the parts most relevant to the question.
 */
export async function buildCanvasContext(
  db: Pool,
  map: CanvasFull,
  question: string,
  selectedId?: string,
  excluded: ReadonlySet<string> = new Set(),
): Promise<{ text: string; aliases: Map<string, string> }> {
  assertBrainstorm(map);
  const allowed = await Promise.all(map.nodes.map(async node => {
    if (!excluded.size) return true;
    const kind = node.refType === 'note' ? 'note'
      : node.refType === 'content_item' || node.refType === 'discover_item' ? 'content-item' : undefined;
    const canonical = kind && node.refId ? await resolveCanonical(db, kind, node.refId) : null;
    return !isExcluded([node.id, ...(node.refId ? [node.refId] : []), ...(canonical?.aliases ?? [])], excluded);
  }));
  const visibleNodes = map.nodes.filter((_node, index) => allowed[index]);
  const visibleIds = new Set(visibleNodes.map(node => node.id));
  const visibleMap = { ...map, nodes: visibleNodes,
    edges: map.edges.filter(edge => visibleIds.has(edge.sourceId) && visibleIds.has(edge.targetId)) };
  const outline = mapOutline(visibleMap, selectedId);
  const contents = await Promise.all(visibleNodes.map(async (n) => {
    try { return await loadCardText(db, n, excluded); } catch (error) {
      console.error('[canvas] card context unavailable:', error);
      return null;
    }
  }));
  const withText = visibleNodes
    .map((n, i) => ({ node: n, alias: `c${(i + 1).toString()}`, content: contents[i] ?? null }))
    .filter((c): c is { node: CanvasNode; alias: string; content: CardContent } => c.content !== null && c.content.text.trim() !== '');
  const total = withText.reduce((sum, c) => sum + c.content.text.length, 0);
  const share = Math.max(MIN_CARD_BUDGET, Math.floor(CANVAS_CONTEXT_BUDGET / Math.max(1, withText.length)));

  const sections = await Promise.all(withText.map(async ({ node, alias, content }) => {
    let body = content.text;
    let note = '';
    if (total > CANVAS_CONTEXT_BUDGET && body.length > share) {
      const { excerpt } = await selectRelevantExcerpt(body, `${question} ${node.label ?? ''}`, share, share);
      body = excerpt.length > share * MAX_SHARE_MULTIPLE ? excerpt.slice(0, share * MAX_SHARE_MULTIPLE) : excerpt;
      note = ' (excerpt — the parts most relevant to the question)';
    }
    return `### [${alias}] ${content.title} — ${content.kind}${note}\n${body}`;
  }));

  const text = [
    outline.text,
    ...visibleNodes.flatMap((n, i) => n.refId && !contents[i]?.text.trim() ? [`[c${i + 1}] Linked source text unavailable.`] : []),
    ...(visibleNodes.length !== map.nodes.length ? ['Some canvas cards are excluded from this conversation.'] : []),
    ...(sections.length > 0 ? ['', '## Content of the cards', ...sections] : []),
  ].join('\n');
  return { text, aliases: outline.aliases };
}
