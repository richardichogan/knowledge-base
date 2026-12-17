/**
 * utils/noteEditApplier.ts — the browser side of the shared note-edit applier
 * (knowledge-hub-backend/src/utils/noteEditApplier.ts), run inside the live
 * BlockNote editor so the whole set is one undo step.
 */
import type { Editor } from '../notes/liveNoteLinks';
import type { NoteEdit } from '../types';
import { passageTagKeys } from '../notes/passageTagModel';
import { preserveScriptSelection } from '../notes/scriptSectionSelection';
import { applyNoteEdits as applyShared, flatten, inlineText, type NoteEditOutcome } from '../../../knowledge-hub-backend/src/utils/noteEditApplier';
import { resolveMentionText } from '../notes/linkLabels';

type BlockInput = Parameters<Editor['updateBlock']>[1];

/** Bounded visual edits must never fall back to a fuzzy match or flatten rich blocks. */
export function applyReviewedNoteText(editor: Editor, find: string, replacement: string): void {
  const matches = flatten(editor.document).filter(block => inlineText(block, resolveMentionText).includes(find));
  const target = matches[0];
  if (!find || !target || matches.length !== 1 || inlineText(target, resolveMentionText).split(find).length !== 2) {
    throw new Error('Select a unique passage within one paragraph or list item. No edits applied.');
  }
  if (target.children?.length || !Array.isArray(target.content)
    || target.content.some((item: { type?: string }) => item.type !== 'text')) {
    throw new Error('This passage contains nested or embedded content. Edit it in MD to preserve its structure.');
  }
  const current = editor.blocksToMarkdownLossy([target]);
  if (current.split(find).length !== 2) {
    throw new Error('The selection crosses formatting boundaries. Select a smaller passage or edit in MD.');
  }
  if (passageTagKeys(target.content).size > 0) {
    throw new Error('This passage contains tags. Edit it directly in MD to preserve them.');
  }
  const next = editor.tryParseMarkdownToBlocks(current.replace(find, () => replacement));
  editor.transact(() => { editor.replaceBlocks([target], next); });
}

/**
 * Applies the edits in order. Returns the summaries that failed (e.g. a
 * heading that no longer exists); the rest are applied.
 */
export function applyNoteEdits(editor: Editor, edits: NoteEdit[], options: {
  script?: boolean;
  resolveMention?: (mention: unknown) => string | undefined;
} = {}): { applied: number; failed: string[]; outcomes: NoteEditOutcome[] } {
  return applyShared({
    // A later edit in this transaction must see earlier replacements.
    get document() { return editor.document; },
    tryParseMarkdownToBlocks: markdown => editor.tryParseMarkdownToBlocks(markdown),
    updateBlock: (block, update) => editor.updateBlock(block, update as BlockInput),
    removeBlocks: blocks => editor.removeBlocks(blocks),
    replaceBlocks: (remove, insert) => editor.replaceBlocks(remove, insert as BlockInput[]),
    insertBlocks(blocks, reference, placement) {
      if (!reference) throw new Error('The insertion point is no longer available in the editor.');
      return editor.insertBlocks(blocks as BlockInput[], reference, placement);
    },
    transact(run) {
      editor.transact(transaction => {
        if (options.script && transaction) preserveScriptSelection(transaction, run);
        else run();
      });
    },
  }, edits, options);
}
