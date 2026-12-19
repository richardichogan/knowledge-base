import { scriptInlineParts, type ScriptInlineContent } from '../podcasts/scriptAnnotations.js';

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

const FENCE = /^[ \t]{0,3}(?:```|~~~)/;
const MARKDOWN_HEADING = /^[ \t]{0,3}(#{1,6})[ \t]+\S/;
const NUMBERED_TITLE = /^[ \t]{0,3}(?:\*\*|__)?(?:(?:section|part)[ \t]+)?(\d{1,2})[.):][ \t]+(?:\*\*|__)?(.*?\S)(?:\*\*|__)?[ \t]*:?[ \t]*$/i;
const BOLD_TITLE = /^[ \t]{0,3}(?:\*\*|__)([^*_\n]*?\S)(?:\*\*|__)[ \t]*:?[ \t]*$/;
const LIST_LINE = /^[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+\S/;

/** Headed sections that carry their own spoken text. A leading H1 is the Script's title, not a section. */
export function spokenScriptSections(markdown: string): number {
  let fenced = false;
  let started = false;
  const sections: boolean[] = [];
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim()) continue;
    const fence = FENCE.test(line);
    if (fence) fenced = !fenced;
    const level = !fence && !fenced ? MARKDOWN_HEADING.exec(line)?.[1]?.length : undefined;
    const title = !started && level === 1;
    started = true;
    if (title) continue;
    if (level !== undefined) sections.push(false);
    else if (sections.length) sections[sections.length - 1] = true;
  }
  return sections.filter(Boolean).length;
}

/**
 * The Script editor makes one section card per heading, so a script written with its sections as numbered or bold
 * title lines would collapse into a single card. When the script marks no sections itself, each title line that
 * introduces its own spoken text becomes a section heading. Adjacent list lines remain lists, and a script that already
 * has section headings is left exactly as written.
 */
export function scriptSectionMarkdown(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let fenced = false;
  const prose = lines.map(line => {
    if (FENCE.test(line)) { fenced = !fenced; return false; }
    return !fenced;
  });
  const headings = lines.filter((line, index) => prose[index] && /^[ \t]{0,3}#{1,6}[ \t]+\S/.test(line));
  if (headings.length > 1 || headings.some(line => /^[ \t]{0,3}#{2,}/.test(line))) return markdown;
  const neighbour = (index: number, step: 1 | -1): string | undefined => {
    for (let at = index + step; at >= 0 && at < lines.length; at += step) if (lines[at]!.trim()) return lines[at];
    return undefined;
  };
  type Title = { index: number; title: string; number?: number };
  const titles = (pattern: RegExp, numbered: boolean): Title[] => lines.flatMap((line, index): Title[] => {
    const match = prose[index] ? pattern.exec(line) : null;
    const title = match?.[numbered ? 2 : 1]?.trim();
    if (!match || !title || title.length > 100 || title.split(/\s+/).length > 14 || /[.,;]$/.test(title)) return [];
    if (numbered && [neighbour(index, -1), neighbour(index, 1)].some(next => next !== undefined && LIST_LINE.test(next))) return [];
    return [{ index, title, ...(numbered && { number: Number(match[1]) }) }];
  });
  const sections = (found: Title[]): Title[] | undefined => {
    if (found.length < 2) return undefined;
    const introducesText = found.every((title, position) => {
      const end = found[position + 1]?.index ?? lines.length;
      return lines.slice(title.index + 1, end).some(line => line.trim() && !FENCE.test(line));
    });
    const ordered = found.every((title, position) => title.number === undefined || title.number === found[0]!.number! + position);
    return introducesText && ordered ? found : undefined;
  };
  const chosen = sections(titles(NUMBERED_TITLE, true)) ?? sections(titles(BOLD_TITLE, false));
  if (!chosen) return markdown;
  const replaced = [...lines];
  for (const { index, title } of chosen) replaced[index] = `## ${title.replace(/^(?:\*\*|__)|(?:\*\*|__)$/g, '').replace(/[ \t]*:$/, '').trim()}`;
  return replaced.join('\n');
}

/** Interpret delivery annotations without flattening Markdown formatting, links or block structure. */
export function scriptNoteBlocks(blocks: unknown[]): unknown[] {
  const parts: { text: string; styles: Record<string, string | boolean> }[] = [];
  const nodes: Record<string, unknown>[] = [];
  const keys = ['content', 'children', 'rows', 'cells'] as const;
  const collect = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(collect); return; }
    const item = record(value);
    if (!item || item['type'] === 'codeBlock') return;
    if (item['type'] === 'text' && typeof item['text'] === 'string') {
      const styles: Record<string, string | boolean> = {};
      for (const [key, style] of Object.entries(record(item['styles']) ?? {})) {
        if (typeof style !== 'string' && typeof style !== 'boolean') throw new Error('Script text contains an unsupported style.');
        styles[key] = style;
      }
      parts.push({ text: item['text'], styles });
      nodes.push(item);
    } else keys.forEach(key => { collect(item[key]); });
  };
  collect(blocks);
  const converted = scriptInlineParts(parts);
  const replacements = new Map<Record<string, unknown>, ScriptInlineContent[]>(nodes.map((node, index) => [node, converted[index]!]));
  const replace = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.flatMap(item => {
      const node = record(item);
      return node && replacements.has(node) ? replacements.get(node)! : [replace(item)];
    });
    const item = record(value);
    if (!item || item['type'] === 'codeBlock') return value;
    const next = { ...item };
    keys.forEach(key => { if (key in item) next[key] = replace(item[key]); });
    return next;
  };
  return blocks.map(replace);
}
