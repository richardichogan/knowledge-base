import { docToBlocks, type BlockNoteEditor } from '@blocknote/core';
import { closeHistory, isHistoryTransaction } from '@tiptap/pm/history';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { editorSchema } from './editorSchema';
import type { EntityLinkTarget } from './entityLinks';

export type Editor = BlockNoteEditor<typeof editorSchema.blockSchema, typeof editorSchema.inlineContentSchema, typeof editorSchema.styleSchema>;
interface TextRun { text: string; from: number }
interface Match { from: number; to: number }
export interface Suggestion { target: EntityLinkTarget; matches: Match[] }
const LINK_TRANSACTION = 'think-named-links';

function textRuns(state: EditorState): TextRun[] {
  const runs: TextRun[] = [];
  state.doc.descendants((node, pos) => {
    if (node.type.spec.code || node.type.name === 'codeBlock') return false;
    if (!node.isTextblock) return true;
    let run: TextRun | undefined;
    node.forEach((child, offset) => {
      if (!child.isText || child.marks.some(mark => ['link', 'code', 'important', 'followUp', 'question', 'risk', 'issue'].includes(mark.type.name))) {
        run = undefined;
      } else if (run) run.text += child.text ?? '';
      else {
        run = { text: child.text ?? '', from: pos + 1 + offset };
        runs.push(run);
      }
    });
    return false;
  });
  return runs.map(run => ({ ...run, text: run.text.replace(/(?:https?:\/\/|www\.)\S+|(?<!\S)\S+@\S+/gi, url => '\n'.repeat(url.length)) }));
}

function matchesFor(runs: TextRun[], phrase: string): Match[] {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`\\[\\[${escaped}\\]\\]|(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'giu');
  return runs.flatMap(run => [...run.text.matchAll(pattern)]
    .map(match => ({ from: run.from + match.index, to: run.from + match.index + match[0].length })));
}

const overlaps = (a: Match, b: Match): boolean => a.from < b.to && a.to > b.from;

export function replacements(state: EditorState, suggestions: Suggestion[], edits?: Match[]): Transaction {
  const chosen: (Match & { target: EntityLinkTarget })[] = [];
  const occupied: Match[] = [];
  for (const { target, matches } of [...suggestions].sort((a, b) => b.target.title.length - a.target.title.length)) {
    for (const match of matches) {
      if (edits && !edits.some(range => overlaps(range, match))) continue;
      if (occupied.some(range => overlaps(range, match))) continue;
      occupied.push(match);
      if (!edits || !target.requiresClarification) chosen.push({ ...match, target });
    }
  }
  const tr = closeHistory(state.tr).setMeta(LINK_TRANSACTION, true);
  for (const { from, to, target } of chosen.sort((a, b) => b.from - a.from)) {
    const node = state.schema.nodes[target.type === 'note' ? 'noteMention' : 'entityMention'];
    if (!node) throw new Error('The editor does not support this link type.');
    const originalText = state.doc.textBetween(from, to).replace(/^\[\[(.*)\]\]$/, '$1');
    const attrs = target.type === 'note' ? { noteId: target.id, originalText } : { entityType: target.type, entityId: target.id, originalText };
    tr.replaceWith(from, to, node.createChecked(attrs, undefined, state.doc.resolve(from).marks()));
  }
  return tr;
}

export function linkOccurrences(editor: Editor, target: EntityLinkTarget, all: boolean): void {
  if (!editor.isEditable) return;
  const { state, view } = editor._tiptapEditor;
  const matches = matchesFor(textRuns(state), target.title);
  const tr = replacements(state, [{ target, matches: all ? matches : matches.slice(0, 1) }]);
  if (tr.docChanged) view.dispatch(tr);
}

async function lookup(writing: string, noteId: string): Promise<EntityLinkTarget[]> {
  if (!writing.trim()) return [];
  const { api } = await import('../services/api');
  const { requireApiData } = await import('../services/apiError');
  const targets = new Map<string, EntityLinkTarget>();
  // Stay below the API limit even for a long, uninterrupted transcript.
  for (let start = 0; start < writing.length; start += 198_000) {
    const chunk = writing.slice(start, start + 200_000);
    if (chunk.trim()) {
      for (const target of requireApiData(await api.suggestLinkTargets(chunk, noteId))) targets.set(`${target.type}:${target.id}`, target);
    }
    if (start + chunk.length >= writing.length) break;
  }
  return [...targets.values()];
}

/** Track insertions, not whole blocks: Undo, reopening and edits elsewhere must not relink a removed mention. */
export class LiveNoteLinks {
  private edits: Match[] = [];
  private request?: { doc: EditorState['doc']; result: Promise<EntityLinkTarget[]> };

  constructor(private readonly editor: Editor, private readonly id: string, readonly live: boolean) {}

  track(tr: Transaction, suppressed: boolean): void {
    if (!this.live || !tr.docChanged) return;
    if (suppressed) { this.edits = []; return; }
    const inserted = !isHistoryTransaction(tr) && !tr.getMeta(LINK_TRANSACTION);
    for (const map of tr.mapping.maps) {
      this.edits = this.edits.map(range => ({ from: map.map(range.from, 1), to: map.map(range.to, -1) }))
        .filter(range => range.from < range.to);
      if (inserted) map.forEach((_from, _to, from, to) => { if (to > from) this.edits.push({ from, to }); });
    }
  }

  get pending(): boolean { return this.edits.length > 0; }

  async inspect(mounted: () => boolean, active: () => boolean): Promise<{ suggestions: Suggestion[]; detachedBody?: string }> {
    const tiptap = this.editor._tiptapEditor;
    const state = tiptap.state;
    const runs = textRuns(state);
    const request = this.request?.doc === state.doc ? this.request : {
      doc: state.doc, result: lookup(runs.map(run => run.text).join('\n'), this.id),
    };
    this.request = request;
    let targets: EntityLinkTarget[];
    try { targets = await request.result; }
    finally { if (this.request === request) delete this.request; }
    if (!active() || tiptap.state.doc !== state.doc) return { suggestions: [] };
    const suggestions = targets.map(target => ({ target, matches: matchesFor(runs, target.title) })).filter(s => s.matches.length);
    if (this.live && this.pending) {
      if (mounted() && (!this.editor.isEditable || tiptap.view.composing)) return { suggestions: [] };
      // Use the current selection, not the one at lookup time.
      const tr = replacements(tiptap.state, suggestions, this.edits);
      this.edits = [];
      if (tr.docChanged) {
        if (!mounted()) {
          const schema = this.editor.schema;
          const blocks = docToBlocks<typeof schema.blockSchema, typeof schema.inlineContentSchema, typeof schema.styleSchema>(tr.doc);
          return { suggestions: [], detachedBody: JSON.stringify(blocks) };
        }
        tiptap.view.dispatch(tr);
        return { suggestions: [] };
      }
    }
    return { suggestions: suggestions.filter(s => !this.live || s.target.requiresClarification) };
  }
}
