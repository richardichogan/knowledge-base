import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confirmInWatchlistEditor, registerWatchlistDraftEditor, sameDraft } from '../src/components/discover/watchlistDraftEditor';
import type { WatchlistDraftProposal } from '../src/components/discover/watchlistDraftEditor';

test('draft comparison ignores object key order but detects changed and missing values', () => {
  assert.equal(sameDraft({ config: { a: 1, b: ['x', 'y'] } }, { config: { b: ['x', 'y'], a: 1 } }), true);
  assert.equal(sameDraft({ searchContext: undefined }, {}), true);
  assert.equal(sameDraft({ config: { a: 1 } }, { config: { a: 2 } }), false);
  assert.equal(sameDraft({ config: { a: 1 } }, { config: {} }), false);
});

test('draft confirmations reach only the matching open editor', async () => {
  const calls: string[] = [];
  const remove = registerWatchlistDraftEditor('new', async id => { calls.push(id); });
  const draft = { config: { name: '', description: '', question: '', entities: [], criteria: [], projectIds: [], sourceIds: [],
    baseline: { text: '', links: [] }, cadence: 'weekly' as const, paused: false }, criteria: '', links: '' };
  const proposal: WatchlistDraftProposal = { operation: 'new-watchlist-draft-update', name: '', sequence: 1, version: 'v', current: draft, draft };
  assert.equal(await confirmInWatchlistEditor('proposal', proposal), true);
  assert.deepEqual(calls, ['proposal']);
  remove();
  assert.equal(await confirmInWatchlistEditor('proposal', proposal), false);
});
