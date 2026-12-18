import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { mockFoundry } from './fixtures/mockFoundry.js';
import { chatCoreGuidance, chatCoreGuidanceRows } from './fixtures/chatCoreGuidance.js';
import { Pool } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { buildAiContext, assembleMessages } from '../src/ai/contextBuilder.js';
import { buildOutputsBlock, readOutputForChat, saveOutputVersion } from '../src/ai/chatOutputs.js';
import { executeToolCall, getToolDefinitions, type NoteEditTurnState } from '../src/ai/chatTools.js';
import '../src/agents/index.js';
import { readClarityAnalytics } from '../src/ai/externalAnalyticsTools.js';
import { handleConversationTurn } from '../src/ai/conversationService.js';
import { reviewContentQuality, type QualityReviewInput } from '../src/ai/contentQuality.js';
import { FoundryClient, getFoundryClient, type LlmMessage, type LlmToolDefinition } from '../src/ai/foundryClient.js';
import { emptyContextUsed } from '../src/ai/contextUsage.js';
import { focusTools, selectRequiredToolChoice, selectKnowledgeRetrievalChoice } from '../src/ai/toolRouting.js';
import type { NoteEditProposal } from '../src/ai/noteEdits.js';
import { allowsFullNoteRewrite, allowsScriptSectionDeletion, allowsStructuralNoteEdits, checkEditsAgainstNote, noteEditRepairContext } from '../src/ai/noteEdits.js';
import { blocksToTextWithImages, blockContentSpans } from '../src/utils/noteContent.js';
import { scriptNoteBlocks } from '../src/utils/scriptNoteContent.js';
import { getDb } from '../src/db/db.js';
import { readFile } from 'node:fs/promises';
import { emptyDiagram } from '../src/types/diagram.js';
import { READING_BATCH_TOKENS, REVIEW_CONTEXT_RESERVE, textTokens } from '../src/ai/knowledge/reviewContext.js';
import { CONTENT_DRAFT_REVIEW_ROUNDS } from '../src/agents/workforce/contentDraft.js';
import { ChatToolFailures, failedToolResult, unconfirmedWrite } from '../src/ai/chatFailures.js';

const sessionId = '11111111-1111-4111-8111-111111111111';

test('Clarity validates before spending quota and does not report malformed exports as a page', async t => {
  const previous = process.env.CLARITY_DATA_EXPORT_TOKEN;
  process.env.CLARITY_DATA_EXPORT_TOKEN = 'fixture';
  t.after(() => {
    if (previous === undefined) delete process.env.CLARITY_DATA_EXPORT_TOKEN;
    else process.env.CLARITY_DATA_EXPORT_TOKEN = previous;
  });
  let response = Response.json([{ metricName: 'Traffic', information: ['one', 'two', 'three'] }]);
  const request = t.mock.method(globalThis, 'fetch', async () => response);
  for (const args of [{ days: '1' }, { days: 1, limit: 41 }, { days: 1, dimensions: ['unknown'] }]) {
    await assert.rejects(readClarityAnalytics(args), /Choose/);
  }
  assert.equal(request.mock.callCount(), 0);
  const page = await readClarityAnalytics({ days: 1, offset: 1, limit: 1 });
  assert.ok(page && typeof page === 'object' && 'metrics' in page);
  assert.deepEqual(page.metrics, [{ metricName: 'Traffic', information: ['two'], exportRows: 3, nextOffset: 2 }]);
  for (response of [Response.json([null]), Response.json([{ information: 'invalid' }]), new Response('not JSON')]) {
    assert.deepEqual(await readClarityAnalytics({ days: 1 }), { error: 'Microsoft Clarity returned an unexpected response.' });
  }
  assert.equal(request.mock.callCount(), 4);
});
const otherSession = '22222222-2222-4222-8222-222222222222';
const outputId = '33333333-3333-4333-8333-333333333333';

for (const outcome of ['reviewed', 'author failed', 'critic rejected', 'unrelated handoff', 'different Discover item'] as const) test(`public copy cannot be replaced by general chat or saved without a receipt: ${outcome}`, async t => {
  const db = new Pool();
  t.after(() => db.end());
  const queries: string[] = [];
  t.mock.method(db, 'query', async (sql: string) => { queries.push(sql); return { rows: [] }; });
  const idea = 'Teams should name an owner for every recurring task.';
  const copy = 'Give recurring work a named owner.';
  const writer = t.mock.method(getFoundryClient('content-draft-author'), 'chatBulk', async () => {
    if (outcome === 'author failed') throw new Error('Author unavailable.');
    return copy;
  });
  const critic = t.mock.method(getFoundryClient('discover-editorial'), 'chat', async () => JSON.stringify({ pass: outcome === 'reviewed', reason: 'Unsupported claim.' }));
  let rounds = 0;
  const deltas: string[] = [];
  mockFoundry(t.mock, 'chatWithToolsStream', async (_m, messages, tools, _t, _choice, _ms, onDelta) => {
    onDelta?.('Unreviewed copy must not be streamed');
    if (++rounds === 1) {
      assert.ok(tools.some(tool => tool.function.name === 'draft_public_content'));
      if (outcome === 'unrelated handoff') return { content: null, finishReason: 'tool_calls', toolCalls: [{ id: 'wrong', type: 'function', function: {
        name: 'hand_off_to_specialist', arguments: JSON.stringify({ specialist: 'blueprint-designer', subjectId: outputId }),
      } }] };
      if (outcome === 'different Discover item') return { content: null, finishReason: 'tool_calls', toolCalls: [{ id: 'wrong-item', type: 'function', function: {
        name: 'hand_off_to_specialist', arguments: JSON.stringify({ specialist: 'blog-writer', subjectId: `discover:${otherSession}`, length: 'short' }),
      } }] };
      return { content: null, finishReason: 'tool_calls', toolCalls: [{ id: 'author', type: 'function', function: {
        name: 'draft_public_content', arguments: JSON.stringify({ format: 'linkedin', sources: [], userMaterial: idea, instruction: 'Write the post.' }),
      } }] };
    }
    const result = JSON.parse(String(messages.filter(message => message.role === 'tool').at(-1)?.content));
    return { content: outcome === 'reviewed' ? result.draftRef : 'A substitute post from general chat.', finishReason: 'stop', toolCalls: [] };
  });
  const message = outcome === 'different Discover item' ? 'Write a quick post from this Discover item.'
    : `Write a LinkedIn post${outcome === 'unrelated handoff' ? '' : ' in chat'}. My view: ${idea}`;
  const page = outcome === 'different Discover item' ? { type: 'discover item', title: 'Selected Purview entry', id: outputId } : undefined;
  const reply = await handleConversationTurn(db, [], message, 'standard', 'blog_post', sessionId, page, undefined, { userId: 'owner' },
    { allowedTools: ['draft_public_content', 'hand_off_to_specialist'], initialTools: ['hand_off_to_specialist'],
      routing: { topicShift: '', confidentTopicShift: false, confidentTopicContinuity: false, pageUnrelated: false, workstreamUnrelated: false },
      onDelta: text => deltas.push(text), onAudit() {} });
  if (outcome === 'reviewed') assert.equal(reply, copy);
  else {
    assert.match(reply, outcome === 'author failed' ? /finish writing and reviewing/ : outcome === 'critic rejected' ? /didn’t pass editorial review/
      : /confirm that the writer started/);
    assert.doesNotMatch(reply, /substitute post|Author unavailable|Unsupported claim|does not fulfil|subjectId|hand_off_to_specialist/);
  }
  // A rejected draft is corrected and re-reviewed for every round before it is refused.
  assert.equal(writer.mock.callCount(), outcome === 'unrelated handoff' || outcome === 'different Discover item' ? 0
    : outcome === 'critic rejected' ? CONTENT_DRAFT_REVIEW_ROUNDS : 1);
  assert.equal(critic.mock.callCount(), outcome === 'reviewed' ? 1 : outcome === 'critic rejected' ? CONTENT_DRAFT_REVIEW_ROUNDS : 0);
  assert.deepEqual(deltas, []);
  assert.ok(!queries.some(sql => /\bINSERT INTO (?:notes|chat_outputs|chat_output_versions|agent_assignments|agent_jobs)\b/i.test(sql)));
});

const chatRouting = { topicShift: '', confidentTopicShift: false, confidentTopicContinuity: false, pageUnrelated: false, workstreamUnrelated: false };

for (const outcome of ['answer', 'corrected', 'repeated'] as const) test(`a question about a video is not a commission, even if the model tries to draft (${outcome})`, async t => {
  const db = new Pool();
  t.after(() => db.end());
  t.mock.method(db, 'query', async (sql: string) => ({
    rows: sql.includes('SELECT scope_value, content FROM athena_memories') ? [{ scope_value: 'chat-tool-recovery', content: 'Recovery fixture' }] : [],
  }));
  const writer = t.mock.method(getFoundryClient('content-draft-author'), 'chatBulk', async () => assert.fail('not commissioned'));
  const answer = 'I can’t verify that a video was made about this article.';
  const diagnostic = 'A selected source has not been read in full in this scope. Read the original before drafting.';
  const deltas: string[] = [];
  let round = 0;
  mockFoundry(t.mock, 'chatWithToolsStream', async (_model, messages, tools, _max, choice, _ms, onDelta) => {
    assert.ok(!tools.some(tool => tool.function.name === 'draft_public_content'));
    if (++round === 1) return { content: null, finishReason: 'tool_calls', toolCalls: [{ id: 'mistake', type: 'function',
      function: { name: 'draft_public_content', arguments: '{}' } }] };
    if (round === 3) {
      assert.equal(choice, 'none');
      assert.equal(messages.at(-1)?.content, 'Recovery fixture');
    }
    const content = outcome === 'repeated' || outcome === 'corrected' && round === 2 ? diagnostic : answer;
    onDelta?.(content);
    return { content, finishReason: 'stop', toolCalls: [] };
  });
  const reply = await handleConversationTurn(db, [], 'Was there a video makde about this?', 'standard', 'blog_post', sessionId,
    { type: 'discover item', id: outputId, title: 'Purview' }, undefined, { userId: 'owner' },
    { routing: chatRouting, allowedTools: ['draft_public_content'], initialTools: ['draft_public_content'], onDelta: delta => deltas.push(delta), onAudit() {} });
  if (outcome === 'repeated') assert.match(reply, /couldn’t verify/);
  else assert.equal(reply, answer);
  assert.doesNotMatch(reply, /in this scope|before drafting|draft_public_content/);
  assert.equal(round, outcome === 'answer' ? 2 : 3);
  assert.equal(writer.mock.callCount(), 0);
  assert.deepEqual(deltas, []);
});

test('a descriptive question keeps publication status readable but cannot load or invoke publication', async t => {
  const db = new Pool();
  t.after(() => db.end());
  t.mock.method(db, 'query', async () => ({ rows: [] }));
  const dispatched: string[] = [];
  const answer = 'The button sends the open blog post to the blog service.';
  let round = 0;
  mockFoundry(t.mock, 'chatWithToolsStream', async (_model, _messages, tools) => {
    assert.ok(tools.some(tool => tool.function.name === 'read_note_blog_publication'));
    assert.doesNotMatch(JSON.stringify(tools), /publish_blog_note|draft_public_content/);
    if (++round === 1) return { content: null, finishReason: 'tool_calls', toolCalls: [
      { id: 'load', type: 'function', function: { name: 'load_tools', arguments: JSON.stringify({ names: ['publish_blog_note'] }) } },
      { id: 'publish', type: 'function', function: { name: 'publish_blog_note', arguments: JSON.stringify({ noteId: outputId, status: 'published' }) } },
    ] };
    return { content: answer, finishReason: 'stop', toolCalls: [] };
  });
  const reply = await handleConversationTurn(db, [], 'What does this button do: draft a LinkedIn post or publish it?',
    'standard', 'blog_post', sessionId, { type: 'note', id: outputId, title: 'Blog' }, undefined, { noteId: outputId },
    { routing: chatRouting, allowedTools: ['draft_public_content', 'publish_blog_note', 'read_note_blog_publication'],
      initialTools: ['publish_blog_note'], onDelta() {}, onAudit() {}, validateToolCall(name) { dispatched.push(name); } });
  assert.equal(reply, answer);
  assert.deepEqual(dispatched, []);
});

test('blog delivery rejects another note or a missing destination status before any editor flush or send', async t => {
  const db = new Pool();
  t.after(() => db.end());
  const beforeNoteEdit = t.mock.fn(async () => true);
  const query = t.mock.method(db, 'query', async () => ({ rows: [] }));
  for (const args of [{ noteId: otherSession, status: 'published' }, { noteId: outputId }]) {
    const result = await executeToolCall(db, 'publish_blog_note', JSON.stringify(args), undefined, { noteId: outputId, beforeNoteEdit });
    assert.equal(failedToolResult(result), true);
  }
  assert.equal(beforeNoteEdit.mock.callCount(), 0);
  assert.equal(query.mock.callCount(), 0);
});

for (const changed of [false, true]) test(`chat continues an actual paged Output once and never splices versions (changed: ${changed})`, async t => {
  const db = new Pool();
  t.after(() => db.end());
  const offsets: number[] = [];
  const first = 'a'.repeat(12_000);
  t.mock.method(db, 'query', async (sql: string, args: unknown[]) => {
    if (!sql.includes('substring(v.content')) return { rows: [] };
    const offset = Number(args[2]);
    offsets.push(offset);
    return { rows: [{ id: outputId, title: 'Evidence', format: 'markdown', version: changed && offset ? 2 : 1,
      content: offset ? 'Final fact.' : first, total_chars: first.length + 'Final fact.'.length }] };
  });
  const calls: string[] = [];
  const writer = mockFoundry(t.mock, 'chatBulk', async messages => {
    assert.equal(JSON.parse(messages.at(-1)!.content).sources[0].text, first + 'Final fact.');
    return 'A checked post.';
  }, getFoundryClient('content-draft-author'));
  t.mock.method(getFoundryClient('discover-editorial'), 'chat', async () => JSON.stringify({ pass: true, reason: 'Supported.' }));
  let round = 0;
  mockFoundry(t.mock, 'chatWithToolsStream', async (_model, messages) => {
    if (++round === 1) return { content: null, finishReason: 'tool_calls', toolCalls: [
      { id: 'open', type: 'function', function: { name: 'read_output', arguments: JSON.stringify({ output_id: outputId }) } },
      { id: 'author', type: 'function', function: { name: 'draft_public_content', arguments: JSON.stringify({ format: 'linkedin', instruction: 'Write a post.', sources: [outputId] }) } },
    ] };
    const result = JSON.parse(String(messages.filter(message => message.role === 'tool').at(-1)?.content));
    return { content: result.draftRef ?? result.error, finishReason: 'stop', toolCalls: [] };
  });
  const reply = await handleConversationTurn(db, [], 'Write a LinkedIn post in chat from this Output.', 'standard', 'blog_post', sessionId, undefined, undefined, {},
    { routing: chatRouting, allowedTools: ['read_output', 'draft_public_content'], onDelta() {}, onAudit() {},
      validateToolCall(name, args) { calls.push(name); if (args.offset) assert.equal(args.expected_version, 1); } });
  assert.deepEqual(offsets, [0, 12_000]);
  assert.deepEqual(calls, ['read_output', 'draft_public_content', 'read_output']);
  assert.equal(writer.mock.callCount(), changed ? 0 : 1);
  if (changed) {
    assert.match(reply, /couldn’t verify the full original/);
    assert.doesNotMatch(reply, /changed while being read|offset|A checked post/);
  }
  else assert.equal(reply, 'A checked post.');
});

test('an Output version without a receipt rolls back the new title and does not record attribution', async t => {
  const db = new Pool();
  t.after(() => db.end());
  const ledger = t.mock.method(db, 'query', async () => ({ rows: [] }));
  const statements: string[] = [];
  const release = t.mock.fn();
  t.mock.method(db, 'connect', async () => ({
    query: async (sql: string) => {
      statements.push(sql.trim().split(/\s+/)[0]!);
      return { rows: sql.includes('UPDATE chat_outputs') ? [{ title: 'Renamed', format: 'text' }] : [] };
    },
    release,
  }));
  await assert.rejects(saveOutputVersion(db, sessionId, {
    outputId, title: 'Renamed', content: 'Revised', author: 'athena',
  }), /version was not recorded/);
  assert.deepEqual(statements, ['BEGIN', 'UPDATE', 'INSERT', 'ROLLBACK']);
  assert.equal(release.mock.callCount(), 1);
  assert.equal(ledger.mock.callCount(), 0);
});

test('Output creation and version conflicts require a committed receipt before attribution', async t => {
  const db = new Pool();
  t.after(() => db.end());
  const events: string[] = [];
  let create = false;
  t.mock.method(db, 'query', async (sql: string) => {
    events.push(sql.includes('INSERT INTO ai_authored_content') ? 'attributed' : 'unexpected');
    return { rows: [] };
  });
  t.mock.method(db, 'connect', async () => ({
    query: async (sql: string) => {
      events.push(sql.trim().split(/\s+/)[0]!);
      if (sql.startsWith('UPDATE chat_outputs')) return { rows: [{ title: 'Draft', format: 'markdown' }] };
      if (sql.startsWith('SELECT MAX')) return { rows: [{ version: 2 }] };
      if (sql.startsWith('INSERT INTO chat_outputs') && create) return { rows: [{ id: outputId }] };
      if (sql.startsWith('INSERT INTO chat_output_versions')) return { rows: [{ version: 1 }] };
      return { rows: [] };
    },
    release() { events.push('released'); },
  }));
  const input = { title: 'Draft', content: 'Current', author: 'athena' as const };
  await assert.rejects(saveOutputVersion(db, sessionId, input), /new Output was not recorded/);
  assert.deepEqual(events.splice(0), ['BEGIN', 'INSERT', 'INSERT', 'ROLLBACK', 'released']);
  await assert.rejects(saveOutputVersion(db, sessionId, { ...input, outputId, expectedVersion: 1 }), /changed since/);
  assert.deepEqual(events.splice(0), ['BEGIN', 'UPDATE', 'SELECT', 'ROLLBACK', 'released']);
  create = true;
  const receipt = { id: outputId, title: input.title, version: 1 };
  assert.deepEqual(await saveOutputVersion(db, sessionId, input), receipt);
  assert.deepEqual(events.splice(0), ['BEGIN', 'INSERT', 'INSERT', 'INSERT', 'COMMIT', 'released', 'attributed']);
  const client = await db.connect();
  const afterCommit: Array<() => void> = [];
  try {
    await client.query('BEGIN');
    assert.deepEqual(await saveOutputVersion(db, sessionId, input, { client, afterCommit }), receipt);
    assert.deepEqual(events.splice(0), ['BEGIN', 'INSERT', 'INSERT', 'INSERT']);
    await client.query('COMMIT');
    for (const record of afterCommit) record();
    assert.deepEqual(events, ['COMMIT', 'attributed']);
  } finally { client.release(); }
});

test('a dropped save receipt ends the entire tool batch without retrying or reporting success', async t => {
  const db = new Pool();
  t.after(() => db.end());
  t.mock.method(db, 'query', async () => ({ rows: [] }));
  t.mock.method(getDb(), 'query', async () => ({ rows: [] }));
  t.mock.method(getFoundryClient('discover-editorial'), 'chat', async () => JSON.stringify({ pass: true, findings: [] }));
  const connect = t.mock.method(db, 'connect', async () => { throw new Error('driver diagnostic after dispatch'); });
  const call = { name: 'save_output', arguments: JSON.stringify({ title: 'Example', content: 'Short example.' }) };
  const model = t.mock.method(FoundryClient.prototype, 'chatWithToolsStream', async () => ({
    content: null, finishReason: 'tool_calls', toolCalls: ['first', 'duplicate'].map(id => ({ id, type: 'function', function: call })),
  }));
  const used = emptyContextUsed();
  const reply = await handleConversationTurn(db, [], 'Save this to Outputs.', 'standard', 'general', sessionId, undefined, undefined, {},
    { routing: chatRouting, allowedTools: ['save_output'], contextUsed: used, onDelta() {}, onAudit() {} });
  assert.equal(connect.mock.callCount(), 1);
  assert.equal(model.mock.callCount(), 1);
  assert.equal(used.turnIncomplete, true);
  assert.match(reply, /couldn’t confirm/);
  assert.doesNotMatch(reply, /driver diagnostic|I saved/);
});

const missingTextRequest = 'please re-write for BSky/Twitter supporting the teleprrompter video.';

test('a reply asking for input the piece needs is delivered instead of being forced into invented copy', async t => {
  const db = new Pool();
  t.after(() => db.end());
  t.mock.method(db, 'query', async () => ({ rows: [] }));
  t.mock.method(getDb(), 'query', async () => ({ rows: [] }));
  const review = t.mock.method(getFoundryClient('discover-editorial'), 'chat', async () => JSON.stringify({
    pass: false, findings: ['It asks a clarifying question instead of delivering the rewrite.'], requestsMissingInput: true,
  }));
  const question = 'Which post do you mean? Paste its current text here.';
  const model = t.mock.method(FoundryClient.prototype, 'chatWithToolsStream', async () => ({ content: question, toolCalls: [], finishReason: 'stop' }));
  const reply = await handleConversationTurn(db, [], missingTextRequest, 'standard', 'general', sessionId, undefined, undefined, {},
    { routing: chatRouting, onDelta() {}, onAudit() {} });
  assert.equal(review.mock.callCount(), 1);
  assert.equal(model.mock.callCount(), 1, 'the question must not be sent back for a forced rewrite');
  assert.match(reply, /Paste its current text here/);
  assert.doesNotMatch(reply, /falls short/);
});

test('a reply still being corrected at the last round is rewritten, not turned into a wrap-up status note', async t => {
  const db = new Pool();
  t.after(() => db.end());
  const wrapUp = 'WRAP-UP: say what you completed and what is left.';
  t.mock.method(db, 'query', async (sql: unknown) => ({
    rows: typeof sql === 'string' && sql.includes('scope_value = ANY') ? [{ scope_value: 'chat-wrap-up', content: wrapUp }] : [],
  }));
  t.mock.method(getDb(), 'query', async () => ({ rows: [] }));
  t.mock.method(getFoundryClient('discover-editorial'), 'chat', async () => JSON.stringify({
    pass: false, findings: ['The post needs a clearer call to action.'], requestsMissingInput: false,
  }));
  const requests: string[] = [];
  const model = t.mock.method(FoundryClient.prototype, 'chatWithToolsStream', async (_model: unknown, messages: LlmMessage[]) => {
    requests.push(JSON.stringify(messages));
    return { content: `Teleprompter post, version ${requests.length}.`, toolCalls: [], finishReason: 'stop' };
  });
  const reply = await handleConversationTurn(db, [], missingTextRequest, 'standard', 'general', sessionId, undefined, undefined, {},
    { routing: chatRouting, onDelta() {}, onAudit() {} });
  assert.ok(model.mock.callCount() > 1);
  assert.equal(requests.some(request => request.includes(wrapUp)), false, 'the wrap-up status instruction replaced the correction');
  assert.match(reply, new RegExp(`Teleprompter post, version ${model.mock.callCount()}\\.`));
  assert.match(reply, /still falls short/);
});

test('failed writes cannot supply receipts, hide earlier confirmed work or claim completion', () => {
  const failures = new ChatToolFailures();
  failures.observe('save_output', { saved: true, version: 1, output_id: outputId }, true);
  assert.equal(failures.exposesDiagnostic('I’ve saved the note.'), true);
  assert.equal(failures.exposesDiagnostic('I’ve saved the output.'), false);
  assert.equal(unconfirmedWrite('save_output', { saved: true, version: 1, output_id: otherSession }, { output_id: outputId }), true);
  assert.equal(unconfirmedWrite('update_note', { success: true, note: { id: 'wrong' } }, { noteId: 'expected' }), true);
  for (const result of [{ success: false }, { ok: false }, { status: 'unavailable' }, { isError: true }]) {
    assert.equal(failedToolResult(result), true);
    assert.equal(unconfirmedWrite('update_note', result), true);
    failures.observe('update_note', result, true);
  }
  assert.equal(failures.exposesDiagnostic('I’ve saved the note.'), true);
  assert.equal(failures.exposesDiagnostic('The problem is in the read_config function.'), false);
  assert.match(failures.report(), /saved the output.*couldn’t confirm/);
  assert.doesNotMatch(failures.report(), /saved the Think note/);
  assert.equal(unconfirmedWrite('save_output', { saved: false }), true);
  assert.equal(unconfirmedWrite('publish_blog_note', { error: 'timeout', outcomeUnknown: true }), true);
  assert.equal(unconfirmedWrite('save_output', { error: 'invalid', code: 'VALIDATION_ERROR' }), false);
  failures.observe('update_note', { success: true, note: { id: outputId } }, true);
  assert.equal(failures.exposesDiagnostic('I’ve saved the note.'), false);
});

test('proposals, existing records and background job starts are not completed changes', () => {
  for (const [name, result] of [
    ['create_task', { success: true, task: { id: outputId }, duplicate: true }],
    ['update_task', { proposed: true, taskId: outputId, statusChanged: false }],
    ['update_task', { needsConfirmation: true, candidate: { id: outputId } }],
    ['update_task', { ambiguous: true, candidates: [{ id: outputId }, { id: otherSession }] }],
    ['hand_off_to_specialist', { status: 'needs_confirmation', message: 'Confirm the plan.' }],
  ] as const) {
    assert.equal(unconfirmedWrite(name, result), false);
    const failures = new ChatToolFailures();
    failures.observe(name, result, true);
    assert.equal(failures.exposesDiagnostic('Done. I moved the task.'), true);
    assert.equal(failures.hasReceipts, false);
  }
  assert.equal(unconfirmedWrite('hand_off_to_specialist', { status: 'started' }), true);
  for (const receipt of [{ job: { jobId: outputId } }, { assignment: { id: outputId } }, { jobId: outputId }]) {
    assert.equal(unconfirmedWrite('hand_off_to_specialist', { status: 'started', ...receipt }), false);
    assert.equal(unconfirmedWrite('hand_off_to_specialist', { status: 'already_running', ...receipt }), false);
  }
  for (const status of ['confirmed', 'cancelled', 'resumed']) {
    assert.equal(unconfirmedWrite('hand_off_to_specialist', { status }), true);
    assert.equal(unconfirmedWrite('hand_off_to_specialist', { status, jobId: outputId }), false);
  }
  const failures = new ChatToolFailures();
  failures.observe('hand_off_to_specialist', { status: 'started', jobId: outputId }, true);
  assert.equal(failures.exposesDiagnostic('I have saved the note.'), true);
  assert.match(failures.report(), /isn’t finished yet/);
});

test('only the same target can resolve a rejected action or an incomplete original', () => {
  const failures = new ChatToolFailures();
  failures.observe('update_note', { error: 'Unchanged' }, true, { noteId: 'a' });
  failures.observe('update_note', { success: true, note: { id: 'b' } }, true, { noteId: 'b' });
  assert.equal(failures.exposesDiagnostic('Done.'), true);
  failures.observe('fetch_web_page', { truncated: true }, false, { url: 'one' });
  failures.observe('fetch_web_page', { truncated: false }, false, { url: 'two' });
  assert.equal(failures.exposesDiagnostic('I’ve read the whole article.'), true);
  assert.equal(failures.exposesDiagnostic('I could only check the introduction.'), false);
});

test('active, passive and abbreviated confirmations need evidence of that action on that kind of item', () => {
  const failures = new ChatToolFailures();
  const claim = 'The blog post has been published';
  for (const text of [claim, '**The blog post** has now been **published**.', 'I’ve published the blog post.',
    'Blog post published.', 'Published.', 'Your blog post is now live.', 'The note was saved.', 'Done.']) {
    assert.equal(failures.exposesDiagnostic(text), true, text);
  }
  for (const text of ['Has the blog post been published?', 'The blog post has not been published.',
    'I can’t confirm whether the blog post was published.', 'If I published the post, it would be visible.',
    'If the blog post is published, readers can open it.', 'Publishing sends the post to the blog.']) {
    assert.equal(failures.exposesDiagnostic(text), false, text);
  }
  failures.observe('save_output', { saved: true, version: 1, output_id: outputId }, true);
  assert.equal(failures.exposesDiagnostic(claim), true);
  assert.equal(failures.exposesDiagnostic('Saved the note.'), true);
  assert.equal(failures.exposesDiagnostic('Saved the output.'), false);
  failures.observe('publish_blog_note', { status: 'published' }, true, { status: 'published' });
  assert.equal(failures.exposesDiagnostic(claim), false);
  assert.equal(failures.exposesDiagnostic('I’ve published the blog post.'), false);
  assert.equal(failures.exposesDiagnostic('The output has been published.'), true);
  assert.equal(failures.exposesDiagnostic('The LinkedIn post has been published.'), true);
  assert.equal(unconfirmedWrite('publish_blog_note', { status: 'draft' }, { status: 'published' }), true);
});

test('a historical publication receipt establishes status, not a new publication', () => {
  const failures = new ChatToolFailures();
  const claim = 'The blog post has been published.';
  failures.observe('read_note_blog_publication', { published: true }, false);
  assert.equal(failures.exposesDiagnostic(claim), true);
  failures.observe('read_note_blog_publication', { published: true, runId: outputId }, false);
  assert.equal(failures.exposesDiagnostic(claim), false);
  assert.equal(failures.exposesDiagnostic('I published the blog post.'), true);
  assert.equal(failures.exposesDiagnostic('The blog post was just published.'), true);
  failures.observe('read_note_blog_publication', { published: false, runId: null }, false);
  assert.equal(failures.exposesDiagnostic(claim), true);
});

test('a tool that only inspected settings or saved an unpublished draft cannot prove publication', () => {
  const failures = new ChatToolFailures();
  failures.observe('manage_scheduled_jobs', { jobs: [] }, true, { action: 'list' });
  assert.equal(failures.exposesDiagnostic('I’ve scheduled it.'), true);
  failures.observe('publish_blog_note', { status: 'draft' }, true);
  assert.equal(failures.exposesDiagnostic('I’ve published the post.'), true);
  assert.equal(failures.exposesDiagnostic('The blog post has been published'), true);
  assert.equal(failures.exposesDiagnostic('I’ve saved the post as a draft.'), false);
});

test('ordinary text streams, but a split claim or internal diagnostic cannot finish in live speech', () => {
  for (const chunks of [
    ['The blog post has been pub', 'lished. ', 'Another sentence.'],
    ['I’ve saved the ', 'note. ', 'Another sentence.'],
    ['A selected source has not been read in full in this ', 'scope. ', 'Read the original before drafting.'],
    ['TypeErr', 'or: internal failure. ', 'Another sentence.'],
  ]) {
    const failures = new ChatToolFailures();
    const live: string[] = [];
    const emit = failures.liveDeltas(delta => live.push(delta));
    emit('Here is ');
    emit('what I found. ');
    assert.equal(live.join(''), 'Here is what I found. ');
    chunks.forEach(emit);
    assert.doesNotMatch(live.join(''), /has been pub|saved the|in this scope|TypeError|Another sentence/);
    assert.equal(failures.exposesDiagnostic(chunks.join('')), true);
  }
  const ordinary: string[] = [];
  const emit = new ChatToolFailures().liveDeltas(delta => ordinary.push(delta));
  emit('The blog post has been ');
  emit('available for review since Monday.');
  assert.equal(ordinary.join(''), 'The blog post has been available for review since Monday.');
});

test('an unsupported live claim gets a single tools-disabled correction without streaming a false success', async t => {
  const db = new Pool();
  t.after(() => db.end());
  t.mock.method(db, 'query', async (sql: string) => ({
    rows: sql.includes('SELECT scope_value, content FROM athena_memories') ? [{ scope_value: 'chat-tool-recovery', content: 'Recovery fixture' }] : [],
  }));
  const live: string[] = [];
  const answer = 'I couldn’t confirm publication.';
  let round = 0;
  mockFoundry(t.mock, 'chatWithToolsStream', async (_model, _messages, _tools, _max, choice, _ms, onDelta) => {
    if (++round === 1) {
      onDelta?.('The blog post has been ');
      onDelta?.('published.');
      return { content: 'The blog post has been published.', finishReason: 'stop', toolCalls: [] };
    }
    assert.equal(choice, 'none');
    onDelta?.(answer);
    return { content: answer, finishReason: 'stop', toolCalls: [] };
  });
  const reply = await handleConversationTurn(db, [], 'Was my blog post published?', 'standard', 'general', sessionId,
    undefined, undefined, {}, { routing: chatRouting, onDelta: delta => live.push(delta), onAudit() {} });
  assert.equal(round, 2);
  assert.equal(reply, answer);
  assert.doesNotMatch(live.join(''), /published|couldn’t confirm/);
});

test('small talk cannot announce an unsupported action through speech or the saved answer', async t => {
  const db = new Pool();
  t.after(() => db.end());
  t.mock.method(db, 'query', async () => ({ rows: [] }));
  const live: string[] = [];
  const used = emptyContextUsed();
  mockFoundry(t.mock, 'chatWithToolsStream', async (_model, _messages, tools, _max, _choice, _ms, onDelta) => {
    assert.equal(tools.length, 0);
    onDelta?.('Hi! The blog post has been pub');
    onDelta?.('lished. All done.');
    return { content: 'Hi! The blog post has been published. All done.', finishReason: 'stop', toolCalls: [] };
  });
  const reply = await handleConversationTurn(db, [], 'Hello', 'standard', 'general', sessionId,
    undefined, undefined, {}, { contextUsed: used, onDelta: delta => live.push(delta) });
  assert.equal(used.turnIncomplete, true);
  assert.doesNotMatch(live.join('') + reply, /published|All done/);
});

test('a reviewed draft she commissioned unprompted is reported as saved, not as undelivered', async t => {
  const db = new Pool();
  t.after(() => db.end());
  t.mock.method(db, 'query', async () => ({ rows: [] }));
  t.mock.method(db, 'connect', async () => ({ release() {}, query: async (sql: string) => ({
    rows: sql.includes('INSERT INTO chat_outputs') ? [{ id: outputId }] : sql.includes('INSERT INTO chat_output_versions') ? [{ version: 1 }] : [],
  }) }));
  const idea = 'Teams should name an owner for every recurring task.';
  t.mock.method(getFoundryClient('content-draft-author'), 'chatBulk', async () => 'Give recurring work a named owner.');
  t.mock.method(getFoundryClient('discover-editorial'), 'chat', async () => JSON.stringify({ pass: true, reason: 'Supported.' }));
  let rounds = 0;
  mockFoundry(t.mock, 'chatWithToolsStream', async (_m, messages) => {
    if (++rounds === 1) return { content: null, finishReason: 'tool_calls', toolCalls: [{ id: 'author', type: 'function', function: {
      name: 'draft_public_content', arguments: JSON.stringify({ format: 'linkedin', sources: [], userMaterial: idea, instruction: 'Sharpen the pitch.' }),
    } }] };
    if (rounds === 2) {
      const result = JSON.parse(String(messages.filter(message => message.role === 'tool').at(-1)?.content));
      return { content: null, finishReason: 'tool_calls', toolCalls: [{ id: 'save', type: 'function', function: {
        name: 'save_output', arguments: JSON.stringify({ title: 'Pitch', kind: 'document', format: 'markdown', content: result.draftRef }),
      } }] };
    }
    return { content: 'Saved the pitch.', finishReason: 'stop', toolCalls: [] };
  });
  // Not worded as a commission, so only the save itself can show that the draft reached its destination.
  const reply = await handleConversationTurn(db, [], `Precisely, so sharpen this for the conference. My view: ${idea}`, 'standard', 'general', sessionId, undefined, undefined, { userId: 'owner' },
    { allowedTools: ['draft_public_content', 'save_output'], initialTools: ['draft_public_content'],
      routing: { topicShift: '', confidentTopicShift: false, confidentTopicContinuity: false, pageUnrelated: false, workstreamUnrelated: false },
      onDelta() {}, onAudit() {} });
  assert.equal(reply, 'The reviewed draft is saved in Outputs as version 1.');
  assert.equal(rounds, 2, 'the turn ends on the receipt instead of asking the model to deliver again');
});

test('external integrations respect mixed collection and strict project scopes', async t => {
  const db = new Pool();
  t.after(() => db.end());
  const retrievalScope = { families: ['note', 'task'] as const, tool: '', inherited: false,
    filter: { sources: ['note'] as const }, timeDefaulted: false };
  for (const name of ['search_bluesky_posts', 'read_clarity_analytics', 'github_mcp_list_issues']) {
    const mixed = await executeToolCall(db, name, '{}', undefined, {
      retrievalScope: { ...retrievalScope, families: [...retrievalScope.families], filter: { sources: [...retrievalScope.filter.sources] } },
    });
    assert.equal((mixed as { code?: string }).code, 'scope_mismatch');
    const project = await executeToolCall(db, name, '{}', undefined, { strictProjectId: 'imagine' });
    assert.equal((project as { code?: string }).code, 'scope_mismatch');
  }
});

test('saved Script reads expose actual heading levels alongside spoken text', () => {
  const blocks = [
    { type: 'heading', props: { level: 1 }, content: [{ text: 'Script title' }] },
    { type: 'heading', props: { level: 2 }, content: [{ text: 'Chapter' }], children: [
      { type: 'paragraph', content: [{ text: 'Nested spoken words.' }] },
    ] },
    { type: 'paragraph', content: [{ text: 'More spoken words.' }] },
  ];
  assert.equal(blocksToTextWithImages(blocks, new Map(), true),
    '# Script title\n## Chapter\nNested spoken words.\nMore spoken words.');
  assert.equal(blocksToTextWithImages(blocks, new Map()), 'Script title\nChapter\nNested spoken words.\nMore spoken words.');
});

for (const orchestration of ['true', 'false']) {
  for (const size of [13_000, 200_000]) test(`the model interprets an ambiguous in-view review without a forced action (${orchestration}, ${size})`, async () => {
    const db = new Pool();
    const reads: string[] = [];
    const query = mock.method(db, 'query', async (sql: string) => { reads.push(sql); return { rows: [] }; });
    const original = process.env['KNOWLEDGE_ORCHESTRATION'];
    process.env['KNOWLEDGE_ORCHESTRATION'] = orchestration;
    let calls = 0;
    const bulk = mock.method(FoundryClient.prototype, 'chatBulk', async () => { throw new Error('No reading model may run before intent is known'); });
    const completion = mockFoundry(mock, 'chatWithToolsStream', async (_model, messages, tools, _tokens, choice, _timeout, onDelta, _signal, _route, options) => {
      calls++;
      assert.equal(choice, 'auto');
      assert.ok(tools.some(tool => tool.function.name === 'load_tools'));
      assert.ok(options?.builtInTools, 'actual attached files determine availability, not a phrase match');
      const prompt = JSON.stringify(messages);
      assert.match(prompt, /quick reaction or a detailed document review/);
      assert.match(prompt, /Walking briefing/);
      assert.match(prompt, /PRIVATE_IMAGE|PRIVATE_SCREEN/, 'supplied context remains available for interpreting the request');
      onDelta?.('Unpublished model draft');
      return { content: 'Do you want a quick reaction to the concept or a full review of the specification?', toolCalls: [], finishReason: 'stop' };
    });
    const deltas: string[] = [];
    try {
      const reply = await handleConversationTurn(db, [], 'what do you think?', 'standard', 'general', sessionId,
        { type: 'note', title: 'Walking briefing', detail: `PRIVATE_SOURCE_BODY${'x'.repeat(size)}`, images: 'PRIVATE_IMAGE' },
        undefined, {}, { onDelta: text => deltas.push(text), onAudit: () => {},
          screenImages: [{ label: 'PRIVATE_SCREEN', url: 'data:image/png;base64,AAAA' }],
          codeFiles: { ids: ['file-private'], names: [] } });
      assert.match(reply, /quick reaction to the concept or a full review/);
      assert.equal(calls, 1, 'the model chooses clarification; no keyword classifier or repair model call');
      assert.deepEqual(deltas, ['Unpublished model draft']);
      assert.ok(!reads.some(sql => /document_reading_|FROM notes|FROM library_documents/i.test(sql)));
    } finally {
      if (original === undefined) delete process.env['KNOWLEDGE_ORCHESTRATION']; else process.env['KNOWLEDGE_ORCHESTRATION'] = original;
      bulk.mock.restore(); completion.mock.restore(); query.mock.restore(); await db.end();
    }
  });

  for (const full of [false, true]) test(`a chosen ${full ? 'full review stays detailed' : 'concept reaction stays conversational'} (${orchestration})`, async () => {
    const db = new Pool();
    const query = mock.method(db, 'query', async () => ({ rows: [] }));
    const original = process.env['KNOWLEDGE_ORCHESTRATION'];
    process.env['KNOWLEDGE_ORCHESTRATION'] = orchestration;
    const history = [{ role: 'assistant' as const, content: 'Do you want a quick reaction to the concept or a full review of the specification?' }];
    const expected = full ? 'Detailed finding about interruption recovery. '.repeat(120)
      : 'The interruption-aware idea is useful. Is this mainly for capturing thoughts or hearing a curated briefing?';
    let calls = 0;
    const completion = mockFoundry(mock, 'chatWithToolsStream', async (_model, messages, tools, _tokens, choice) => {
      calls++;
      assert.equal(choice, 'auto');
      assert.ok(tools.some(tool => tool.function.name === 'read_knowledge_record'));
      assert.match(JSON.stringify(messages), /SOURCE_BODY_WITH_REQUIREMENTS/);
      assert.match(JSON.stringify(messages), /quick reaction to the concept or a full review/);
      assert.match(JSON.stringify(messages), full ? /The latter/ : /The former/);
      return { content: expected, toolCalls: [], finishReason: 'stop' };
    });
    try {
      const reply = await handleConversationTurn(db, history, full ? 'The latter.' : 'The former.',
        'standard', 'general', sessionId, { type: 'note', title: 'Walking briefing', detail: 'SOURCE_BODY_WITH_REQUIREMENTS' },
        undefined, {}, { onDelta: () => {}, onAudit: () => {} });
      assert.equal(reply, expected);
      assert.equal(calls, 1, 'do not re-ask depth or repair a full review into a short interview');
    } finally {
      if (original === undefined) delete process.env['KNOWLEDGE_ORCHESTRATION']; else process.env['KNOWLEDGE_ORCHESTRATION'] = original;
      completion.mock.restore(); query.mock.restore(); await db.end();
    }
  });
}

for (const orchestration of ['true', 'false']) {
  test(`an explicit ordinary-note review respects audience instead of asking a stock depth question (${orchestration})`, async () => {
    const db = new Pool();
    const query = mock.method(db, 'query', async () => ({ rows: [] }));
    const original = process.env['KNOWLEDGE_ORCHESTRATION'];
    process.env['KNOWLEDGE_ORCHESTRATION'] = orchestration;
    const completion = mockFoundry(mock, 'chatWithToolsStream', async (_model, messages, tools, _tokens, choice) => {
      assert.equal(choice, 'auto');
      assert.ok(tools.some(tool => tool.function.name === 'load_tools'));
      const prompt = JSON.stringify(messages);
      assert.match(prompt, /Interpret the requested review depth from the conversation/);
      assert.match(prompt, /limited English/);
      assert.match(prompt, /MANUAL_SOURCE/);
      return { content: 'Use short sentences and explain the unfamiliar controls.', toolCalls: [], finishReason: 'stop' };
    });
    try {
      const reply = await handleConversationTurn(db, [],
        'Please review this note and its language for Bulgarian and Spanish guests with limited English.',
        'standard', 'general', sessionId, { type: 'note', title: 'Guest guide', detail: 'MANUAL_SOURCE' },
        undefined, {}, { onDelta: () => {}, onAudit: () => {} });
      assert.equal(reply, 'Use short sentences and explain the unfamiliar controls.');
      assert.equal(completion.mock.callCount(), 1);
    } finally {
      if (original === undefined) delete process.env['KNOWLEDGE_ORCHESTRATION']; else process.env['KNOWLEDGE_ORCHESTRATION'] = original;
      completion.mock.restore(); query.mock.restore(); await db.end();
    }
  });

  test(`exploratory chat is model-led without a keyword-triggered second generation (${orchestration})`, async () => {
    const db = new Pool();
    const query = mock.method(db, 'query', async () => ({ rows: [] }));
    const original = process.env['KNOWLEDGE_ORCHESTRATION'];
    process.env['KNOWLEDGE_ORCHESTRATION'] = orchestration;
    let calls = 0;
    const drafts: string[] = [];
    const completion = mockFoundry(mock, 'chatWithToolsStream', async (_model, messages, tools, _tokens, choice, _timeout, onDelta) => {
      calls++;
      onDelta?.('Unpublished draft');
      assert.ok(tools.some(tool => tool.function.name === 'load_tools'));
      assert.equal(choice, 'auto');
      assert.equal(calls, 1);
      assert.match(JSON.stringify(messages), /Interpret intent from the whole exchange/);
      return { content: 'A readable spec and an executable contract are not quite the same job. Who needs to use it first?', toolCalls: [], finishReason: 'stop' };
    });
    try {
      const reply = await handleConversationTurn(db, [], 'Help me think through the specification design.',
        'standard', 'general', sessionId, undefined, undefined, {}, {
          onDelta: text => drafts.push(text), onAudit: () => {},
        });
      assert.equal(calls, 1);
      assert.deepEqual(drafts, ['Unpublished draft']);
      assert.match(reply, /Who needs to use it first\?/);
      assert.doesNotMatch(reply, /Detailed framework/);
    } finally {
      if (original === undefined) delete process.env['KNOWLEDGE_ORCHESTRATION'];
      else process.env['KNOWLEDGE_ORCHESTRATION'] = original;
      completion.mock.restore(); query.mock.restore(); await db.end();
    }
  });
}

for (const inView of [false, true]) test(`the actual chat reads a ${inView ? 'chosen full specification in view' : 'newsletter'} beyond a single context through checkpoint memory, not repeated model tool rounds`, async () => {
  const pg = new PGlite();
  await pg.exec('CREATE TABLE ai_chat_sessions(id uuid PRIMARY KEY)');
  await pg.query('INSERT INTO ai_chat_sessions VALUES ($1)', [sessionId]);
  await pg.exec(await readFile(new URL('../src/db/migrations/097_document_reading_memory.sql', import.meta.url), 'utf8'));
  const db = new Pool();
  const id = '44444444-4444-4444-8444-444444444444';
  const body = `${'Newsletter item: exact facts and links.\n'.repeat(8_000)}FINAL NEWSLETTER ENTRY: ship the evaluation.`;
  const content = JSON.stringify({ title: 'Full newsletter', contentJson: JSON.stringify([
    { type: 'paragraph', content: [{ type: 'text', text: body }] },
  ]) });
  const query = mock.method(db, 'query', async (sql: string, values: unknown[] = []) => {
    if (sql.includes('document_reading_')) return pg.query(sql, values);
    if (sql.includes('SELECT id::text AS id FROM notes')) return { rows: [{ id }] };
    if (sql.includes('SELECT content, project_id')) return { rows: [{
      content, project_id: null, created_at: new Date('2026-10-23'), updated_at: new Date('2026-10-23'), status: 'active',
    }] };
    return { rows: [] };
  });
  const flag = process.env['KNOWLEDGE_ORCHESTRATION'];
  process.env['KNOWLEDGE_ORCHESTRATION'] = 'true';
  let calls = 0;
  let pageCalls = 0;
  let audit: unknown;
  let contextTokens = 0;
  const capacity = mock.method(FoundryClient.prototype, 'reviewContextTokens', () => contextTokens);
  const bulk = mockFoundry(mock, 'chatBulk', async messages => {
    const input = JSON.parse(messages[1]!.content);
    if (input.sourcePage !== undefined) {
      pageCalls++;
      assert.ok(textTokens(input.sourcePage) <= READING_BATCH_TOKENS);
      return JSON.stringify({ summary: input.sourcePage.slice(-200), memory: input.sourcePage.slice(-200),
        excerpts: [input.sourcePage.slice(-80)] });
    }
    assert.ok(input.summaries.join('').length <= 18_000);
    return input.summaries.join('\n').slice(-5_000);
  });
  const completion = mockFoundry(mock, 'chatWithTools', async (_model, messages, tools, tokens, choice) => {
    calls++;
    assert.ok(tokens !== undefined, 'The review must reserve an explicit completion budget');
    if (calls === 1) contextTokens = textTokens(JSON.stringify({ messages, tools })) + tokens + REVIEW_CONTEXT_RESERVE + 20_000;
    if (inView && calls === 1) {
      assert.equal(choice, 'auto');
      assert.match(JSON.stringify(messages), new RegExp(`Open record identity:.*${id}`));
    }
    if (calls === 1) return { content: null, toolCalls: [{ id: 'full', type: 'function' as const,
      function: { name: 'read_knowledge_record', arguments: JSON.stringify({ kind: 'note', id, fullDocument: true }) } }], finishReason: 'tool_calls' };
    const result = JSON.parse(String(messages.at(-1)?.content));
    assert.equal(result.review.complete, true);
    assert.ok(result.review.readChars > 240_000);
    assert.match(result.review.summary, /FINAL NEWSLETTER ENTRY/);
    return { content: `The final entry calls for the evaluation [[cite:note:${id}|ship the evaluation]].`, toolCalls: [], finishReason: 'stop' };
  });
  try {
    const reply = await handleConversationTurn(db, [], inView ? 'Full review of this specification.' : 'Read the full newsletter and summarise every section',
      'standard', 'general', sessionId, inView ? { type: 'note', title: 'Full newsletter', detail: body } : undefined,
      undefined, inView ? { noteId: id } : {}, { onAudit: row => { audit = row; } });
    assert.equal(calls, 2);
    assert.ok(pageCalls > 0 && pageCalls < 4, 'overflow pages are combined into token-sized source batches');
    assert.match(reply, /final entry calls for the evaluation/);
    assert.doesNotMatch(reply, /not everything|quote|incomplete|body did not/i);
    assert.match(JSON.stringify(audit), /"read":1/);
  } finally {
    if (flag === undefined) delete process.env['KNOWLEDGE_ORCHESTRATION']; else process.env['KNOWLEDGE_ORCHESTRATION'] = flag;
    completion.mock.restore(); bulk.mock.restore(); capacity.mock.restore(); query.mock.restore();
    await db.end(); await pg.close();
  }
});

for (const checkpointSources of [false, true]) test(`staged research checkpoint preference is explicit (${checkpointSources})`, async () => {
  const pg = new PGlite();
  await pg.exec('CREATE TABLE ai_chat_sessions(id uuid PRIMARY KEY)');
  await pg.query('INSERT INTO ai_chat_sessions VALUES ($1)', [sessionId]);
  await pg.exec(await readFile(new URL('../src/db/migrations/097_document_reading_memory.sql', import.meta.url), 'utf8'));
  const db = new Pool();
  const id = '44444444-4444-4444-8444-444444444444';
  const body = 'The saved source requires 90 days of retention.\n'.repeat(500).trimEnd();
  const content = JSON.stringify({ title: 'Retention specification',
    contentJson: JSON.stringify([{ type: 'paragraph', content: [{ type: 'text', text: body }] }]) });
  const query = mock.method(db, 'query', async (sql: string, values: unknown[] = []) => {
    if (sql.includes('document_reading_')) return pg.query(sql, values);
    if (sql.includes('SELECT id::text AS id FROM notes')) return { rows: [{ id }] };
    if (sql.includes('SELECT content, project_id')) return { rows: [{
      content, project_id: null, created_at: new Date('2026-11-05'), updated_at: new Date('2026-11-05'), status: 'active',
    }] };
    return { rows: [] };
  });
  const capacity = mock.method(FoundryClient.prototype, 'reviewContextTokens', () => 128_000);
  let readingCalls = 0;
  const bulk = mockFoundry(mock, 'chatBulk', async messages => {
    readingCalls++;
    const input = JSON.parse(messages[1]!.content);
    if (input.sourcePage !== undefined) {
      assert.ok(textTokens(input.sourcePage) <= 4_000);
      return JSON.stringify({ summary: 'The source requires 90 days of retention.',
        memory: 'The source requires 90 days of retention.', excerpts: [] });
    }
    return 'The source requires 90 days of retention.';
  });
  let calls = 0;
  const completion = mockFoundry(mock, 'chatWithTools', async (_model, messages) => {
    calls++;
    if (calls === 1) return { content: null, toolCalls: [{ id: 'source', type: 'function' as const,
      function: { name: 'read_knowledge_record', arguments: JSON.stringify({ kind: 'note', id, fullDocument: true }) } }], finishReason: 'tool_calls' };
    const result = JSON.parse(String(messages.at(-1)?.content));
    if (checkpointSources) {
      assert.equal(result.review.complete, true);
      assert.equal(result.review.readChars, body.length);
      assert.ok(JSON.stringify(result).length < body.length);
    } else assert.equal(result.record.content, body);
    return { content: 'The specification requires 90 days of retention.', toolCalls: [], finishReason: 'stop' };
  });
  try {
    await handleConversationTurn(db, [], 'Compare the relevant specification with the supplied external findings',
      'standard', 'general', sessionId, undefined, undefined, {}, { checkpointSources, onAudit: () => {} });
    assert.equal(calls, 2);
    assert.equal(readingCalls > 0, checkpointSources, 'ordinary fitting reviews still supply the original without extra model calls');
  } finally {
    completion.mock.restore(); bulk.mock.restore(); capacity.mock.restore(); query.mock.restore();
    await db.end(); await pg.close();
  }
});

for (const missing of [false, true]) test(`actual diagram chat ${missing ? 'reports a deleted diagram without a spurious source-limit warning' : 'reads every page beyond the ordinary source budget'}`, async () => {
  const pg = new PGlite();
  await pg.exec('CREATE TABLE ai_chat_sessions(id uuid PRIMARY KEY)');
  await pg.query('INSERT INTO ai_chat_sessions VALUES ($1)', [sessionId]);
  await pg.exec(await readFile(new URL('../src/db/migrations/097_document_reading_memory.sql', import.meta.url), 'utf8'));
  const db = new Pool();
  const id = '44444444-4444-4444-8444-444444444444';
  const source = { ...emptyDiagram(), nodes: [{
    id: 'step', kind: 'process', label: 'Release',
    description: `${'Exact diagram requirement. '.repeat(6000)}FINAL-DIAGRAM-ACCEPTANCE`,
    x: 0, y: 0, width: 100, height: 60, parentId: null, fill: '#fff', stroke: '#000',
    textColor: '#000', fontSize: 14, assetId: null,
  }] };
  const query = mock.method(db, 'query', async (sql: string, values: unknown[] = []) => {
    if (sql.includes('document_reading_')) return pg.query(sql, values);
    if (sql.includes('FROM canvases c JOIN canvas_diagrams')) return { rows: missing ? [] : [{
      id, title: 'Release flow', project: null, description: null, revision: 7,
      updated_at: '2026-10-24', document: source, linked_notes: [], element_notes: [], assets: [],
    }] };
    return { rows: [] };
  });
  const flag = process.env['KNOWLEDGE_ORCHESTRATION'];
  process.env['KNOWLEDGE_ORCHESTRATION'] = 'true';
  let calls = 0;
  let pageCalls = 0;
  const used = emptyContextUsed();
  let contextTokens = 0;
  const capacity = mock.method(FoundryClient.prototype, 'reviewContextTokens', () => contextTokens);
  const bulk = mockFoundry(mock, 'chatBulk', async messages => {
    assert.equal(missing, false, 'missing diagrams must not invoke a reading model');
    const input = JSON.parse(messages[1]!.content);
    if (input.sourcePage !== undefined) {
      pageCalls++;
      assert.ok(textTokens(input.sourcePage) <= READING_BATCH_TOKENS);
      return JSON.stringify({ summary: input.sourcePage.slice(-800), memory: input.sourcePage.slice(-800), excerpts: [] });
    }
    return input.summaries.join('\n').slice(-5000);
  });
  const completion = mockFoundry(mock, 'chatWithTools', async (_model, messages, tools, tokens) => {
    calls++;
    assert.ok(tokens !== undefined, 'The review must reserve an explicit completion budget');
    if (calls === 1) contextTokens = textTokens(JSON.stringify({ messages, tools })) + tokens + REVIEW_CONTEXT_RESERVE + 20_000;
    if (calls === 1) return { content: null, toolCalls: [{ id: 'diagram-read', type: 'function' as const,
      function: { name: 'read_diagram', arguments: JSON.stringify({ diagramId: id }) } }], finishReason: 'tool_calls' };
    const result = JSON.parse(String(messages.at(-1)?.content));
    if (missing) {
      assert.equal(result.status, 'not_found');
      return { content: 'The saved diagram is no longer available, so I could not compare it.', toolCalls: [], finishReason: 'stop' };
    }
    assert.equal(result.review.complete, true);
    assert.ok(result.review.readChars > 48_000);
    assert.match(result.review.summary, /FINAL-DIAGRAM-ACCEPTANCE/);
    return { content: 'The final step is FINAL-DIAGRAM-ACCEPTANCE.', toolCalls: [], finishReason: 'stop' };
  });
  try {
    const reply = await handleConversationTurn(db, [], 'Read the saved diagram and explain its final step.',
      'standard', 'general', sessionId, undefined, undefined, {}, { contextUsed: used, onAudit: () => {} });
    assert.equal(calls, 2);
    assert.doesNotMatch(reply, /not everything|source material.*reached/i);
    if (missing) {
      assert.equal(pageCalls, 0);
      assert.match(reply, /no longer available/);
      assert.equal(used.evidence?.counts.read, 0);
    } else {
      assert.ok(pageCalls > 0 && pageCalls < 4, 'diagram overflow uses token batches, not per-page model calls');
      assert.equal(used.evidence?.counts.read, 1);
      assert.equal(used.found[0]?.kind, 'diagram');
    }
  } finally {
    if (flag === undefined) delete process.env['KNOWLEDGE_ORCHESTRATION']; else process.env['KNOWLEDGE_ORCHESTRATION'] = flag;
    completion.mock.restore(); bulk.mock.restore(); capacity.mock.restore(); query.mock.restore(); await db.end(); await pg.close();
  }
});

test('a failed whole-document read cannot restart its model attempts in the same turn, including through an indexed alias', async () => {
  const pg = new PGlite();
  await pg.exec('CREATE TABLE ai_chat_sessions(id uuid PRIMARY KEY)');
  await pg.query('INSERT INTO ai_chat_sessions VALUES ($1)', [sessionId]);
  await pg.exec(await readFile(new URL('../src/db/migrations/097_document_reading_memory.sql', import.meta.url), 'utf8'));
  const db = new Pool();
  const noteId = '44444444-4444-4444-8444-444444444444';
  const mirrorId = '55555555-5555-4555-8555-555555555555';
  const content = JSON.stringify({ title: 'Interrupted review', contentJson: JSON.stringify([
    { type: 'paragraph', content: [{ type: 'text', text: 'Requirement: retain source identity.\n'.repeat(8_000) }] },
  ]) });
  const query = mock.method(db, 'query', async (sql: string, values: unknown[] = []) => {
    if (sql.includes('document_reading_')) return pg.query(sql, values);
    if (sql.includes('SELECT id::text AS id, source, source_id')) return { rows: [{ id: mirrorId, source: 'note', source_id: noteId }] };
    if (sql.includes('SELECT id::text AS id FROM notes')) return { rows: [{ id: noteId }] };
    if (sql.includes("FROM content_items WHERE source = 'note'")) return { rows: [{ id: mirrorId }] };
    if (sql.includes('SELECT content, project_id')) return { rows: [{
      content, project_id: null, created_at: new Date('2026-10-23'), updated_at: new Date('2026-10-23'), status: 'active',
    }] };
    return { rows: [] };
  });
  const original = process.env['KNOWLEDGE_ORCHESTRATION'];
  process.env['KNOWLEDGE_ORCHESTRATION'] = 'true';
  let readingCalls = 0;
  let contextTokens = 0;
  const capacity = mock.method(FoundryClient.prototype, 'reviewContextTokens', () => contextTokens);
  const bulk = mock.method(FoundryClient.prototype, 'chatBulk', async () => {
    readingCalls++;
    return JSON.stringify({ summary: 'A summary', memory: 'Working memory', excerpts: ['FABRICATED quotation not in source'] });
  });
  let calls = 0;
  const completion = mockFoundry(mock, 'chatWithTools', async (_model, messages, tools, tokens) => {
    calls++;
    assert.ok(tokens !== undefined, 'The review must reserve an explicit completion budget');
    if (calls === 1) contextTokens = textTokens(JSON.stringify({ messages, tools })) + tokens + REVIEW_CONTEXT_RESERVE + 20_000;
    if (calls > 1) {
      assert.match(String(messages.at(-1)?.content), /readingInterrupted|No further reading model call/);
    }
    if (calls <= 3) return { content: null, toolCalls: [{
      id: `retry-${calls}`, type: 'function' as const, function: { name: 'read_knowledge_record',
        arguments: JSON.stringify({ kind: calls === 3 ? 'content-item' : 'note', id: calls === 3 ? mirrorId : noteId,
          fullDocument: true, resumeReading: calls > 1, purpose: `changed purpose ${calls}` }) },
    }], finishReason: 'tool_calls' };
    return { content: 'The review did not finish. No page checkpoint was validated, so I cannot give a complete critique.', toolCalls: [], finishReason: 'stop' };
  });
  try {
    const reply = await handleConversationTurn(db, [], 'Read the full specification and review every requirement.',
      'standard', 'general', sessionId, undefined, undefined, {}, { onAudit: () => {} });
    assert.equal(calls, 4);
    assert.equal(readingCalls, 2, 'only the original page and its single bounded checkpoint retry reach the reading model');
    assert.match(reply, /review did not finish/);
    const { rows } = await pg.query<{ next_offset: number }>('SELECT next_offset FROM document_reading_sessions');
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.next_offset, 0, 'rejected pages must never count as read');
  } finally {
    if (original === undefined) delete process.env['KNOWLEDGE_ORCHESTRATION']; else process.env['KNOWLEDGE_ORCHESTRATION'] = original;
    completion.mock.restore(); bulk.mock.restore(); capacity.mock.restore(); query.mock.restore(); await db.end(); await pg.close();
  }
});

for (const scenario of [
  { name: 'an explicitly paged specification review follows every database page even when the model tries to answer early', lines: 1_500, complete: true },
  { name: 'an explicitly paged review reports unread continuation when bounded; full reads use checkpoint memory instead', lines: 7_000, complete: false },
]) test(scenario.name, async () => {
  const db = new Pool();
  const noteId = '44444444-4444-4444-8444-444444444444';
  const body = `${'Requirement: preserve structured fixtures.\n'.repeat(scenario.lines)}FINAL ACCEPTANCE: every fixture must balance.`;
  const content = JSON.stringify({ title: 'RTR product specification', contentJson: JSON.stringify([
    { type: 'heading', content: [{ type: 'entityMention', props: { entityType: 'project', entityId: 'imagine' } }] },
    { type: 'paragraph', content: [{ type: 'text', text: body }] },
  ]) });
  const query = mock.method(db, 'query', async (sql: string) => {
    if (sql.includes('SELECT id::text AS id FROM notes')) return { rows: [{ id: noteId }] };
    if (sql.includes('SELECT content, project_id')) return { rows: [{
      content, project_id: null, created_at: new Date('2026-10-23'), updated_at: new Date('2026-10-23'), status: 'active',
    }] };
    if (sql.includes('WITH targets AS')) return { rows: [{ type: 'project', id: 'imagine', title: 'IMAGINE', url: null }] };
    return { rows: [] };
  });
  const flag = process.env['KNOWLEDGE_ORCHESTRATION'];
  process.env['KNOWLEDGE_ORCHESTRATION'] = 'true';
  let calls = 0;
  let pages = 0;
  let lastEnd = 0;
  let audit: unknown;
  const completion = mockFoundry(mock, 'chatWithTools', async (_model, messages, _tools, _tokens, choice) => {
    calls++;
    const toolMessage = [...messages].reverse().find(message => message.role === 'tool');
    const page = toolMessage && typeof toolMessage.content === 'string' ? JSON.parse(toolMessage.content) : undefined;
    if (page?.record !== undefined && page.record.endOffset > lastEnd) {
      pages++;
      if (pages === 1) assert.match(page.record.content, /IMAGINE/);
      assert.equal(page.record.startOffset, lastEnd);
      lastEnd = page.record.endOffset;
    }
    if (calls === 1 || (typeof choice === 'object' && choice.function.name === 'read_knowledge_record')) {
      if (calls > 1) assert.match(String(messages.at(-1)?.content), /unread continuation pages/);
      return { content: null, toolCalls: [{
        id: `page-${calls}`, type: 'function' as const, function: { name: 'read_knowledge_record',
          arguments: JSON.stringify({ kind: 'note', id: noteId, fullDocument: true, maxChars: 12_000,
            ...(page?.record?.nextCursor ? {} : { offset: 0 }),
            ...(page?.record?.nextCursor ? { cursor: page.record.nextCursor } : {}) }) },
      }], finishReason: 'tool_calls' };
    }
    if (page?.record?.nextCursor) return { content: 'I found the specification, but have not finished reading it.', toolCalls: [], finishReason: 'stop' };
    assert.match(page.record.content, /FINAL ACCEPTANCE/);
    return { content: `The final acceptance requires balanced fixtures [[cite:note:${noteId}|every fixture must balance]].`, toolCalls: [], finishReason: 'stop' };
  });
  try {
    const reply = await handleConversationTurn(db, [], 'Look at the RTR product specification and review it in full',
      'standard', 'general', sessionId, undefined, undefined, {}, { onAudit: row => { audit = row; } });
    assert.ok(pages > 4);
    assert.ok(lastEnd > 48_000);
    if (scenario.complete) {
      assert.match(reply, /final acceptance requires balanced fixtures/);
      assert.doesNotMatch(reply, /did not|not finished|not everything|could not be matched|Document review incomplete/i);
      assert.match(JSON.stringify(audit), /"budgetExhausted":\[\]/);
    } else {
      assert.match(reply, /Document review incomplete: RTR product specification: read through character \d+ of \d+; continuation remains unread/);
      assert.match(JSON.stringify(audit), /model_rounds/);
      assert.match(JSON.stringify(audit), /"partial":true/);
    }
  } finally {
    if (flag === undefined) delete process.env['KNOWLEDGE_ORCHESTRATION']; else process.env['KNOWLEDGE_ORCHESTRATION'] = flag;
    completion.mock.restore(); query.mock.restore(); await db.end();
  }
});

test('self-identity is runtime context, not a forced knowledge search or open-note edit', async () => {
  const tools = await getToolDefinitions();
  for (const message of ['What do you think?', 'Help me think through a demo specification.',
    'Should we create a diagram?', 'What if we generate a complete plan?']) {
    assert.equal(selectKnowledgeRetrievalChoice(message, tools), undefined);
    assert.equal(selectRequiredToolChoice(message, tools, [], null, true), undefined);
  }
  for (const message of [
    'what do you know about yourself and what your capabilities are?',
    'Who are you?',
    'What can you do?',
    'What tools do you have?',
  ]) {
    assert.equal(selectKnowledgeRetrievalChoice(message, tools), undefined);
    assert.equal(selectRequiredToolChoice(message, tools, [{ label: 'Project docs', url: 'https://example.com' }],
      'Athena', true), undefined);
  }
  assert.equal(selectRequiredToolChoice('we need to fix this i think, what do you think?', tools, [], null, true), undefined);
  assert.deepEqual(selectRequiredToolChoice('fix this note', tools, [], null, true),
    { type: 'function', function: { name: 'propose_note_edit' } });
  assert.deepEqual(selectRequiredToolChoice('rewrite it', tools, [], null, true),
    { type: 'function', function: { name: 'propose_note_edit' } });
  assert.deepEqual(selectKnowledgeRetrievalChoice('What decisions did we record about RTR?', tools),
    { type: 'function', function: { name: 'review_decisions' } });
});

test('live chat explains first-party identity and filtered runtime capabilities without requiring retrieval', async () => {
  const db = new Pool();
  const query = mock.method(db, 'query', async (sql: string, values?: unknown[]) => chatCoreGuidanceRows(sql, values) ?? { rows: [] });
  const flag = process.env['KNOWLEDGE_ORCHESTRATION'];
  process.env['KNOWLEDGE_ORCHESTRATION'] = 'true';
  let calls = 0;
  const completion = mockFoundry(mock, 'chatWithTools', async (_model, messages, tools, _tokens, choice) => {
    calls++;
    assert.equal(choice, 'auto');
    const prompt = messages.find(message => message.role === 'system')?.content;
    assert.equal(typeof prompt, 'string');
    const text = typeof prompt === 'string' ? prompt : '';
    assert.ok(text.includes('personal thinking partner and working assistant'));
    assert.ok(text.includes('useful outcomes over impressive prose'));
    assert.ok(text.includes('first-party runtime context'));
    assert.ok(text.includes('not automatically the target of every request'));
    assert.ok(text.includes('Read-only turn: mutation tools are withheld.'));
    assert.ok(text.includes('Protected live-note editing: unavailable'));
    assert.ok(text.includes('none supplied; no local filesystem access'));
    assert.ok(text.includes('Outputs panel: not visible here'));
    assert.ok(tools.every(tool => !['propose_note_edit', 'update_note', 'create_task', 'save_output'].includes(tool.function.name)));
    return { content: 'I am Athena, your thinking partner and working assistant.', toolCalls: [], finishReason: 'stop' };
  });

  try {
    const reply = await handleConversationTurn(db, [], 'what do you know about yourself and what your capabilities are?',
      'standard', 'general', sessionId, { type: 'note', title: 'YouTube transcript', detail: 'Source material, not Athena documentation.' },
      undefined, {}, { readOnlyTools: true, noOutputsPanel: true });
    assert.match(reply, /I am Athena/);
    assert.equal(calls, 1);
  } finally {
    if (flag === undefined) delete process.env['KNOWLEDGE_ORCHESTRATION'];
    else process.env['KNOWLEDGE_ORCHESTRATION'] = flag;
    completion.mock.restore(); query.mock.restore(); await db.end();
  }
});

test('Discover retries keep the actual user collection through prompt assembly, tool selection, dispatch and audit', async () => {
    const db = new Pool();
    const reads: string[] = [];
    const query = mock.method(db, 'query', async (sql: string) => { reads.push(sql); return { rows: [] }; });
    const flag = process.env['KNOWLEDGE_ORCHESTRATION'];
    process.env['KNOWLEDGE_ORCHESTRATION'] = 'true';
    let calls = 0;
    let audit: unknown;
    const completion = mockFoundry(mock, 'chatWithTools', async (_model, messages, tools, _tokens, choice) => {
      calls++;
      if (calls === 1) {
        assert.equal(choice, 'auto');
        assert.ok(tools.some(tool => tool.function.name === 'search_library'));
        const prompt = messages.find(message => message.role === 'system')?.content;
        assert.match(String(prompt), /explicit user-imposed collection/);
        return { content: null, toolCalls: [{ id: 'scope', type: 'function' as const,
          function: { name: 'load_tools', arguments: '{"names":["search_knowledge_base"],"retrievalScope":{"sources":["discovered-article"]}}' } }], finishReason: 'tool_calls' };
      }
      if (calls === 2) {
        assert.ok(!tools.some(tool => tool.function.name === 'search_library'));
        // Even an out-of-schema tool call must be refused server-side.
        return { content: null, toolCalls: [{ id: 'wrong', type: 'function' as const,
          function: { name: 'search_library', arguments: '{"query":"log"}' } }], finishReason: 'tool_calls' };
      }
      if (calls === 3) {
        assert.match(JSON.stringify(messages.at(-1)), /prohibited by the current permission or retrieval scope/);
        return { content: null, toolCalls: [{ id: 'correct', type: 'function' as const,
          function: { name: 'search_knowledge_base', arguments: '{"query":""}' } }], finishReason: 'tool_calls' };
      }
      assert.match(JSON.stringify(messages.at(-1)), /appliedScope/);
      return { content: 'No items were returned within the Discover review scope.', toolCalls: [], finishReason: 'stop' };
    });
    try {
      await handleConversationTurn(db, [
        { role: 'user', content: 'any interesting items in the discovery log?' },
        { role: 'assistant', content: 'I read unrelated logging documents and meeting notes.' },
      ], 'shall we try that again', 'standard', 'general', sessionId, undefined, undefined, {}, { onAudit: row => { audit = row; } });
      assert.equal(calls, 4);
      assert.match(JSON.stringify(audit), /"blockedCalls":1/);
      assert.match(JSON.stringify(audit), /"families":\["discover-article"\]/);
      assert.ok(!reads.some(sql => sql.includes('FROM notes') && sql.includes('search_vector')));
    } finally {
      if (flag === undefined) delete process.env['KNOWLEDGE_ORCHESTRATION'];
      else process.env['KNOWLEDGE_ORCHESTRATION'] = flag;
      completion.mock.restore(); query.mock.restore(); await db.end();
    }
});

test('RTR-style saved tables are readable through the backend note renderer too', () => {
  const table = { type: 'table', content: { rows: [
    { cells: [{ content: [{ text: 'Case' }] }, { content: [{ text: 'Support' }] }] },
    { cells: [{ content: [{ text: 'CL-101' }] }, { content: [{ text: '1311000' }] }] },
    { cells: [[{ text: 'Legacy' }], [{ text: '800' }]] },
  ] } };
  assert.equal(blockContentSpans(table).map(span => span.text).join(','), 'Case,Support,CL-101,1311000,Legacy,800');
  assert.equal(blocksToTextWithImages([table], new Map()), 'Case | Support\nCL-101 | 1311000\nLegacy | 800');
});

test('a mixed valid and invalid note-edit batch is rejected without leaving a partial preview', async () => {
  const db = new Pool();
  const noteEdits: NoteEditProposal[] = [];
  try {
    const result = await executeToolCall(db, 'propose_note_edit', JSON.stringify({ edits: [
      { action: 'append', markdown: 'Concrete fixture', summary: 'Add fixture' },
      { action: 'replace_section', summary: 'Invalid missing heading and body' },
    ] }), undefined, { noteId: outputId, noteEdits });
    assert.match(JSON.stringify(result), /No edits proposed/);
    assert.deepEqual(noteEdits, []);
  } finally { await db.end(); }
});

test('ordinary requested note edits are delivered automatically and previews remain explicit', async () => {
  const db = new Pool();
  const query = mock.method(db, 'query', async () => ({ rows: [{ revision: 0, content: { contentJson: JSON.stringify([
    { type: 'heading', content: [{ text: 'Title' }] },
    { type: 'paragraph', content: [{ text: 'Existing wording.' }] },
  ]) } }] }));
  try {
    for (const delivery of [undefined, 'preview'] as const) {
      const edits: NoteEditProposal[] = [];
      const result = await executeToolCall(db, 'propose_note_edit', JSON.stringify({
        ...(delivery ? { delivery } : {}),
        edits: [{ action: 'replace_text', find: 'Existing', markdown: 'Updated', summary: 'Improve wording' }],
      }), undefined, { noteId: outputId, noteEdits: edits });
      assert.equal(edits.length, 1);
      assert.equal(edits[0]?.delivery, delivery ?? 'apply');
      assert.match(JSON.stringify(result), delivery === 'preview' ? /Explicitly requested preview/ : /automatic application/);
      assert.doesNotMatch(JSON.stringify(result), /saved":true/);
    }
  } finally { query.mock.restore(); await db.end(); }
});

test('Script retries use the current reviewer setting and prior findings, never a default pass', async t => {
  let guidance = 'First custom review';
  t.mock.method(getDb(), 'query', async (_sql: string, args: unknown[]) => ({
    rows: args[0] === 'script-edit-quality-reviewer' && guidance ? [{ content: guidance }] : [],
  }));
  const input: QualityReviewInput = { kind: 'spoken script', content: 'Revised opening.', request: 'Fix the opening.', history: [],
    scriptEdit: { scope: 'changed-sections', previousFindings: ['Opening is missing its example.'] } };
  const review = t.mock.method(getFoundryClient('discover-editorial'), 'chat', async (_model: unknown, messages: LlmMessage[]) => {
    assert.equal(messages[0]?.content, guidance);
    assert.match(JSON.stringify(messages[1]), /Opening is missing its example/);
    return JSON.stringify({ pass: true, findings: [], requestsMissingInput: false });
  });
  assert.ok((await reviewContentQuality(input)).pass);
  guidance = 'Changed custom review';
  assert.ok((await reviewContentQuality(input)).pass);
  guidance = '';
  await assert.rejects(reviewContentQuality(input), /guidance is unavailable/);
  assert.equal(review.mock.callCount(), 2);
});

for (const repeat of [false, true]) test(`a rejected Script replacement is discarded after ${repeat ? 'an unchanged repair' : 'three verdicts'}`, async t => {
  const db = new Pool();
  t.after(() => db.end());
  const note = { contentType: 'script', contentJson: JSON.stringify([
    { id: 'opening', type: 'heading', props: { level: 2, scriptSection: true }, content: [{ type: 'text', text: 'Opening' }],
      children: [{ id: 'body', type: 'paragraph', content: [{ type: 'text', text: 'Original example.' }] }] },
  ]) };
  t.mock.method(db, 'query', async (sql: string, args?: unknown[]) => {
    if (sql.includes('SELECT content, revision FROM notes')) return { rows: [{ revision: 7, content: note }] };
    if (args?.[0] === 'note-edit-consistency') return { rows: [{ content: 'Fixture consistency' }] };
    if (args?.[0] === 'content-quality-review-repair') return { rows: [{ content: 'Fixture repair {{findings}}' }] };
    return { rows: [] };
  });
  t.mock.method(getDb(), 'query', async (_sql: string, args?: unknown[]) => ({
    rows: args?.[0] === 'script-edit-quality-reviewer' ? [{ content: 'Fixture reviewer' }] : [],
  }));
  t.mock.method(getFoundryClient('note-edit-consistency'), 'chat', async () => JSON.stringify({ ready: true, reason: '' }));
  const reviewed: string[] = [];
  t.mock.method(getFoundryClient('discover-editorial'), 'chat', async (_model: unknown, messages: LlmMessage[]) => {
    const payload = JSON.parse(String(messages[1]?.content)) as { content: string; scriptEdit: { previousFindings: string[] } };
    assert.deepEqual(payload.scriptEdit.previousFindings, reviewed.length ? [`Finding ${reviewed.length}`] : []);
    reviewed.push(payload.content);
    return JSON.stringify({ pass: false, findings: [`Finding ${reviewed.length}`], requestsMissingInput: false });
  });
  let calls = 0;
  t.mock.method(FoundryClient.prototype, 'chatWithTools', async () => {
    const step = calls++;
    return { content: null, toolCalls: [{ id: `edit-${step}`, type: 'function' as const,
      function: step === 0 ? { name: 'load_tools', arguments: '{"names":["propose_note_edit"]}' }
        : { name: 'propose_note_edit', arguments: JSON.stringify({ editMode: 'structural', edits: [
          { action: 'replace_all', markdown: `## Opening\n\nRevision ${repeat ? 1 : step}.`, summary: `Revision ${step}` },
        ] }) } }], finishReason: 'tool_calls' };
  });
  const noteEdits: NoteEditProposal[] = [];
  const contextUsed = emptyContextUsed();
  const reply = await handleConversationTurn(db, [], 'Rewrite this entire script with a better example.',
    'standard', 'demo_designer', sessionId, { type: 'note', title: 'Script', detail: 'Original example.' },
    undefined, { noteId: outputId, noteEdits }, { budgetMs: 120_000, contextUsed });
  assert.equal(reviewed.length, repeat ? 1 : 3);
  assert.equal(calls, repeat ? 3 : 4);
  assert.ok(reply.includes(`Finding ${reviewed.length}`));
  assert.equal(contextUsed.turnIncomplete, true);
  assert.deepEqual(noteEdits, []);
});

test('Script calls share the measured length and stop retrying rejected rewrites across fresh invocation contexts', async t => {
  const db = new Pool();
  t.after(() => db.end());
  const content = { contentType: 'script', contentJson: JSON.stringify([
    { id: 'card', type: 'heading', props: { level: 2, scriptSection: true }, content: [{ type: 'text', text: 'Opening' }],
      children: [{ id: 'words', type: 'paragraph', content: [{ type: 'text', text: 'Original words.' }] }] },
  ]) };
  t.mock.method(db, 'query', async (_sql: string, args?: unknown[]) => ({ rows: args?.[0] === 'note-edit-consistency'
    ? [{ content: 'Owner consistency setting' }] : [{ revision: 1, content }] }));
  const consistency = t.mock.method(getFoundryClient('note-edit-consistency'), 'chat', async () =>
    JSON.stringify({ ready: false, reason: 'Unresolved contradiction.' }));
  const noteEditState: NoteEditTurnState = {};
  const noteEdits: NoteEditProposal[] = [];
  const propose = (edit: NoteEditProposal) => executeToolCall(db, 'propose_note_edit', JSON.stringify({ edits: [edit] }),
    undefined, { noteId: outputId, noteEdits, noteEditState, allowStructuralNoteEdits: true, allowFullNoteRewrite: true,
      scriptRewrite: true, scriptDuration: { minMinutes: 5, maxMinutes: 5 } });
  await propose({ action: 'replace_text', sectionId: 'card', find: 'Original', markdown: 'Two new', summary: 'Update opening' });
  assert.equal(noteEditState.scriptLength?.words, 3);
  assert.equal(noteEditState.scriptMarkdown, '## Opening\n\nTwo new words.');
  const rewrite: NoteEditProposal = { action: 'replace_all', markdown: '## Opening\nDifferent words.', summary: 'Rewrite' };
  await propose(rewrite);
  await propose(rewrite);
  assert.match(JSON.stringify(await propose(rewrite)), /already rejected twice/);
  assert.equal(consistency.mock.callCount(), 2);
  assert.equal(noteEdits.length, 1);
  assert.equal(noteEditState.scriptLength?.words, 3);
});

test('ordinary review and repair requests cannot be widened into whole-note rewrites', async () => {
  assert.equal(allowsFullNoteRewrite('Rewrite this note with the agreed synthetic data'), true);
  for (const request of ['Do not rewrite the script.', 'Rewrite the script opening.', 'Rewrite this section from scratch.', 'Turn the second paragraph into bullets.',
    'Rewrite this script conclusion.', 'Do not turn this script into an article.', 'No full script rewrite.', 'Rewrite this script but preserve its structure.']) {
    assert.equal(allowsFullNoteRewrite(request), false, request);
  }
  for (const request of ['Replace the entire script.', 'Turn this document into a script.', 'Regenerate this note.']) {
    assert.equal(allowsFullNoteRewrite(request) && allowsStructuralNoteEdits(request), true, request);
  }
  assert.equal(allowsScriptSectionDeletion('Do not delete the opening section.'), false);
  assert.equal(allowsScriptSectionDeletion('Remove the example from the opening section.'), false);
  assert.equal(allowsScriptSectionDeletion('In that section, delete the second line.'), false);
  assert.equal(allowsScriptSectionDeletion('Delete the opening section.'), true);
  for (const request of ['Review and update where appropriate.', 'do it properly!!!!!', 'Fix the wording without changing formatting.', 'Rewrite this but preserve the existing formatting.']) {
    assert.equal(allowsStructuralNoteEdits(request), false, request);
  }
  assert.equal(allowsStructuralNoteEdits('Rewrite this note from scratch.'), true);
  const db = new Pool();
  const edits: NoteEditProposal[] = [];
  try {
    const result = await executeToolCall(db, 'propose_note_edit', JSON.stringify({ edits: [
      { action: 'replace_all', markdown: '# Wi-Fi\nA whole new body', summary: 'Clean up' },
    ] }), undefined, { noteId: outputId, noteEdits: edits, allowStructuralNoteEdits: false });
    assert.match(JSON.stringify(result), /not permission to rewrite or reformat/);
    assert.deepEqual(edits, []);
  } finally { await db.end(); }
  assert.ok(checkEditsAgainstNote([{ action: 'replace_text', find: 'same', markdown: 'new', summary: 'Ambiguous' }],
    [{ type: 'paragraph', content: [{ text: 'same same' }] }]).length > 0);
});

test('a repair after a formatting complaint uses exact edits instead of conversational mode or another rewrite', async () => {
  const db = new Pool();
  const query = mock.method(db, 'query', async (sql: string) => ({ rows: sql.includes('SELECT content, revision FROM notes')
    ? [{ revision: 12, content: { contentJson: JSON.stringify([
      { type: 'heading', content: [{ text: 'Guest guide' }] },
      { type: 'paragraph', content: [{ text: 'Tunr the lights on.' }] },
    ]) } }] : [] }));
  const review = mock.method(getFoundryClient('discover-editorial'), 'chat', async () => JSON.stringify({ pass: true, findings: [] }));
  let calls = 0;
  const completion = mockFoundry(mock, 'chatWithToolsStream', async (_model, _messages, _tools, _tokens, choice) => {
    calls++;
    if (calls === 1) {
      assert.equal(choice, 'auto');
      return { content: null, toolCalls: [{ id: 'load-edit', type: 'function' as const,
        function: { name: 'load_tools', arguments: '{"names":["propose_note_edit"]}' } }], finishReason: 'tool_calls' };
    }
    if (calls === 2) {
      assert.equal(choice, 'auto');
      return { content: null, toolCalls: [{ id: 'wording', type: 'function' as const, function: { name: 'propose_note_edit',
        arguments: JSON.stringify({ edits: [{ action: 'replace_text', find: 'Tunr', markdown: 'Turn', summary: 'Correct typo without changing formatting' }] }) } }],
      finishReason: 'tool_calls' };
    }
    return { content: 'Proposed the wording correction. Review and Apply it.', toolCalls: [], finishReason: 'stop' };
  });
  const noteEdits: NoteEditProposal[] = [];
  try {
    const reply = await handleConversationTurn(db, [
      { role: 'user', content: 'You changed all the formatting!' },
      { role: 'assistant', content: 'I should keep the note formatting and title. Shall I fix it?' },
    ], 'do it properly!!!!!', 'standard', 'general', sessionId,
    { type: 'note', title: 'Guest guide', detail: 'Tunr the lights on.' }, undefined,
    { noteId: outputId, noteEdits }, { onDelta: () => {}, onAudit: () => {} });
    assert.equal(noteEdits.length, 1);
    assert.equal(noteEdits[0]?.action, 'replace_text');
    assert.equal(noteEdits[0]?.expectedRevision, 12);
    assert.equal(calls, 2, 'accepted edits are delivered without another model round');
    assert.match(reply, /Queued 1 edit.*Correct typo without changing formatting/);
    assert.doesNotMatch(reply, /saved|applied/i);
  } finally { review.mock.restore(); completion.mock.restore(); query.mock.restore(); await db.end(); }
});

test('time limit after RTR-style edit production preserves the preview without claiming completion or requesting a retry', async () => {
  const db = new Pool();
  const query = mock.method(db, 'query', async (sql: string, args?: unknown[]) => ({ rows: args?.[0] === 'note-edit-consistency'
    ? [{ content: 'Fixture consistency setting' }] : sql.includes('SELECT content, revision FROM notes') ? [{
    revision: 0,
    content: { contentJson: JSON.stringify([{ type: 'paragraph', content: [{ text: 'Existing requirements' }] }]) },
  }] : [] }));
  const consistency = mock.method(getFoundryClient('note-edit-consistency'), 'chat', async () => JSON.stringify({ ready: true, reason: 'The proposed content is internally consistent.' }));
  const review = mock.method(getFoundryClient('discover-editorial'), 'chat', async () => JSON.stringify({ pass: true, findings: [] }));
  let now = 1_000;
  const clock = mock.method(Date, 'now', () => now);
  let calls = 0;
  const completion = mock.method(FoundryClient.prototype, 'chatWithTools', async () => {
    if (++calls === 1) return { content: null, toolCalls: [{ id: 'load-edit', type: 'function' as const,
      function: { name: 'load_tools', arguments: '{"names":["propose_note_edit"]}' } }], finishReason: 'tool_calls' };
    now += 60_000;
    return { content: null, toolCalls: [{ id: 'edit-one', type: 'function' as const, function: { name: 'propose_note_edit',
      arguments: JSON.stringify({ editMode: 'structural', edits: [{ action: 'replace_all', markdown: '# Fixtures\nComplete synthetic dataset.', summary: 'Replace fixtures' }] }) } }],
    finishReason: 'tool_calls' };
  });
  const noteEdits: NoteEditProposal[] = [];
  try {
    const reply = await handleConversationTurn(db, [], 'Rewrite this note with the agreed synthetic data',
      'standard', 'demo_designer', sessionId, { type: 'note', title: 'RTR', detail: 'Existing requirements' },
      undefined, { noteId: outputId, noteEdits }, { budgetMs: 30_000 });
    assert.equal(noteEdits.length, 1);
    assert.match(reply, /1 proposed edit/);
    assert.match(reply, /before I could finish checking/);
    assert.match(reply, /not saved changes/);
    assert.doesNotMatch(reply, /try again|ask a more specific question/);
    assert.equal(completion.mock.callCount(), 2);
  } finally {
    clock.mock.restore(); completion.mock.restore(); consistency.mock.restore(); review.mock.restore(); query.mock.restore(); await db.end();
  }
});

test('a later edit batch is checked against earlier queued replacements, not the unchanged saved text', () => {
  const blocks = [{ type: 'paragraph', content: [{ text: 'The original question.' }] }];
  const first: NoteEditProposal = { action: 'replace_text', find: 'original', markdown: 'revised', summary: 'Revise' };
  const second: NoteEditProposal = { action: 'replace_text', find: 'revised', markdown: 'corrected', summary: 'Correct' };
  assert.deepEqual(checkEditsAgainstNote([first, second], blocks, 1), []);
  assert.match(checkEditsAgainstNote([first, first], blocks, 1).join(' '), /match exactly once/);
  const context = noteEditRepairContext(blocks, [first]);
  assert.deepEqual(context, { paragraphs: ['The original question.'], partial: false });
});

test('a mismatched assessment stem and answer batch is rejected before the editor receives it', async () => {
  const db = new Pool();
  const blocks = [
    { type: 'heading', content: [{ text: 'Assessment' }] },
    { type: 'paragraph', content: [{ text: '16. Which description explains the lifecycle?' }] },
    { type: 'paragraph', content: [{ text: 'A. Discover, operate and improve.' }] },
  ];
  const query = mock.method(db, 'query', async (_sql: string, args?: unknown[]) => ({ rows: args?.[0] === 'note-edit-consistency'
    ? [{ content: 'Fixture consistency setting' }] : [{ revision: 0, content: { contentJson: JSON.stringify(blocks) } }] }));
  const consistency = mock.method(getFoundryClient('note-edit-consistency'), 'chat', async (_model: unknown, messages: LlmMessage[]) => {
    assert.match(JSON.stringify(messages), /Which description explains the lifecycle/);
    assert.match(JSON.stringify(messages), /Digital Worker holds a role/);
    return JSON.stringify({ ready: false, reason: 'Q16 asks about lifecycle but the replacement option describes worker roles.' });
  });
  const noteEdits: NoteEditProposal[] = [];
  try {
    const result = await executeToolCall(db, 'propose_note_edit', JSON.stringify({
      edits: [{ action: 'replace_text', find: 'Discover, operate and improve.', markdown: 'A Digital Worker holds a role.', summary: 'Update answer' },
        { action: 'replace_text', find: 'Which description', markdown: 'Which account', summary: 'Tighten wording' }],
    }), undefined, { noteId: outputId, noteEdits });
    assert.match(JSON.stringify(result), /Q16 asks about lifecycle/);
    assert.deepEqual(noteEdits, []);
  } finally { consistency.mock.restore(); query.mock.restore(); await db.end(); }
});

test('ordinary and source-bound requests do not perform automatic knowledge, graph or past-chat searches', async () => {
  const db = new Pool();
  const reads: string[] = [];
  const query = mock.method(db, 'query', async (sql: string) => {
    reads.push(sql);
    if (sql.includes("kind = 'profile'")) return { rows: [{
      content: 'Essential preferences: produce output first', status: 'active',
    }] };
    if (sql.includes('FROM projects ORDER BY name')) {
      return { rows: [{ id: 'imagine', name: 'IMAGINE', goal: 'UNRELATED_GOAL', importance: 'critical', lifecycle_state: 'active' }] };
    }
    return { rows: [] };
  });
  try {
    for (const persona of ['general', 'brainstorming', 'podcast_show_notes']) {
      const context = await buildAiContext(db, 'Summarise this document', [
        { role: 'user', content: 'Previous unrelated topic' },
      ], sessionId, persona);
      assert.deepEqual(context.ragItems, []);
      assert.deepEqual(context.memoryItems, []);
      assert.equal(context.ragQuery, 'Summarise this document');
      assert.ok(!context.projectContext.includes('UNRELATED_GOAL'));
      const messages = await assembleMessages(context, [], 'Summarise this document', persona,
        { type: 'document', title: 'Selected source', detail: 'Exact source material' }, '', chatCoreGuidance());
      assert.ok(messages.at(-1)?.content.includes('Exact source material'));
      assert.ok(messages[0]?.content.includes('Essential preferences'));
      const systemPrompt = messages[0]?.content ?? '';
      assert.ok(systemPrompt.includes('bring your own thinking, not just questions'));
      assert.ok(systemPrompt.includes('Respond to the substance first'));
      assert.ok(systemPrompt.includes('move the conversation forward without repeating a fixed observation-plus-question pattern'));
      assert.ok(systemPrompt.includes('Answer clear factual questions directly'));
      assert.ok(systemPrompt.includes('Push back when the user\'s premise is unsupported'));
      assert.ok(systemPrompt.includes('pause and wait for their answer rather than answering your own question'));
      assert.ok(systemPrompt.indexOf('## Conversation and constructive challenge') > systemPrompt.indexOf('Essential preferences'));
      assert.ok(systemPrompt.includes('override any older profile instruction to draft before asking questions'));
      assert.ok(systemPrompt.includes('Do not lead with a refusal, frame questioning as an annoyance'));
      assert.ok(systemPrompt.includes('Choose the working mode from the user\'s current intent and the conversation'));
      assert.ok(systemPrompt.includes('A clear action request does not need prior discussion or a follow-up question'));
      assert.ok(systemPrompt.includes('do not keep interviewing after the user has decided'));
      assert.ok(systemPrompt.includes('never confuse sarcasm with consent to an action'));
      if (persona === 'brainstorming') {
        assert.ok(!messages[0]?.content.includes('Ask for clarification only when'));
      }
      assert.ok(!messages.at(-1)?.content.includes('Previous unrelated topic'));
    }
    assert.ok(reads.every(sql => !/content_items|ai_chat_messages|graph_|plan_tasks/.test(sql)), reads.join('\n'));
  } finally { query.mock.restore(); await db.end(); }
});

test('the actual conversation sends an Outputs index, not bodies or the diary, while keeping read tools', async () => {
  const db = new Pool();
  const reads: string[] = [];
  const query = mock.method(db, 'query', async (sql: string) => {
    reads.push(sql);
    if (sql.includes("kind = 'profile'")) return { rows: [{ content: 'Essential preferences', status: 'active' }] };
    if (sql.includes('FROM chat_outputs o')) {
      return { rows: [{ id: outputId, session_id: sessionId, title: 'Saved draft', kind: 'document',
        format: 'markdown', updated_at: new Date(), version: 2 }] };
    }
    return { rows: [] };
  });
  let captured: LlmMessage[] = [];
  let available: LlmToolDefinition[] = [];
  const completion = mockFoundry(mock, 'chatWithTools', async (_model, messages, tools) => {
    captured = messages;
    available = tools;
    return { content: 'The source says this.', toolCalls: [], finishReason: 'stop' };
  });
  const usage = emptyContextUsed();
  try {
    const reply = await handleConversationTurn(db, [], 'Summarise this document', 'standard', 'general', sessionId,
      { type: 'document', title: 'Selected source', detail: 'The supplied source is primary.' }, undefined, {}, { contextUsed: usage });
    assert.equal(reply, 'The source says this.');
    assert.ok(captured.some(message => typeof message.content === 'string' && message.content.includes('The supplied source is primary.')));
    assert.ok(typeof captured[0]?.content === 'string' && captured[0].content.includes('index only; contents not loaded'));
    assert.ok(available.some(tool => tool.function.name === 'read_output'));
    assert.ok(available.some(tool => tool.function.name === 'get_today_schedule'));
    assert.ok(available.some(tool => tool.function.name === 'search_knowledge_base'));
    assert.ok(!available.some(tool => tool.function.name === 'create_diagram' || tool.function.name === 'update_diagram'));
    assert.ok(!available.some(tool => tool.function.name === 'add_discover_source'));
    assert.equal(usage.outputs, 1);
    assert.deepEqual(usage.auto, []);
    assert.ok(usage.initialSize);
    assert.equal(usage.initialSize.historyChars, 0);
    assert.ok(usage.initialSize.outputsIndexChars < 1000);
    assert.equal(usage.initialSize.toolSchemaChars, JSON.stringify(available).length);
    assert.ok(!reads.some(sql => sql.includes('SELECT content, author FROM chat_output_versions')));
    assert.ok(!reads.some(sql => sql.includes("source = 'graph-calendar'")));
    assert.ok(!reads.some(sql => sql.includes('FROM ai_chat_messages')));
  } finally {
    completion.mock.restore();
    query.mock.restore();
    await db.end();
  }
});

test('output bodies are read on demand in bounded pages, using the current version and chat ownership', async () => {
  const pg = new PGlite();
  const db = new Pool();
  const query = mock.method(db, 'query', (sql: string, values?: unknown[]) => pg.query(sql, values));
  try {
    await pg.exec(`CREATE TABLE chat_outputs (
      id uuid PRIMARY KEY, session_id uuid, title text, kind text, format text, updated_at timestamptz
    );
    CREATE TABLE chat_output_versions (output_id uuid, version integer, content text, author text);`);
    const content = 'Current user-edited content. '.repeat(1200);
    await pg.query(`INSERT INTO chat_outputs VALUES ($1,$2,'Saved draft','document','markdown',now())`, [outputId, sessionId]);
    await pg.query(`INSERT INTO chat_output_versions VALUES ($1,1,'OLD VERSION','athena'),($1,2,$2,'user')`, [outputId, content]);
    const index = await buildOutputsBlock(db, sessionId);
    assert.ok(index.length < 1000, 'A 30,000+ character output contributes fewer than 1,000 index characters');
    assert.ok(!index.includes('Current user-edited content'));
    assert.ok(index.includes(outputId) && index.includes('v2'));
    let offset: number | null = 0;
    let reconstructed = '';
    while (offset !== null) {
      const page = await readOutputForChat(db, sessionId, outputId, offset, 2);
      assert.ok(page);
      assert.equal(page.version, 2);
      assert.ok(page.content.length <= 12_000);
      assert.equal(page.totalChars, content.length);
      reconstructed += page.content;
      offset = page.nextOffset;
    }
    assert.equal(reconstructed, content, 'All pages reconstruct the exact latest version without losing user edits');
    const firstPage = await executeToolCall(db, 'read_output', JSON.stringify({ output_id: outputId }), undefined, { sessionId });
    assert.ok(typeof firstPage === 'object' && firstPage !== null && 'content' in firstPage);
    assert.equal(firstPage.content, content.slice(0, 12_000));
    assert.deepEqual(await executeToolCall(db, 'read_output', JSON.stringify({ output_id: outputId, offset: 12_000 }), undefined, { sessionId }), {
      error: 'Provide expected_version from the first page before continuing.',
    });
    await pg.query(`INSERT INTO chat_output_versions VALUES ($1,3,'New user edit','user')`, [outputId]);
    await assert.rejects(readOutputForChat(db, sessionId, outputId, 12_000, 2), /output changed/);
    assert.equal(await readOutputForChat(db, otherSession, outputId), null);
    assert.deepEqual(await executeToolCall(db, 'read_output', JSON.stringify({ output_id: outputId }), undefined, { sessionId: otherSession }), {
      error: 'That output was not found in this chat.',
    });
    assert.deepEqual(await executeToolCall(db, 'read_output', JSON.stringify({ output_id: outputId, offset: -1 }), undefined, { sessionId }), {
      error: 'offset must be a non-negative safe integer.',
    });
    await assert.rejects(readOutputForChat(db, sessionId, outputId, Number.MAX_SAFE_INTEGER), /offset must/);
    assert.deepEqual(await executeToolCall(db, 'read_output', JSON.stringify({ output_id: outputId })), {
      error: 'No chat to read an output from.',
    });
  } finally { query.mock.restore(); await db.end(); await pg.close(); }
});

test('calendar access remains available on demand and read failures propagate', async () => {
  const db = new Pool();
  const query = mock.method(db, 'query', async () => ({
    rows: [{ title: 'Design review', summary: 'Review the claims workflow', source_id: 'ibm-paste-fixture', published_at: new Date() }],
  }));
  try {
    const result = await executeToolCall(db, 'get_today_schedule', '{}');
    assert.ok(typeof result === 'object' && result !== null && 'schedule' in result);
    assert.match(String(result.schedule), /Design review/);
    query.mock.restore();
    const failed = mock.method(db, 'query', async () => { throw new Error('Diary unavailable'); });
    try { await assert.rejects(executeToolCall(db, 'get_today_schedule', '{}'), /Diary unavailable/); }
    finally { failed.mock.restore(); }
  } finally { query.mock.restore(); await db.end(); }
});

test('personal diary requests read the schedule rather than forcing a web search for the word today', () => {
  const tools: LlmToolDefinition[] = ['get_today_schedule', 'tavily-search'].map(name => ({
    type: 'function', function: { name, description: '', parameters: { type: 'object', properties: {} } },
  }));
  for (const message of ['What am I doing today?', "What's on today?", 'What are my meetings today?', 'Am I free this afternoon?']) {
    assert.deepEqual(selectRequiredToolChoice(message, tools), { type: 'function', function: { name: 'get_today_schedule' } });
  }
  for (const message of ['What are my meetings tomorrow?', 'My diary for 30 October', 'What is Microsoft announcing today?', 'What is new in Google Calendar today?']) {
    assert.notDeepEqual(selectRequiredToolChoice(message, tools), { type: 'function', function: { name: 'get_today_schedule' } });
  }
});

test('specialised tool groups are sent only when the turn, recent history or an open diagram needs them', async () => {
  const all = await getToolDefinitions();
  const names = (tools: LlmToolDefinition[]) => new Set(tools.map(tool => tool.function.name));
  const plain = focusTools(all, { userMessage: 'What are the risks in the Imagine rollout?' });
  const plainNames = names(plain);
  for (const withheld of ['create_diagram', 'update_diagram', 'add_discover_source', 'update_discover_source',
    'set_discover_item_state', 'inspect_discover_feed', 'create_weekly_microsoft_digest']) {
    assert.ok(!plainNames.has(withheld), withheld);
  }
  for (const kept of ['search_knowledge_base', 'search_library', 'fetch_web_page', 'read_output', 'save_output',
    'get_today_schedule', 'remember', 'create_task', 'update_task', 'search_diagrams', 'read_diagram',
    'propose_note_edit', 'propose_map_changes', 'get_discover_sources', 'get_discover_watchlist_records']) {
    assert.ok(plainNames.has(kept), kept);
  }
  const before = JSON.stringify(all).length;
  const after = JSON.stringify(plain).length;
  assert.ok(after < before * 0.66, `tool schemas ${before} -> ${after}`);

  assert.ok(names(focusTools(all, { userMessage: 'Draw an AI flow for claims triage' })).has('create_diagram'));
  assert.ok(names(focusTools(all, { userMessage: 'add a box for the reviewer', hasOpenDiagram: true })).has('update_diagram'));
  assert.ok(names(focusTools(all, { userMessage: 'add a box for the reviewer', recentText: 'I drew the diagram d-1.' })).has('update_diagram'));
  assert.ok(names(focusTools(all, { userMessage: 'Subscribe to this RSS feed' })).has('add_discover_source'));
  assert.ok(names(focusTools(all, { userMessage: 'Draft the weekly Microsoft digest' })).has('create_weekly_microsoft_digest'));
  const forced = selectRequiredToolChoice('Draw an architecture diagram', focusTools(all, { userMessage: 'Draw an architecture diagram' }));
  assert.deepEqual(forced, { type: 'function', function: { name: 'create_diagram' } });
});

test('a reference to material held elsewhere forces a knowledge search before answering', () => {
  const tools = ['search_knowledge_base', 'propose_note_edit', 'tavily-search'].map((name) => ({
    type: 'function' as const,
    function: { name, description: '', parameters: { type: 'object', properties: {} } },
  }));
  for (const message of [
    'now i have provided Ravis feedback from Lenas call any additional thoughts?',
    "what did Ravi's feedback say?",
    'never assume go find the note!!!!!',
    'any thoughts on the notes from the Lena call?',
    "I've added the write-up from Tuesday's meeting",
  ]) {
    const choice = selectRequiredToolChoice(message, tools, [], null, true);
    assert.deepEqual(choice, { type: 'function', function: { name: 'search_knowledge_base' } }, message);
  }
  assert.deepEqual(selectKnowledgeRetrievalChoice('any thoughts on the notes from the Lena call?', tools),
    { type: 'function', function: { name: 'search_knowledge_base' } });
  for (const message of ['what do you think?', 'any additional thoughts?', 'what are your thoughts on this?']) {
    assert.equal(selectRequiredToolChoice(message, tools, [], null, true), undefined, message);
  }
});

test('a project-scoped knowledge search still returns real matches from other projects', async () => {
  const db = new Pool();
  const note = (id: string, project: string, title: string) => ({
    id, source: 'note', source_id: id, title, summary: '', body: '', published_at: new Date('2026-10-19'),
    indexed_at: new Date('2026-10-19'), url: null, project_context: project, metadata: {}, tags: [],
  });
  const query = mock.method(db, 'query', async (sql: string) => {
    if (!sql.includes('FROM content_items')) return { rows: [] };
    if (sql.includes('websearch_to_tsquery')) {
      return { rows: [note('lena-2', 'imagine', 'IMAGINE: Meeting with Lena Part 2'), note('fabrikam-1', 'fabrikam', 'Fabrikam: Microsoft Deep Dive')] };
    }
    return { rows: [] };
  });
  try {
    const result = await executeToolCall(db, 'search_knowledge_base', JSON.stringify({ query: 'Ravi feedback Lena call', projectId: 'fabrikam' })) as {
      results: Array<{ title: string; projectId: string }>;
    };
    assert.deepEqual(result.results.map((r) => r.projectId).sort(), ['fabrikam', 'imagine']);
    assert.equal(result.results[0]?.title, 'IMAGINE: Meeting with Lena Part 2');
  } finally {
    query.mock.restore();
    await db.end();
  }
});
test('standalone script annotations survive rich boundaries, retrieval and sequential Athena edits', () => {
  const source = [{ type: 'paragraph', content: [
    { type: 'text', text: '[colour=teal]First ', styles: {} },
    { type: 'text', text: 'strong', styles: { bold: true } },
  ] }, { type: 'paragraph', content: [
    { type: 'text', text: 'continuation[/colour][pause] End.', styles: {} },
  ] }];
  const original = JSON.stringify(source);
  const blocks = scriptNoteBlocks(source) as Record<string, unknown>[];
  assert.equal(JSON.stringify(source), original);
  assert.equal(blocksToTextWithImages(blocks, new Map(), true),
    '[colour=teal]First [/colour][colour=teal]strong[/colour]\n[colour=teal]continuation[/colour][pause] End.');
  assert.deepEqual((blocks[0] as typeof source[number]).content[1]?.styles, { bold: true, textColor: '#3ddbd9' });
  assert.deepEqual(checkEditsAgainstNote([
    { action: 'replace_text', find: '[pause]', markdown: '[beat]', summary: 'Change cue' },
    { action: 'replace_text', find: 'End.', markdown: '[colour=pink]Finish.[/colour]', summary: 'Emphasise ending' },
    { action: 'replace_text', find: 'Finish.', markdown: 'Done.', summary: 'Adjust new wording' },
  ], blocks, 0, true), []);
  assert.throws(() => scriptNoteBlocks([{ type: 'paragraph', content: [{ type: 'text', text: '[colour=pink]unclosed' }] }]), /Close each/);
});

test('the first section of a script can be removed or rewritten; a note title and a standalone Script title cannot', () => {
  const spoken = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text, styles: {} }] });
  const heading = (text: string, level: number, section: boolean) => ({ type: 'heading', props: { level, scriptSection: section },
    content: [{ type: 'text', text, styles: {} }], children: section ? [spoken(`${text} body.`)] : [] });
  const remove = [{ action: 'delete_section' as const, heading: 'Old opening', summary: 'Remove the leftover first section' }];
  const script = [heading('Old opening', 2, true), heading('The proof', 2, true)];
  assert.deepEqual(checkEditsAgainstNote(remove, script, 0, true), []);
  assert.deepEqual(checkEditsAgainstNote([{ action: 'replace_section', heading: 'Old opening', markdown: '## New opening\nNew words.', summary: 'Rewrite the first section' }], script, 0, true), []);
  // The same heading opening an ordinary note is its title, and a standalone Script title still is one.
  assert.match(checkEditsAgainstNote(remove, [heading('Old opening', 2, false), spoken('Body.')]).join(' '), /preserve the title heading/);
  assert.match(checkEditsAgainstNote([{ action: 'delete_section', heading: 'Script name', summary: 'Delete the title' }],
    [heading('Script name', 1, false), ...script], 0, true).join(' '), /preserve the title heading/);
});
