import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildComposerIntent } from '../src/chat/composerIntent';
import { insertChatMention } from '../src/chat/mentions';
import { chatStorageKey, turnPageContext } from '../src/chat/sessionLaunch';

test('company follow-ups retain the selected ID but never resend a dismissed context', () => {
  const page = { type: 'company', id: 'one', title: 'Shared name' };
  const options = { dismissed: false, first: false, linkedPanel: false, lastKey: null };
  const first = turnPageContext(page, options)!;
  const next = { ...options, lastKey: first.key };
  assert.equal(turnPageContext(page, next)?.pageContext.id, 'one');
  assert.equal(turnPageContext(page, { ...next, dismissed: true }), undefined);
  assert.equal(turnPageContext({ ...page, id: 'two' }, next)?.pageContext.id, 'two');
  const project = { ...page, type: 'project' };
  const lastKey = turnPageContext(project, options)!.key;
  assert.equal(turnPageContext(project, { ...options, lastKey }), undefined);
});

test('linked chats never reuse the floating conversation and reflections restore their own session', () => {
  const widget = { fixed: false, standalone: false, linked: false, compact: true, persona: 'general', reflectionDate: null };
  assert.equal(chatStorageKey({ ...widget, linked: true }), '');
  assert.equal(chatStorageKey({ ...widget, fixed: true }), '');
  const standalone = { ...widget, standalone: true };
  assert.notEqual(chatStorageKey(widget), chatStorageKey(standalone));
  assert.notEqual(chatStorageKey(standalone), chatStorageKey({ ...standalone, reflectionDate: '2026-12-17' }));
  assert.equal(chatStorageKey({ ...widget, reflectionDate: '2026-12-17' }), chatStorageKey({ ...standalone, reflectionDate: '2026-12-17' }));
  assert.notEqual(chatStorageKey({ ...widget, clean: true }), chatStorageKey(widget));
});

test('reading or discussing a Think note does not infer a note-creation action', () => {
  for (const input of [
    'Read the bloody Think note.',
    'Based on the Think note, are we describing the flow accurately?',
    'Can you review the Think note we discussed earlier?',
  ]) {
    const intent = buildComposerIntent({ input, projects: [], activeProjectId: '' });
    assert.equal(intent.effectiveAction, undefined, input);
  }
});

test('explicitly capturing material as a Think note still infers note creation', () => {
  const intent = buildComposerIntent({
    input: 'Capture this conversation as a Think note.',
    projects: [],
    activeProjectId: '',
  });
  assert.equal(intent.effectiveAction, 'note');
});

test('complaints and corrections never infer an action, even when they mention critique', () => {
  for (const input of [
    "you've now gone from doing a critique to explaining what a good post looks like",
    'That is not what I asked for, stop critiquing',
    "I didn't ask for a critique of my complaint",
  ]) {
    const intent = buildComposerIntent({ input, projects: [], activeProjectId: '' });
    assert.equal(intent.effectiveAction, undefined, input);
  }
});

test('imperative critique requests still infer the critique action', () => {
  for (const input of ['Critique this draft for me', 'Can you poke holes in my argument?']) {
    const intent = buildComposerIntent({ input, projects: [], activeProjectId: '' });
    assert.equal(intent.effectiveAction, 'critique', input);
  }
  assert.equal(
    buildComposerIntent({ input: 'The critique section needs work', projects: [], activeProjectId: '' }).effectiveAction,
    undefined,
  );
});

test('saved document mention carries a stable typed reference without deleting surrounding text', () => {
    const result = insertChatMention('Use @scope please', { start: 4, end: 10 }, {
      type: 'note', id: '123', title: 'Scope [draft]', href: '/think?noteId=123', detail: 'spec',
    });
    assert.equal(result.input, 'Use @[Scope draft](/think?noteId=123)  please');
    assert.equal(result.input.slice(result.cursor), ' please');
});
