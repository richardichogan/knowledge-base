import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editorialAgent } from '../src/agents/agentIdentity.js';
import { ChatContentDrafts, requestsPublicDraft } from '../src/ai/chatContentDraft.js';
import { getFoundryClient } from '../src/ai/foundryClient.js';
import { generateLinkedInDraft } from '../src/ai/linkedInDraft.js';

const request = 'Write a LinkedIn post in chat.';
const context = { request, userText: [request], guidance: '', tokens: 700 };
const args = { format: 'linkedin', instruction: request, sources: ['original'] };
const copy = 'Purview DLP extends to Cowork.';
const neverWrite = async (): Promise<never> => assert.fail('No evidence should have reached a writer');

test('Discover and chat commission Calliope against the original and return only the copy Momus checked', async t => {
  const stages: string[] = [];
  const source = 'Purview DLP can restrict the sensitive material Cowork uses.';
  t.mock.method(globalThis, 'fetch', async () => assert.fail('Drafting must not deliver or schedule anything'));
  t.mock.method(getFoundryClient('discover-linkedin'), 'chat', async (_model, messages) => {
    stages.push(String(editorialAgent.getStore()));
    assert.equal(JSON.parse(messages.at(-1)!.content).content, source);
    return JSON.stringify({ summary: copy, observation: '' });
  });
  t.mock.method(getFoundryClient('content-draft-author'), 'chatBulk', async messages => {
    stages.push(String(editorialAgent.getStore()));
    assert.equal(JSON.parse(messages.at(-1)!.content).sources[0].text, source);
    return copy;
  });
  let pass = true;
  t.mock.method(getFoundryClient('discover-editorial'), 'chat', async (_model, messages) => {
    stages.push(String(editorialAgent.getStore()));
    assert.equal(JSON.parse(messages.at(-1)!.content).copy, copy);
    return JSON.stringify({ pass, reason: pass ? 'The copy covers the selected source.' : 'Wrong subject.' });
  });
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
  }, async (_brief, text) => text);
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
  }, async (_brief, text) => text);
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
  page('original', 'v2', 4, 'idea', null);
  await assert.rejects(turn.author(args, fromSpark, neverWrite), /not been read in full/);
  page('original', 'v2', 0, 'New ', 4);
  page('original', 'v2', 4, 'idea', null);
  const { draftRef } = await turn.author(args, fromSpark, async brief => {
    assert.deepEqual(brief.evidence, { request, commission: request, sources: [{ text: 'New idea', selected: true }], userMaterial: undefined });
    return copy;
  }, async (_brief, text) => text);
  assert.equal(turn.resolve(draftRef), copy);
});
