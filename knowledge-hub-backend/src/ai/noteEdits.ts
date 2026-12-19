/**
 * ai/noteEdits.ts — edits Athena *proposes* to the Think note that is open
 * alongside the chat. Nothing here changes the saved note: proposals are
 * returned with the reply and applied through the protected live editor.
 * Explicitly requested previews remain manual; ordinary edit requests apply directly.
 */

import { scriptAnnotationRuns } from '../podcasts/scriptAnnotations.js';
import { replaceMatches } from '../utils/textMatches.js';
import { applyNoteEdits, inlineText as blockText } from '../utils/noteEditApplier.js';
import { JsonNoteEditor } from '../utils/jsonNoteEditor.js';
import { spokenWordCount } from './scriptLength.js';
import { draftRequestedInChat, requestsWholePieceRewrite, writingIntentText } from './dialoguePolicy.js';
import { parseScriptVisuals, visualSourceCurrent, type ScriptVisuals } from '../utils/scriptVisuals.js';
import { parseScriptDemo, type ScriptDemo } from '../utils/scriptDemo.js';
import { splitScriptTitle, type ScriptSectionBlock } from '../utils/scriptSections.js';

export type NoteEditAction =
  | 'append'           // add to the end of the note
  | 'prepend'          // add at the top (after the title heading)
  | 'add_to_section'   // add at the end of the section under `heading`
  | 'replace_section'  // replace the content under `heading` (heading kept unless markdown starts with one)
  | 'delete_section'   // remove `heading` and its content
  | 'replace_text'     // replace exact text `find` with `markdown`
  | 'replace_all'
  | 'format_blocks'    // change how existing blocks are styled (heading, list, quote…); never changes wording
  | 'replace_every'    // replace every exact occurrence of `find` with `markdown` throughout the note (title excluded)
  | 'move_section'     // move a heading and its content before another heading (or to the end); never changes wording
  | 'set_script_visuals' | 'set_script_demo' | 'set_script_direction';

export const NOTE_FORMAT_STYLES = ['paragraph', 'h1', 'h2', 'h3', 'bullet', 'numbered', 'checklist', 'quote'] as const;
export type NoteFormatStyle = typeof NOTE_FORMAT_STYLES[number];

export interface NoteBlockFormat { blockId: string; style: NoteFormatStyle; stripMarker?: boolean }

export interface NoteSectionMove { blockId: string; beforeId?: string }

export interface NoteEditProposal {
  /** Set by the server after checking the proposal against saved writing, never by the model. */
  expectedRevision?: number;
  delivery?: 'apply' | 'preview';
  action: NoteEditAction;
  heading?: string;
  find?: string;
  markdown?: string;
  summary: string;
  sectionId?: string;
  visuals?: ScriptVisuals;
  expectedVisuals?: string;
  demo?: ScriptDemo;
  expectedDemo?: string;
  direction?: string;
  expectedDirection?: string;
  layout?: Array<{ n: number; to?: number; as: NoteFormatStyle; stripMarker?: boolean }>;
  formats?: NoteBlockFormat[];
  move?: { n: number; before?: number };
  moves?: NoteSectionMove[];
  wholeWord?: boolean;
}

const ACTIONS: readonly NoteEditAction[] = ['append', 'prepend', 'add_to_section', 'replace_section', 'delete_section', 'replace_text', 'replace_all', 'format_blocks', 'move_section', 'replace_every'];
const FORMAT_OPERATION_LIMIT = 400;
const FORMAT_RANGE_LIMIT = 400;
const SUMMARY_CHARS = 200;
const LAYOUT_PREVIEW_CHARS = 80;
const SECTION_LABEL_CHARS = 80;
const HEADING_LEVELS = { default: 2, subheading: 3 };
const REPAIR_CONTEXT_CHARS = 24_000;
const REPAIR_MATCH_LIMIT = 12;
const REPAIR_PRECEDING_PARAGRAPHS = 3;
const REPAIR_FOLLOWING_PARAGRAPHS = 6;

function protectsNoteStructure(request: string): boolean {
  return /\b(?:keep|preserve|retain|restore|don['’]t change|do not change|without changing)\b[\s\S]{0,80}\b(?:formatting|format|structure|layout)\b/i.test(request);
}

export function allowsStructuralNoteEdits(message: string): boolean {
  const request = message.replace(/^\s*\[Viewing (?:note|document):[^\n]*\]\s*/i, '');
  if (protectsNoteStructure(request)) return false;
  return allowsFullNoteRewrite(request) || allowsScriptSectionDeletion(request)
    || /\b(?:rewrite|redraft|restructure|reformat|reorgani[sz]e|format|convert)\b|\b(?:add|insert|append|prepend|remove|delete)\b[\s\S]{0,80}\b(?:section|paragraph|heading|table|list|content)\b/i.test(request);
}

export function allowsFullNoteRewrite(message: string, editorialType?: string): boolean {
  const request = writingIntentText(message.replace(/^\s*\[Viewing (?:note|document):[^\n]*\]\s*/i, '').replace(/\n*\(Requested action[^)]*\)\s*$/i, '').trim());
  if (protectsNoteStructure(request) || draftRequestedInChat(request) || /\b(?:read[- ]only|hypothetically|suppose|what if|whether (?:to|you)|how (?:would|could|do) (?:you|i)|(?:don['’]?t|do not) (?:apply|touch|overwrite))\b/i.test(request)
    || /\b(?:no|not|never|don['’]?t|without|avoid)\s+(?:\w+\s+){0,5}(?:re-?writ|redraft|rework|recreat|regenerat|redo|restructur|reorgani[sz]|convert|turn|replac|start|begin|sav|edit|chang)/i.test(request)) return false;
  if (requestsWholePieceRewrite(request, editorialType)) return true;
  return /\b(?:rewrite|redraft|recreate|regenerate|redo|restructure|reorgani[sz]e|replace)\s+(?:(?:the|this|my|our)\s+)?(?:(?:whole|entire|full|complete)\s+)?(?:note|script|document)\b(?!['’]s|\s+(?:sections?|headings?|title|intro(?:duction)?|opening|ending|closing|conclusion|paragraphs?|parts?|chapters?|summary|outro)\b)/i.test(request)
    || /\b(?:turn|convert)\s+(?:(?:the|this|my|our)\s+)?(?:(?:whole|entire|full|complete)\s+)?(?:note|script|document)\s+(?:into|to)\b/i.test(request)
    || /\b(?:whole|entire|full|complete)\s+(?:note|script|document)\s+(?:rewrite|redraft|replacement)\b/i.test(request);
}

export function allowsScriptSectionDeletion(message: string): boolean {
  const request = message.replace(/^\s*\[Viewing (?:note|document):[^\n]*\]\s*/i, '');
  if (protectsNoteStructure(request) || /\b(?:not|never|don['’]t|without|avoid)\s+(?:\w+\s+){0,3}(?:remov|delet|drop|cut)/i.test(request)) return false;
  const [, target] = /\b(?:remove|delete|drop|cut)\s+([^.!?\n]{0,60}?)\b(?:sections?|chapters?|parts?)\b(?!['’]s|\s+(?:heading|title|intro|opening|ending|paragraph|text|line|reference)\b)/i.exec(request) ?? [];
  return (target !== undefined && !/\b(?:from|in|within|of|words?|sentences?|paragraphs?|lines?|references?)\b/i.test(target))
    || /\b(?:section|chapter|part)(?:\s+\d+)?\s+(?:(?:should|must|can)\s+be\s+)?(?:removed|deleted|dropped|cut)\b/i.test(request);
}

export function isNoteEditRepairRequest(message: string, recentText: string): boolean {
  return /\b(?:do|fix|correct|repair)\s+(?:it|this|that)\s+(?:properly|correctly)|\b(?:restore|preserve|keep)\s+(?:the\s+)?(?:original|existing|previous)\s+(?:formatting|format|title)\b/i.test(message)
    && /\b(?:note|formatting|rewrite|preview|title|Apply)\b/i.test(recentText);
}

/** Validates the model's proposed edits; returns cleaned edits plus any problems to report back. */
export function validateNoteEdits(raw: unknown): { edits: NoteEditProposal[]; problems: string[] } {
  const list = Array.isArray(raw) ? raw : [];
  const edits: NoteEditProposal[] = [];
  const problems: string[] = [];
  list.forEach((item, i) => {
    const e = (item ?? {}) as Record<string, unknown>;
    const action = ACTIONS.find((a) => a === e['action']);
    const str = (k: string): string | undefined => (typeof e[k] === 'string' && e[k].trim() !== '' ? e[k] : undefined);
    const heading = str('heading');
    const find = str('find');
    const markdown = str('markdown');
    const sectionId = str('sectionId');
    const summary = (str('summary') ?? action ?? 'Edit').slice(0, SUMMARY_CHARS);
    if (action === undefined) { problems.push(`edit ${String(i + 1)}: unknown action`); return; }
    const sectionActions = new Set<NoteEditAction>(['add_to_section', 'replace_section', 'delete_section', 'replace_text']);
    if (sectionId !== undefined && !sectionActions.has(action)) {
      problems.push(`edit ${String(i + 1)}: sectionId is supported only for section-targeted text edits`); return;
    }
    if ((action === 'add_to_section' || action === 'replace_section' || action === 'delete_section') && heading === undefined && sectionId === undefined) {
      problems.push(`edit ${String(i + 1)}: "${action}" needs the exact heading text`); return;
    }
    if (action === 'replace_text' && (find === undefined || markdown === undefined)) {
      problems.push(`edit ${String(i + 1)}: replace_text needs "find" (exact existing text) and "markdown" (replacement). To add new content instead, use action "append" (end of note) or "add_to_section" with just "markdown"`); return;
    }
    if (action === 'format_blocks') {
      const items: unknown[] = Array.isArray(e['layout']) ? e['layout'] : [];
      const layout = items.flatMap((raw: unknown) => {
        const op = (raw ?? {}) as Record<string, unknown>;
        const style = NOTE_FORMAT_STYLES.find(candidate => candidate === op['as']);
        const n = typeof op['n'] === 'number' && Number.isSafeInteger(op['n']) ? op['n'] : -1;
        const to = op['to'] ?? n;
        if (typeof to !== 'number' || !Number.isSafeInteger(to)) return [];
        return style && n >= 0 && to >= n && to - n < FORMAT_RANGE_LIMIT
          ? [{ n, to, as: style, ...(op['stripMarker'] === true && { stripMarker: true }) }] : [];
      });
      if (layout.length === 0 || layout.length !== items.length || layout.length > FORMAT_OPERATION_LIMIT) {
        problems.push(`edit ${String(i + 1)}: format_blocks needs 1-${String(FORMAT_OPERATION_LIMIT)} "layout" items like {"n": 12, "as": "h2"} using block numbers from read_note_layout (as: ${NOTE_FORMAT_STYLES.join(', ')}; "to" optional inclusive end of a range of at most ${String(FORMAT_RANGE_LIMIT)} blocks)`);
        return;
      }
      edits.push({ action, summary, layout });
      return;
    }
    if (action === 'replace_every') {
      const replacement = typeof e['markdown'] === 'string' ? e['markdown'] : undefined;
      if (find === undefined || replacement === undefined || find === replacement) {
        problems.push(`edit ${String(i + 1)}: replace_every needs "find" (the exact text to change everywhere) and "markdown" (the plain replacement text, different from find)`); return;
      }
      if (/[\r\n]/.test(find) || /[\r\n]/.test(replacement)) {
        problems.push(`edit ${String(i + 1)}: replace_every works on text within a single paragraph; "find" and "markdown" cannot contain line breaks`); return;
      }
      edits.push({ action, summary, find, markdown: replacement, ...(e['wholeWord'] === true && { wholeWord: true }) });
      return;
    }
    if (action === 'move_section') {
      const n = typeof e['n'] === 'number' && Number.isInteger(e['n']) ? e['n'] : -1;
      const before = typeof e['before'] === 'number' && Number.isInteger(e['before']) ? e['before'] : undefined;
      if (n < 0 || (e['before'] !== undefined && e['before'] !== null && before === undefined)) {
        problems.push(`edit ${String(i + 1)}: move_section needs "n" (heading block number from read_note_layout) and optionally "before" (the heading block number to place it in front of; omit to move it to the end of the note)`);
        return;
      }
      edits.push({ action, summary, move: { n, ...(before !== undefined && { before }) } });
      return;
    }
    if (action !== 'delete_section' && action !== 'replace_text' && markdown === undefined) {
      problems.push(`edit ${String(i + 1)}: "${action}" needs "markdown" content`); return;
    }
    edits.push({
      action,
      summary,
      ...(heading !== undefined && { heading: heading.trim() }),
      ...(sectionId !== undefined && { sectionId: sectionId.trim() }),
      ...(find !== undefined && { find }),
      ...(markdown !== undefined && { markdown }),
    });
  });
  return { edits, problems };
}

// ── Checking proposals against the note as saved ─────────────────────────────
// Mirrors the matching in the web app's noteEditApplier, so anything that
// passes here can be applied when the user clicks Apply.

interface NoteBlock { id?: string; type?: string; props?: { level?: number; scriptSection?: boolean }; content?: unknown; children?: NoteBlock[] }

function norm(s: string): string {
  return s.toLowerCase().replace(/^#+\s*/, '').replace(/[“”"'’:.\-–—*_`]/g, '').replace(/\s+/g, ' ').trim();
}

function flattenBlocks(blocks: NoteBlock[]): NoteBlock[] {
  return blocks.flatMap((b) => [b, ...flattenBlocks(Array.isArray(b.children) ? b.children : [])]);
}

/** Text of every table cell: tables hold their text outside `content` arrays, so find/replace must look here too. */
function tableCellTexts(blocks: NoteBlock[]): string[] {
  return flattenBlocks(blocks).flatMap((b) => {
    const content = b.content as { type?: string; rows?: Array<{ cells?: unknown[] }> } | undefined;
    if (!content || Array.isArray(content) || content.type !== 'tableContent' || !Array.isArray(content.rows)) return [];
    return content.rows.flatMap((row) => (row.cells ?? []).map((cell) =>
      blockText({ content: Array.isArray(cell) ? cell : (cell as { content?: unknown }).content })));
  });
}

/** Every text unit a find/replace edit can match: block text first (indices match flattenBlocks), then table cells. */
function searchableTexts(blocks: NoteBlock[]): string[] {
  return [...flattenBlocks(blocks).map(block => blockText(block)), ...tableCellTexts(blocks)];
}

const FORMATTABLE_TYPES = new Set(['paragraph', 'heading', 'bulletListItem', 'numberedListItem', 'checkListItem', 'quote']);
const LAYOUT_CODES: Record<string, string> = { paragraph: 'p', bulletListItem: 'ul', numberedListItem: 'ol', checkListItem: 'chk', quote: 'q' };
const STYLE_OF_TYPE = (block: NoteBlock): NoteFormatStyle | null => {
  switch (block.type) {
    case 'paragraph': return 'paragraph';
    case 'heading': return block.props?.level === 1 ? 'h1' : block.props?.level === HEADING_LEVELS.subheading ? 'h3' : 'h2';
    case 'bulletListItem': return 'bullet';
    case 'numberedListItem': return 'numbered';
    case 'checkListItem': return 'checklist';
    case 'quote': return 'quote';
    default: return null;
  }
};

/** A bounded page of the note's blocks with stable numbers, for formatting-only edits. */
export function noteLayoutPage(blocks: NoteBlock[], offset: number, limit: number, headingsOnly = false): {
  total: number; blocks: string[]; nextOffset: number | null;
} {
  const flat = flattenBlocks(blocks);
  const rows: string[] = [];
  let next: number | null = null;
  for (let n = Math.max(0, offset); n < flat.length; n++) {
    const block = flat[n]!;
    const text = blockText(block).trim();
    if (!text || (headingsOnly && block.type !== 'heading')) continue;
    if (rows.length >= limit) { next = n; break; }
    const type = block.type === 'heading' ? `h${String(block.props?.level ?? 1)}` : LAYOUT_CODES[block.type ?? ''] ?? block.type ?? '?';
    rows.push(`${String(n)}|${type}|${String(text.length)}|${text.replace(/\s+/g, ' ').slice(0, LAYOUT_PREVIEW_CHARS)}`);
  }
  return { total: flat.length, blocks: rows, nextOffset: next };
}

/** Resolves block numbers to block ids. Formatting never changes wording, so these edits need no content review. */
export function resolveFormatEdits(edits: NoteEditProposal[], blocks: NoteBlock[]): { edits: NoteEditProposal[]; problems: string[] } {
  const flat = flattenBlocks(blocks);
  const title = blocks.find(block => block.type === 'heading' && blockText(block).trim());
  const problems: string[] = [];
  const resolved = edits.map((edit, index) => {
    if (edit.action !== 'format_blocks') return edit;
    const formats = new Map<string, NoteBlockFormat>();
    for (const op of edit.layout ?? []) {
      for (let n = op.n; n <= (op.to ?? op.n); n++) {
        const block = flat[n];
        if (!block) { problems.push(`edit ${String(index + 1)}: there is no block number ${String(n)}`); break; }
        if (!blockText(block).trim()) continue;
        if (block === title || !block.id || !FORMATTABLE_TYPES.has(block.type ?? '') || block.props?.scriptSection) continue;
        if (STYLE_OF_TYPE(block) === op.as && !op.stripMarker) continue;
        formats.set(block.id, { blockId: block.id, style: op.as, ...(op.stripMarker && { stripMarker: true }) });
      }
    }
    const result = { ...edit, formats: [...formats.values()] };
    delete result.layout;
    return result;
  });
  if (problems.length === 0 && resolved.every(edit => edit.action === 'format_blocks' && edit.formats?.length === 0)) {
    problems.push('every block in that layout already has the requested style, so there is nothing to change');
  }
  return { edits: resolved.filter(edit => edit.action !== 'format_blocks' || (edit.formats?.length ?? 0) > 0), problems };
}

/**
 * Resolves heading block numbers to block ids for move_section. Reordering never changes wording,
 * so these edits need no content review. Numbers refer to the saved note, ids are what the editor uses.
 */
export function resolveMoveEdits(edits: NoteEditProposal[], blocks: NoteBlock[]): { edits: NoteEditProposal[]; problems: string[] } {
  const flat = flattenBlocks(blocks);
  const title = blocks.find(block => block.type === 'heading' && blockText(block).trim());
  const problems: string[] = [];
  const topHeading = (n: number, index: number, what: string): NoteBlock | undefined => {
    const block = flat[n];
    if (!block) { problems.push(`edit ${String(index + 1)}: there is no block number ${String(n)}`); return undefined; }
    if (block.type !== 'heading' || !block.id || !blocks.includes(block) || block.props?.scriptSection) {
      problems.push(`edit ${String(index + 1)}: block ${String(n)} is not a top-level heading, so it cannot be ${what}. Use heading numbers from read_note_layout with headingsOnly`);
      return undefined;
    }
    return block;
  };
  const resolved = edits.map((edit, index) => {
    if (edit.action !== 'move_section' || !edit.move) return edit;
    const head = topHeading(edit.move.n, index, 'moved');
    const target = edit.move.before === undefined ? undefined : topHeading(edit.move.before, index, 'a destination');
    if (!head || (edit.move.before !== undefined && !target)) return edit;
    if (head === title) { problems.push(`edit ${String(index + 1)}: the note title cannot be moved`); return edit; }
    if (target === title) { problems.push(`edit ${String(index + 1)}: nothing can be placed before the note title`); return edit; }
    const start = blocks.indexOf(head);
    const level = head.props?.level ?? 1;
    let end = start + 1;
    while (end < blocks.length && !(blocks[end]!.type === 'heading' && (blocks[end]!.props?.level ?? 1) <= level)) end++;
    const targetAt = target ? blocks.indexOf(target) : -1;
    if (targetAt >= start && targetAt < end) { problems.push(`edit ${String(index + 1)}: a section cannot be moved into itself`); return edit; }
    const result = { ...edit, moves: [{ blockId: head.id ?? '', ...(target?.id && { beforeId: target.id }) }] };
    delete result.move;
    return result;
  });
  return { edits: resolved, problems };
}

/** The note's top-level headings, as the applier sees them. */
export function noteHeadings(blocks: NoteBlock[]): string[] {
  return blocks.filter((b) => b.type === 'heading').map(block =>
    `${blockText(block)}${block.props?.scriptSection && block.id ? ` [sectionId: ${block.id}]` : ''}`)
    .filter((t) => t.trim() !== '');
}

/** Keep both grouped and flat Script bodies in scope until the next card. */
function targetedBlocks(blocks: NoteBlock[], edits: NoteEditProposal[], originalIds?: ReadonlySet<string>): NoteBlock[] {
  if (!edits.length || edits.some(edit => !edit.sectionId)) return blocks;
  const ids = new Set(edits.map(edit => edit.sectionId));
  let selected = false;
  return blocks.filter(block => {
    if (block.type === 'heading' && block.props?.scriptSection) {
      selected = ids.has(block.id) || (originalIds !== undefined && !!block.id && !originalIds.has(block.id));
    }
    return selected;
  });
}

export function noteEditRepairContext(blocks: NoteBlock[], edits: NoteEditProposal[]): { paragraphs: string[]; partial: boolean } {
  const texts = searchableTexts(targetedBlocks(blocks, edits)).filter(text => text.trim());
  if (texts.reduce((sum, text) => sum + text.length, 0) <= REPAIR_CONTEXT_CHARS) return { paragraphs: texts, partial: false };
  const terms = edits.flatMap(edit => (edit.find ?? edit.heading ?? '').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []);
  const ranked = texts.map((text, index) => ({ index, score: terms.reduce((sum, term) => sum + Number(text.toLowerCase().includes(term)), 0) }))
    .filter(row => row.score > 0).sort((a, b) => b.score - a.score || a.index - b.index).slice(0, REPAIR_MATCH_LIMIT);
  const indices = new Set<number>();
  for (const row of ranked) for (let index = Math.max(0, row.index - REPAIR_PRECEDING_PARAGRAPHS);
    index <= Math.min(texts.length - 1, row.index + REPAIR_FOLLOWING_PARAGRAPHS); index++) indices.add(index);
  const selected = indices.size ? [...indices].sort((a, b) => a - b).map(index => texts[index]!) : texts;
  const paragraphs: string[] = [];
  let chars = 0;
  for (const text of selected) {
    if (chars + text.length > REPAIR_CONTEXT_CHARS) break;
    paragraphs.push(text);
    chars += text.length;
  }
  return { paragraphs, partial: paragraphs.length !== texts.length };
}

export function scriptSectionReviewContext(blocks: NoteBlock[]): {
  headings: string[];
  sections: Array<{ heading: string; content: string }>;
  partial: boolean;
} {
  const headings: string[] = [];
  const sections: Array<{ heading: string; content: string }> = [];
  let current: { heading: string; content: string } | undefined;
  let remaining = REPAIR_CONTEXT_CHARS;
  let partial = false;
  for (const block of flattenBlocks(blocks)) {
    if (block.type === 'heading' && block.props?.scriptSection) {
      const heading = blockText(block).trim();
      headings.push(heading);
      current = { heading, content: '' };
      if (!partial) sections.push(current);
      continue;
    }
    if (!current || partial) continue;
    const text = blockText(block);
    if (!text.trim()) continue;
    const line = current.content ? `\n${text}` : text;
    partial = line.length > remaining;
    const included = line.slice(0, remaining);
    current.content += included;
    remaining -= included.length;
  }
  return { headings, sections, partial };
}

/**
 * Problems with proposed edits against the note's current blocks: section
 * headings that aren't in the note, and "find" text that isn't in it.
 */
/** Headings written in a block of markdown ("## Title" lines), in order. */
function markdownHeadings(markdown: string | undefined): string[] {
  return (markdown ?? '').split('\n').map((l) => /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(l)?.[1]).filter((h): h is string => h !== undefined).map((h) => norm(h));
}

/**
 * The heading that body edits must not change: a note's first heading is its title. In a script with section cards
 * only a standalone Script title counts, so its first section can be edited like the rest.
 */
function titleHeading(blocks: NoteBlock[], script: boolean): NoteBlock | undefined {
  if (script && blocks.some(block => block.props?.scriptSection)) return splitScriptTitle(blocks as ScriptSectionBlock[]).title[0];
  return blocks.find(block => block.type === 'heading' && blockText(block).trim());
}

/**
 * Problems with proposed edits against the note's current blocks: section headings that aren't in
 * the note, and "find" text that isn't in it. Edits apply in order, so each is checked against the
 * note as the EARLIER edits will have left it — a section renamed or added by edit 1 can be the
 * target of edit 2, and one removed by edit 1 can't.
 */
export function checkEditsAgainstNote(edits: NoteEditProposal[], blocks: NoteBlock[], alreadyProposed = 0, script = false): string[] {
  if (edits.some(edit => edit.sectionId !== undefined && !edit.action.startsWith('set_script_'))) {
    if (!script) return ['Stable section IDs are supported only for Script sections.'];
    return projectScriptEdits(edits, blocks).failed;
  }
  let headings = blocks.filter(block => block.type === 'heading').map(block => norm(blockText(block))).filter(Boolean);
  let texts = searchableTexts(blocks);
  const problems: string[] = [];
  const title = titleHeading(blocks, script);
  const titleIndex = title === undefined ? -1 : flattenBlocks(blocks).indexOf(title);
  // `alreadyProposed` edits (earlier calls this turn) shape the headings but aren't reported on again; numbering restarts after them.
  const label = (i: number): string => String(i - alreadyProposed + 1);
  const hasHeading = (target: string): boolean => headings.some((h) => h === target || h.includes(target) || (target.includes(h) && h !== ''));
  edits.forEach((e, i) => {
    if (e.action === 'format_blocks' || e.action === 'move_section') return;
    if (e.action === 'replace_every') {
      let found = 0;
      texts = texts.map((text, index) => {
        if (index === titleIndex) return text;
        const result = replaceMatches(text, e.find ?? '', e.markdown ?? '', e.wholeWord === true);
        found += result.count;
        return result.text;
      });
      if (found === 0 && i >= alreadyProposed) problems.push(`edit ${label(i)}: "${e.find ?? ''}" does not appear in the note${e.wholeWord ? ' as a whole word' : ''} (matching is exact and case-sensitive)`);
      return;
    }
    if (e.action === 'set_script_visuals') {
      const section = blocks.find(block => block.id === e.sectionId && block.props?.scriptSection);
      if (!script || !section || !e.visuals) {
        problems.push(`edit ${label(i)}: the visual source section is unavailable`);
      } else {
        try { parseScriptVisuals(e.visuals, visualSourceCurrent(e.visuals.source, section) ? section : undefined); }
        catch (error) { problems.push(error instanceof Error ? error.message : 'Invalid visuals'); }
      }
      return;
    }
    if (e.action === 'set_script_demo') {
      const section = blocks.find(block => block.id === e.sectionId && block.props?.scriptSection);
      if (!script || !section || !e.demo) problems.push(`edit ${label(i)}: the demo source section is unavailable`);
      else {
        try { parseScriptDemo(e.demo, section); }
        catch (error) { problems.push(error instanceof Error ? error.message : 'Invalid demo cues'); }
      }
      return;
    }
    const markdown = script && e.markdown !== undefined
      ? scriptAnnotationRuns(e.markdown).map(run => run.cue ? `[${run.cue}]` : run.text).join('') : e.markdown;
    const n = label(i);
    const reported = i >= alreadyProposed;
    const wanted = e.heading !== undefined ? norm(e.heading) : '';
    if (reported && title !== undefined
      && (e.action === 'replace_text' && e.find !== undefined && blockText(title).includes(e.find)
        || ['replace_section', 'delete_section'].includes(e.action) && wanted === norm(blockText(title)))) {
      problems.push(`edit ${n}: body edits must preserve the title heading; edit the note title directly to rename it`);
    }
    if (reported && e.action === 'replace_text' && /[\r\n]/.test(e.markdown ?? '')) {
      problems.push(`edit ${n}: replace_text must contain plain replacement text within the existing paragraph, not multiple paragraphs. To add new paragraphs, lists or sections use add_to_section (with the exact heading) or append instead`);
    }
    const isLabel = e.action === 'add_to_section' && texts.some(t => t.length <= SECTION_LABEL_CHARS && norm(t) === wanted);
    if (reported && wanted !== '' && (e.action === 'add_to_section' || e.action === 'replace_section' || e.action === 'delete_section') && !hasHeading(wanted) && !isLabel) {
      problems.push(`edit ${n}: there is no heading "${e.heading ?? ''}" in the note${i > 0 ? ' (as it will be after the edits before this one)' : ''}`);
    }
    if (e.action === 'replace_text' && e.find !== undefined) {
      const find = e.find;
      const matches = texts.filter(t => t.includes(find));
      if (matches.length !== 1 || matches[0]?.indexOf(find) !== matches[0]?.lastIndexOf(find)) {
        if (reported) problems.push(`edit ${n}: "find" must match exactly once in a single paragraph or list item; copy a unique passage from the note`);
      } else {
        texts = texts.map(text => text.includes(find) ? text.replace(find, () => markdown ?? '') : text);
      }
    }
    // Carry this edit's effect on the headings forward.
    const written = markdownHeadings(e.markdown);
    if (e.action === 'replace_all') {
      headings = written;
      texts = (markdown ?? '').split('\n').filter((l) => l.trim() !== '');
    } else if (e.action === 'replace_section' && wanted !== '') {
      const at = headings.findIndex((h) => h === wanted || h.includes(wanted) || (wanted.includes(h) && h !== ''));
      // A replacement that brings its own heading replaces the heading too; otherwise the heading stays.
      if (at >= 0 && written.length > 0 && !written.includes(wanted)) headings.splice(at, 1, ...written);
      else if (written.length > 0) headings.push(...written.filter((h) => !headings.includes(h)));
    } else if (e.action === 'delete_section' && wanted !== '') {
      headings = headings.filter((h) => !(h === wanted || h.includes(wanted)));
    } else if (written.length > 0) {
      headings.push(...written);
    }
    if (e.action !== 'replace_all' && e.action !== 'replace_text' && markdown !== undefined) texts = [...texts, ...markdown.split('\n').filter((l) => l.trim() !== '')];
  });
  return problems;
}

/** How many places each replace_every edit will change, applying the edits in order. */
export function countReplaceEvery(edits: NoteEditProposal[], blocks: NoteBlock[], script = false): Array<{ find: string; count: number }> {
  const title = titleHeading(blocks, script);
  let texts = [...flattenBlocks(blocks).filter(block => block !== title).map(block => blockText(block)), ...tableCellTexts(blocks)];
  const counts: Array<{ find: string; count: number }> = [];
  for (const edit of edits) {
    if (edit.action !== 'replace_every') continue;
    let count = 0;
    texts = texts.map(text => {
      const result = replaceMatches(text, edit.find ?? '', edit.markdown ?? '', edit.wholeWord === true);
      count += result.count;
      return result.text;
    });
    counts.push({ find: edit.find ?? '', count });
  }
  return counts;
}

/** Project on a copy so review and timing see the same ordered changes as the editor, including repeated headings. */
export function projectScriptEdits(edits: NoteEditProposal[], blocks: NoteBlock[], targeted = false): { markdown: string; words: number; failed: string[] } {
  const editor = new JsonNoteEditor(blocks);
  const originalIds = targeted ? new Set(editor.document.map(block => block.id)) : undefined;
  const { failed } = applyNoteEdits(editor, edits, { script: true });
  if (failed.length) return { markdown: '', words: 0, failed };
  const words = flattenBlocks(editor.document).filter(block => block.type !== 'heading')
    .reduce((sum, block) => sum + spokenWordCount(blockText(block)), 0);
  const reviewBlocks = targeted ? targetedBlocks(editor.document, edits, originalIds) : editor.document;
  return { markdown: projectedNoteMarkdown([], reviewBlocks), words, failed };
}

/** Approximate markdown of the whole note once these edits apply, so the finished piece can be reviewed as a reader sees it. */
export function projectedNoteMarkdown(edits: NoteEditProposal[], blocks: NoteBlock[]): string {
  const heading = (line: string): number => /^(#{1,6})\s/.exec(line)?.[1]?.length ?? 0;
  const title = titleHeading(blocks, blocks.some(block => block.props?.scriptSection));
  const titleLine = title ? `${'#'.repeat(title.props?.level ?? HEADING_LEVELS.default)} ${blockText(title)}` : undefined;
  let lines = flattenBlocks(blocks).map(block => block.type === 'heading'
    ? `${'#'.repeat(block.props?.level ?? HEADING_LEVELS.default)} ${blockText(block)}` : blockText(block)).filter(line => line.trim());
  const section = (title: string | undefined): [number, number] | null => {
    if (!title) return null;
    const start = lines.findIndex(line => heading(line) > 0 && norm(line) === norm(title));
    if (start < 0) return null;
    const level = heading(lines[start] ?? '');
    const next = lines.findIndex((line, index) => index > start && heading(line) > 0 && heading(line) <= level);
    return [start, next < 0 ? lines.length : next];
  };
  for (const edit of edits) {
    const added = (edit.markdown ?? '').split('\n').filter(line => line.trim());
    const range = section(edit.heading);
    if (edit.action === 'replace_all') lines = added;
    else if (edit.action === 'append') lines.push(...added);
    else if (edit.action === 'prepend') lines.unshift(...added);
    else if (edit.action === 'add_to_section') lines.splice(range ? range[1] : lines.length, 0, ...added);
    else if (edit.action === 'replace_section') {
      if (range) lines.splice(range[0] + (heading(added[0] ?? '') ? 0 : 1), range[1] - range[0] - (heading(added[0] ?? '') ? 0 : 1), ...added);
      else lines.push(...added);
    } else if (edit.action === 'delete_section' && range) lines.splice(range[0], range[1] - range[0]);
    else if (edit.action === 'replace_every' && edit.find) {
      const titleIndex = titleLine === undefined ? -1 : lines.indexOf(titleLine);
      const find = edit.find;
      lines = lines.map((line, index) => index === titleIndex ? line
        : replaceMatches(line, find, edit.markdown ?? '', edit.wholeWord === true).text);
    } else if (edit.action === 'replace_text' && edit.find) {
      lines = lines.join('\n').replace(edit.find, () => edit.markdown ?? '').split('\n');
    }
  }
  return lines.join('\n\n');
}
