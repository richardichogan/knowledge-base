import type { JobProposal } from '../../types/jobs';

export type WatchlistDraftProposal = Extract<JobProposal['payload'], {
  operation: 'watchlist-draft-update' | 'new-watchlist-draft-update';
}>;

type ConfirmEditorProposal = (id: string, proposal: WatchlistDraftProposal) => Promise<void>;
const editors = new Map<string, ConfirmEditorProposal>();

export function registerWatchlistDraftEditor(id: string, confirm: ConfirmEditorProposal): () => void {
  editors.set(id, confirm);
  return () => { if (editors.get(id) === confirm) editors.delete(id); };
}

export async function confirmInWatchlistEditor(id: string, proposal: WatchlistDraftProposal): Promise<boolean> {
  const editor = editors.get(proposal.operation === 'watchlist-draft-update' ? proposal.id : 'new');
  if (!editor) return false;
  await editor(id, proposal);
  return true;
}

export function sameDraft(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value, index) => sameDraft(value, right[index]));
  }
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const keys = Object.keys(a).filter(key => a[key] !== undefined);
  return keys.length === Object.keys(b).filter(key => b[key] !== undefined).length
    && keys.every(key => Object.prototype.hasOwnProperty.call(b, key) && sameDraft(a[key], b[key]));
}
