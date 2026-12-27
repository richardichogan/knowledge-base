/**
 * Shared BlockNote content helpers.
 *
 * Notes are stored as JSON: { title, contentType, contentJson } where
 * contentJson is a serialised BlockNote block array. These helpers parse
 * that structure, extract plain text, and locate embedded image blocks so
 * their vision analysis can be merged in wherever note content is surfaced
 * (timeline sync, AI chat search results, page-context injection, etc.).
 */

import { annotateScriptText, scriptHeadingPrefix } from '../podcasts/scriptAnnotations.js';
import { parseScriptDirection } from './scriptDirections.js';

interface BlockContent { text?: string }
interface BlockProps { url?: string; level?: number; scriptSection?: boolean; scriptDirection?: string; scriptVisuals?: string; scriptDemo?: string; scriptLocked?: boolean; scriptPace?: number }
export interface Block { id?: string; type?: string; content?: unknown; children?: Block[]; props?: BlockProps }
interface NoteContentWrapper { title?: string; contentType?: string; contentJson?: string }

export function hasNoteWriting(content: string): boolean {
  const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
  const blank = (value: unknown): boolean => {
    if (!record(value) || !['paragraph', 'heading'].includes(String(value['type']))) return false;
    const inline = value['content'];
    const emptyInline = inline === undefined || typeof inline === 'string' && !inline.trim()
      || Array.isArray(inline) && inline.every(item => typeof item === 'string' ? !item.trim()
        : record(item) && (item['type'] === undefined || item['type'] === 'text') && typeof item['text'] === 'string' && !item['text'].trim());
    const props = value['props'];
    if (record(props) && ['url', 'scriptSection', 'scriptDirection', 'scriptVisuals', 'scriptDemo'].some(key => props[key])) return false;
    return emptyInline && (value['children'] === undefined || Array.isArray(value['children']) && value['children'].every(blank));
  };
  // Only recognised blank writing is empty; opaque or malformed content must retain overwrite protection.
  try {
    let blocks: unknown = JSON.parse(content);
    if (record(blocks) && typeof blocks['contentJson'] === 'string') blocks = JSON.parse(blocks['contentJson']);
    return !Array.isArray(blocks) || !blocks.every(blank);
  } catch { return true; }
}

/**
 * Most BlockNote blocks (paragraph, heading, list item, ...) store `content`
 * as an array of inline text spans, but structural blocks (table, column
 * list, etc.) store it as a non-array object instead — mapping over that
 * unconditionally throws "content.map is not a function". Every caller that
 * wants the inline text spans should go through this guard rather than
 * assuming the array shape.
 */
export function blockContentSpans(block: Block, scriptAnnotations = false): BlockContent[] {
  const spans: BlockContent[] = [];
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (value === null || typeof value !== 'object') return;
    const item = value as { type?: unknown; props?: { cue?: unknown; originalText?: unknown }; styles?: unknown; text?: unknown; content?: unknown; rows?: unknown; cells?: unknown };
    if ((item.type === 'noteMention' || item.type === 'entityMention') && typeof item.props?.originalText === 'string') {
      spans.push({ text: item.props.originalText }); return;
    }
    if (item.type === 'scriptCue') { spans.push({ text: `[${item.props?.cue === 'beat' ? 'beat' : 'pause'}]` }); return; }
    if (typeof item.text === 'string') spans.push({ text: scriptAnnotations ? annotateScriptText(item.text, item.styles) : item.text });
    else if (Array.isArray(item.content)) walk(item.content);
    else if (Array.isArray(item.rows)) walk(item.rows);
    else if (Array.isArray(item.cells)) walk(item.cells);
  };
  walk(block.content);
  return spans;
}

export function parseNoteContent(contentJson: string): { title: string | null; contentType: string | null; blocks: Block[] } {
  try {
    const outer = JSON.parse(contentJson) as unknown;
    // Wrapped format: { title, contentType, contentJson }
    if (outer !== null && typeof outer === 'object' && !Array.isArray(outer)) {
      const wrapper = outer as NoteContentWrapper;
      const title = typeof wrapper.title === 'string' && wrapper.title.trim() !== '' && wrapper.title !== 'Untitled'
        ? wrapper.title.trim()
        : null;
      const contentType = typeof wrapper.contentType === 'string' && wrapper.contentType.trim() !== ''
        ? wrapper.contentType.trim()
        : null;
      let blocks: Block[] = [];
      if (typeof wrapper.contentJson === 'string') {
        try {
          const inner = JSON.parse(wrapper.contentJson) as unknown;
          blocks = Array.isArray(inner) ? (inner as Block[]) : [];
        } catch { /* ignore */ }
      }
      return { title, contentType, blocks };
    }
    // Raw array format (legacy)
    const blocks = Array.isArray(outer) ? (outer as Block[]) : [];
    return { title: null, contentType: null, blocks };
  } catch {
    return { title: null, contentType: null, blocks: [] };
  }
}

/** Recursively collects `props.url` from every `image` block, including nested children. */
export function extractImageBlockUrls(blocks: Block[]): string[] {
  const urls: string[] = [];
  const walk = (list: Block[]): void => {
    for (const block of list) {
      if (block.type === 'image' && typeof block.props?.url === 'string' && block.props.url !== '') {
        urls.push(block.props.url);
      }
      if (Array.isArray(block.children)) walk(block.children);
    }
  };
  walk(blocks);
  return urls;
}

/**
 * Extracts a UUID blob name from a stored image URL. Inline data, temporary
 * blob URLs and named external images have no corresponding kb_images row.
 */
export function blobIdFromUrl(url: string): string {
  try {
    const parsed = new URL(url, 'https://note.invalid');
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    const id = decodeURIComponent(parsed.pathname.split('/').at(-1) ?? '');
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
      ? id.toLowerCase()
      : '';
  } catch {
    return '';
  }
}

/**
 * Renders blocks as plain text for AI consumption, substituting each image
 * block with its vision analysis (keyed by blob id) when available, so the
 * model actually knows what a pasted diagram/screenshot shows instead of
 * just seeing an opaque image reference.
 */
/** A diagram block holds a reference, so Athena is pointed at the tool that reads the actual diagram. */
export function diagramBlockLine(props: object | undefined): string {
  const values = props as Record<string, unknown> | undefined;
  const canvasId = typeof values?.canvasId === 'string' ? values.canvasId : '';
  const pageId = typeof values?.pageId === 'string' && values.pageId !== '' ? ` page ${values.pageId}` : '';
  return canvasId
    ? `[Diagram block: diagram id ${canvasId}${pageId}. Use read_diagram with this id for the actual shapes and connectors.]`
    : '[Diagram block: no diagram chosen.]';
}

export function blocksToTextWithImages(blocks: Block[], visionByBlobId: Map<string, string>, scriptAnnotations = false): string {
  const lines: string[] = [];
  const walk = (list: Block[]): void => {
    for (const block of list) {
      if (block.type === 'image' && typeof block.props?.url === 'string') {
        const analysis = visionByBlobId.get(blobIdFromUrl(block.props.url));
        lines.push(analysis ? `[Image: ${analysis}]` : '[Image: no analysis available]');
      } else if (block.type === 'diagram') {
        lines.push(diagramBlockLine(block.props));
      } else {
        const table = block.content as { rows?: Array<{ cells?: unknown[] }> } | undefined;
        const text = block.type === 'table' && Array.isArray(table?.rows)
          ? table.rows.map(row => (row.cells ?? []).map(cell =>
            blockContentSpans({ content: [cell] }, scriptAnnotations).map(span => span.text ?? '').join('')).join(' | ')).join('\n').trim()
          : blockContentSpans(block, scriptAnnotations).map((c) => c.text ?? '').join('').trim();
        const heading = scriptAnnotations && block.type === 'heading'
          ? scriptHeadingPrefix(block.props?.level) : '';
        if (block.type === 'sourceCaption') lines.push(`Source: ${text || '(not given)'}`);
        else if (text) lines.push(heading + text);
        if (scriptAnnotations && block.props?.scriptSection) {
          lines.push(`[Script section id: ${block.id ?? 'not assigned'}]`);
          if (block.props.scriptDirection) {
            try {
              lines.push(`[Presenter directions (not spoken):\n${parseScriptDirection(block.props.scriptDirection)}\n]`);
            } catch (error) {
              lines.push(`[Presenter directions access failed: ${error instanceof Error ? error.message : 'invalid direction metadata'}. Do not claim to have read them.]`);
            }
          }
          if (block.props.scriptVisuals) lines.push('[Linked presentation visuals available: use read_script_visuals with this section id for actual scenes and cues.]');
          if (block.props.scriptDemo) lines.push(String(block.props.scriptDemo).includes('"version":4')
            ? '[Linked application demo walkthrough: use read_script_demo with this section id for actual actions, cues and the imported demo manifest.]'
            : '[Linked Turnaround demo: use read_script_demo with this section id for actual cues.]');
        }
      }
      if (Array.isArray(block.children)) walk(block.children);
    }
  };
  walk(blocks);
  return lines.join('\n');
}
