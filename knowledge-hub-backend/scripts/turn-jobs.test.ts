import 'dotenv/config';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { getEventListeners } from 'node:events';
import { startTurnJob, cancelTurnJob, subscribeTurnJob, getSessionTurnJob, ackNoteFlush, requestNoteFlush, waitForNoteTasks, type TurnEvent } from '../src/ai/turnJobs.js';
import type { TurnHooks } from '../src/ai/conversationService.js';
import { abortable } from '../src/ai/abortable.js';

const tick = async (): Promise<void> => { await new Promise(resolve => setImmediate(resolve)); };

test('one viewer cannot clear a different editor, and a rejected flush blocks background changes', async () => {
  for (const saved of [false, true]) {
    const id = randomUUID();
    const flushIds: string[] = [];
    let result: unknown;
    startTurnJob(id, randomUUID(), 'Edit', async hooks => {
      hooks.promoteToBackground?.();
      return requestNoteFlush(id, 'note');
    }, () => {});
    for (let viewer = 0; viewer < 2; viewer++) {
      subscribeTurnJob(id, event => {
        if (event.type === 'edits-ready') flushIds.push(event.flushId);
        if (event.type === 'done') result = event.data;
      });
    }
    await tick();
    assert.equal(new Set(flushIds).size, 2);
    assert.equal(ackNoteFlush(id, flushIds[0]!, true), true);
    assert.equal(ackNoteFlush(id, flushIds[0]!, true), false);
    await tick();
    assert.equal(result, undefined);
    assert.equal(ackNoteFlush(id, flushIds[1]!, saved), true);
    await tick();
    assert.equal(result, saved);
    assert.equal(ackNoteFlush(id, flushIds[1]!, true), false);
  }
});

test('a silent viewer blocks saving and cannot acknowledge once the deadline expires', async t => {
  const id = randomUUID();
  let flushId = '';
  let result: unknown;
  startTurnJob(id, randomUUID(), 'Edit', async () => requestNoteFlush(id, 'note'), () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  subscribeTurnJob(id, event => {
    if (event.type === 'edits-ready') flushId = event.flushId;
    if (event.type === 'done') result = event.data;
  });
  await tick();
  assert.ok(flushId);
  t.mock.timers.tick(8_000);
  assert.equal(ackNoteFlush(id, flushId, true), false);
  t.mock.timers.reset();
  await tick();
  assert.equal(result, false);
});

test('a detached task needs no editor, while cancellation releases pending editors and wait listeners', async () => {
  const id = randomUUID();
  const noteId = randomUUID();
  let acknowledge = '';
  let detached: boolean | undefined;
  startTurnJob(id, randomUUID(), 'Edit', async hooks => {
    hooks.promoteToBackground?.();
    hooks.onTargetNote?.(noteId);
    detached = await requestNoteFlush(id, noteId);
    subscribeTurnJob(id, event => { if (event.type === 'edits-ready') acknowledge = event.flushId; });
    return requestNoteFlush(id, noteId);
  }, () => {});
  await tick();
  assert.equal(detached, true);
  assert.ok(acknowledge);
  const controller = new AbortController();
  const waiting = waitForNoteTasks(noteId, undefined, controller.signal);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 1);
  assert.equal(cancelTurnJob(id), true);
  assert.equal(await waiting, true);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  assert.equal(ackNoteFlush(id, acknowledge, true), false);
  controller.abort(new Error('Stopped'));
  await assert.rejects(waitForNoteTasks(noteId, undefined, controller.signal), /Stopped/);
});

test('Stop releases a hung preparation and ignores its late activity/result', async () => {
  const id = randomUUID();
  const sessionId = randomUUID();
  let finish!: (result: string) => void;
  let hooks!: TurnHooks;
  let finished = 0;
  startTurnJob(id, sessionId, 'thoughts?', async h => {
    hooks = h;
    return new Promise<string>(resolve => { finish = resolve; });
  }, () => { finished++; });
  const events: TurnEvent[] = [];
  const unsubscribe = subscribeTurnJob(id, e => { events.push(e); })!;
  await tick();
  assert.equal(cancelTurnJob(id), true);
  assert.equal(cancelTurnJob(id), false);
  await tick();
  assert.equal(getSessionTurnJob(sessionId), null);
  assert.equal(finished, 1);
  assert.deepEqual(events.at(-1), { type: 'error', message: 'Stopped', stopped: true });
  const count = events.length;
  hooks.onDelta?.('late reply');
  hooks.onActivity?.('late activity');
  finish('late result');
  await tick();
  assert.equal(events.length, count);
  unsubscribe();
});

test('whole-turn deadline covers preparation and reports timeout, not Stop', async () => {
  const id = randomUUID();
  const sessionId = randomUUID();
  let finished = 0;
  const outcome = new Promise<TurnEvent>(resolve => {
    startTurnJob(id, sessionId, 'thoughts?', async () => new Promise(() => {}),
      () => { finished++; }, true, 15);
    subscribeTurnJob(id, e => { if (e.type === 'error') resolve(e); });
  });
  const event = await outcome;
  await tick();
  assert.equal(event.type, 'error');
  if (event.type === 'error') {
    assert.equal(event.stopped, false);
    assert.match(event.message, /took too long/);
  }
  assert.equal(getSessionTurnJob(sessionId), null);
  assert.equal(finished, 1);
});

test('normal completed turns still replay their result', async () => {
  const id = randomUUID();
  let hooks!: TurnHooks;
  startTurnJob(id, randomUUID(), 'hello', async h => { hooks = h; h.onDelta?.('provisional'); return 'reply'; }, () => {});
  await tick();
  hooks.onDelta?.('too late');
  const events: TurnEvent[] = [];
  subscribeTurnJob(id, e => { events.push(e); });
  assert.equal(events[0]?.type === 'snapshot' && events[0].text, '');
  assert.deepEqual(events.at(-1), { type: 'done', data: 'reply' });
  assert.equal(cancelTurnJob(id), false);
});

test('provider failures reset provisional speech and reconnects replay only a safe explanation', async () => {
  const id = randomUUID();
  const live: TurnEvent[] = [];
  startTurnJob(id, randomUUID(), 'Review this', async hooks => {
    hooks.onDelta?.('provisional');
    throw new Error('Internal provider diagnostic: fetch_web_page');
  }, () => {});
  subscribeTurnJob(id, event => live.push(event));
  await tick();
  assert.deepEqual(live.slice(-2).map(event => event.type), ['reset', 'error']);
  const replay: TurnEvent[] = [];
  subscribeTurnJob(id, event => replay.push(event));
  assert.equal(replay[0]?.type === 'snapshot' && replay[0].text, '');
  assert.deepEqual(replay.at(-1), live.at(-1));
  assert.doesNotMatch(JSON.stringify(replay), /provider diagnostic|fetch_web_page|provisional/);
  assert.match(JSON.stringify(replay), /before repeating an action/);
});

test('checkpoint progress extends document work beyond the original turn deadline without disabling Stop', async () => {
  const id = randomUUID();
  const sessionId = randomUUID();
  let elapsed = 0;
  const result = new Promise<TurnEvent>(resolve => {
    startTurnJob(id, sessionId, 'Read the full document', async hooks => {
      for (let i = 0; i < 4; i++) {
        await new Promise(done => setTimeout(done, 15));
        elapsed += 15;
        hooks.onReadingProgress?.();
      }
      return 'Read every page';
    }, () => {}, true, 40);
    subscribeTurnJob(id, event => { if (event.type === 'done' || event.type === 'error') resolve(event); });
  });
  assert.deepEqual(await result, { type: 'done', data: 'Read every page' });
  assert.ok(elapsed > 40);
});

test('Stop before preparation starts prevents the work from running', async () => {
  const id = randomUUID();
  let ran = false;
  startTurnJob(id, randomUUID(), 'thoughts?', async () => { ran = true; }, () => {});
  assert.equal(cancelTurnJob(id), true);
  await tick();
  assert.equal(ran, false);
});

test('aborted optional work rejects promptly even when the provider ignores cancellation', async () => {
  const controller = new AbortController();
  const result = abortable(new Promise(() => {}), controller.signal);
  controller.abort(new Error('storage timed out'));
  await assert.rejects(result, /storage timed out/);
});
