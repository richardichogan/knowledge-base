import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confirmedReply, isAlternateReply, isChatReply, isChatTurnEvent, mergeAlternates, mergeChatMessage, savedTurnReply } from '../src/services/athenaReplies';
import type { ChatMessage, ChatResponse } from '../src/types';

const context = { project: null, instructions: 0, inView: null, found: [], auto: [], outputs: 0, decisions: 0, screens: 0 };
const reply: ChatResponse = { sessionId: 'chat', reply: 'Here is the answer.', pendingActions: [] };

test('malformed or mismatched completions cannot trigger delivery; alternate replies have a separate contract', () => {
  assert.equal(isChatTurnEvent({ type: 'delta', text: null }), false);
  assert.equal(isChatTurnEvent({ type: 'error', stopped: 'false', message: 'Oops' }), false);
  assert.equal(isChatTurnEvent({ type: 'reset' }), true);
  assert.equal(isChatTurnEvent({ type: 'edits-ready', noteId: 'note' }), false);
  assert.equal(isChatTurnEvent({ type: 'edits-ready', noteId: 'note', flushId: 'viewer' }), true);
  const alternate = { id: 'alt', messageId: '1', model: 'other', label: 'Other', content: 'Another answer.' };
  assert.equal(isAlternateReply(alternate), true);
  assert.equal(isAlternateReply(reply), false);
  for (const invalid of [alternate, undefined, { ...reply, reply: 5 }, { ...reply, reply: ' ' }, { ...reply, noteEdits: [null] },
    { ...reply, noteEdits: [{ action: 'append', delivery: 'unknown' }] }, { ...reply, contextUsed: { ...context, turnIncomplete: 'false' } },
    { ...reply, noteEditResult: { state: 'saved', failed: ['conflict'], applied: 1 } },
    { ...reply, pendingActions: null }, { ...reply, contextUsed: { ...context, turnId: 'another' } }]) {
    assert.equal(isChatReply(invalid, 'turn'), false);
  }
  assert.equal(isChatReply({ ...reply, contextUsed: { ...context, turnId: 'turn' } }, 'turn'), true);
  assert.equal(isChatReply(reply, 'turn', 'another-chat'), false);
  assert.equal(isChatReply({ ...reply, noteEditResult: { state: 'saved' } }, 'turn'), false);
});

test('alternate receipts match the requested reply, model and job, even when list and live results overlap', () => {
  const target = { messageId: '2', model: 'other', alternateId: 'turn' };
  const answer = { messageId: '2', model: 'other', id: 'turn', label: 'Other', content: 'Answer A', createdAt: 'now' };
  const second = { ...answer, id: 'another', content: 'Answer B' };
  assert.equal(isAlternateReply(answer, target), true);
  for (const invalid of [second, { ...answer, messageId: '3' }, { ...answer, model: 'original' }, { ...answer, content: ' ' }]) {
    assert.equal(isAlternateReply(invalid, target), false);
  }
  assert.equal(isAlternateReply(second, { messageId: '2', model: 'other' }), true);
  assert.deepEqual(mergeAlternates([answer], [answer, second]), { '2': [answer, second] });
  assert.deepEqual(mergeAlternates([answer, second], [second]), { '2': [answer, second] });
});

test('a missing turn can only recover its own saved assistant reply, never an adjacent background result', () => {
  const history: ChatMessage[] = [
    { role: 'assistant', content: 'Earlier reply', id: '1', timestamp: 'now' },
    { role: 'user', content: 'Same question', id: '2', timestamp: 'now' },
    { role: 'assistant', content: 'Other answer', id: '3', timestamp: 'now', contextUsed: { ...context, turnId: 'other' } },
  ];
  assert.equal(savedTurnReply(history, undefined), undefined);
  assert.equal(savedTurnReply(history, 'missing'), undefined);
  history.push({ role: 'assistant', content: 'Recovered answer', id: '4', timestamp: 'now', contextUsed: { ...context, turnId: 'missing' } });
  assert.equal(savedTurnReply(history, 'missing')?.id, '4');
  assert.equal(confirmedReply(history[1]!), false);
  assert.equal(confirmedReply(history[3]!), true);
  assert.equal(savedTurnReply([{ ...history[3]!, noteEdits: [{ action: 'append', markdown: 'Do not replay', summary: 'Append' }] }], 'missing'), undefined);
  assert.equal(confirmedReply({ ...history[3]!, noteEditResult: { state: 'blocked', applied: 0, failed: [] } }), false);
  history.push({ ...history[3]!, id: '5', content: 'Another answer claiming the same turn' });
  assert.equal(savedTurnReply(history, 'missing'), undefined);
});

test('live and recovered replies merge in either order without losing a saved receipt or newer messages', () => {
  const old: ChatMessage = { id: '1', role: 'assistant', timestamp: 'before', content: 'Queued',
    noteEditResult: { state: 'blocked', applied: 0, failed: ['Not confirmed yet'] } };
  const live: ChatMessage = { ...old, timestamp: 'after', nextSteps: ['Read the result'],
    noteEditResult: { state: 'saved', applied: 1, failed: [] } };
  const newer: ChatMessage = { role: 'user', content: 'Next question', timestamp: 'later' };
  const updated = mergeChatMessage([old, newer], live, 'live');
  assert.deepEqual(updated, [{ ...live, timestamp: old.timestamp }, newer]);
  assert.deepEqual(mergeChatMessage(updated, old, 'history'), updated);
  assert.deepEqual(mergeChatMessage([old], live, 'history'), [{ ...old, noteEditResult: live.noteEditResult }]);
});

test('only a real answer with no outstanding edit failure deserves a completion notice', () => {
  assert.equal(confirmedReply({ ...reply, reply: '  ' }), false);
  assert.equal(confirmedReply({ ...reply, contextUsed: { ...context, turnIncomplete: true } }), false);
  assert.equal(confirmedReply({ ...reply, noteEditResult: { state: 'blocked', applied: 0, failed: ['conflict'] } }), false);
  assert.equal(confirmedReply({ ...reply, noteEditResult: { state: 'partial', applied: 1, failed: ['conflict'] } }), false);
  assert.equal(confirmedReply({ ...reply, noteEditResult: { state: 'saved', applied: 1, failed: [] } }), true);
  assert.equal(confirmedReply(reply), true);
});
