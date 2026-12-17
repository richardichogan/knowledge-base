import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { parseScriptVisuals, visualCueResolver, type ScriptVisuals, type VisualScriptBlock } from '../../../knowledge-hub-backend/src/utils/scriptVisuals';

export const scriptCueMarkerKey = new PluginKey<DecorationSet>('script-visual-cue-markers');

// Display only: the phrases each slide and build step is tied to are drawn over the script, never saved into it.
interface Segment { text: string; from: number; size: number }
interface Spoken { text: string; start: number; segments: Segment[] }

const PLAN_CACHE_LIMIT = 64;
const plans = new Map<string, ScriptVisuals | null>();
function savedPlan(raw: string): ScriptVisuals | null {
  if (!plans.has(raw)) {
    if (plans.size >= PLAN_CACHE_LIMIT) plans.clear();
    try { plans.set(raw, parseScriptVisuals(raw)); } catch { plans.set(raw, null); }
  }
  return plans.get(raw) ?? null;
}

/** Mirrors visualSpokenText so cue offsets land on the same characters the presenter reads. */
function spokenText(node: ProseMirrorNode): string {
  if (node.isText) return (node.text ?? '').replace(/\r\n?/g, '\n');
  if (node.type.name === 'hardBreak') return '\n';
  if (node.type.name === 'scriptCue') return node.attrs['cue'] === 'beat' ? 'BEAT' : 'PAUSE';
  return '';
}

function spokenBlocks(group: ProseMirrorNode | null, groupPos: number, into: Map<string, Spoken>): VisualScriptBlock[] {
  const blocks: VisualScriptBlock[] = [];
  group?.forEach((container, offset) => {
    const content = container.firstChild;
    if (container.type.name !== 'blockContainer' || !content) return;
    const pos = groupPos + 1 + offset;
    const segments: Segment[] = [];
    if (content.inlineContent) content.forEach((child, inner) => { segments.push({ text: spokenText(child), from: pos + 2 + inner, size: child.nodeSize }); });
    const text = segments.map(segment => segment.text).join('');
    const id = typeof container.attrs['id'] === 'string' ? container.attrs['id'] : '';
    const nested = container.childCount > 1 ? container.child(1) : null;
    if (id && content.type.name !== 'heading') into.set(id, { text, start: pos + 2, segments });
    blocks.push({ id, type: content.type.name, content: text,
      children: spokenBlocks(nested?.type.name === 'blockGroup' ? nested : null, pos + 1 + content.nodeSize, into) });
  });
  return blocks;
}

/** The document position of a spoken-text offset inside one block. */
function position(block: Spoken, offset: number, end: boolean): number {
  let seen = 0;
  for (const segment of block.segments) {
    const length = segment.text.length;
    if (offset < seen + length || end && offset === seen + length && length) {
      return length === segment.size ? segment.from + (offset - seen) : segment.from + (end ? segment.size : 0);
    }
    seen += length;
  }
  const last = block.segments.at(-1);
  return last ? last.from + last.size : block.start;
}

function decorations(doc: ProseMirrorNode): DecorationSet {
  const phrases = new Map<string, { from: number; to: number; slide: boolean; notes: string[] }>();
  const markers = new Map<number, { moved: boolean; notes: string[] }>();
  const mark = (at: number, note: string, moved: boolean): void => {
    const marker = markers.get(at) ?? { moved: false, notes: [] };
    markers.set(at, { moved: marker.moved || moved, notes: [...marker.notes, note] });
  };
  doc.descendants((container, pos) => {
    const heading = container.firstChild;
    if (container.type.name !== 'blockContainer' || heading?.type.name !== 'heading' || heading.attrs['scriptSection'] !== true) return;
    const raw: unknown = heading.attrs['scriptVisuals'];
    const plan = typeof raw === 'string' && raw ? savedPlan(raw) : null;
    if (!plan) return false;
    const spoken = new Map<string, Spoken>();
    const nested = container.childCount > 1 ? container.child(1) : null;
    const children = spokenBlocks(nested?.type.name === 'blockGroup' ? nested : null, pos + 1 + heading.nodeSize, spoken);
    const resolve = visualCueResolver({ type: 'heading', children });
    let previous: number | null = null;
    for (const scene of plan.scenes) {
      const cues = [{ cue: scene.cue, slide: true, note: `Slide: ${scene.title}` },
        ...scene.items.map(item => ({ cue: item.cue, slide: false, note: `Build step: ${item.label} (${scene.title})` }))];
      for (const { cue, slide, note } of cues) {
        const hit = resolve(cue);
        const block = spoken.get(hit?.blockId ?? cue.blockId);
        if (block?.text.trim() && hit?.quote) {
          const from = position(block, hit.offset, false), to = position(block, hit.offset + hit.quote.length, true);
          if (to > from) {
            const phrase = phrases.get(`${from}:${to}`) ?? { from, to, slide: false, notes: [] };
            phrases.set(`${from}:${to}`, { from, to, slide: phrase.slide || slide, notes: [...phrase.notes, note] });
            previous = from;
            continue;
          }
        }
        // The presenter's rule: a reworded phrase keeps its visual at the start of its paragraph, a removed paragraph's visual follows the previous one.
        if (block?.text.trim()) {
          mark(block.start, hit ? note : `${note}. Its phrase changed, so it now appears at the start of this paragraph.`, !hit);
          previous = block.start;
        } else if (previous !== null) {
          mark(previous, `${note}. Its paragraph was removed, so it now follows the previous visual.`, true);
        }
      }
    }
    return false;
  });
  return DecorationSet.create(doc, [
    ...[...phrases.values()].map(phrase => Decoration.inline(phrase.from, phrase.to, {
      class: `kh-script-cue kh-script-cue--${phrase.slide ? 'slide' : 'step'}`, 'data-cue': phrase.notes.join('\n') })),
    ...[...markers.entries()].map(([at, marker]) => Decoration.widget(at, () => {
      const element = document.createElement('span');
      element.className = `kh-script-cue-marker${marker.moved ? ' kh-script-cue-marker--moved' : ''}`;
      element.textContent = '▸';
      element.dataset['cue'] = marker.notes.join('\n');
      element.setAttribute('aria-label', marker.notes.join('. '));
      element.setAttribute('role', 'img');
      element.contentEditable = 'false';
      element.tabIndex = 0;
      return element;
    }, { key: `cue:${at}:${marker.moved ? 1 : 0}:${marker.notes.join('|')}`, side: -1, ignoreSelection: true })),
  ]);
}

export function createScriptCueMarkerPlugin(): Plugin<DecorationSet> {
  // Marks are an aid: a failure to draw them must never interrupt editing.
  const safe = (doc: ProseMirrorNode): DecorationSet => { try { return decorations(doc); } catch { return DecorationSet.empty; } };
  return new Plugin({
    key: scriptCueMarkerKey,
    state: {
      init: (_, state) => safe(state.doc),
      apply: (transaction, previous) => transaction.docChanged ? safe(transaction.doc) : previous,
    },
    props: { decorations: state => scriptCueMarkerKey.getState(state) ?? null },
  });
}
