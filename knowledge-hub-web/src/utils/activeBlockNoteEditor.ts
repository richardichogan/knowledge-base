/**
 * Tiny singleton registry so non-editor code (e.g. the global right-click
 * context menu) can ask "what text is currently selected in the active
 * BlockNote note editor?" without prop-drilling the editor instance around.
 *
 * Needed because BlockNote/ProseMirror table cell-range selections don't
 * populate the browser's native window.getSelection() the way plain text
 * selections do — reading the DOM Selection API for a table selection
 * returns empty/wrong text. editor.getSelectedText() handles both cases
 * correctly.
 *
 * IMPORTANT: we do NOT read the selection live when the context menu opens.
 * Right-clicking causes the browser (and/or ProseMirror) to collapse the
 * selection to the click point before any of our event handlers get a
 * chance to read it, which was producing garbage (e.g. a single word/mention
 * under the cursor instead of the actually-selected rows). Instead we
 * subscribe to editor.onSelectionChange and continuously cache the last
 * *non-empty* selection's text/markdown as the user selects it — well
 * before they right-click — and hand back that snapshot instead.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
import type { BlockNoteEditor } from '@blocknote/core';
import { CellSelection, TableMap } from 'prosemirror-tables';
import { TextSelection } from '@tiptap/pm/state';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { PassageTag } from '../notes/passageTags';

export interface PassageSelection {
  noteId: string;
  doc: ProseMirrorNode;
  from: number;
  to: number;
  text: string;
}

let passageBridge: { noteId: string; apply: (kind: PassageTag, selection: PassageSelection) => Promise<void>; pasted: (ids: string[]) => void } | null = null;

export function setPassageTagBridge(noteId: string, apply: (kind: PassageTag, selection: PassageSelection) => Promise<void>, pasted: (ids: string[]) => void): () => void {
  const bridge = { noteId, apply, pasted };
  passageBridge = bridge;
  return () => { if (passageBridge === bridge) passageBridge = null; };
}

export function notifyPastedPassages(noteId: string, ids: string[]): void {
  if (passageBridge?.noteId === noteId && activeNoteId === noteId) passageBridge.pasted(ids);
}

export function capturePassageSelection(): PassageSelection | null {
  if (!activeEditor || !activeNoteId) return null;
  const state = activeEditor._tiptapEditor.state;
  const selection = state.selection;
  if (!(selection instanceof TextSelection) || selection.empty) return null;
  const text = state.doc.textBetween(selection.from, selection.to, '\n').trim();
  return text ? { noteId: activeNoteId, doc: state.doc, from: selection.from, to: selection.to, text } : null;
}

export async function applyPassageTag(kind: PassageTag, selection: PassageSelection): Promise<void> {
  if (!passageBridge || passageBridge.noteId !== selection.noteId || activeNoteId !== selection.noteId) {
    throw new Error('The selected note is no longer open. Select the passage again.');
  }
  await passageBridge.apply(kind, selection);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let activeEditor: BlockNoteEditor<any, any, any> | null = null;
let activeScriptEditor = false;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let unsubscribe: (() => void) | null = null;
let lastSelectionSnapshot = '';
// While true, incoming selectionchange updates are ignored. Set the instant a
// right-click begins (mousedown) so the browser's native "select word under
// cursor to build its context menu" behavior — which happens between
// mousedown and the contextmenu event, before any JS can intervene — can't
// clobber the real snapshot we captured while the user was dragging over the
// table rows.
let captureSuspended = false;

export function suspendBlockNoteSelectionCapture(): void {
  captureSuspended = true;
}

export function resumeBlockNoteSelectionCapture(): void {
  captureSuspended = false;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function computeSelectedText(editor: BlockNoteEditor<any, any, any>): string {
  try {
    // BlockNote's block-level getSelection()/getSelectedText() APIs snap to
    // whole top-level blocks — a table is a SINGLE top-level block, so they
    // can't distinguish "2 selected rows" from "the whole table" (or, worse,
    // return nothing useful). When the raw ProseMirror selection is a
    // CellSelection (dragging across table cells/rows), read the exact
    // selected cells directly instead of going through BlockNote's
    // block-based abstraction.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pmState = (editor as any)._tiptapEditor?.state;
    const pmSelection = pmState?.selection;
    // Just a caret, nothing selected. (The block fallback below would
    // otherwise return the whole paragraph the caret is in, making every
    // click look like a selection — which hid the browser's spell-check menu.)
    if (pmSelection?.empty === true) return '';
    if (pmSelection instanceof CellSelection) {
      // Walk up from the anchor cell to find the enclosing `table` node and
      // the doc position right before its content (rows) start — TableMap
      // needs positions relative to that, not absolute doc positions.
      const $anchor = pmSelection.$anchorCell;
      let tableDepth = $anchor.depth;
      while (tableDepth > 0 && $anchor.node(tableDepth).type.name !== 'table') tableDepth--;

      if (tableDepth > 0 && $anchor.node(tableDepth).type.name === 'table') {
        const tableNode = $anchor.node(tableDepth);
        const tableContentStart = $anchor.start(tableDepth);
        const map = TableMap.get(tableNode);
        const rowsByIndex = new Map<number, string[]>();
        pmSelection.forEachCell((node: { textContent: string }, pos: number) => {
          const rect = map.findCell(pos - tableContentStart);
          const row = rowsByIndex.get(rect.top) ?? [];
          row.push(node.textContent.trim());
          rowsByIndex.set(rect.top, row);
        });
        const text = Array.from(rowsByIndex.entries())
          .sort(([a], [b]) => a - b)
          .map(([, cells]) => cells.filter(Boolean).join(' | '))
          .filter(Boolean)
          .join('\n');
        if (text.trim().length > 0) return text.trim();
      }
    }

    const direct = editor.getSelectedText().trim();
    if (direct.length > 2) return direct;

    // Table cell-range (and other multi-block) selections: getSelectedText()
    // can return empty/garbled text since ProseMirror's CellSelection isn't a
    // simple flat text range. Fall back to serializing the actual selected
    // blocks (e.g. table rows/cells) to markdown, which preserves structure.
    const blocks = editor.getSelection()?.blocks;
    if (blocks && blocks.length > 0) {
      return editor.blocksToMarkdownLossy(blocks).trim();
    }
    return direct;
  } catch {
    return '';
  }
}

// Id of the Think note the active editor is showing — lets Athena's proposed
// edits be applied only to the note they were written for.
let activeNoteId: string | null = null;
let designChatBridge: { owner: string; prepare: () => Promise<(changed: boolean) => Promise<void>> } | null = null;
let podcastChatBridge: { owner: string; prepare: () => Promise<(changed: boolean) => Promise<void>> } | null = null;
let workChatBridge: { owner: string; prepare: () => Promise<(changed: boolean) => Promise<void>> } | null = null;
let taskChatBridge: { owner: string; prepare: () => Promise<(changed: boolean) => Promise<void>> } | null = null;
let buildChatBridge: { owner: string; prepare: () => Promise<(changed: boolean) => Promise<void>> } | null = null;
let useCaseChatBridge: { owner: string; prepare: () => Promise<(changed: boolean) => Promise<void>> } | null = null;
let diagramChatBridge: { owner: string; prepare: () => Promise<(changed: boolean) => Promise<void>> } | null = null;

export function setDiagramChatBridge(owner: string, prepare: () => Promise<(changed: boolean) => Promise<void>>): () => void {
  const bridge = { owner, prepare };
  diagramChatBridge = bridge;
  return () => { if (diagramChatBridge === bridge) diagramChatBridge = null; };
}

export async function prepareDiagramChat(owner: string): Promise<((changed: boolean) => Promise<void>) | undefined> {
  return diagramChatBridge?.owner === owner ? diagramChatBridge.prepare() : undefined;
}

export function setTaskChatBridge(owner: string, prepare: () => Promise<(changed: boolean) => Promise<void>>): () => void {
  const bridge = { owner, prepare };
  taskChatBridge = bridge;
  return () => { if (taskChatBridge === bridge) taskChatBridge = null; };
}

export async function prepareTaskChat(owner: string): Promise<((changed: boolean) => Promise<void>) | undefined> {
  return taskChatBridge?.owner === owner ? taskChatBridge.prepare() : undefined;
}

export function setBuildChatBridge(owner: string, prepare: () => Promise<(changed: boolean) => Promise<void>>): () => void {
  const bridge = { owner, prepare };
  buildChatBridge = bridge;
  return () => { if (buildChatBridge === bridge) buildChatBridge = null; };
}

export async function prepareBuildChat(owner: string): Promise<(changed: boolean) => Promise<void>> {
  if (buildChatBridge?.owner !== owner) throw new Error('Reopen the selected Build spec before asking Athena to edit it.');
  return buildChatBridge.prepare();
}

export function setUseCaseChatBridge(owner: string, prepare: () => Promise<(changed: boolean) => Promise<void>>): () => void {
  const bridge = { owner, prepare };
  useCaseChatBridge = bridge;
  return () => { if (useCaseChatBridge === bridge) useCaseChatBridge = null; };
}

export async function prepareUseCaseChat(owner: string): Promise<(changed: boolean) => Promise<void>> {
  if (useCaseChatBridge?.owner !== owner) throw new Error('Reopen the selected Think use case before asking Athena to edit it.');
  return useCaseChatBridge.prepare();
}

let noteReloadBridge: { noteId: string; reload: () => Promise<void> } | null = null;

/** The open note's editor: reloads the saved note after a background task saved edits on the server. */
export function setNoteReloadBridge(noteId: string, reload: () => Promise<void>): () => void {
  const bridge = { noteId, reload };
  noteReloadBridge = bridge;
  return () => { if (noteReloadBridge === bridge) noteReloadBridge = null; };
}

/** Reloads the note if it's open in Think (false when it isn't open). */
export async function reloadOpenNote(noteId: string): Promise<boolean> {
  if (noteReloadBridge?.noteId !== noteId) return false;
  await noteReloadBridge.reload();
  return true;
}

export function setWorkChatBridge(owner: string, prepare: () => Promise<(changed: boolean) => Promise<void>>): () => void {
  const bridge = { owner, prepare };
  workChatBridge = bridge;
  return () => { if (workChatBridge === bridge) workChatBridge = null; };
}

export async function prepareWorkChat(owner: string): Promise<(changed: boolean) => Promise<void>> {
  if (workChatBridge?.owner !== owner) throw new Error('Reopen the work item in Think before asking Athena to edit it.');
  return workChatBridge.prepare();
}

export function setPodcastChatBridge(owner: string, prepare: () => Promise<(changed: boolean) => Promise<void>>): () => void {
  const bridge = { owner, prepare };
  podcastChatBridge = bridge;
  return () => { if (podcastChatBridge === bridge) podcastChatBridge = null; };
}

export async function preparePodcastChat(owner: string): Promise<(changed: boolean) => Promise<void>> {
  if (podcastChatBridge?.owner !== owner) throw new Error('Reopen the Podcast episode before asking Athena to work on its script.');
  return podcastChatBridge.prepare();
}

export function setDesignChatBridge(owner: string, prepare: () => Promise<(changed: boolean) => Promise<void>>): () => void {
  const bridge = { owner, prepare };
  designChatBridge = bridge;
  return () => { if (designChatBridge === bridge) designChatBridge = null; };
}

export async function prepareDesignChat(owner: string): Promise<((changed: boolean) => Promise<void>) | undefined> {
  // Standalone diagrams and their drill-downs own map: chats, not Design documents.
  if (owner.startsWith('map:')) return undefined;
  if (designChatBridge?.owner !== owner) throw new Error('Reopen the Design before asking Athena to work on its documents.');
  return designChatBridge.prepare();
}

/** The note's editor cannot take an action yet (still opening, or another note operation is running); nothing was changed. */
export class NoteActionNotReady extends Error {}

let actionBridge: { noteId: string; run: (protect: boolean, action: () => void) => Promise<void> } | null = null;

export function setNoteActionBridge(noteId: string, run: (protect: boolean, action: () => void) => Promise<void>): () => void {
  const bridge = { noteId, run };
  actionBridge = bridge;
  return () => { if (actionBridge === bridge) actionBridge = null; };
}

export async function runNoteAction(noteId: string, protect: boolean, action: () => void): Promise<void> {
  if (!actionBridge || actionBridge.noteId !== noteId || getActiveNoteId() !== noteId) {
    throw new NoteActionNotReady('Open this note in Think before applying changes.');
  }
  await actionBridge.run(protect, action);
}

/** The active Think note editor, if one is open. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function getActiveBlockNoteEditor(): BlockNoteEditor<any, any, any> | null {
  return activeEditor;
}

/** Id of the note shown in the active editor. */
export function getActiveNoteId(): string | null {
  return activeEditor === null ? null : activeNoteId;
}

export function isActiveScriptEditor(): boolean {
  return activeEditor !== null && activeScriptEditor;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function setActiveBlockNoteEditor(editor: BlockNoteEditor<any, any, any> | null, noteId: string | null = null, script = false): void {
  unsubscribe?.();
  unsubscribe = null;
  activeEditor = editor;
  activeScriptEditor = editor !== null && script;
  activeNoteId = editor === null ? null : noteId;
  lastSelectionSnapshot = '';

  if (editor) {
    unsubscribe = editor.onSelectionChange(() => {
      if (captureSuspended) return;
      const text = computeSelectedText(editor);
      // Only overwrite the snapshot with meaningful selections — a right-click
      // collapsing the selection fires a selectionchange too, and we don't
      // want that to clobber the good snapshot we captured moments earlier.
      if (text.length > 2) lastSelectionSnapshot = text;
    });
  }
}

export function getActiveBlockNoteSelectedText(): string {
  // While a right-click is in flight, never do a live read — the browser may
  // have already auto-selected a single word to build its (suppressed)
  // native context menu, and reading live here would return that instead of
  // what the user actually selected. Only trust the frozen snapshot.
  if (captureSuspended) return lastSelectionSnapshot;
  if (lastSelectionSnapshot.length > 2) return lastSelectionSnapshot;
  if (!activeEditor) return '';
  return computeSelectedText(activeEditor);
}

/**
 * True when table cells are selected in the editor (a cell-range selection
 * doesn't show up in the browser's own selection, unlike ordinary text).
 */
export function hasBlockNoteCellSelection(): boolean {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const selection = (activeEditor as any)?._tiptapEditor?.state?.selection;
  return selection instanceof CellSelection;
}

/** Clears the cached snapshot — call once the selection has been consumed (e.g. after creating a task) so a stale selection isn't reused next time. */
export function clearActiveBlockNoteSelectionSnapshot(): void {
  lastSelectionSnapshot = '';
}
