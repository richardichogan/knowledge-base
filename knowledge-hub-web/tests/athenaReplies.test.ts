import assert from 'node:assert/strict';
import { test } from 'node:test';
import { confirmedReply, isAlternateReply, isChatReply, isChatTurnEvent, savedTurnReply } from '../src/services/athenaReplies';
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
});

test('only a real answer with no outstanding edit failure deserves a completion notice', () => {
  assert.equal(confirmedReply({ ...reply, reply: '  ' }), false);
  assert.equal(confirmedReply({ ...reply, contextUsed: { ...context, turnIncomplete: true } }), false);
  assert.equal(confirmedReply({ ...reply, noteEditResult: { state: 'blocked', applied: 0, failed: ['conflict'] } }), false);
  assert.equal(confirmedReply({ ...reply, noteEditResult: { state: 'partial', applied: 1, failed: ['conflict'] } }), false);
  assert.equal(confirmedReply({ ...reply, noteEditResult: { state: 'saved', applied: 1, failed: [] } }), true);
  assert.equal(confirmedReply(reply), true);
});
