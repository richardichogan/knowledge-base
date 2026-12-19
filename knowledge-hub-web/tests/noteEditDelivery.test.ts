import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { createContext, runInContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { QueryClient } from '@tanstack/react-query';
import type { ChatTurnEvent, NoteEdit, NoteEditDeliveryResult } from '../src/types/ai';

test('visible and launcher followers await the same editor save but acknowledge their own tokens', async () => {
  const bundled = await build({
    entryPoints: [fileURLToPath(new URL('../src/services/chatTurns.ts', import.meta.url))],
    bundle: true, write: false, format: 'cjs', platform: 'browser', logLevel: 'silent',
    plugins: [{
      name: 'turn-stream-fixture',
      setup(builder) {
        builder.onResolve({ filter: /(?:\/api|\/authSession|\/activeBlockNoteEditor)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents:
          args.path.endsWith('/api') ? `export const api = globalThis.harness;
            export const readChatTurnEvents = api.read; export class ChatStreamAccessError extends Error {}`
            : args.path.endsWith('/authSession') ? 'export class SessionExpiredError extends Error {}'
              : `export const getActiveNoteId = () => 'note'; export const runNoteAction = globalThis.harness.save;
                 export const reloadOpenNote = globalThis.harness.reload;`,
        }));
      },
    }],
  });
  for (const outcome of ['saved', 'ambiguous', 'wrong-model', 'legacy', 'stopped'] as const) {
    let reads = 0;
    const harness = {
      read(_turn: string, listener: (event: ChatTurnEvent) => void) {
        listener(outcome === 'stopped' ? { type: 'error', stopped: true, message: 'Stopped' } : { type: 'gone' });
      },
      async listAlternates(sessionId: string, turnId: string) {
        reads++;
        assert.equal(sessionId, 'chat');
        assert.equal(turnId, 'side-job');
        const reply = { id: turnId, messageId: '42', model: outcome === 'wrong-model' ? 'different' : 'other', label: 'Other', content: 'Answer' };
        return { success: true, data: outcome === 'ambiguous' ? [reply, reply] : [reply] };
      },
    };
    const module = { exports: {} };
    runInContext(bundled.outputFiles[0]!.text, createContext({ module, exports: module.exports, harness }));
    const { followAlternateTurn, TurnStoppedError } = module.exports as typeof import('../src/services/chatTurns');
    const result = followAlternateTurn('side-job', {
      sessionId: 'chat', messageId: '42', model: 'other', ...(outcome !== 'legacy' && { alternateId: 'side-job' }),
    }, { onText() {}, onActivity() {} }, new AbortController().signal);
    if (outcome === 'stopped') await assert.rejects(result, TurnStoppedError);
    else assert.equal((await result).success, outcome === 'saved');
    assert.equal(reads, outcome === 'legacy' || outcome === 'stopped' ? 0 : 1);
  }
  for (const saved of [false, true]) {
    let finish!: () => void;
    const saving = new Promise<void>((resolve, reject) => {
      finish = saved ? resolve : () => reject(new Error('Save conflict'));
    });
    let saves = 0;
    const acknowledgements: Array<[string, string, boolean]> = [];
    const listeners: Array<(event: ChatTurnEvent) => void> = [];
    let disconnect!: () => void;
    const stream = new Promise<void>(resolve => { disconnect = resolve; });
    const harness = {
      read(_turn: string, listener: (event: ChatTurnEvent) => void) { listeners.push(listener); return stream; },
      save(id: string, protect: boolean, action?: unknown) {
        assert.equal(id, 'note');
        assert.equal(protect, false);
        assert.equal(action, undefined);
        saves++;
        return saving;
      },
      async ackNoteFlush(turn: string, token: string, ok: boolean) { acknowledgements.push([turn, token, ok]); },
    };
    const module = { exports: {} };
    runInContext(bundled.outputFiles[0]!.text, createContext({ module, exports: module.exports, harness, console: { error() {} } }));
    const { followChatTurn } = module.exports as typeof import('../src/services/chatTurns');
    const handlers = { onText() {}, onActivity() {} };
    const followers = [true, false].map(headless => followChatTurn('turn', handlers, new AbortController().signal, { headless }));
    assert.equal(listeners.length, 2);
    listeners.forEach((send, index) => send({ type: 'edits-ready', noteId: 'note', flushId: `viewer-${index}` }));
    assert.equal(saves, 1);
    assert.deepEqual(acknowledgements, []);
    finish();
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(acknowledgements, [['turn', 'viewer-0', saved], ['turn', 'viewer-1', saved]]);
    listeners.forEach(send => send({ type: 'gone' }));
    disconnect();
    const results = await Promise.all(followers);
    assert.ok(results.every(result => !result.success && result.error.code === 'TURN_GONE'));
    assert.equal(saves, 1);
  }

  for (const headless of [false, true]) {
    for (const match of ['exact', 'other', 'ambiguous'] as const) {
      const module = { exports: {} };
      const client = new QueryClient();
      const agenda = ['person-agenda', 'selected'];
      const contact = ['person', 'selected'];
      const draft = ['work-drafts'];
      for (const key of [agenda, contact, draft]) client.setQueryData(key, 'unchanged');
      const harness = {
        read(_turn: string, listener: (event: ChatTurnEvent) => void) { listener({ type: 'gone' }); },
        async getSessionHistory(sessionId: string, turnId: string) {
          const message = { id: 'one', role: 'assistant', content: 'Saved', sources: ['manage_person_agenda'],
            contextUsed: { turnId: match === 'other' ? 'different' : turnId } };
          return { success: true, data: { sessionId, messages: match === 'ambiguous' ? [message, { ...message, id: 'two' }] : [message] } };
        },
      };
      runInContext(bundled.outputFiles[0]!.text, createContext({ module, exports: module.exports, harness }));
      const { followChatTurn, refreshTurnQueries } = module.exports as typeof import('../src/services/chatTurns');
      const result = await followChatTurn('agenda', { onText() {}, onActivity() {} }, new AbortController().signal, { sessionId: 'chat', headless });
      refreshTurnQueries(client, result, headless);
      assert.equal(client.getQueryState(agenda)?.isInvalidated, match === 'exact');
      assert.equal(client.getQueryState(contact)?.isInvalidated, match === 'exact');
      assert.equal(client.getQueryState(draft)?.isInvalidated, false);
      assert.equal(client.getQueryData(agenda), 'unchanged');
      client.clear();
    }
  }

  for (const [state, headless] of [['saved', true], ['blocked', true], ['partial', true], ['saved', false]] as const) {
    const module = { exports: {} };
    const pending = [{ turnId: 'lost', sessionId: 'chat', prompt: 'Edit', startedAt: Date.now() }];
    const store = new Map([['kh_athena_pending_replies', JSON.stringify(pending)]]);
    const localStorage = { getItem: (key: string) => store.get(key), setItem: (key: string, value: string) => store.set(key, value) };
    let reads = 0;
    const noteId = '123e4567-e89b-42d3-a456-426614174000';
    const refreshed: string[] = [];
    const harness = {
      async reload(id: string) { refreshed.push(id); return true; },
      read(_turn: string, listener: (event: ChatTurnEvent) => void) { listener({ type: 'gone' }); },
      async getSessionHistory(sessionId: string, turnId: string) {
        reads++;
        assert.equal(sessionId, 'chat');
        assert.equal(turnId, 'lost');
        return { success: true, data: { sessionId, messages: [
          { role: 'assistant', content: 'Recovered answer', id: '42', contextUsed: { turnId },
            noteEditResult: { state, applied: state === 'blocked' ? 0 : 1, failed: state === 'partial' ? ['Skipped'] : [],
              background: true, ...(state !== 'blocked' && { noteId, versionId: 'version' }) } },
        ] } };
      },
    };
    runInContext(bundled.outputFiles[0]!.text, createContext({ module, exports: module.exports, harness, window: { localStorage } }));
    const { followChatTurn } = module.exports as typeof import('../src/services/chatTurns');
    const result = await followChatTurn('lost', { onText() {}, onActivity() {} }, new AbortController().signal, { headless, sessionId: 'chat' });
    assert.ok(!result.success && result.recovered?.id === '42');
    assert.equal(reads, 1);
    assert.deepEqual(refreshed, state === 'blocked' ? [] : [noteId]);
    assert.deepEqual(JSON.parse(store.get('kh_athena_pending_replies')!), []);
    assert.equal(JSON.parse(store.get('kh_athena_unread_replies')!).length, headless && state === 'saved' ? 1 : 0);
  }
});

async function fixture() {
  const receipts = new Map<string, string>();
  const harness = {
    identity: 'test-account', noteId: 'note', applied: 0, saves: 0, protect: false, revision: 7, rejectFinalReceipt: false,
    result: { applied: 1, failed: [] as string[] }, saved: Promise.resolve(),
  };
  const bundled = await build({
    entryPoints: [fileURLToPath(new URL('../src/utils/noteEditDelivery.ts', import.meta.url))],
    bundle: true, write: false, format: 'cjs', platform: 'browser', logLevel: 'silent',
    plugins: [{
      name: 'live-editor-fixture',
      setup(builder) {
        builder.onResolve({ filter: /(?:services\/(?:auth|api)|activeBlockNoteEditor|noteEditApplier)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents:
          args.path.endsWith('auth') ? 'export const noteDraftIdentity = { get: () => globalThis.harness.identity, snapshot: () => globalThis.harness.identity };'
            : args.path.endsWith('/api') ? 'export const api = { getLinkTargets() { throw new Error("Unexpected link lookup"); } };'
            : args.path.endsWith('noteEditApplier') ? 'export function applyNoteEdits() { globalThis.harness.applied++; return globalThis.harness.result; }'
              : `export const getActiveBlockNoteEditor = () => ({ document: [] });
                 export const getActiveNoteId = () => globalThis.harness.noteId;
                 export const isActiveScriptEditor = () => false;
                 export async function runNoteAction(id, protect, action, revision) {
                   if (revision !== undefined && revision !== globalThis.harness.revision) throw new Error('Revision changed');
                   globalThis.harness.protect = protect; action(); globalThis.harness.saves++; await globalThis.harness.saved;
                 }`,
        }));
      },
    }],
  });
  const module = { exports: {} };
  const sandbox = createContext({
    module, exports: module.exports, harness, Error,
    console: { error: () => {} },
    sessionStorage: {
      getItem: (key: string) => receipts.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (harness.rejectFinalReceipt && receipts.has(key)) throw new Error('Quota exceeded');
        receipts.set(key, value);
      },
    },
  });
  runInContext(bundled.outputFiles[0]!.text, sandbox);
  const deliver = (module.exports as {
    deliverNoteEdits: (messageId: string | undefined, noteId: string, edits: NoteEdit[]) => Promise<NoteEditDeliveryResult>;
  }).deliverNoteEdits;
  const edits: NoteEdit[] = [{ action: 'append', markdown: 'Requested writing.', summary: 'Append writing' }];
  return { harness, receipts, deliver, edits };
}

test('direct note edits await the protected save and deliver a live turn only once', async () => {
  const { harness, deliver, edits } = await fixture();
  let release: (() => void) | undefined;
  harness.saved = new Promise<void>(resolve => { release = resolve; });
  let complete = false;
  const first = deliver('reply', 'note', edits).then(result => { complete = true; return result; });
  const duplicate = deliver('reply', 'note', edits);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(complete, false);
  assert.equal(harness.applied, 1);
  assert.equal(harness.protect, true);
  release!();
  assert.equal((await first).state, 'saved');
  assert.equal((await duplicate).state, 'saved');
  assert.equal((await deliver('reply', 'note', edits)).state, 'saved');
  assert.equal(harness.applied, 1);
});

test('a started delivery without a save receipt is not replayed after reconnect', async () => {
  const { harness, receipts, deliver, edits } = await fixture();
  receipts.set('athena-note-edit:test-account:note:reply', JSON.stringify({ state: 'applying' }));
  const result = await deliver('reply', 'note', edits);
  assert.equal(result.state, 'blocked');
  assert.match(result.error ?? '', /haven’t applied it twice/);
  assert.equal(harness.applied, 0);
});

test('invalid local receipts never claim a save or replay an edit', async () => {
  const { harness, receipts, deliver, edits } = await fixture();
  const saved = { state: 'saved', applied: 1, failed: [] };
  for (const raw of ['', '{', ...[
    { ...saved, applied: 0 }, { ...saved, applied: 1.5 }, { ...saved, failed: ['missing'] },
    { ...saved, state: 'partial' }, { ...saved, error: 'Conflict' }, { ...saved, versionId: 'server' },
    { ...saved, background: true },
  ].map(item => JSON.stringify(item))]) {
    receipts.set('athena-note-edit:test-account:note:reply', raw);
    assert.equal((await deliver('reply', 'note', edits)).state, 'blocked');
  }
  assert.equal(harness.applied, 0);
});

test('failed receipt caching does not deny the successful save or permit another application', async () => {
  const { harness, deliver, edits } = await fixture();
  harness.rejectFinalReceipt = true;
  assert.equal((await deliver('reply', 'note', edits)).state, 'saved');
  assert.equal((await deliver('reply', 'note', edits)).state, 'blocked');
  assert.equal(harness.applied, 1);
});

test('missing targets, identities and stable message IDs cannot mutate the editor', async () => {
  const { harness, deliver, edits } = await fixture();
  assert.equal((await deliver(undefined, 'note', edits)).state, 'blocked');
  harness.noteId = 'different-note';
  assert.equal((await deliver('reply', 'note', edits)).state, 'blocked');
  harness.identity = '';
  assert.equal((await deliver('another-reply', 'note', edits)).state, 'blocked');
  assert.equal(harness.applied, 0);
});

test('a stale or mixed proposal cannot overwrite a newer version or report zero edits as saved', async () => {
  const { harness, deliver, edits } = await fixture();
  const stale = { ...edits[0]!, expectedRevision: 6 };
  const current = { ...edits[0]!, expectedRevision: 7 };
  assert.equal((await deliver('stale', 'note', [stale])).state, 'blocked');
  assert.equal((await deliver('mixed', 'note', [current, stale])).state, 'blocked');
  assert.equal(harness.applied, 0);
  harness.result = { applied: 0, failed: ['Passage missing'] };
  const blocked = await deliver('missing', 'note', [current]);
  assert.equal(blocked.state, 'blocked');
  assert.equal(blocked.error, 'Passage missing');
  assert.equal(harness.applied, 1);
  assert.equal(harness.saves, 0);
});

test('partial edits and failed saves are reported accurately and never replayed', async () => {
  const { harness, deliver, edits } = await fixture();
  harness.result = { applied: 1, failed: ['The second passage changed.'] };
  const partial = await deliver('partial', 'note', edits);
  assert.equal(partial.state, 'partial');
  assert.equal(partial.failed[0], harness.result.failed[0]);
  harness.saved = Promise.reject(new Error('Revision conflict: draft retained.'));
  const failed = await deliver('failed', 'note', edits);
  assert.equal(failed.state, 'blocked');
  assert.equal(failed.applied, 1);
  assert.match(failed.error ?? '', /Revision conflict/);
  assert.equal((await deliver('failed', 'note', edits)).state, 'blocked');
  assert.equal(harness.applied, 2);
});
