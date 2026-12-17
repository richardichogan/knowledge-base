import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Schema } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { LiveNoteLinks, replacements, type Editor } from '../src/notes/liveNoteLinks';

test('a paste links only the inserted occurrences as one undoable edit and keeps the caret after the text', () => {
  const schema = new Schema({ nodes: {
    doc: { content: 'paragraph+' }, paragraph: { content: 'inline*' }, text: { group: 'inline' },
    entityMention: { inline: true, atom: true, group: 'inline', attrs: { entityType: {}, entityId: {}, originalText: {} } },
  } });
  const doc = schema.node('doc', null, schema.node('paragraph', null, schema.text('Alex Alex Alex!')));
  let state = EditorState.create({ schema, doc, selection: TextSelection.create(doc, 16), plugins: [history()] });
  const target = { type: 'person' as const, title: 'Alex', id: 'person', href: '/people' };
  const matches = [1, 6, 11].map(from => ({ from, to: from + 4 }));
  const tr = replacements(state, [{ target, matches }], [{ from: 6, to: 15 }]);
  state = state.apply(tr);
  assert.equal(state.doc.textContent, 'Alex  !');
  assert.equal(state.selection.from, 10);
  const links = new LiveNoteLinks({} as Editor, 'note', true);
  assert.ok(undo(state, change => {
    links.track(change, false);
    state = state.apply(change);
  }));
  assert.ok(state.doc.eq(doc));
  assert.equal(links.pending, false);
  const ambiguous = { ...target, requiresClarification: true };
  assert.equal(replacements(state, [{ target: ambiguous, matches }], matches).docChanged, false);
});
