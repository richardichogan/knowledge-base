import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getDb } from '../src/db/db.js';
import { editorialAgent } from '../src/agents/agentIdentity.js';
import { ChatContentDrafts, draftDiscussion, requestsPublicDraft } from '../src/ai/chatContentDraft.js';
import { getFoundryClient } from '../src/ai/foundryClient.js';
import { mockFoundry } from './fixtures/mockFoundry.js';
import { generateLinkedInDraft } from '../src/ai/linkedInDraft.js';

const request = 'Write a LinkedIn post in chat.';
const context = { request, userText: [request], guidance: '', tokens: 700 };
const args = { format: 'linkedin', instruction: request, sources: ['original'] };
const copy = 'Purview DLP extends to Cowork.';
const neverWrite = async (): Promise<never> => assert.fail('No evidence should have reached a writer');

test('Discover and chat commission Calliope against the original and return only the copy Momus checked', async t => {
  t.mock.method(getDb(), 'query', async () => ({ rows: [] }));
  const stages: string[] = [];
  const source = 'Purview DLP can restrict the sensitive material Cowork uses.';
  t.mock.method(globalThis, 'fetch', async () => assert.fail('Drafting must not deliver or schedule anything'));
  mockFoundry(t.mock, 'chat', async (_model, messages) => {
    stages.push(String(editorialAgent.getStore()));
    assert.equal(JSON.parse(messages.at(-1)!.content).content, source);
    return JSON.stringify({ summary: copy, observation: '' });
  }, getFoundryClient('discover-linkedin'));
  mockFoundry(t.mock, 'chatBulk', async messages => {
    stages.push(String(editorialAgent.getStore()));
    assert.equal(JSON.parse(messages.at(-1)!.content).sources[0].text, source);
    return copy;
  }, getFoundryClient('content-draft-author'));
  let pass = true;
  mockFoundry(t.mock, 'chat', async (_model, messages) => {
    stages.push(String(editorialAgent.getStore()));
    assert.equal(JSON.parse(messages.at(-1)!.content).copy, copy);
    return JSON.stringify({ pass, reason: pass ? 'The copy covers the selected source.' : 'Wrong subject.' });
  }, getFoundryClient('discover-editorial'));
  const discover = await generateLinkedInDraft({ title: 'Cowork', body: source, source: 'email', url: null });
  const turn = new ChatContentDrafts();
  turn.add('original', source);
  const { draftRef } = await turn.author(args, context);
  assert.equal(turn.resolve(draftRef), discover.post);
  assert.deepEqual(stages, ['calliope', 'momus', 'calliope', 'momus']);
  pass = false;
  const rejected = new ChatContentDrafts();
  rejected.add('original', source);
  await assert.rejects(rejected.author(args, context), /Wrong subject/);
  assert.equal(rejected.size, 0);
});

test('questions and accepted reads are not commissions; accepting an offer to draft is', () => {
  assert.equal(requestsPublicDraft('Why did my draft fail?', [], true), false);
  assert.equal(requestsPublicDraft('Yes', [{ role: 'assistant', content: 'I can read the blog draft.' }], true), false);
  assert.equal(requestsPublicDraft('Yes', [{ role: 'assistant', content: 'I can draft the newsletter.' }], false), true);
  assert.equal(requestsPublicDraft(request, [], false), true);
  assert.equal(draftDiscussion('Has anyone made a video about this?', []), true);
  assert.equal(draftDiscussion('Explain why the draft failed.', []), true);
  assert.equal(draftDiscussion('Do not draft anything. What do you think?', []), true);
  assert.equal(draftDiscussion('What do you think? Then write a LinkedIn post.', []), false);
  assert.equal(draftDiscussion('Yes', [{ role: 'assistant', content: 'Shall I draft the newsletter?' }]), false);
  assert.equal(draftDiscussion('Yes', [{ role: 'assistant', content: 'Shall I check the newsletter?' }]), true);
  assert.equal(draftDiscussion('Can you explain why my draft failed?', []), true);
  assert.equal(draftDiscussion('Could you write a LinkedIn post?', []), false);
  assert.equal(draftDiscussion('Do it properly!!!!!', [{ role: 'assistant', content: 'Shall I fix it?' }]), false);
  assert.equal(draftDiscussion('Explain the typo and fix the note.', []), false);
  assert.equal(draftDiscussion('Did you fix the note?', []), true);
  assert.equal(draftDiscussion('Do not draft anything. (Requested action — draft: write a post)', []), true);
  assert.equal(draftDiscussion('Don’t edit the note. Write a LinkedIn post in chat.', []), false);
});

test('verbs describing button options are not instructions, even in editorial chat', () => {
  for (const question of [
    'What does this button do: draft a LinkedIn post or publish it?',
    'Does this button check the article then draft a LinkedIn post?',
    'Can you explain whether this will draft and publish it?',
    '[Viewing note: Blog]\nWhich action does it take: write a post or save the note?',
  ]) {
    assert.equal(requestsPublicDraft(question, [], false), false, question);
    assert.equal(requestsPublicDraft(question, [], true), false, question);
    assert.equal(draftDiscussion(question, []), true, question);
  }
  assert.equal(requestsPublicDraft('What does this do: draft a LinkedIn post? Then save the note.', [], true), false);
  assert.equal(requestsPublicDraft('What do you think? Then write a LinkedIn post.', [], false), true);
  assert.equal(requestsPublicDraft('Could you write a LinkedIn post?', [], false), true);
  assert.equal(draftDiscussion('Could you publish the blog post?', []), false);
});

test('automatic reads require an exact selection, a supplied source or a validated continuation', () => {
  const turn = new ChatContentDrafts();
  const url = 'https://example.org/article';
  const selected = { type: 'discover', id: 'original' };
  assert.equal(turn.recoveryRead('other', request, selected), undefined);
  assert.equal(turn.recoveryRead(url, `${request} Include a link to ${url}.`), undefined);
  assert.deepEqual(turn.recoveryRead('original', request, selected), { name: 'read_knowledge_record', args: { id: 'original', kind: 'content-item' } });
  turn.admit('read_knowledge_record', { id: 'original' }, { status: 'ok', record: {
    fields: { source: 'discovered-article' }, locator: { externalUrl: url }, content: 'Teaser only' } });
  assert.deepEqual(turn.recoveryRead('original', request, selected), { name: 'fetch_web_page', args: { url, fullDocument: true } });
  turn.admit('fetch_web_page', { url }, { success: false, error: 'unavailable' });
  assert.equal(turn.recoveryRead('original', request, selected), undefined);
  turn.admit('read_knowledge_record', { id: 'original' }, { status: 'excluded' });
  assert.equal(turn.recoveryRead('original', request, selected), undefined);
  turn.admit('read_output', { output_id: 'out' }, { id: 'out', version: 7, content: 'abc', offset: 0, totalChars: 6, nextOffset: 3 });
  assert.deepEqual(turn.recoveryRead('out', request), { name: 'read_output', args: { output_id: 'out', expected_version: 7, offset: 3 } });
  turn.clear();
  assert.equal(turn.recoveryRead('out', request), undefined);
  assert.equal(turn.recoveryRead('original', request, selected), undefined);
});

test('an exact knowledge cursor can continue, but mismatches, gaps and over-budget originals never reach the author', async () => {
  const turn = new ChatContentDrafts();
  const note = { kind: 'note', id: 'original' };
  const record = { ref: note, version: 'v1', startOffset: 0, endOffset: 3, totalChars: 6, content: 'abc',
    extractionState: 'complete', nextCursor: 'page-two' };
  for (const bad of [{ version: 'v2' }, { startOffset: 4 }, { ref: { ...note, id: 'other' } }, { totalChars: 120_001 }]) {
    turn.admit('read_knowledge_record', note, { status: 'partial', issues: [], record });
    const next = turn.recoveryRead('original', request);
    assert.deepEqual(next, { name: 'read_knowledge_record', args: { ...note, cursor: 'page-two' } });
    turn.admit(next!.name, next!.args, { status: 'ok', issues: [], record: {
      ...record, startOffset: 3, endOffset: 6, content: 'def', nextCursor: null, ...bad } });
    assert.equal(turn.recoveryRead('original', request, { type: 'note', id: 'original' }), undefined);
    await assert.rejects(turn.author(args, context, neverWrite), /not been read in full/);
  }
});

test('failed or mismatched reads invalidate previously admitted originals', async () => {
  const turn = new ChatContentDrafts();
  const url = 'https://example.org/article';
  const web = { ...args, sources: [url] };
  for (const result of [{ success: false }, { partial: true }, { success: true, truncated: false, url: 'https://example.org/other', content: 'Other' }]) {
    turn.admit('fetch_web_page', { url }, { success: true, url, content: 'Complete', truncated: false });
    turn.admit('fetch_web_page', { url }, result);
    await assert.rejects(turn.author(web, context, neverWrite), /not been read in full/);
  }
});

test('a command, a Discover excerpt and an unscoped roadmap page never reach the author', async () => {
  const turn = new ChatContentDrafts();
  await assert.rejects(turn.author({ ...args, sources: [], userMaterial: request }, context, neverWrite), /substantive source material/);
  const url = 'https://www.microsoft.com/microsoft-365/roadmap?id=582559';
  turn.admit('read_knowledge_record', { id: 'original' }, { status: 'ok', issues: [], record: { extractionState: 'complete',
    fields: { source: 'discovered-article' }, locator: { externalUrl: url }, content: 'Cached teaser', version: 'v1',
    startOffset: 0, endOffset: 12, totalChars: 12, nextCursor: null } });
  await assert.rejects(turn.author(args, context, neverWrite), /not been read in full/);
  turn.admit('fetch_web_page', { url }, { success: true, url, content: 'Copilot Autopilot overview', truncated: false });
  await assert.rejects(turn.author({ ...args, sources: [url] }, context, neverWrite), /582559/);
  turn.admit('fetch_web_page', { url }, { success: true, url, content: copy, roadmapItemId: '582559', truncated: false });
  turn.clear();
  await assert.rejects(turn.author({ ...args, sources: [url] }, context, neverWrite), /not been read in full/);
});

test('only contiguous pages of one version can back a replacement; the destination receives its actual read version', async () => {
  const turn = new ChatContentDrafts();
  const page = (version: number, offset: number, content: string, nextOffset: number | null) =>
    turn.admit('read_output', { output_id: 'original' }, { id: 'original', version, offset, totalChars: 6, nextOffset, content });
  page(3, 0, 'abc', 3);
  await assert.rejects(turn.author(args, context, neverWrite), /not been read in full/);
  page(4, 3, 'def', null);
  await assert.rejects(turn.author(args, context, neverWrite), /not been read in full/);
  page(4, 0, 'abc', 3);
  page(4, 3, 'def', null);
  const { draftRef } = await turn.author(args, context, async brief => {
    assert.deepEqual(brief.evidence, { request, commission: request, sources: [{ text: 'abcdef', outputVersion: 4 }], userMaterial: undefined });
    return copy;
  }, async () => ({ pass: true, reason: 'Clean.' }));
  assert.deepEqual(turn.materialize('save_output', { content: draftRef, output_id: 'original', expected_version: 99 }, true),
    { content: copy, output_id: 'original', expected_version: 4 });
  assert.throws(() => turn.materialize('save_output', { content: draftRef, output_id: 'other' }, true), /target Output/);
  assert.throws(() => turn.materialize('save_output', { content: `${draftRef} more` }, true), /exact draftRef/);
  turn.clear();
  assert.equal(turn.resolve(draftRef), undefined);
});

test('the selected article must be read; an adjacent original or a link requested for readers is not a substitute', async () => {
  const turn = new ChatContentDrafts();
  const original = 'https://example.org/purview';
  const other = 'https://example.org/autopilot';
  const signup = 'https://example.org/register';
  const read = (url: string, content: string) => turn.admit('fetch_web_page', { url }, { success: true, url, content, truncated: false });
  read(other, 'Recurring tasks.');
  const commission = { ...context, request: `Write about [the Purview update](${original}) and include a link to ${signup}.` };
  await assert.rejects(turn.author({ ...args, sources: [other] }, commission, neverWrite), /different original/);
  turn.admit('read_knowledge_record', { id: 'selection' }, { status: 'ok', record: {
    fields: { source: 'discovered-article' }, locator: { externalUrl: original }, content: 'Feed teaser' } });
  const fromPage = { ...context, selectedSourceId: 'selection' };
  await assert.rejects(turn.author({ ...args, sources: [other] }, fromPage, neverWrite), /selected item/);
  read(original, 'The selected Purview announcement.');
  const selected = { ...args, sources: [other, original] };
  const { draftRef } = await turn.author(selected, { ...commission, selectedSourceId: 'selection' }, async brief => {
    assert.deepEqual(brief.evidence, { request: commission.request, commission: request,
      sources: [{ url: other, text: 'Recurring tasks.' }, { url: original, text: 'The selected Purview announcement.', selected: true }], userMaterial: undefined });
    return copy;
  }, async () => ({ pass: true, reason: 'Clean.' }));
  assert.equal(turn.resolve(draftRef), copy);
  await assert.rejects(turn.author(selected, { ...commission, request: `${commission.request} Also use ${signup} as a source.` }, neverWrite), /different original/);
});

test('a selected Spark needs its own complete version, not another Spark or pages spliced across an edit', async () => {
  const turn = new ChatContentDrafts();
  const page = (id: string, version: string, offset: number, body: string, nextOffset: number | null) =>
    turn.admit('read_sparks', { sparkId: id, offset }, { sparks: [{ id, version, body, totalChars: 8, nextOffset }] });
  const fromSpark = { ...context, selectedSourceId: 'original' };
  page('other', 'v1', 0, 'Old idea', null);
  await assert.rejects(turn.author({ ...args, sources: ['other'] }, fromSpark, neverWrite), /selected item/);
  page('original', 'v1', 0, 'Old ', 4);
  assert.deepEqual(turn.recoveryRead('original', request), { name: 'read_sparks', args: { sparkId: 'original', offset: 4 } });
  page('original', 'v2', 4, 'idea', null);
  assert.equal(turn.recoveryRead('original', request, { type: 'spark', id: 'original' }), undefined);
  await assert.rejects(turn.author(args, fromSpark, neverWrite), /not been read in full/);
  page('original', 'v2', 0, 'New ', 4);
  page('original', 'v2', 4, 'idea', null);
  const { draftRef } = await turn.author(args, fromSpark, async brief => {
    assert.deepEqual(brief.evidence, { request, commission: request, sources: [{ text: 'New idea', selected: true }], userMaterial: undefined });
    return copy;
  }, async () => ({ pass: true, reason: 'Clean.' }));
  assert.equal(turn.resolve(draftRef), copy);
});
