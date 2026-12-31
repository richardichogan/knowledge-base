/**
 * utils/noteEditApplier.ts — applies edits Athena proposed to a note. The
 * browser runs it inside the live BlockNote editor (so typing and autosave
 * never clash and the whole set is one undo step); background chat tasks run
 * it on the server against a JSON copy of the note. Sections are located by
 * heading text, tolerant of case, punctuation and "#" prefixes.
 */
import { nextMatch, tableRowSpan, tableRowSpanOffset } from './textMatches.js';
import { passageTagKeys } from './passageTagModel.js';
import { scriptInlineContent } from '../podcasts/scriptAnnotations.js';
import { scriptNoteBlocks, scriptSectionMarkdown } from './scriptNoteContent.js';
import { DEFAULT_SCRIPT_PACE, groupScriptSections, scriptPace, scriptSectionLocked, validScriptPace, mergeEmptyScriptSections, ungroupScriptSections, SCRIPT_KINDS, SCRIPT_THEMES, splitScriptSectionTail, splitScriptTitle, type ScriptSectionBlock as Block } from './scriptSections.js';
import { parseScriptVisuals, scriptThemeOf, visualSourceCurrent, type ScriptVisuals } from './scriptVisuals.js';
import { parseScriptDemo, type ScriptDemo } from './scriptDemo.js';
import { parseScriptDirection } from './scriptDirections.js';

const LABEL_LIMIT = 80;
const SECTION_LEVEL = 2;

interface Inline {
  type: string;
  text?: string;
  styles?: Record<string, string | boolean>;
  props?: Record<string, unknown>;
  content?: unknown;
}

function inlineItems(value: unknown): value is Inline[] {
  return Array.isArray(value) && value.every((item: unknown) => {
    if (!item || typeof item !== 'object' || !('type' in item) || typeof item.type !== 'string') return false;
    if ('text' in item && typeof item.text !== 'string') return false;
    if ('props' in item && (!item.props || typeof item.props !== 'object' || Array.isArray(item.props))) return false;
    if (!('styles' in item)) return true;
    return !!item.styles && typeof item.styles === 'object' && !Array.isArray(item.styles)
      && Object.values(item.styles).every((style: unknown) => typeof style === 'boolean' || typeof style === 'string');
  });
}

/** Existing edits address a stable block. Newly parsed or inserted blocks may not have IDs yet. */
export interface EditorBlock extends Block {
  id: string;
  children?: EditorBlock[];
}

/** The editor operations the applier needs: BlockNote's own API, or the server's JSON stand-in. */
export interface NoteEditTarget {
  readonly document: EditorBlock[];
  resolveMention?(mention: unknown): string | undefined;
  updateBlock(block: EditorBlock, update: Partial<Block>): unknown;
  insertBlocks(blocks: Block[], reference: EditorBlock | undefined, placement: 'before' | 'after'): unknown;
  replaceBlocks(remove: EditorBlock[], insert: Block[]): unknown;
  removeBlocks(blocks: EditorBlock[]): unknown;
  tryParseMarkdownToBlocks(markdown: string): Block[];
  transact?(run: () => void): void;
}

/** One edit Athena proposed; both the web NoteEdit and the server proposal fit this shape. */
export interface ApplicableNoteEdit {
  action: string;
  heading?: string | undefined;
  find?: string | undefined;
  markdown?: string | undefined;
  summary: string;
  sectionId?: string | undefined;
  visuals?: ScriptVisuals | undefined;
  expectedVisuals?: string | undefined;
  demo?: ScriptDemo | undefined;
  expectedDemo?: string | undefined;
  direction?: string | undefined;
  expectedDirection?: string | undefined;
  pace?: number | undefined;
  expectedPace?: number | undefined;
  locked?: boolean | undefined;
  expectedLocked?: boolean | undefined;
  formats?: Array<{ blockId: string; style: 'paragraph' | 'h1' | 'h2' | 'h3' | 'bullet' | 'numbered' | 'checklist' | 'quote'; stripMarker?: boolean | undefined }> | undefined;
  moves?: Array<{ blockId: string; beforeId?: string | undefined }> | undefined;
  wholeWord?: boolean | undefined;
}

/** What happened to each edit, for the task audit and Athena's receipt. */
export interface NoteEditOutcome { summary: string; outcome: 'applied' | 'skipped'; reason?: string }

type Editor = NoteEditTarget;
type NoteEdit = ApplicableNoteEdit;

export function inlineText(block: { content?: unknown } | undefined, resolveMention?: (mention: unknown) => string | undefined): string {
  const content: unknown = block?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((c: { type?: string; props?: { cue?: string; originalText?: string }; text?: string; content?: unknown }) =>
    c.type === 'scriptCue' ? `[${c.props?.cue === 'beat' ? 'beat' : 'pause'}]`
      : c.type === 'noteMention' || c.type === 'entityMention' ? resolveMention?.(c) ?? c.props?.originalText ?? ''
      : c.text ?? inlineText({ content: c.content }, resolveMention)).join('');
}

const isMention = (item: Inline): boolean => item.type === 'noteMention' || item.type === 'entityMention';

/** Splits replacement text where it still names an item the replaced passage linked, so those links survive the edit. */
function withCarriedMentions(replacement: string, carried: { label: string; item: Inline }[], text: (value: string) => Inline[]): Inline[] {
  if (carried.length === 0) return text(replacement);
  const waiting = [...carried];
  const labels = [...new Set(carried.map(({ label }) => label))].sort((a, b) => b.length - a.length)
    .map(label => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const parts: Inline[] = [];
  let cursor = 0;
  for (const match of replacement.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_])(?:${labels.join('|')})(?![\\p{L}\\p{N}_])`, 'gu'))) {
    const at = waiting.findIndex(({ label }) => label === match[0]);
    if (at < 0) continue;
    if (match.index > cursor) parts.push(...text(replacement.slice(cursor, match.index)));
    parts.push(waiting.splice(at, 1)[0]!.item);
    cursor = match.index + match[0].length;
  }
  if (cursor < replacement.length || parts.length === 0) parts.push(...text(replacement.slice(cursor)));
  return parts;
}

function replaceInlineText(content: Inline[], find: string, replacement: string, script = false, from = 0, wholeWord = false,
  resolveMention?: (mention: unknown) => string | undefined): Inline[] {
  const text = inlineText({ content }, resolveMention);
  const start = from > 0 || wholeWord ? nextMatch(text, find, wholeWord, from) : text.indexOf(find);
  const end = start + find.length;
  let offset = 0;
  let inserted = false;
  const carried: { label: string; item: Inline }[] = [];
  let position = 0;
  for (const item of content) {
    const label = inlineText({ content: [item] }, resolveMention);
    if (isMention(item) && label && position >= start && position + label.length <= end) carried.push({ label, item });
    position += label.length;
  }
  // A link's own text cannot hold a mention, so a replacement that starts inside one stays plain.
  const insertion = (styles: Record<string, string | boolean>, nested: boolean): Inline[] => {
    if (inserted) return [];
    inserted = true;
    return withCarriedMentions(replacement, nested ? [] : carried,
      value => script ? scriptInlineContent(value, styles) : value ? [{ type: 'text', text: value, styles }] : []);
  };
  const visit = (items: Inline[], nested = false): Inline[] => items.flatMap<Inline>(item => {
    if (item.type === 'link' && inlineItems(item.content)) {
      const linked = { ...item, content: visit(item.content, true) };
      // A link whose whole text was replaced elsewhere would stay behind as an invisible one.
      return inlineText({ content: [linked] }, resolveMention) === '' && inlineText({ content: [item] }, resolveMention) !== '' ? [] : [linked];
    }
    if (item.type === 'scriptCue') {
      const from = offset;
      offset += item.props?.cue === 'beat' ? '[beat]'.length : '[pause]'.length;
      if (offset <= start || from >= end) return [item];
      if (!script || from < start || offset > end) throw new Error('Select the whole delivery cue to replace it.');
      return insertion({}, nested);
    }
    if (isMention(item)) {
      const from = offset;
      const mentionText = resolveMention?.(item)
        ?? (typeof item.props?.originalText === 'string' ? item.props.originalText : '');
      offset += mentionText.length;
      if (offset <= start || from >= end || mentionText === '') return [item];
      const plain = (value: string): Inline[] => value ? [{ type: 'text', text: value, styles: {} }] : [];
      return [...plain(mentionText.slice(0, Math.max(0, start - from))), ...insertion({}, nested),
        ...plain(mentionText.slice(Math.max(0, end - from)))];
    }
    if (item.type !== 'text' || typeof item.text !== 'string') {
      throw new Error('This passage contains embedded content. Select a plain text passage instead.');
    }
    const from = offset;
    offset += item.text.length;
    if (offset <= start || from >= end) return [item];
    const prefix = item.text.slice(0, Math.max(0, start - from));
    const suffix = item.text.slice(Math.max(0, end - from));
    const insert = insertion(item.styles ?? {}, nested);
    return script || insert.some(isMention)
      ? [...(prefix ? [{ ...item, text: prefix }] : []), ...insert, ...(suffix ? [{ ...item, text: suffix }] : [])]
      : [{ ...item, text: prefix + insert.map(part => part.text ?? '').join('') + suffix }];
  });
  return visit(content);
}

function preservePassageTags(before: unknown, after: unknown): void {
  const remaining = passageTagKeys(after);
  if ([...passageTagKeys(before)].some(key => !remaining.has(key))) {
    throw new Error('This change would remove a tagged passage. Edit it directly in the note instead.');
  }
}

function norm(s: string): string {
  return s.toLowerCase().replace(/^#+\s*/, '').replace(/[“”"'’:.\-–—*_`]/g, '').replace(/\s+/g, ' ').trim();
}

function level(block: Block): number {
  return Number(block?.props?.level ?? 1);
}

/** Index of the heading matching `heading` among top-level blocks, or -1. */
function findHeading(blocks: Block[], heading: string, resolveMention?: (mention: unknown) => string | undefined, script = false): number {
  const target = norm(heading);
  if (!target) return -1;
  const headings = blocks.flatMap((block, index) => block.type === 'heading'
    ? [{ index, text: norm(inlineText(block, resolveMention)) }] : []);
  const exact = headings.filter(({ text }) => text === target);
  const matches = exact.length ? exact : headings.filter(({ text }) => text && (text.includes(target) || target.includes(text)));
  if (script && matches.length > 1) throw new Error('More than one heading matches. Use the stable Script section ID.');
  return matches[0]?.index ?? -1;
}

function findSection(blocks: Block[], edit: NoteEdit, script: boolean, resolveMention?: (mention: unknown) => string | undefined): number {
  if (edit.sectionId === undefined) return findHeading(blocks, edit.heading ?? '', resolveMention, script);
  if (!script) throw new Error('Stable section IDs are supported only for Script sections.');
  const index = blocks.findIndex(block => block.id === edit.sectionId && block.type === 'heading' && block.props?.scriptSection);
  if (index < 0) throw new Error('That Script section changed or was removed. Refresh the note and choose its current section.');
  return index;
}

/** A short paragraph used as a label (e.g. "Key points") in notes that have no real headings. */
function findLabel(blocks: Block[], heading: string, resolveMention?: (mention: unknown) => string | undefined): number {
  const target = norm(heading);
  if (target === '') return -1;
  return blocks.findIndex(b => b.type !== 'heading' && !/ListItem$/.test(String(b.type))
    && inlineText(b, resolveMention).length <= LABEL_LIMIT && norm(inlineText(b, resolveMention)) === target);
}

/** Last block of the list that directly follows the label at `i`, or the label itself. */
function labelEnd(blocks: EditorBlock[], i: number): EditorBlock {
  let end = blocks[i]!;
  for (let j = i + 1; j < blocks.length; j++) {
    const next = blocks[j]!;
    if (!/ListItem$/.test(next.type)) break;
    end = next;
  }
  return end;
}

/** Blocks after heading `i` up to (not including) the next heading of the same or higher level. */
function sectionBody(blocks: EditorBlock[], i: number): EditorBlock[] {
  const heading = blocks[i]!;
  const lvl = level(heading);
  const body: EditorBlock[] = [];
  for (let j = i + 1; j < blocks.length; j++) {
    const next = blocks[j]!;
    if (next.type === 'heading' && (heading.props?.scriptSection
      ? next.props?.scriptSection : level(next) <= lvl)) break;
    body.push(next);
  }
  return body;
}

export function flatten<T extends { children?: T[] }>(blocks: T[]): T[] {
  return blocks.flatMap(b => [b, ...flatten(Array.isArray(b.children) ? b.children : [])]);
}

type TableCell = { content?: Inline[] } | Inline[];
type TableRow = { cells: TableCell[] };

function isTableCell(cell: unknown): cell is TableCell {
  if (Array.isArray(cell)) return inlineItems(cell);
  return !!cell && typeof cell === 'object' && (!('content' in cell) || inlineItems(cell.content));
}

function tableRows(block: Block): TableRow[] | null {
  const content: unknown = block?.content;
  if (!content || typeof content !== 'object' || !('type' in content) || content.type !== 'tableContent') return null;
  if (!('rows' in content) || !Array.isArray(content.rows) || !content.rows.every((row: unknown): row is TableRow =>
    !!row && typeof row === 'object' && 'cells' in row && Array.isArray(row.cells) && row.cells.every(isTableCell))) {
    throw new Error('This table contains unsupported cells. Edit it directly in the note instead.');
  }
  return content.rows;
}

const cellInline = (cell: TableCell): Inline[] => Array.isArray(cell) ? cell : cell.content ?? [];

function occurrences(text: string, find: string): number {
  return find ? text.split(find).length - 1 : 0;
}

/** Number of times `find` occurs in table cells, which hold their text outside a block's inline content. */
function cellOccurrences(blocks: Block[], find: string, resolveMention?: (mention: unknown) => string | undefined): number {
  if (!find) return 0;
  return flatten(blocks).reduce((sum, block) => sum + (tableRows(block) ?? []).reduce((rowSum, row) =>
    rowSum + row.cells.reduce((cellSum, cell) => cellSum + occurrences(inlineText({ content: cellInline(cell) }, resolveMention), find), 0), 0), 0);
}

/** Rewrites table cells for which `change` returns new inline content; returns how many cells changed. */
function updateTableCells(editor: Editor, block: EditorBlock, change: (content: Inline[]) => Inline[] | undefined): number {
  const rows = tableRows(block);
  if (!rows) return 0;
  let changed = 0;
  const next = rows.map(row => ({ ...row, cells: row.cells.map(cell => {
    const updated = change(cellInline(cell));
    if (!updated) return cell;
    changed++;
    return Array.isArray(cell) ? updated : { ...cell, content: updated };
  }) }));
  if (changed > 0) editor.updateBlock(block, { content: { ...(block.content as object), rows: next } });
  return changed;
}

/**
 * Models often repeat the section heading as the first line of a section's
 * new content ("Background\nThe team…" or "## Background"). The heading is
 * already in the note, so drop that leading line.
 */
function withoutLeadingHeading(markdown: string, heading: string | undefined): string {
  if (heading === undefined) return markdown;
  const lines = markdown.replace(/^\s+/, '').split('\n');
  const first = (lines[0] ?? '').replace(/^\*\*(.*)\*\*$/, '$1');
  if (norm(first) !== norm(heading)) return markdown;
  return lines.slice(1).join('\n').replace(/^\s+/, '');
}

/**
 * Model output often uses single line breaks between what are meant to be
 * separate paragraphs ("Summary\nThis note…"), which Markdown joins into one.
 * Split them — except inside lists, tables, quotes and code blocks.
 */
function withParagraphBreaks(markdown: string): string {
  const lines = markdown.split('\n');
  const out: string[] = [];
  let inCode = false;
  const structural = (l: string): boolean => /^\s*([-*+]\s|\d+[.)]\s|\||>|#)/.test(l);
  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) inCode = !inCode;
    out.push(line);
    const next = lines[i + 1];
    if (!inCode && next !== undefined && line.trim() !== '' && next.trim() !== '' && !structural(line) && !structural(next)) {
      out.push('');
    }
  });
  return out.join('\n');
}

// Athena reads a source caption as "Source: …", so a paragraph written that way becomes one.
function sourceCaptions(blocks: Block[]): Block[] {
  return blocks.map(block => {
    if (block.type !== 'paragraph' || !inlineItems(block.content)) return block;
    const first = block.content[0];
    if (first?.type !== 'text' || typeof first.text !== 'string' || !/^Source:\s/.test(first.text)) return block;
    const text = first.text.replace(/^Source:\s+/, '');
    return { ...block, type: 'sourceCaption', props: {}, content: [...(text ? [{ ...first, text }] : []), ...block.content.slice(1)] };
  });
}

/**
 * The lines Athena is shown under each script section so she can identify it. They describe the note and are never
 * spoken text, so a copy of one in her markdown is left out instead of becoming a paragraph on the autocue.
 */
const SCRIPT_CONTEXT_LINES = /^[ \t]*\[(?:Script section id:|Linked presentation visuals available:|Presenter directions access failed:)[^\]\n]*\][ \t]*\r?\n?|^[ \t]*\[Presenter directions \(not spoken\):\r?\n[\s\S]*?\r?\n\][ \t]*\r?\n?/gm;

function parse(editor: Editor, markdown: string, script = false): Block[] {
  const source = script ? markdown.replace(SCRIPT_CONTEXT_LINES, '') : markdown;
  const blocks = sourceCaptions(editor.tryParseMarkdownToBlocks(withParagraphBreaks(source.trim())));
  if (!script) return blocks;
  // Every heading becomes a section card, stored at the level the editor gives its own cards.
  return (scriptNoteBlocks(blocks) as Block[]).map(block => block.type === 'heading'
    ? { ...block, props: { ...block.props, level: 2, scriptSection: true } } : block);
}

function validatedVisualEdit(blocks: EditorBlock[], edit: NoteEdit, script: boolean): { section: EditorBlock; visuals: ScriptVisuals } {
  const section = blocks.find(block => block.id === edit.sectionId && block.props?.scriptSection);
  if (!script || !section || !edit.visuals || (section.props?.scriptVisuals ?? '') !== edit.expectedVisuals) {
    throw new Error('The script section was removed or its visuals changed since this request. Nothing was overwritten; request an updated plan.');
  }
  // Editing the script never blocks its visuals: cues are checked against the text only while it is the text they were designed for.
  return { section, visuals: parseScriptVisuals(edit.visuals, visualSourceCurrent(edit.visuals.source, section) ? section : undefined) };
}

function validatedDemoEdit(blocks: EditorBlock[], edit: NoteEdit, script: boolean): { section: EditorBlock; demo: ScriptDemo } {
  const section = blocks.find(block => block.id === edit.sectionId && block.props?.scriptSection);
  if (!script || !section || !edit.demo || (section.props?.scriptDemo ?? '') !== edit.expectedDemo) {
    throw new Error('The script section or demo cues changed. Nothing was overwritten; review the current cues.');
  }
  return { section, demo: parseScriptDemo(edit.demo, section) };
}

function validatedScriptDirectionEdit(blocks: EditorBlock[], edit: NoteEdit, script: boolean): { section: EditorBlock; direction: string } {
  const section = blocks.find(block => block.id === edit.sectionId && block.props?.scriptSection);
  if (!script || !section || edit.direction === undefined
    || (section.props?.scriptDirection ?? '') !== edit.expectedDirection) {
    throw new Error('The script section or presenter directions changed. Nothing was overwritten; review the current directions.');
  }
  return { section, direction: parseScriptDirection(edit.direction) };
}

/** Storyboard settings: the script's speaking pace and whether one section's slides are locked. */
function validatedStoryboardEdit(blocks: EditorBlock[], edit: NoteEdit, script: boolean): { section?: EditorBlock; pace?: number } {
  if (!script || (edit.pace === undefined && edit.locked === undefined)) throw new Error('Choose a speaking pace or a section to lock or unlock.');
  const pace = edit.pace === undefined ? undefined : validScriptPace(edit.pace);
  if (pace !== undefined && scriptPace(blocks) !== edit.expectedPace) {
    throw new Error('The speaking pace changed since this request. Nothing was overwritten; read the storyboard again.');
  }
  if (edit.locked === undefined) return pace === undefined ? {} : { pace };
  const section = blocks.find(block => block.id === edit.sectionId && block.props?.scriptSection);
  if (!section || typeof edit.locked !== 'boolean' || scriptSectionLocked(section) !== edit.expectedLocked) {
    throw new Error('The script section was removed or its lock changed. Nothing was overwritten; read the storyboard again.');
  }
  return pace === undefined ? { section } : { section, pace };
}

const FORMAT_TARGETS: Record<NonNullable<NoteEdit['formats']>[number]['style'], { type: string; props: Record<string, unknown> }> = {
  paragraph: { type: 'paragraph', props: {} },
  h1: { type: 'heading', props: { level: 1 } },
  h2: { type: 'heading', props: { level: 2 } },
  h3: { type: 'heading', props: { level: 3 } },
  bullet: { type: 'bulletListItem', props: {} },
  numbered: { type: 'numberedListItem', props: {} },
  checklist: { type: 'checkListItem', props: { checked: false } },
  quote: { type: 'quote', props: {} },
};

/** Removes only a typed list marker from the start of a block; every other character stays. */
function stripLeadingMarker(content: Inline[]): Inline[] | undefined {
  const first = content[0];
  if (first?.type !== 'text' || typeof first.text !== 'string') return undefined;
  const text = first.text.replace(/^\s*(?:[-*•–]\s+|\d+[.)]\s+|\[[ xX]?\]\s+)/, '');
  return text === first.text ? undefined : [...(text ? [{ ...first, text }] : []), ...content.slice(1)];
}

function applyOne(editor: Editor, edit: NoteEdit, titleBlock: Block | undefined, script: boolean,
  resolveMention?: (mention: unknown) => string | undefined): void {
  const blocks = editor.document;
  const md = edit.markdown ?? '';
  const titleId = titleBlock?.id;
  switch (edit.action) {
    case 'set_script_visuals': {
      const { section, visuals } = validatedVisualEdit(blocks, edit, script);
      editor.updateBlock(section, { props: { ...section.props, scriptVisuals: JSON.stringify(visuals) } });
      return;
    }
    case 'set_script_demo': {
      const { section, demo } = validatedDemoEdit(blocks, edit, script);
      editor.updateBlock(section, { props: { ...section.props, scriptDemo: JSON.stringify(demo) } });
      return;
    }
    case 'set_script_direction': {
      const { section, direction } = validatedScriptDirectionEdit(blocks, edit, script);
      editor.updateBlock(section, { props: { ...section.props, scriptDirection: direction } });
      return;
    }
    case 'set_script_storyboard': {
      const { section, pace } = validatedStoryboardEdit(blocks, edit, script);
      if (pace !== undefined) {
        for (const block of editor.document) {
          if (block.type === 'heading' && block.props?.scriptSection) editor.updateBlock(block, { props: { ...block.props, scriptPace: pace } });
        }
      }
      if (section) {
        const current = editor.document.find(block => block.id === section.id) ?? section;
        editor.updateBlock(current, { props: { ...current.props, scriptLocked: edit.locked === true } });
      }
      return;
    }
    case 'append': {
      const appendTo = script ? splitScriptSectionTail(blocks).body : blocks;
      const last = appendTo[appendTo.length - 1];
      editor.insertBlocks(parse(editor, md, script), last, 'after');
      return;
    }
    case 'prepend': {
      // After the title heading if the note opens with one, else at the very top.
      const first = blocks[0];
      if (first?.type === 'heading') editor.insertBlocks(parse(editor, md, script), first, 'after');
      else editor.insertBlocks(parse(editor, md, script), first, 'before');
      return;
    }
    case 'add_to_section': {
      const i = findSection(blocks, edit, script, resolveMention);
      if (i < 0) {
        if (edit.sectionId !== undefined) throw new Error('That Script section changed or was removed. Refresh the note and choose its current section.');
        const label = findLabel(blocks, edit.heading ?? '', resolveMention);
        if (label < 0) throw new Error(`Section “${edit.heading ?? ''}” not found`);
        editor.insertBlocks(parse(editor, withoutLeadingHeading(md, edit.heading), script), labelEnd(blocks, label), 'after');
        return;
      }
      const body = sectionBody(blocks, i);
      const anchor = body.length > 0 ? body[body.length - 1] : blocks[i];
      editor.insertBlocks(parse(editor, withoutLeadingHeading(md, edit.heading), script), anchor, 'after');
      return;
    }
    case 'replace_section': {
      const i = findSection(blocks, edit, script, resolveMention);
      const heading = blocks[i];
      if (!heading) throw new Error(edit.sectionId === undefined
        ? `Section “${edit.heading ?? ''}” not found`
        : 'That Script section changed or was removed. Refresh the note and choose its current section.');
      if (heading.id === titleId) throw new Error('Athena body edits cannot replace the note title. Edit the title directly.');
      const body = sectionBody(blocks, i);
      if (passageTagKeys([heading, ...body]).size > 0) throw new Error('This section contains tagged passages. Edit it directly in the note instead.');
      const replacement = parse(editor, withoutLeadingHeading(md, edit.heading), script);
      // If the new content brings its own heading, replace the heading too.
      if (replacement[0]?.type === 'heading') {
        if (heading.props?.scriptSection) {
          replacement[0] = { ...replacement[0], id: heading.id, props: {
            ...heading.props, ...replacement[0].props,
            scriptSection: true, scriptDirection: heading.props.scriptDirection ?? '',
          } };
        }
        editor.replaceBlocks([heading, ...body], replacement);
      } else if (body.length > 0) {
        editor.replaceBlocks(body, replacement);
      } else {
        editor.insertBlocks(replacement, heading, 'after');
      }
      return;
    }
    case 'delete_section': {
      const i = findSection(blocks, edit, script, resolveMention);
      const heading = blocks[i];
      if (!heading) throw new Error(edit.sectionId === undefined
        ? `Section “${edit.heading ?? ''}” not found`
        : 'That Script section changed or was removed. Refresh the note and choose its current section.');
      if (heading.id === titleId) throw new Error('Athena body edits cannot delete the note title.');
      const section = [heading, ...sectionBody(blocks, i)];
      if (passageTagKeys(section).size > 0) throw new Error('This section contains tagged passages. Edit it directly in the note instead.');
      editor.removeBlocks(section);
      return;
    }
    case 'replace_all': {
      // A full redraft: the whole note body becomes the new content (one ⌘Z step with the rest).
      const replacement = parse(editor, script ? scriptSectionMarkdown(md) : md, script);
      if (replacement.length > 0) {
        if (passageTagKeys(blocks.filter(block => block.id !== titleId)).size > 0) {
          throw new Error('This note contains tagged passages. Edit it directly in the note instead.');
        }
        if (titleBlock !== undefined) {
          // A redraft that opens by repeating the kept title, as a heading or a plain line, would show the title twice.
          if ((replacement[0]?.type === 'heading' || replacement[0]?.type === 'paragraph')
            && norm(inlineText(replacement[0], resolveMention)) === norm(inlineText(titleBlock, resolveMention))) replacement.shift();
          editor.replaceBlocks(blocks, [titleBlock, ...replacement]);
        } else editor.replaceBlocks(blocks, replacement);
      }
      return;
    }
    case 'format_blocks': {
      const missing: string[] = [];
      const byId = new Map(flatten(blocks).map(candidate => [candidate.id, candidate]));
      for (const format of edit.formats ?? []) {
        const block = byId.get(format.blockId);
        if (!block) { missing.push(format.blockId); continue; }
        const content = format.stripMarker && inlineItems(block.content)
          ? stripLeadingMarker(block.content) : undefined;
        const target = FORMAT_TARGETS[format.style];
        editor.updateBlock(block, { type: target.type, props: target.props, ...(content && { content }) });
      }
      if (missing.length) throw new Error(`${String(missing.length)} block${missing.length === 1 ? '' : 's'} changed or moved since Athena read the note; nothing in them was altered. Ask Athena to format again.`);
      return;
    }
    case 'move_section': {
      for (const move of edit.moves ?? []) {
        const current = editor.document;
        const at = current.findIndex(block => block.id === move.blockId);
        const head = current[at];
        if (!head || head.type !== 'heading' || head.id === titleId) throw new Error('A section changed or moved since Athena read the note; nothing was moved. Ask Athena to reorder again.');
        const level = head.props?.level ?? 1;
        let end = at + 1;
        while (end < current.length) {
          const next = current[end]!;
          if (next.type === 'heading' && (next.props?.level ?? 1) <= level) break;
          end++;
        }
        const section = current.slice(at, end);
        const target = move.beforeId === undefined ? undefined : current.find(block => block.id === move.beforeId);
        if (move.beforeId !== undefined && (!target || section.includes(target) || target.id === titleId)) {
          throw new Error('The destination section changed or moved since Athena read the note; nothing was moved. Ask Athena to reorder again.');
        }
        editor.removeBlocks(section);
        const rest = editor.document;
        if (target) editor.insertBlocks(section, target, 'before');
        else editor.insertBlocks(section, rest[rest.length - 1], 'after');
      }
      return;
    }
    case 'replace_every': {
      const find = edit.find ?? '';
      const wholeWord = edit.wholeWord === true;
      let changed = 0;
      let skipped = 0;
      const targets = flatten(editor.document);
      // Validate all table structures before changing any paragraphs.
      const tables = targets.filter(block => tableRows(block) !== null);
      for (const block of targets) {
        if (block.id === titleId || !Array.isArray(block.content) || nextMatch(inlineText(block, resolveMention), find, wholeWord) < 0) continue;
        try {
          if (!inlineItems(block.content)) throw new Error('Unsupported inline content');
          let content = block.content;
          let replacements = 0;
          let at = nextMatch(inlineText({ content }, resolveMention), find, wholeWord);
          while (at >= 0) {
            content = replaceInlineText(content, find, md, script, at, wholeWord, resolveMention);
            replacements++;
            at = nextMatch(inlineText({ content }, resolveMention), find, wholeWord, at + md.length);
          }
          preservePassageTags(block.content, content);
          editor.updateBlock(block, { content });
          changed += replacements;
        } catch { skipped++; }
      }
      for (const table of tables) {
        changed += updateTableCells(editor, table, content => {
          try {
            let at = nextMatch(inlineText({ content }, resolveMention), find, wholeWord);
            if (at < 0) return undefined;
            let next = content;
            while (at >= 0) {
              next = replaceInlineText(next, find, md, script, at, wholeWord, resolveMention);
              at = nextMatch(inlineText({ content: next }, resolveMention), find, wholeWord, at + md.length);
            }
            preservePassageTags(content, next);
            return next;
          } catch { skipped++; return undefined; }
        });
      }
      if (skipped > 0) throw new Error(`Changed ${String(changed)}, but left ${String(skipped)} paragraph${skipped === 1 ? '' : 's'} untouched because the text runs across a tagged passage or embedded content. Edit those by hand.`);
      if (changed === 0) throw new Error('No matching text was found outside the note title.');
      return;
    }
    case 'replace_text': {
      const find = edit.find ?? '';
      if (/[\r\n]/.test(md)) throw new Error('Text edits must stay within the existing paragraph or list item.');
      // Text-only batches keep the cards grouped; structural batches already unwrapped them.
      const body = edit.sectionId === undefined ? blocks : ungroupScriptSections(blocks);
      const scope = edit.sectionId === undefined ? body : sectionBody(body, findSection(body, edit, script, resolveMention));
      const candidates = flatten(scope);
      const matches = candidates.filter(b => inlineText(b, resolveMention).includes(find));
      const target = matches[0];
      const inCells = cellOccurrences(scope, find, resolveMention);
      if (matches.length === 0 && inCells === 0 && find.includes('|')) {
        // A row copied as Athena reads the table: change only the cells whose text differs.
        const rows = candidates.filter(block => tableRows(block) !== null).flatMap(table => (tableRows(table) ?? []).map((row, index) =>
          ({ table, index, texts: row.cells.map(cell => inlineText({ content: cellInline(cell) }, resolveMention)) })));
        const span = tableRowSpan(rows.map(row => row.texts), find, md);
        const hit = span ? rows[span.row] : undefined;
        if (span && hit) {
          const next = (tableRows(hit.table) ?? []).map((row, r) => r !== hit.index ? row : { ...row, cells: row.cells.map((cell, c) => {
            const part = c - span.cell;
            const from = span.find[part];
            const to = span.replace[part];
            if (from === undefined || to === undefined || from === to) return cell;
            const content = cellInline(cell);
            const updated = replaceInlineText(content, from, to, script,
              tableRowSpanOffset(inlineText({ content }, resolveMention), from, part), false, resolveMention);
            preservePassageTags(content, updated);
            return Array.isArray(cell) ? updated : { ...cell, content: updated };
          }) });
          editor.updateBlock(hit.table, { content: { ...(hit.table.content as object), rows: next } });
          return;
        }
      }
      if (matches.length === 0 && inCells === 1) {
        for (const table of candidates.filter(block => tableRows(block) !== null)) {
          if (updateTableCells(editor, table, cell => {
            if (!inlineText({ content: cell }, resolveMention).includes(find)) return undefined;
            const content = replaceInlineText(cell, find, md, script, 0, false, resolveMention);
            preservePassageTags(cell, content);
            return content;
          }) > 0) return;
        }
      }
      if (!find || !target || matches.length !== 1 || inCells > 0 || occurrences(inlineText(target, resolveMention), find) !== 1) throw new Error('The passage is missing or no longer unique. Ask Athena for a current, exact text edit.');
      if (target.id === titleId) throw new Error('Athena body edits cannot rename the note. Edit its title directly.');
      if (!inlineItems(target.content)) throw new Error('This passage contains embedded content. Select a plain text passage instead.');
      const content = replaceInlineText(target.content, find, md, script, 0, false, resolveMention);
      preservePassageTags(target.content, content);
      editor.updateBlock(target, { content });
      return;
    }
    default:
      throw new Error(`This version of the app does not support the "${String((edit as { action: unknown }).action)}" edit. Reload the page to update it, then ask Athena again.`);
  }
}

/** Edits that change a section's settings, never its wording or the card structure. */
const SCRIPT_SETTING_ACTIONS: ReadonlySet<string> = new Set(['set_script_visuals', 'set_script_demo', 'set_script_direction', 'set_script_storyboard']);

/** The kind chosen in Script tools, which is stored on the script's section headings. */
function chosenScriptKind(blocks: Block[]): string | undefined {
  for (const block of blocks) {
    const kind: unknown = block.type === 'heading' && block.props?.scriptSection ? block.props.scriptKind : undefined;
    if (typeof kind === 'string' && SCRIPT_KINDS.some(item => item === kind)) return kind;
  }
  return undefined;
}

/**
 * Applies the edits in order. Returns the summaries that failed (e.g. a
 * heading that no longer exists) and every edit's outcome; the rest are applied.
 * The live editor owns the undo boundary and selection; saved JSON is edited on a copy.
 */
export function applyNoteEdits(
  editor: Editor, edits: NoteEdit[],
  options: { script?: boolean | undefined; resolveMention?: (mention: unknown) => string | undefined } = {},
): { applied: number; failed: string[]; outcomes: NoteEditOutcome[] } {
  const failed: string[] = [];
  const outcomes: NoteEditOutcome[] = [];
  let applied = 0;
  if (edits.length && edits.every(edit => SCRIPT_SETTING_ACTIONS.has(edit.action))) {
    try { edits.forEach(edit => {
      if (edit.action === 'set_script_visuals') validatedVisualEdit(editor.document, edit, options.script === true);
      else if (edit.action === 'set_script_demo') validatedDemoEdit(editor.document, edit, options.script === true);
      else if (edit.action === 'set_script_storyboard') validatedStoryboardEdit(editor.document, edit, options.script === true);
      else validatedScriptDirectionEdit(editor.document, edit, options.script === true);
    }); }
    catch (error) {
      const reason = error instanceof Error ? error.message : 'The visual result could not be validated.';
      return { applied: 0, failed: [reason], outcomes: edits.map(edit => ({ summary: edit.summary, outcome: 'skipped', reason })) };
    }
  }
  const run = (): void => {
    const sectionCards = options.script === true && editor.document.some(block => block.props?.scriptSection);
    const cards = sectionCards
      && edits.some(edit => edit.action !== 'replace_text' && edit.action !== 'replace_every' && !SCRIPT_SETTING_ACTIONS.has(edit.action));
    const kind = cards ? chosenScriptKind(editor.document) : undefined;
    const pace = cards ? scriptPace(editor.document) : DEFAULT_SCRIPT_PACE;
    // The theme is kept the same way. A script whose slides predate the stored choice is in their theme, so that is
    // what its new sections keep: a rewrite that removes the slides no longer loses the theme with them.
    const theme = cards ? scriptThemeOf(editor.document) : 'carbon';
    if (cards) editor.replaceBlocks(editor.document, ungroupScriptSections(editor.document));
    // The first heading is the note's title, which body edits never change. A script's section cards are not titles:
    // only a standalone Script title is, so its first section can be rewritten, replaced or removed like any other.
    const titleBlock = sectionCards ? splitScriptTitle(editor.document).title[0]
      : editor.document.find(block => block.type === 'heading' && inlineText(block, options.resolveMention).trim());
    for (const edit of edits) {
      try {
        applyOne(editor, edit, titleBlock, options.script === true, options.resolveMention);
        applied++;
        outcomes.push({ summary: edit.summary, outcome: 'applied' });
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        failed.push(`${edit.summary}: ${reason}`);
        outcomes.push({ summary: edit.summary, outcome: 'skipped', reason });
      }
    }
    if (cards) {
      const current = editor.document;
      const { body, tail } = splitScriptSectionTail(current);
      const grouped = mergeEmptyScriptSections(groupScriptSections<Block>(body, () => ({
        type: 'heading', props: { level: SECTION_LEVEL, scriptSection: true, scriptDirection: '' },
        content: [], children: [],
      }), { markedOnly: true }));
      // Her edits never change the kind or theme chosen in Script tools. Sections she writes take them, so replacing
      // or removing the section that carried one cannot silently turn a presentation into a plain script.
      const sections = grouped.map(block => {
        if (block.type !== 'heading' || !block.props?.scriptSection) return block;
        const keepKind = kind !== undefined && !SCRIPT_KINDS.some(item => item === block.props?.scriptKind);
        const keepTheme = theme !== 'carbon' && !SCRIPT_THEMES.some(item => item === block.props?.scriptTheme);
        const keepPace = pace !== DEFAULT_SCRIPT_PACE && block.props?.scriptPace !== pace;
        return keepKind || keepTheme || keepPace ? { ...block, props: { ...block.props,
          ...(keepKind && { scriptKind: kind }), ...(keepTheme && { scriptTheme: theme }), ...(keepPace && { scriptPace: pace }) } } : block;
      });
      editor.replaceBlocks(current, [...sections, ...tail]);
    }
  };
  if (editor.transact) editor.transact(run);
  else run();
  return { applied, failed, outcomes };
}
