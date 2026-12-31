import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { mockFoundry } from './fixtures/mockFoundry.js';
import { chatCoreGuidance, chatCoreGuidanceRows, mockChatQuery } from './fixtures/chatCoreGuidance.js';
import { Pool } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { buildAiContext, assembleMessages } from '../src/ai/contextBuilder.js';
import { buildOutputsBlock, readOutputForChat, saveOutputVersion } from '../src/ai/chatOutputs.js';
import { executeToolCall, getToolDefinitions, type NoteEditTurnState } from '../src/ai/chatTools.js';
import '../src/agents/index.js';
import { readClarityAnalytics } from '../src/ai/externalAnalyticsTools.js';
import { handleConversationTurn } from '../src/ai/conversationService.js';
import { contentReviewFacts, reviewContentQuality, scriptReviewFacts, type QualityReviewInput } from '../src/ai/contentQuality.js';
import { FoundryClient, getFoundryClient, type LlmMessage, type LlmToolDefinition } from '../src/ai/foundryClient.js';
import { emptyContextUsed } from '../src/ai/contextUsage.js';
import { focusTools, selectRequiredToolChoice, selectKnowledgeRetrievalChoice } from '../src/ai/toolRouting.js';
import type { NoteEditProposal } from '../src/ai/noteEdits.js';
import { allowsFullNoteRewrite, allowsScriptSectionDeletion, allowsStructuralNoteEdits, checkEditsAgainstNote, derivedReplacementSourceOf, editorRejections, foldQueuedCorrections, foldQueuedSectionEdits, fullRewriteAuthority, noteEditReceiptText, noteEditRepairContext, noteTitleLine, replacementSourceOf, requestedOpinion } from '../src/ai/noteEdits.js';
import { JsonNoteEditor } from '../src/utils/jsonNoteEditor.js';
import { applyNoteEdits, inlineText } from '../src/utils/noteEditApplier.js';
import { blocksToTextWithImages, blockContentSpans } from '../src/utils/noteContent.js';
import { scriptNoteBlocks } from '../src/utils/scriptNoteContent.js';
import { getDb } from '../src/db/db.js';
import { readFile } from 'node:fs/promises';
import { emptyDiagram } from '../src/types/diagram.js';
import { READING_BATCH_TOKENS, REVIEW_CONTEXT_RESERVE, textTokens } from '../src/ai/knowledge/reviewContext.js';
import { ChatToolFailures, completeToolRead, draftFailureMessage, failedToolResult, unconfirmedWrite } from '../src/ai/chatFailures.js';
import { asksAboutFailedNoteEdit, isViewOnlyTurn, retryNoteRequest } from '../src/ai/dialoguePolicy.js';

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

for (const outcome of ['reviewed', 'author failed', 'unrelated handoff', 'different Discover item'] as const) test(`public copy cannot be replaced by general chat or saved without a receipt: ${outcome}`, async t => {
  const db = new Pool();
  t.after(() => db.end());
  const queries: string[] = [];
  mockChatQuery(t.mock, db, async (sql: string) => { queries.push(sql); return { rows: [] }; });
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
      routing: { topicShift: '', confidentTopicShift: false, confidentTopicContinuity: false, pageUnrelated: false, workstreamUnrelated: false,
        decided: false, authorisesEdit: false, noteEdit: false, replacesWholeNote: false },
      onDelta: text => deltas.push(text), onAudit() {} });
  if (outcome === 'reviewed') assert.equal(reply, copy);
  else {
    assert.match(reply, outcome === 'author failed' ? /finish writing and reviewing/ : /confirm that the writer started/);
    assert.doesNotMatch(reply, /substitute post|Author unavailable|Unsupported claim|does not fulfil|subjectId|hand_off_to_specialist/);
  }
  assert.equal(writer.mock.callCount(), outcome === 'unrelated handoff' || outcome === 'different Discover item' ? 0 : 1);
  assert.equal(critic.mock.callCount(), outcome === 'reviewed' ? 1 : 0);
  assert.deepEqual(deltas, []);
  assert.ok(!queries.some(sql => /\bINSERT INTO (?:notes|chat_outputs|chat_output_versions|agent_assignments|agent_jobs)\b/i.test(sql)));
});

const chatRouting = { topicShift: '', confidentTopicShift: false, confidentTopicContinuity: false, pageUnrelated: false, workstreamUnrelated: false,
  decided: false, authorisesEdit: false, noteEdit: false, replacesWholeNote: false };

test('a question about a rejected note edit reaches her with the failed attempt and does not retry it', async t => {
  const db = new Pool();
  t.after(() => db.end());
  mockChatQuery(t.mock, db, async () => ({ rows: [] }));
  const model = mockFoundry(t.mock, 'chatWithToolsStream', async (_model, messages) => {
    assert.match(JSON.stringify(messages), /previousAttempt[^}]*not-queued/);
    return { content: 'It was rejected before it reached the editor and didn’t change the note.', finishReason: 'stop', toolCalls: [] };
  });
  const history = [
    { role: 'user' as const, content: 'Rewrite my newsletter.' },
    { role: 'assistant' as const, content: 'The proposal was rejected before it reached the editor.', incompleteDraft: 'not-queued' as const },
  ];
  for (const question of ['Is the rewrite still running?', 'Did it get saved?', 'Has the rewrite finished yet?', 'WHat?????']) {
    const used = emptyContextUsed();
    const reply = await handleConversationTurn(db, history, question, 'standard', 'general', sessionId, undefined, undefined, {},
      { routing: chatRouting, contextUsed: used, onDelta() {} });
    assert.match(reply, /rejected before it reached the editor/);
    assert.match(reply, /didn’t change the note/);
    assert.notEqual(used.turnIncomplete, true);
  }
  assert.equal(model.mock.callCount(), 4);
  assert.equal(asksAboutFailedNoteEdit('Did it get saved? If not, retry it.'), false);
  assert.equal(asksAboutFailedNoteEdit('Is the research still running?'), false);
});

for (const format of ['blog post', 'newsletter'] as const) test(`a new ${format} without an open note requires reviewed copy`, async t => {
  const db = new Pool();
  t.after(() => db.end());
  const queries: string[] = [];
  mockChatQuery(t.mock, db, async (sql: string, args: unknown[] = []) => {
    queries.push(sql);
    return chatCoreGuidanceRows(sql, args) ?? { rows: [] };
  });
  mockChatQuery(t.mock, getDb(), async () => ({ rows: [] }));
  let rounds = 0;
  const results: unknown[] = [];
  mockFoundry(t.mock, 'chatWithToolsStream', async (_model, _messages, tools) => {
    if (++rounds === 1) {
      assert.ok(tools.some(tool => tool.function.name === 'draft_public_content'));
      return { content: null, finishReason: 'tool_calls', toolCalls: [{ id: 'save', type: 'function', function: {
        name: 'create_note_draft', arguments: JSON.stringify({ title: 'Pilot', content: 'Unreviewed copy.', contentType: format === 'newsletter' ? 'newsletter' : 'blog' }),
      } }] };
    }
    return { content: 'Done.', finishReason: 'stop', toolCalls: [] };
  });
  const used = emptyContextUsed();
  await handleConversationTurn(db, [{ role: 'user', content: 'Our pilot reduced waiting time by 13%.' }],
    `Draft a ${format} from our discussion. Save it in Think.`, 'standard', 'general', sessionId, undefined, undefined, {}, {
      routing: chatRouting, allowedTools: ['draft_public_content', 'create_note_draft'], initialTools: ['create_note_draft'],
      contextUsed: used, maxToolRounds: 2, onDelta() {}, onAudit() {},
      onToolResult(name, result) { if (name === 'create_note_draft') results.push(result); },
    });
  assert.equal(results.length, 1);
  assert.ok(queries.some(sql => /\bINSERT INTO notes\b/i.test(sql)));
});

test('a newsletter idea stays in chat without commissioning a writer or reviewing the conversation as copy', async t => {
  const db = new Pool();
  t.after(() => db.end());
  mockChatQuery(t.mock, db, async () => ({ rows: [] }));
  mockChatQuery(t.mock, getDb(), async () => ({ rows: [] }));
  const writer = t.mock.method(getFoundryClient('content-draft-author'), 'chatBulk', async () => assert.fail('unexpected draft'));
  const critic = t.mock.method(getFoundryClient('discover-editorial'), 'chat', async () => assert.fail('unexpected review'));
  const answer = 'Your examples challenge the idea that everyone needs a whole suite, not the existence of large apps.';
  const writing = ['draft_public_content', 'save_output', 'create_note_draft', 'update_note', 'propose_note_edit', 'publish_blog_note'];
  const model = mockFoundry(t.mock, 'chatWithToolsStream', async (_model, _messages, tools) => {
    assert.ok(!tools.some(tool => writing.includes(tool.function.name)));
    return { content: answer, finishReason: 'stop', toolCalls: [] };
  });
  const idea = 'Its newsletter day today. I was thinking about exploring the concept that the big app ecosystem is dead, '
    + 'with the evidence of the new app I built to replace Premiere Pro and the diagramming tool which is replacing Draw.io for me.';
  const reply = await handleConversationTurn(db, [], idea, 'standard', 'blog_post', sessionId, undefined, undefined, {},
    { routing: { ...chatRouting, editorialExchange: true }, allowedTools: writing, initialTools: writing, onDelta() {}, onAudit() {} });
  assert.equal(reply, answer);
  assert.equal(model.mock.callCount(), 1);
  assert.equal(critic.mock.callCount(), 0);
  assert.equal(writer.mock.callCount(), 0);
});

test('a read-only Iris comparison goes to research readiness, not the chat copy repair loop', async t => {
  const db = new Pool();
  t.after(() => db.end());
  mockChatQuery(t.mock, db, async () => ({ rows: [] }));
  mockChatQuery(t.mock, getDb(), async () => ({ rows: [] }));
  const report = '# Research\n\n## Findings\n\nA single-purpose tool can save editing time.';
  const author = mockFoundry(t.mock, 'chatWithTools', async (_model, _messages, tools) => {
    assert.ok(tools.some(tool => tool.function.name === 'search_library'));
    assert.ok(tools.every(tool => ['load_tools', 'search_library'].includes(tool.function.name)));
    return { content: report, toolCalls: [], finishReason: 'stop' };
  });
  const critic = mockFoundry(t.mock, 'chat', async () => assert.fail('No separate chat-copy critic'));
  const result = await handleConversationTurn(db, [], 'Complete the commissioned research: Write a newsletter report about software.',
    'standard', 'general', sessionId, undefined, undefined, {}, {
      readOnlyTools: true, researchReport: true, researchMode: true, allowedTools: ['search_library'], initialTools: ['search_library'],
      routing: chatRouting, noOutputsPanel: true, onAudit() {},
    });
  assert.equal(result, report);
  assert.equal(author.mock.callCount(), 1);
  assert.equal(critic.mock.callCount(), 0);
});

for (const scope of ['discussion', 'explicit source'] as const) test(`a provisional newsletter uses the authorised brief and never releases substitute copy: ${scope}`, async t => {
  const db = new Pool();
  t.after(() => db.end());
  const queries: string[] = [];
  mockChatQuery(t.mock, db, async (sql: string) => { queries.push(sql); return { rows: [] }; });
  mockChatQuery(t.mock, getDb(), async () => ({ rows: [] }));
  const idea = 'I built a tool to replace a larger editor.';
  const correction = 'The point is time saved, not cost. I have no figures yet.';
  const history = [
    { role: 'user' as const, content: idea }, { role: 'assistant' as const, content: 'It must be cheaper.' },
    { role: 'user' as const, content: correction }, { role: 'user' as const, content: 'Is Iris finished yet?' },
    { role: 'assistant' as const, content: 'Only one batch is ready.' },
  ];
  const request = "Whilst we're waiting, do you want to put a straw man newsletter post together in chat from what we've got so far?";
  const copy = 'My small editor saves me time. I haven’t measured the cost.';
  const writer = mockFoundry(t.mock, 'chatBulk', async messages => {
    assert.deepEqual(JSON.parse(messages.at(-1)!.content).userMaterial, [idea, correction]);
    return copy;
  }, getFoundryClient('content-draft-author'));
  mockFoundry(t.mock, 'chat', async (_model, messages) => {
    const reviewed = JSON.parse(messages.at(-1)!.content);
    assert.deepEqual(reviewed.evidence.userMaterial, [idea, correction]);
    assert.equal(reviewed.copy, copy);
    return JSON.stringify({ pass: true, reason: 'Supported.' });
  }, getFoundryClient('discover-editorial'));
  let rounds = 0;
  const explained = 'The draft wasn’t supported by what you gave me.';
  const model = mockFoundry(t.mock, 'chatWithToolsStream', async (_model, messages, tools, _max, _choice, _ms, delta) => {
    if (rounds >= 2) {
      assert.match(JSON.stringify(messages), /previousAttempt/);
      return { content: explained, finishReason: 'stop', toolCalls: [] };
    }
    delta?.('Unchecked version');
    if (++rounds === 1) {
      assert.ok(tools.some(tool => tool.function.name === 'draft_public_content'));
      assert.ok(messages.some(message => message.role === 'user' && message.content === idea));
      return { content: null, finishReason: 'tool_calls', toolCalls: [{ id: 'draft', type: 'function', function: {
        name: 'draft_public_content', arguments: JSON.stringify({
          format: 'newsletter', instruction: 'First version', sources: [], userMaterial: 'The new editor is cheaper.',
        }),
      } }] };
    }
    const result = JSON.parse(String(messages.filter(message => message.role === 'tool').at(-1)?.content));
    return { content: result.draftRef ?? 'Unchecked version', finishReason: 'stop', toolCalls: [] };
  });
  const used = emptyContextUsed();
  const deltas: string[] = [];
  const reply = await handleConversationTurn(db, history, request, 'standard', 'brainstorming', sessionId, undefined, undefined, {}, {
    allowedTools: ['draft_public_content', 'create_note_draft'], routing: chatRouting, contextUsed: used,
    hasExplicitReferenceContext: scope === 'explicit source', onDelta: text => deltas.push(text), onAudit() {},
  });
  if (scope === 'discussion') {
    assert.equal(reply, copy);
    assert.equal(used.turnIncomplete, undefined);
  } else {
    assert.equal(used.turnIncomplete, true);
    assert.doesNotMatch(reply, /Unchecked version|specify the source/);
    for (const question of ['What?', 'What do you mean?', 'Why did it fail?']) {
      const explanation = await handleConversationTurn(db, [...history, { role: 'user', content: request },
        { role: 'assistant', content: reply, ...(used.draftFailure ? { incompleteDraft: used.draftFailure } : {}) }], question, 'standard', 'brainstorming',
      sessionId, undefined, undefined, {}, { routing: chatRouting, onDelta() {} });
      assert.equal(explanation, explained);
    }
  }
  assert.equal(model.mock.callCount(), scope === 'discussion' ? 2 : 5);
  assert.equal(writer.mock.callCount(), 1);
  assert.deepEqual(deltas, []);
  assert.ok(!queries.some(sql => /\bINSERT INTO (?:notes|chat_outputs|chat_output_versions|agent_jobs)\b/i.test(sql)));
});

for (const outcome of ['answer', 'corrected', 'repeated'] as const) test(`a question about a video is not a commission, even if the model tries to draft (${outcome})`, async t => {
  const db = new Pool();
  t.after(() => db.end());
  mockChatQuery(t.mock, db, async (sql: string) => ({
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
      assert.deepEqual(messages.at(-2), { role: 'assistant', content: diagnostic });
      const repair = JSON.parse(String(messages.at(-1)?.content)) as Record<string, unknown>;
      assert.deepEqual({ ...repair, blocker: undefined }, { guidance: 'Recovery fixture', destination: 'reply',
        heldReply: true, request: 'Was there a video makde about this?', confirmed: [], blocker: undefined });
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
  mockChatQuery(t.mock, db, async () => ({ rows: [] }));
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
  const query = mockChatQuery(t.mock, db, async () => ({ rows: [] }));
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
  mockChatQuery(t.mock, db, async (sql: string, args: unknown[] = []) => {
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
  const ledger = mockChatQuery(t.mock, db, async () => ({ rows: [] }));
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
  mockChatQuery(t.mock, db, async (sql: string) => {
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
  mockChatQuery(t.mock, db, async () => ({ rows: [] }));
  mockChatQuery(t.mock, getDb(), async () => ({ rows: [] }));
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
  mockChatQuery(t.mock, db, async () => ({ rows: [] }));
  mockChatQuery(t.mock, getDb(), async () => ({ rows: [] }));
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

test('a truthful report that a requested capability is unavailable is delivered, and one padded with substitutes is repaired', async t => {
  const db = new Pool();
  t.after(() => db.end());
  mockChatQuery(t.mock, db, async () => ({ rows: [] }));
  t.mock.method(getDb(), 'query', async () => ({ rows: [] }));
  const honest = 'I can’t create images in this chat, so I haven’t made the title or end image.';
  const padded = `${honest} Here is a prompt you could use instead: a sunrise over a runway.`;
  const verdicts: { pass: boolean; findings: string[]; requestsMissingInput: boolean; reportsLimitation: boolean }[] =
    [{ pass: true, findings: [], requestsMissingInput: false, reportsLimitation: true }];
  const reviews: string[] = [];
  t.mock.method(getFoundryClient('discover-editorial'), 'chat', async (_tier: unknown, messages: LlmMessage[]) => {
    reviews.push(String(messages.at(-1)?.content));
    return JSON.stringify(verdicts[reviews.length - 1]);
  });
  const replies = [honest];
  let calls = 0;
  const model = t.mock.method(FoundryClient.prototype, 'chatWithToolsStream', async () => ({ content: replies[calls++] ?? honest, toolCalls: [], finishReason: 'stop' }));
  const ask = () => handleConversationTurn(db, [], 'Create a title image and an end image for my Pilot demo.', 'standard', 'general', sessionId,
    undefined, undefined, {}, { routing: chatRouting, onDelta() {}, onAudit() {} });
  const reply = await ask();
  // Accepted by the reviewer against the tools Athena had, the honest reply is not challenged again as a false capability denial.
  assert.equal(reviews.length, 1);
  assert.ok(Array.isArray(JSON.parse(reviews[0]!).availableTools), 'the reviewer must see which tools Athena had');
  assert.equal(model.mock.callCount(), 1, 'an honest limitation must not be sent back for substitute output');
  assert.match(reply, /haven’t made the title or end image/);
  assert.doesNotMatch(reply, /falls short/);

  reviews.length = 0;
  calls = 0;
  model.mock.resetCalls();
  verdicts.splice(0, 1, { pass: false, findings: ['It adds an image prompt the user did not ask for.'], requestsMissingInput: false, reportsLimitation: true },
    { pass: true, findings: [], requestsMissingInput: false, reportsLimitation: true });
  replies.splice(0, 1, padded, honest);
  const repaired = await ask();
  assert.equal(model.mock.callCount(), 2, 'a limitation padded with an unrequested substitute is repaired');
  assert.match(repaired, /haven’t made the title or end image/);
  assert.doesNotMatch(repaired, /prompt you could use/);
});

test('a reply that misses the exact word count the user set is rewritten to that length', async t => {
  const db = new Pool();
  t.after(() => db.end());
  mockChatQuery(t.mock, db, async (sql: string) => ({
    rows: sql.includes('scope_value = ANY') ? [{ scope_value: 'chat-repair-writing', content: 'REPAIR' }] : [],
  }));
  t.mock.method(getDb(), 'query', async () => ({ rows: [] }));
  t.mock.method(getFoundryClient('discover-editorial'), 'chat', async () => JSON.stringify({ pass: true, findings: [], requestsMissingInput: false, reportsLimitation: false }));
  const requests: string[] = [];
  const replies = ['Hello Pilot team, I hope you are all well today!', 'Hello Pilot team, warm wishes!'];
  const model = t.mock.method(FoundryClient.prototype, 'chatWithToolsStream', async (_model: unknown, messages: LlmMessage[]) => {
    requests.push(String(messages.at(-1)?.content));
    return { content: replies[requests.length - 1] ?? replies[1], toolCalls: [], finishReason: 'stop' };
  });
  const reply = await handleConversationTurn(db, [], 'Give the Pilot team a friendly greeting in exactly five words.', 'standard', 'general', sessionId,
    undefined, undefined, {}, { routing: chatRouting, onDelta() {}, onAudit() {} });
  assert.equal(model.mock.callCount(), 2);
  assert.deepEqual(JSON.parse(requests[1]!), { guidance: 'REPAIR', destination: 'reply', facts: { requiredWords: 5, actualWords: 10 } });
  assert.match(reply, /^Hello Pilot team, warm wishes!/);
});

test('the reviewer is told mechanically when content repeats a sentence or leaves the note unchanged', () => {
  const repeated = 'The pilot cut registration handoffs by half.';
  assert.deepEqual(contentReviewFacts(`# Pilot\n\n${repeated} It ran for six weeks.\n\n${repeated.toUpperCase()}`),
    { repeatedSentences: [repeated] });
  // Headings, table rows and short phrases repeat legitimately.
  assert.deepEqual(contentReviewFacts('## Result\n\n| Pilot | 53% |\n\n## Result\n\n| Pilot | 53% |\n\nThank you all.\n\nThank you all.'), {});
  assert.deepEqual(contentReviewFacts('# Pilot\n\nIt ran for **six** weeks.', 'Pilot\nIt ran for six weeks.'), { unchangedFromCurrentNote: true });
  assert.deepEqual(contentReviewFacts('# Pilot\n\nIt lasted six weeks.', 'Pilot\nIt ran for six weeks.'), {});
});

test('a supplied replacement is reviewed as the text the user gave, with lines kept from the old note listed', () => {
  const article = 'Most teams discover their software was designed for someone else entirely.\n\n'
    + 'The pilot halved registration handoffs within six weeks of going live.';
  const message = `[Viewing note: "Prep" (id:n1)]\nReplace the note with this:\n\n${article}\n\nThanks, tell me when it is done!`;
  const supplied = replacementSourceOf(`# Prep\n\n${article}`, [], message);
  assert.equal(supplied?.source, 'user-supplied');
  assert.equal(supplied?.text, article);
  const kept = 'The old introduction about onboarding stays in the note.';
  const oldNote = `# Prep\n\n${kept}\n\nA paragraph the replacement drops entirely from the note.`;
  assert.deepEqual(contentReviewFacts(`${article}\n\n${kept}`, oldNote, article), { keptFromCurrentNote: [kept] });
  assert.deepEqual(contentReviewFacts(article, oldNote, article), { keptFromCurrentNote: [] });
  // Without supplied text the facts are unchanged.
  assert.deepEqual(contentReviewFacts(`${article}\n\n${kept}`, oldNote), {});
});

test('a reworded replacement is matched to the text the user pasted, with its dropped sentences and kept lines listed', () => {
  const pasted = 'Most teams discover their software was designed for someone else entirely. That gap costs them every single day.\n\n'
    + 'The pilot halved registration handoffs within six weeks of going live, and staff noticed the change at once.\n\n'
    + 'Next quarter we will extend the same approach to the remaining three wards across the trust.';
  const message = `[Viewing note: "Prep" (id:n1)]\nThis is what Claude came up with. Replace the note with it:\n\n${pasted}`;
  const reworded = 'A field report.\n\nMost teams find their software was designed for someone else entirely. That gap costs them every day.\n\n'
    + 'The pilot halved registration handoffs within six weeks of going live, and staff noticed the change at once.\n\n'
    + 'Next quarter we will extend the same approach to the remaining three wards across the trust.';
  assert.equal(replacementSourceOf(reworded, [], message), undefined);
  assert.deepEqual(derivedReplacementSourceOf(reworded, [], message), { source: 'user-supplied', text: pasted });
  const oldNote = '# Prep\n\nA field report.\n\nThe old pilot notes said very little about the wards.';
  assert.deepEqual(contentReviewFacts(reworded, oldNote, pasted), {
    keptFromCurrentNote: ['A field report.'],
    missingSuppliedPassages: ['Most teams discover their software was designed for someone else entirely.', 'That gap costs them every single day.'],
  });
  // A rewrite of the note's own text, with nothing pasted, has no supplied source.
  assert.equal(derivedReplacementSourceOf(reworded, [], '[Viewing note: "Prep" (id:n1)]\nRewrite the whole note as a punchy field report.'), undefined);
});

test('the reviewer sees the document in view, the review stage and only the text an addition adds', async t => {
  t.mock.method(getDb(), 'query', async (_sql: string, args: unknown[]) => ({
    rows: args[0] === 'content-quality-reviewer' ? [{ content: 'Reviewer role' }] : args[0] === 'content-quality-review' ? [{ content: 'Criteria' }] : [],
  }));
  let payload: Record<string, unknown> = {};
  t.mock.method(getFoundryClient('discover-editorial'), 'chat', async (_model: unknown, messages: LlmMessage[]) => {
    payload = JSON.parse(String(messages[1]?.content)) as Record<string, unknown>;
    return JSON.stringify({ pass: true, findings: [], requestsMissingInput: false, reportsLimitation: false });
  });
  const added = '## Takeaways\n\n- The pilot result was 75% more errors.';
  const documentInView = { type: 'note', title: 'Pilot', content: 'The pilot recorded 75% more errors.' };
  assert.ok((await reviewContentQuality({ kind: 'note edit', content: `# Pilot\n\nBackground.\n\n${added}`, request: 'Add a takeaway saying the pilot result was 75%.',
    history: [], currentNote: 'Pilot\nBackground.', stage: 'before-save', addedContent: added, documentInView })).pass);
  assert.equal(payload['stage'], 'before-save');
  assert.deepEqual(payload['documentInView'], documentInView);
  assert.equal(payload['addedContent'], added);
  assert.deepEqual(payload['facts'], { additionsOnly: true });
  await reviewContentQuality({ kind: 'note edit', content: `# Pilot\n\n${added}`, request: 'Tidy the note.', history: [] });
  assert.equal(['stage', 'documentInView', 'addedContent', 'facts'].some(key => key in payload), false);
});

test('a rewrite of the note is reviewed without the title the editor keeps, and an unchanged body is still found', async t => {
  t.mock.method(getDb(), 'query', async (_sql: string, args: unknown[]) => ({
    rows: args[0] === 'content-quality-reviewer' ? [{ content: 'Reviewer role' }] : args[0] === 'content-quality-review' ? [{ content: 'Criteria' }] : [],
  }));
  let payload: Record<string, unknown> = {};
  t.mock.method(getFoundryClient('discover-editorial'), 'chat', async (_model: unknown, messages: LlmMessage[]) => {
    payload = JSON.parse(String(messages[1]?.content)) as Record<string, unknown>;
    return JSON.stringify({ pass: true, findings: [], requestsMissingInput: false, reportsLimitation: false });
  });
  const currentNote = '# Pilot\n\n*A field report.*\n\nFor grant submissions, a shared checklist reduced handoffs by 47% in one team.';
  const request = 'Rewrite the whole newsletter using the pilot result first.';
  await reviewContentQuality({ kind: 'note', content: '# Pilot\n\nA shared checklist cut handoffs by 47% in one grant-submissions team.', request, history: [],
    currentNote, retainedTitle: '# Pilot' });
  assert.equal(payload['content'], 'A shared checklist cut handoffs by 47% in one grant-submissions team.');
  assert.deepEqual(payload['facts'], { retainedNoteTitle: 'Pilot' });
  await reviewContentQuality({ kind: 'note', content: currentNote, request, history: [], currentNote, retainedTitle: '# Pilot' });
  assert.deepEqual(payload['facts'], { unchangedFromCurrentNote: true, retainedNoteTitle: 'Pilot' });
});

test('the kept title line is written as projected markdown writes it, for a note and a titled Script', () => {
  const heading = (text: string, props: { level: number; scriptSection?: boolean }) => ({ type: 'heading', props, content: [{ type: 'text', text, styles: {} }] });
  assert.equal(noteTitleLine([heading('Pilot notes', { level: 2 }), heading('Background', { level: 3 })], false), '## Pilot notes');
  const script = [heading('Pilot', { level: 1 }), heading('Hook', { level: 2, scriptSection: true }), heading('Close', { level: 2, scriptSection: true })];
  assert.equal(noteTitleLine(script, true), '# Pilot');
  // A Script that starts with its first section card has no separate title to keep.
  assert.equal(noteTitleLine(script.slice(1), true), undefined);
});

test('a whole-Script review is told the first sentence the audience hears', () => {
  const script = '# Talk\n\n## Hook\n\n[Slide: chart] Ninety-one percent of teams missed the **deadline**. Here is why.\n\n## Close\n\nThank you.';
  assert.deepEqual(scriptReviewFacts(script), { sectionStats: [{ heading: 'Hook', sentences: 2, words: 10 }, { heading: 'Close', sentences: 1, words: 2 }],
    openingSentence: 'Ninety-one percent of teams missed the deadline.' });
});

test('a reply still being corrected at the last round is rewritten, not turned into a wrap-up status note', async t => {
  const db = new Pool();
  t.after(() => db.end());
  const wrapUp = 'WRAP-UP: say what you completed and what is left.';
  mockChatQuery(t.mock, db, async (sql: string, values?: unknown[]) => ({
    rows: [
      ...(chatCoreGuidanceRows(sql, values)?.rows ?? []),
      ...(sql.includes('scope_value = ANY') ? [{ scope_value: 'chat-wrap-up', content: wrapUp }] : []),
    ],
  }));
  mockChatQuery(t.mock, getDb(), async () => ({ rows: [] }));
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

test('a write with an unknown outcome says it may have landed instead of implying it failed', () => {
  const note = new ChatToolFailures();
  note.observe('create_note_draft', { error: 'No complete action receipt was returned.', outcomeUnknown: true }, true);
  assert.match(note.report(), /couldn’t confirm whether the note was saved\. It may have been, so check Think for it before trying again/);
  const script = new ChatToolFailures();
  script.observe('create_note_draft', { error: 'No complete action receipt was returned.', outcomeUnknown: true }, true,
    { title: 'Training opening', contentType: 'script' });
  assert.match(script.report(), /couldn’t confirm whether the Script “Training opening” was saved\./);
  const other = new ChatToolFailures();
  other.observe('create_task', { error: 'No complete action receipt was returned.', outcomeUnknown: true }, true);
  assert.match(other.report(), /couldn’t confirm whether the change went through\. It may have/);
  const rejected = new ChatToolFailures();
  rejected.observe('create_task', { error: 'invalid', code: 'VALIDATION_ERROR' }, true);
  assert.doesNotMatch(rejected.report(), /may have/);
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

test('a partial original, incomplete review or pending confirmation cannot support an action claim', () => {
  const failures = new ChatToolFailures();
  assert.equal(failures.observe('draft_public_content', { draftRef: 'reviewed' }, false), undefined);
  assert.equal(failures.observe('search_knowledge_base', { results: [{ title: 'Pilot' }] }, false), undefined);
  assert.equal(failures.observe('read_skills', { skills: [] }, false), undefined);
  assert.equal(completeToolRead('fetch_web_page', { success: true, content: 'Excerpt' }), false);
  for (const result of [{ record: { content: 'First page', nextCursor: 'next' } },
    { record: { content: 'Last page', nextCursor: null }, coverage: { complete: false } },
    { record: { content: 'abc', startOffset: 0, endOffset: 6, totalChars: 6, version: 'v1', extractionState: 'complete', nextCursor: null }, issues: [] },
    { review: { complete: true, summary: 'All the available text', extractionState: 'partial' } },
    { review: { complete: true, summary: 'All the available text', readChars: 3, totalChars: 6 } },
    { record: { content: ' ' } }, { review: { complete: false, summary: 'Partial' } }]) {
    const row = { status: 'ok', ...result };
    assert.equal(completeToolRead('read_knowledge_record', row), false);
    failures.observe('read_knowledge_record', row, false, { id: 'a' });
    assert.ok(failures.exposesDiagnostic('I read the whole document.'));
  }
  failures.observe('read_knowledge_record', { status: 'ok', review: { complete: true, summary: 'Entire report.' } }, false, { id: 'a' });
  assert.equal(failures.exposesDiagnostic('I read the whole document.'), false);
  failures.observe('create_task', { confirmationRequired: true, success: true, task: { id: 'a' } }, true);
  assert.equal(failures.hasReceipts, false);
  assert.ok(failures.exposesDiagnostic('I created the task.'));
  assert.match(failures.report(), /waiting for your confirmation/);
});

test('a last page only completes a contiguous original of the same version in the same scope', () => {
  for (const change of ['none', 'version', 'scope', 'gap', 'cursor', 'missing', 'kind', 'output-version', 'returned', 'total'] as const) {
    const failures = new ChatToolFailures();
    const args = { kind: 'output', id: 'one', outputVersion: 1 };
    const common = { extractionState: 'complete', totalChars: 6, version: 'v1' };
    if (change !== 'missing') {
      failures.observe('read_knowledge_record', { status: 'partial', issues: [], coverage: { complete: false },
        record: { ...common, content: 'abc', startOffset: 0, endOffset: 3, nextCursor: 'next' } }, false, args);
      assert.ok(failures.exposesDiagnostic('I read the entire note.'));
    }
    if (change === 'scope') failures.resetReadCoverage();
    const read = failures.observe('read_knowledge_record', { status: 'ok', issues: [], coverage: { complete: false,
      totalChars: change === 'total' ? 7 : 6, returnedChars: change === 'returned' ? 2 : change === 'gap' ? 2 : 3 },
      record: { ...common, version: change === 'version' ? 'v2' : 'v1', nextCursor: null, endOffset: 6,
        content: change === 'gap' ? 'ef' : 'def', startOffset: change === 'gap' ? 4 : 3 } },
    false, { ...args, cursor: change === 'cursor' ? 'different' : 'next',
      ...(change === 'kind' && { kind: 'note' }), ...(change === 'output-version' && { outputVersion: 2 }) });
    assert.equal(read, change === 'none' ? 'read' : undefined, change);
    assert.equal(failures.exposesDiagnostic('I read the entire note.'), change !== 'none', change);
  }
});

test('a rewrite is not running just because it was requested or reviewed', () => {
  const failures = new ChatToolFailures();
  const text = 'The rewrite is still running on this note, applying the criticism we agreed.';
  const emitted: string[] = [];
  const send = failures.liveDeltas(chunk => emitted.push(chunk));
  for (const chunk of ['The rewrite is ', 'still run', 'ning on this note.']) send(chunk);
  assert.deepEqual(emitted, []);
  assert.ok(failures.exposesDiagnostic(text));
  assert.ok(!failures.exposesDiagnostic('I cannot confirm whether the rewrite is running.'));
  assert.ok(!new ChatToolFailures(() => true).exposesDiagnostic(text));
  assert.match(draftFailureMessage('propose_note_edit', { code: 'NOTE_REWRITE_SCOPE', error: 'denied' }, true), /before anything was queued/);
  assert.match(draftFailureMessage('propose_note_edit', { error: 'lost', outcomeUnknown: true }, true), /confirm delivery/);
});

test('a refused or rejected save of a reviewed draft says what happened, not that the information could not be verified', () => {
  const refused = new ChatToolFailures();
  refused.observe('create_note_draft', { code: 'DRAFT_REF', error: 'Use the exact draftRef from draft_public_content.' }, true);
  assert.equal(refused.report(), 'I didn’t save it, because the copy wasn’t the exact reviewed draft. Nothing changed.');
  assert.equal(draftFailureMessage('create_note_draft', { error: 'Title is required.' }, true),
    'The draft passed review, but the save was rejected, so nothing changed.');
  assert.match(draftFailureMessage('create_note_draft', { error: 'lost', outcomeUnknown: true }, true), /couldn’t confirm delivery/);
});

test('an edit receipt names the changes plainly, without repeats, counts of duplicates or tool terms', () => {
  const edits = (...summaries: string[]) => summaries.map(summary => ({ summary }));
  assert.equal(noteEditReceiptText(edits('Lead with the pilot result.')), 'Updating the note: Lead with the pilot result.');
  assert.equal(noteEditReceiptText(edits('Tighten the close!', 'Tighten the close')), 'Updating the note: Tighten the close.');
  assert.equal(noteEditReceiptText(edits('A', 'B', 'C', 'D')), 'Updating the note: A; B; C; and 1 more change.');
  assert.equal(noteEditReceiptText(edits('A', 'B', 'C', 'D', 'E')), 'Updating the note: A; B; C; and 2 more changes.');
  assert.equal(noteEditReceiptText([{ summary: 'Shorten it', delivery: 'preview' }]), 'Preview ready: Shorten it. Nothing has been saved.');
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
  mockChatQuery(t.mock, db, async (sql: string) => ({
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

test('an episode turn whose permitted tools exclude the podcast readers still answers', async t => {
  const db = new Pool();
  t.after(() => db.end());
  mockChatQuery(t.mock, db, async () => ({ rows: [] }));
  const answer = 'Start with the pilot results, then the open questions.';
  mockFoundry(t.mock, 'chatWithTools', async (_model, _messages, tools) => {
    assert.doesNotMatch(JSON.stringify(tools), /read_podcast_script|read_podcast_campaign|update_podcast_script/);
    return { content: answer, finishReason: 'stop', toolCalls: [] };
  });
  const reply = await handleConversationTurn(db, [], 'What should the prep cover first?', 'standard', 'general', sessionId,
    undefined, undefined, { podcastOwner: outputId }, { routing: chatRouting, allowedTools: ['search_library'], onAudit() {} });
  assert.equal(reply, answer);
});

test('small talk cannot announce an unsupported action through speech or the saved answer', async t => {
  const db = new Pool();
  t.after(() => db.end());
  mockChatQuery(t.mock, db, async () => ({ rows: [] }));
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
  mockChatQuery(t.mock, db, async () => ({ rows: [] }));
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
      routing: { topicShift: '', confidentTopicShift: false, confidentTopicContinuity: false, pageUnrelated: false, workstreamUnrelated: false,
        decided: false, authorisesEdit: false, noteEdit: false, replacesWholeNote: false },
      onDelta() {}, onAudit() {} });
  assert.equal(reply, 'The reviewed draft is saved in Outputs as version 1.');
  assert.equal(rounds, 2, 'the turn ends on the receipt instead of asking the model to deliver again');
});

for (const access of ['available', 'missing', 'excluded'] as const) test(`a named earlier chat is recovered once, never invented: ${access}`, async t => {
  const available = access === 'available';
  const db = new Pool();
  t.after(() => db.end());
  const original = 'In the pilot we measured waiting time, not cost savings.';
  const copy = 'Our pilot measured waiting time. It tells us nothing about cost savings.';
  let lookups = 0;
  mockChatQuery(t.mock, db, async (sql: string, values: unknown[] = []) => {
    if (access === 'excluded' && sql.includes('SELECT excluded_sources')) {
      return { rows: [{ excluded_sources: [{ id: `chat-scope:${otherSession}`, kind: 'chat', title: 'Pilot' }] }] };
    }
    if (sql.includes('SELECT title, from_think') && values[0] === otherSession) {
      lookups++;
      return { rows: available ? [{ title: 'Pilot', from_think: false }] : [] };
    }
    if (available && sql.includes('FROM ai_chat_messages') && values[0] === otherSession) {
      return { rows: [{ role: 'user', content: original, created_at: new Date() }] };
    }
    if (sql.includes("kind = 'profile'")) return { rows: [{ content: 'Pilot', status: 'active' }] };
    return chatCoreGuidanceRows(sql, values) ?? { rows: [] };
  });
  mockChatQuery(t.mock, getDb(), async () => ({ rows: [] }));
  const writer = mockFoundry(t.mock, 'chatBulk', async messages => {
    assert.ok(messages.at(-1)?.content.includes(original));
    return copy;
  }, getFoundryClient('content-draft-author'));
  mockFoundry(t.mock, 'chat', async () => JSON.stringify({ pass: true, reason: 'Supported.' }), getFoundryClient('discover-editorial'));
  let rounds = 0;
  mockFoundry(t.mock, 'chatWithTools', async (_model, messages) => {
    if (++rounds === 1) return { content: null, finishReason: 'tool_calls', toolCalls: [{ id: 'draft', type: 'function', function: {
      name: 'draft_public_content', arguments: JSON.stringify({ format: 'linkedin', instruction: 'Use my result.', sources: [] }),
    } }] };
    return { content: JSON.parse(String(messages.at(-1)?.content)).draftRef, finishReason: 'stop', toolCalls: [] };
  });
  const used = emptyContextUsed();
  const reply = await handleConversationTurn(db, [], `Write a LinkedIn post in chat from the earlier chat (session ${otherSession}).`,
    'standard', 'general', sessionId, undefined, undefined, {}, { contextUsed: used, routing: chatRouting,
      externalTools: false, allowedTools: ['draft_public_content', 'read_past_chat'], onAudit() {} });
  assert.equal(lookups, access === 'excluded' ? 0 : 1);
  assert.equal(rounds, available ? 2 : 1);
  assert.equal(writer.mock.callCount(), available ? 1 : 0);
  assert.equal(!!used.turnIncomplete, !available);
  if (available) assert.equal(reply, copy);
  else assert.match(reply, /couldn’t verify a required earlier conversation/);
});

for (const next of ['social', 'duplicate', 'identical', 'lost', 'research', 'ambiguous'] as const) {
  test(`a first Think receipt does not finish a combined request or authorise replay: ${next}`, async t => {
    const db = new Pool();
    t.after(() => db.end());
    const notes: { contentType: string; contentJson: string }[] = [];
    const jobs: string[] = [];
    const query = async (sql: string, args: unknown[] = []) => {
      if (sql.includes("kind = 'profile'")) return { rows: [{ content: 'Pilot', status: 'active' }] };
      if (sql.includes('SELECT id FROM projects WHERE id')) return { rows: [{ id: 'personal' }] };
      if (sql.includes('INSERT INTO notes')) {
        notes.push(JSON.parse(String(args[0])));
        if (next === 'lost' && notes.length === 2) throw new Error('Connection lost after second insert');
        return { rows: [{ id: notes.length === 1 ? outputId : otherSession, content: args[0], status: 'active',
          linked_items: [], project_id: 'personal', created_at: new Date(), updated_at: new Date() }] };
      }
      if (sql.includes('SELECT content FROM notes WHERE id=$1') && args[0] === outputId && notes[0]) {
        return { rows: [{ content: JSON.stringify(notes[0]) }] };
      }
      if (sql.includes('SELECT title FROM ai_chat_sessions WHERE id=$1')) return { rows: [{ title: 'Pilot' }] };
      if (sql.includes('INSERT INTO agent_jobs')) {
        const input = JSON.parse(String(args[6]));
        jobs.push(input.draft.noteId);
        return { rows: [{ id: args[0], specialist: args[1], subject_type: args[2], subject_id: args[3], input,
          progress: [], status: 'queued', created_at: new Date(), updated_at: new Date() }] };
      }
      return chatCoreGuidanceRows(sql, args) ?? { rows: [], rowCount: 0 };
    };
    mockChatQuery(t.mock, db, query);
    t.mock.method(db, 'connect', async () => ({ query, release() {} }));
    mockChatQuery(t.mock, getDb(), async () => ({ rows: [] }));
    const fact = 'The pilot reduced waiting time by 15 percent over two weeks.';
    let writes = 0;
    mockFoundry(t.mock, 'chatBulk', async () => ++writes === 1 || next === 'identical' ? 'Our two-week pilot cut waiting by 15 percent.' : 'Waiting fell by 15 percent.',
      getFoundryClient('content-draft-author'));
    mockFoundry(t.mock, 'chat', async () => JSON.stringify({ pass: true, reason: 'Supported.' }), getFoundryClient('discover-editorial'));
    let round = 0;
    mockFoundry(t.mock, 'chatWithTools', async (_model, messages) => {
      round++;
      const call = (name: string, args: object) => ({ content: null, finishReason: 'tool_calls' as const, toolCalls: [
        { id: String(round), type: 'function' as const, function: { name, arguments: JSON.stringify(args) } },
      ] });
      if (round === 3 || round > 5) return { content: 'Done.', finishReason: 'stop', toolCalls: [] };
      if (round === 4 && next === 'research') return call('hand_off_to_specialist', {
        specialist: 'chat-researcher', updateDraftAfterResearch: true, researchBrief: {
          title: 'Waiting time', objective: 'Check the figures.', compareInternally: false,
          topics: [{ title: 'Queues', query: 'Published waiting time studies' }],
        },
      });
      if (round === 1 || round === 4) return call('draft_public_content', {
        format: round === 1 || next === 'duplicate' ? 'newsletter' : 'linkedin', sources: [], userMaterial: fact, instruction: 'Use the pilot result.',
      });
      const { draftRef } = JSON.parse(String(messages.filter(message => message.role === 'tool').at(-1)?.content));
      return call('create_note_draft', { content: draftRef, title: 'Pilot', projectId: 'personal', contentType: 'newsletter' });
    });
    const used = emptyContextUsed();
    const reply = await handleConversationTurn(db, [{ role: 'user', content: fact }], next === 'research'
      ? 'Draft a newsletter from our discussion in Think and ask Iris to research the figures.'
      : `Draft a newsletter and a separate LinkedIn post from our discussion. Save both in Think.${next === 'ambiguous' ? ' Ask Iris to research the figures.' : ''}`,
    'standard', 'general', sessionId, undefined, undefined, { userId: 'owner' }, {
      allowedTools: ['draft_public_content', 'create_note_draft', 'hand_off_to_specialist'],
      externalTools: false, routing: chatRouting, contextUsed: used, maxToolRounds: 8, onAudit() {},
    });
    assert.ok(reply.includes(outputId), reply);
    assert.deepEqual(notes.map(note => note.contentType), ['social', 'lost', 'ambiguous'].includes(next) ? ['newsletter', 'note'] : ['newsletter']);
    assert.equal(reply.includes(otherSession), next === 'social' || next === 'ambiguous');
    assert.equal(!!used.turnIncomplete, next !== 'social' && next !== 'research');
    assert.deepEqual(jobs, next === 'research' ? [outputId] : []);
    if (next === 'research') assert.match(reply, /research isn’t finished yet/);
    if (next === 'ambiguous') assert.match(reply, /Which saved draft/);
    if (next === 'lost') assert.equal(round, 5);
  });
}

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
    const query = mockChatQuery(mock, db, async (sql: string) => { reads.push(sql); return { rows: [] }; });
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
    const query = mockChatQuery(mock, db, async () => ({ rows: [] }));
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
    const query = mockChatQuery(mock, db, async () => ({ rows: [] }));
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
    const query = mockChatQuery(mock, db, async () => ({ rows: [] }));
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
  const query = mockChatQuery(mock, db, async (sql: string, values: unknown[] = []) => {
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
  const query = mockChatQuery(mock, db, async (sql: string, values: unknown[] = []) => {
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
  const query = mockChatQuery(mock, db, async (sql: string, values: unknown[] = []) => {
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
  const query = mockChatQuery(mock, db, async (sql: string, values: unknown[] = []) => {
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
  const query = mockChatQuery(mock, db, async (sql: string) => {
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

test('Script edits offer only supported operations without removing ordinary note layout controls', async () => {
  for (const script of [true, false]) {
    const tools = await getToolDefinitions({ script, external: false, guidance: chatCoreGuidance() });
    const schema = JSON.stringify(tools.find(t => t.function.name === 'propose_note_edit')?.function.parameters);
    assert.match(schema, /replace_text/);
    for (const action of ['format_blocks', 'move_section']) assert.equal(schema.includes(action), !script);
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
  const query = mockChatQuery(mock, db, async (sql: string, values?: unknown[]) => chatCoreGuidanceRows(sql, values) ?? { rows: [] });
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
    assert.ok(text.includes('{"noteEditing":"unavailable"}'));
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
    const query = mockChatQuery(mock, db, async (sql: string) => { reads.push(sql); return { rows: [] }; });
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
  const query = mockChatQuery(mock, db, async () => ({ rows: [{ revision: 0, content: { contentJson: JSON.stringify([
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
  mockChatQuery(t.mock, getDb(), async (_sql: string, args: unknown[] = []) => ({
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

for (const outcome of ['corrected', 'uncertain'] as const) {
  test(`a direct Script save requires a corrected, reviewed, confirmed result: ${outcome}`, async t => {
    const db = new Pool();
    t.after(() => db.end());
    const writes: string[] = [];
    const query = async (sql: string, args: unknown[] = []) => {
      if (sql.includes('INSERT INTO notes')) {
        writes.push(String(args[0]));
        if (outcome === 'uncertain') throw new Error('Connection lost after insert');
        return { rows: [{ id: outputId, content: args[0], status: 'active', linked_items: [], project_id: 'personal',
          created_at: new Date(), updated_at: new Date() }] };
      }
      if (sql.includes('SELECT id FROM projects WHERE id')) return { rows: [{ id: 'personal' }] };
      return chatCoreGuidanceRows(sql, args) ?? { rows: [] };
    };
    mockChatQuery(t.mock, db, query);
    t.mock.method(db, 'connect', async () => ({ query, release() {} }));
    mockChatQuery(t.mock, getDb(), async () => ({ rows: [] }));
    let reviews = 0;
    mockFoundry(t.mock, 'chat', async () => {
      reviews++;
      const pass = outcome === 'uncertain' || outcome === 'corrected' && reviews === 2;
      return JSON.stringify({ pass, findings: pass ? [] : ['Missing example.'], requestsMissingInput: false });
    }, getFoundryClient('discover-editorial'));
    let rounds = 0;
    mockFoundry(t.mock, 'chatWithTools', async () => {
      rounds++;
      const args = { title: 'Pilot', contentType: 'script', projectId: 'personal',
        content: `# Pilot\n\n### Opening\n\nPrivate candidate ${rounds}.\n\n### Close\n\nThank you.` };
      const save = { id: `save-${rounds}`, type: 'function' as const, function: { name: 'create_note_draft', arguments: JSON.stringify(args) } };
      return { content: null, finishReason: 'tool_calls', toolCalls: outcome === 'uncertain'
        ? [save, { ...save, id: 'duplicate' }] : [save] };
    });
    const used = emptyContextUsed();
    const reply = await handleConversationTurn(db, [], 'Write a script for a training session about pilots. Save as a new Script in Think.',
      'standard', 'general', sessionId, undefined, undefined, {}, {
        allowedTools: ['create_note_draft'], externalTools: false, routing: chatRouting, contextUsed: used, budgetMs: 120_000, onAudit() {},
      });
    assert.equal(writes.length, outcome === 'corrected' || outcome === 'uncertain' ? 1 : 0);
    assert.doesNotMatch(reply, /Private candidate/);
    assert.equal(reviews, { corrected: 2, unchanged: 1, retargeted: 1, rejected: 3, unavailable: 2, uncertain: 1 }[outcome]);
    if (outcome === 'corrected') {
      assert.match(writes[0]!, /Private candidate 2/);
      assert.ok(reply.includes(outputId));
      assert.equal(used.turnIncomplete, undefined);
    } else {
      assert.ok(used.turnIncomplete);
      assert.equal(reply.includes(outputId), false);
      if (outcome === 'uncertain') assert.match(reply, /couldn’t confirm/);
    }
  });
}

test('a briefing summary gets one follow-through opportunity only when the user actually asked to create tasks', async t => {
  const db = new Pool();
  t.after(() => db.end());
  mockChatQuery(t.mock, db, async (sql: string, values?: unknown[]) => chatCoreGuidanceRows(sql, values) ?? { rows: [] });
  mockChatQuery(t.mock, getDb(), async () => ({ rows: [] }));
  let rounds = 0;
  mockFoundry(t.mock, 'chatWithTools', async () => {
    rounds++;
    return { content: 'The action is to review the figures.', finishReason: 'stop', toolCalls: [] };
  });
  for (const command of ['Just summarise it. Do not create any tasks.', 'Create this task in my Inbox.']) {
    const used = emptyContextUsed();
    rounds = 0;
    const reply = await handleConversationTurn(db, [{ role: 'user', content: 'My action is to review the figures.' }],
      command, 'standard', 'general', sessionId, undefined, undefined, {}, {
        allowedTools: ['create_task'], externalTools: false, routing: chatRouting, contextUsed: used, onAudit() {},
      });
    assert.equal(rounds, command.startsWith('Create') ? 2 : 1);
    if (command.startsWith('Create')) {
      assert.equal(used.turnIncomplete, true);
      assert.match(reply, /didn’t create/);
    } else assert.match(reply, /review the figures/);
  }
});

for (const repeat of [false, true]) test(`a Script replacement still failing review is delivered with the objections after ${repeat ? 'an unchanged repair' : 'three verdicts'}`, async t => {
  const db = new Pool();
  t.after(() => db.end());
  const note = { contentType: 'script', contentJson: JSON.stringify([
    { id: 'opening', type: 'heading', props: { level: 2, scriptSection: true }, content: [{ type: 'text', text: 'Opening' }],
      children: [{ id: 'body', type: 'paragraph', content: [{ type: 'text', text: 'Original example.' }] }] },
  ]) };
  mockChatQuery(t.mock, db, async (sql: string, args?: unknown[]) => {
    if (sql.includes('SELECT content, revision FROM notes')) return { rows: [{ revision: 7, content: note }] };
    if (args?.[0] === 'note-edit-consistency') return { rows: [{ content: 'Fixture consistency' }] };
    if (args?.[0] === 'content-quality-review-repair') return { rows: [{ content: 'Fixture repair {{findings}}' }] };
    return { rows: [] };
  });
  mockChatQuery(t.mock, getDb(), async (_sql: string, args?: unknown[]) => ({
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
  assert.notEqual(contextUsed.turnIncomplete, true);
  assert.equal(noteEdits.length, 1);
  assert.match(noteEdits[0]?.markdown ?? '', repeat ? /Revision 1\./ : /Revision 3\./);
});

test('Script calls share the measured length and stop retrying rejected rewrites across fresh invocation contexts', async t => {
  const db = new Pool();
  t.after(() => db.end());
  const content = { contentType: 'script', contentJson: JSON.stringify([
    { id: 'card', type: 'heading', props: { level: 2, scriptSection: true }, content: [{ type: 'text', text: 'Opening' }],
      children: [{ id: 'words', type: 'paragraph', content: [{ type: 'text', text: 'Original words.' }] }] },
  ]) };
  mockChatQuery(t.mock, db, async (_sql: string, args?: unknown[]) => ({ rows: args?.[0] === 'note-edit-consistency'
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

test('an explicit editorial rewrite stays on its original note and never outranks a targeted edit or changed revision', async t => {
  const request = 'I did the rewrite fail. Just rewrite the post based on your information.';
  for (const text of [request, "No, it didn't work. Goodness sake, can you please just rewrite this with your recommendations from before?"]) {
    assert.ok(allowsFullNoteRewrite(text, 'newsletter'));
    assert.ok(allowsFullNoteRewrite(text, 'blog'));
    assert.ok(!allowsFullNoteRewrite(text, 'script'));
    assert.ok(!allowsFullNoteRewrite(text));
  }
  for (const text of ['Just update the note.', 'That needs to be really right.', 'Rewrite this paragraph.', 'Rewrite the post title.',
    'Rewrite the post in chat.', 'Do not rewrite this.', 'If I ask, rewrite this.', 'Can you explain “rewrite this”?',
    'Rewrite this but preserve the layout.', 'I told him to rewrite the post.', 'Rewrite the blog post.']) {
    assert.equal(allowsFullNoteRewrite(text, 'newsletter'), false, text);
  }
  const marker = `[Viewing note: "Article" (id:${outputId})]\n`;
  const original = { role: 'user', content: marker + request } as const;
  const failed = { role: 'assistant', content: 'Rejected.', incompleteDraft: 'not-queued' } as const;
  assert.equal(retryNoteRequest([original, failed], 'Just update the note.', outputId), request);
  assert.equal(retryNoteRequest([original, failed, { role: 'user', content: marker + 'What?' },
    { role: 'assistant', content: 'It was not queued.' }], 'Then get on with it.', outputId), request);
  assert.equal(retryNoteRequest([original, failed], 'Try again.', 'different'), undefined);
  assert.equal(retryNoteRequest([original, { ...failed, incompleteDraft: 'other' }], 'Try again.', outputId), undefined);
  const db = new Pool();
  t.after(() => db.end());
  mockChatQuery(t.mock, db, async () => ({ rows: [{ content: { contentType: 'newsletter', contentJson: [] }, revision: 3 }] }));
  const edits: NoteEditProposal[] = [];
  const result = await executeToolCall(db, 'propose_note_edit', JSON.stringify({
    edits: [{ action: 'replace_all', markdown: 'Revised text.', summary: 'Rewrite' }],
  }), undefined, { noteId: outputId, noteEdits: edits, allowFullNoteRewrite: true, allowStructuralNoteEdits: true, editorialRevision: 2 });
  assert.match(JSON.stringify(result), /NOTE_REVISION_CHANGED/);
  assert.deepEqual(edits, []);
});

test('a complaint or accepted offer stands on the earlier whole-note request, and supplied text is identified', () => {
  // The 19 December production session where the user's pasted article was never written to the note.
  const noteId = '83c09423-7ad7-4872-9be5-04cd2f4586a9';
  const marker = `[Viewing note: "Software that fits the way I work" (id:${noteId})]\n`;
  const article = Array.from({ length: 6 }, (_, i) => `Paragraph ${i + 1} explains how software can be shaped around the way one person works, not the other way round.`).join('\n\n');
  const pasted = { role: 'user', content: `${marker}This is what Claude came up with.\n\n${article}` } as const;
  const wholeOffer = { role: 'assistant', content: 'Would you like me to replace the entire article with Claude’s version exactly as you pasted it?' } as const;
  const request = { role: 'user', content: `${marker}Update the article with the updates from Claude make your own.\nthoughts on whether it's right or not.` } as const;
  const missed = { role: 'assistant', content: 'Claude’s version is stronger in places.' } as const;
  const history = [pasted, wholeOffer, request, missed];
  assert.equal(allowsFullNoteRewrite(pasted.content, 'newsletter'), false);
  assert.equal(allowsFullNoteRewrite(request.content, 'newsletter'), true);
  assert.equal(allowsFullNoteRewrite(`${marker}why not, just delete the content of this note and update it with the new draft!!!`, 'newsletter'), true);
  assert.equal(allowsFullNoteRewrite(`${marker}now replace the note text with the draft you showed in this chat window`, 'newsletter'), true);
  assert.equal(allowsFullNoteRewrite(`${marker}Update the article with the updates from Claude. Tell me afterwards whether you think it is right.`, 'newsletter'), true);
  assert.deepEqual(requestedOpinion(`${marker}Update the article with the updates from Claude. Tell me afterwards whether you think it is right.`), ['Tell me afterwards whether you think it is right.']);
  assert.deepEqual(requestedOpinion(request.content), ['thoughts on whether it\'s right or not.']);
  for (const edit of [`${marker}now repalce the note text with the above!!`, `${marker}Add a view of the dashboard after the intro.`, `${marker}Replace the note whether or not the title changes.`]) {
    assert.deepEqual(requestedOpinion(edit), [], edit);
  }
  for (const question of [`Tell me whether you think I should replace the note with Claude's version.`, `Should I replace the note with Claude's version?`,
    `Do you think I should replace the note with Claude's version?`]) assert.equal(allowsFullNoteRewrite(`${marker}${question}`, 'newsletter'), false, question);
  assert.match(fullRewriteAuthority(history, `${marker}YOU DID NOT REPLACE THE TEXT!!!!`, noteId, 'newsletter') ?? '', /updates from Claude/);
  assert.equal(fullRewriteAuthority(history, `${marker}YOU DID NOT FIX THE TITLE!!`, noteId, 'newsletter'), undefined);
  assert.equal(fullRewriteAuthority(history, '[Viewing note: "Other" (id:other)]\nYOU DID NOT REPLACE THE TEXT!!!!', noteId, 'newsletter'), undefined);
  assert.match(fullRewriteAuthority([pasted, wholeOffer], `${marker}ok, do it`, noteId, 'newsletter') ?? '', /entire article/);
  const chatOffer = { role: 'assistant', content: 'I can write the full revised newsletter here in chat for you to review.' } as const;
  assert.equal(fullRewriteAuthority([pasted, chatOffer], `${marker}ok, do it`, noteId, 'newsletter'), undefined);
  assert.equal(replacementSourceOf(`# Software that fits the way I work\n\n${article}`, [pasted, wholeOffer], request.content)?.source, 'user-supplied');
  const draft = { role: 'assistant', content: `Here is the full draft.\n\n${article}` } as const;
  assert.equal(replacementSourceOf(article, [request, draft], `${marker}now repalce the note text with the above!!`)?.source, 'approved-chat-draft');
  assert.equal(replacementSourceOf('A different article, written fresh without reference to anything shown earlier in this conversation.', [pasted, draft], request.content), undefined);
});

test('ordinary review and repair requests cannot be widened into whole-note rewrites', async t => {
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
  t.after(() => db.end());
  assert.ok(checkEditsAgainstNote([{ action: 'replace_text', find: 'same', markdown: 'new', summary: 'Ambiguous' }],
    [{ type: 'paragraph', content: [{ text: 'same same' }] }]).length > 0);
});

test('an authorized whole-note proposal is validated without stale section constraints', async t => {
  const db = new Pool();
  t.after(() => db.end());
  mockChatQuery(t.mock, db, async (_sql: string, args?: unknown[]) => ({ rows: args?.[0] === 'note-edit-consistency'
    ? [{ content: 'Owner consistency setting' }]
    : [{ revision: 1, content: { contentJson: JSON.stringify([{ type: 'paragraph', content: [{ text: 'Original text.' }] }]) } }] }));
  t.mock.method(getFoundryClient('note-edit-consistency'), 'chat', async () => JSON.stringify({ ready: true, reason: '' }));
  const edits: NoteEditProposal[] = [];
  const result = await executeToolCall(db, 'propose_note_edit', JSON.stringify({ edits: [
    { action: 'replace_all', markdown: '# Wi-Fi\nA whole new body', summary: 'Clean up' },
  ] }), undefined, { noteId: outputId, noteEdits: edits, allowStructuralNoteEdits: true, allowFullNoteRewrite: true });
  assert.equal((result as { proposed?: number }).proposed, 1);
  assert.equal(edits[0]?.expectedRevision, 1);
});

test('the open-note edit tool remains available when the router misses an approved rewrite', async t => {
  const db = new Pool();
  t.after(() => db.end());
  mockChatQuery(t.mock, db, async (sql: string, args?: unknown[]) => {
    if (args?.[0] === 'note-edit-consistency') return { rows: [{ content: 'Owner consistency setting' }] };
    if (sql.includes('SELECT content, revision FROM notes')) return { rows: [{ revision: 12, content: {
      contentJson: JSON.stringify([{ type: 'paragraph', content: [{ text: 'Original text.' }] }]),
    } }] };
    return chatCoreGuidanceRows(sql, args) ?? { rows: [] };
  });
  t.mock.method(getFoundryClient('note-edit-consistency'), 'chat', async () => JSON.stringify({ ready: true, reason: '' }));
  t.mock.method(getFoundryClient('discover-editorial'), 'chat', async () => JSON.stringify({ pass: true, findings: [] }));
  mockFoundry(t.mock, 'chatWithToolsStream', async (_model, _messages, tools) => {
    assert.ok(tools.some(tool => tool.function.name === 'propose_note_edit'));
    return { content: null, finishReason: 'tool_calls', toolCalls: [{ id: 'edit', type: 'function' as const,
      function: { name: 'propose_note_edit', arguments: JSON.stringify({ edits: [
        { action: 'replace_all', markdown: 'Revised draft.', summary: 'Replace the note' },
      ] }) } }] };
  });
  const noteEdits: NoteEditProposal[] = [];
  await handleConversationTurn(db, [{ role: 'assistant', content: 'Here is the revised draft.' }],
    'could you repalce my note with the above?', 'standard', 'general', sessionId,
    { type: 'note', title: 'Draft', detail: 'Original text.' }, undefined, { noteId: outputId, noteEdits },
    { routing: { ...chatRouting, decided: true }, allowedTools: ['propose_note_edit', 'read_note_layout'], onDelta() {}, onAudit() {} });
  assert.equal(noteEdits[0]?.action, 'replace_all');
  assert.equal(noteEdits[0]?.expectedRevision, 12);
});

test('discussion of an open note does not force an edit', async t => {
  const db = new Pool();
  t.after(() => db.end());
  mockChatQuery(t.mock, db, async (sql: string, args?: unknown[]) => {
    if (sql.includes('SELECT content, revision FROM notes')) return { rows: [{ revision: 12, content: {
      contentJson: JSON.stringify([{ type: 'paragraph', content: [{ text: 'Original text.' }] }]),
    } }] };
    return chatCoreGuidanceRows(sql, args) ?? { rows: [] };
  });
  mockFoundry(t.mock, 'chatWithToolsStream', async (_model, _messages, tools, _tokens, choice) => {
    assert.ok(tools.some(tool => tool.function.name === 'propose_note_edit'));
    assert.notDeepEqual(choice, { type: 'function', function: { name: 'propose_note_edit' } });
    return { content: 'The opening is clear.', finishReason: 'stop', toolCalls: [] };
  });
  const noteEdits: NoteEditProposal[] = [];
  await handleConversationTurn(db, [], 'The opening reads clearly to me.', 'standard', 'general', sessionId,
    { type: 'note', title: 'Draft', detail: 'Original text.' }, undefined, { noteId: outputId, noteEdits },
    { routing: { ...chatRouting, decided: true }, allowedTools: ['propose_note_edit', 'read_note_layout'], onDelta() {}, onAudit() {} });
  assert.deepEqual(noteEdits, []);
});

test('asking for her view never changes the note, even when routing reads it as a correction', async t => {
  assert.ok(isViewOnlyTurn('your view now?'));
  assert.equal(isViewOnlyTurn('Cut the opening down. What do you think?'), false, 'an instruction with a question is still an instruction');
  const db = new Pool();
  t.after(() => db.end());
  mockChatQuery(t.mock, db, async (sql: string, args?: unknown[]) => {
    if (sql.includes('SELECT content, revision FROM notes')) return { rows: [typoNote(12)] };
    return chatCoreGuidanceRows(sql, args) ?? { rows: [] };
  });
  const model = mockFoundry(t.mock, 'chatWithToolsStream', async (_model, _messages, tools, _tokens, choice) => {
    assert.ok(!tools.some(tool => tool.function.name === 'propose_note_edit'));
    assert.notDeepEqual(choice, { type: 'function', function: { name: 'propose_note_edit' } });
    return { content: 'The opening is still too long.', finishReason: 'stop', toolCalls: [] };
  });
  const noteEdits: NoteEditProposal[] = [];
  const reply = await handleConversationTurn(db, [
    { role: 'user', content: 'Cut it and streamline.' }, { role: 'assistant', content: 'Updating the note: Shorten the opening.' },
  ], 'your view now?', 'standard', 'general', sessionId, { type: 'note', title: 'Guest guide', detail: 'Tunr the lights on.' }, undefined,
  { noteId: outputId, noteEdits }, { routing: { ...chatRouting, decided: true, authorisesEdit: true, noteEdit: true, replacesWholeNote: true }, onDelta() {}, onAudit() {} });
  assert.equal(reply, 'The opening is still too long.');
  assert.equal(model.mock.callCount(), 1);
  assert.deepEqual(noteEdits, []);
});

test('an edit that changes nothing is sent back, and a complete rewrite replaces what was queued before it', async t => {
  const db = new Pool();
  t.after(() => db.end());
  mockChatQuery(t.mock, db, async (sql: string, args?: unknown[]) => ({ rows: args?.[0] === 'note-edit-consistency'
    ? [{ content: 'Fixture consistency' }] : sql.includes('SELECT content, revision FROM notes') ? [typoNote(12)] : [] }));
  t.mock.method(getFoundryClient('note-edit-consistency'), 'chat', async () => JSON.stringify({ ready: true, reason: '' }));
  const noteEdits: NoteEditProposal[] = [];
  const turn = { noteId: outputId, noteEdits, allowFullNoteRewrite: true, allowStructuralNoteEdits: true };
  const propose = async (edit: Record<string, unknown>, extra = {}): Promise<string> =>
    JSON.stringify(await executeToolCall(db, 'propose_note_edit', JSON.stringify({ ...extra, edits: [edit] }), undefined, turn));
  assert.match(await propose({ action: 'replace_text', find: 'Lock teh door.', markdown: 'Lock teh door.', summary: 'Polish' }), /same text.*"retry":true/);
  assert.equal(noteEdits.length, 0);
  assert.match(await propose({ action: 'replace_text', find: 'Tunr', markdown: 'Turn', summary: 'Correct Tunr' }), /"proposed":1/);
  const rewrite = { action: 'replace_all', markdown: '# Guest guide\n\nTurn the lights on, then lock the door.', summary: 'Rewrite the guide' };
  assert.match(await propose(rewrite, { editMode: 'structural' }), /"proposed":1/);
  assert.deepEqual(noteEdits.map(edit => edit.summary), ['Rewrite the guide']);
});

for (const ending of ['reads before correcting', 'out of time', 'note changed'] as const) test(`a note draft failing review: ${ending}`, async t => {
  const db = new Pool();
  t.after(() => db.end());
  let revision = 12;
  mockChatQuery(t.mock, db, async (sql: string, args?: unknown[]) => {
    if (args?.[0] === 'note-edit-consistency') return { rows: [{ content: 'Fixture consistency' }] };
    if (args?.[0] === 'content-quality-review-repair') return { rows: [{ content: 'Fixture repair {{findings}}' }] };
    return { rows: sql.includes('SELECT content, revision FROM notes') ? [typoNote(revision)] : [] };
  });
  t.mock.method(getFoundryClient('note-edit-consistency'), 'chat', async () => JSON.stringify({ ready: true, reason: '' }));
  let reviews = 0;
  t.mock.method(getFoundryClient('discover-editorial'), 'chat', async () => {
    reviews++;
    return JSON.stringify({ pass: ending === 'reads before correcting' && reviews === 2, findings: reviews === 1 ? ['The lock step is missing.'] : [], requestsMissingInput: false });
  });
  let now = 1_000;
  t.mock.method(Date, 'now', () => now);
  const rewrite = (id: string, text: string) => ({ content: null, finishReason: 'tool_calls', toolCalls: [{ id, type: 'function' as const,
    function: { name: 'propose_note_edit', arguments: JSON.stringify({ editMode: 'structural',
      edits: [{ action: 'replace_all', markdown: `# Guest guide\n\n${text}`, summary: 'Rewrite the guide' }] }) } }] });
  let calls = 0;
  t.mock.method(FoundryClient.prototype, 'chatWithTools', async () => {
    calls++;
    if (calls === 1) return { content: null, finishReason: 'tool_calls', toolCalls: [{ id: 'load', type: 'function' as const,
      function: { name: 'load_tools', arguments: '{"names":["propose_note_edit"]}' } }] };
    if (calls === 2) {
      if (ending === 'out of time') now += 60_000;
      return rewrite('first', 'Turn the lights on.');
    }
    if (ending === 'out of time') now += 55_000;
    if (ending === 'note changed') revision = 13;
    if (calls === 3 && ending !== 'note changed') return { content: null, finishReason: 'tool_calls', toolCalls: [{ id: 'read', type: 'function' as const,
      function: { name: 'read_note_layout', arguments: '{}' } }] };
    return rewrite('second', 'Turn the lights on, then lock the door.');
  });
  const noteEdits: NoteEditProposal[] = [];
  const contextUsed = emptyContextUsed();
  const reply = await handleConversationTurn(db, [], 'Rewrite this whole note so it is clearer.', 'standard', 'general', sessionId,
    { type: 'note', title: 'Guest guide', detail: 'Tunr the lights on.' }, undefined, { noteId: outputId, noteEdits }, { budgetMs: 120_000, contextUsed });
  if (ending === 'note changed') {
    assert.match(reply, /The note changed while I was working on it/);
    assert.deepEqual(noteEdits, []);
    return;
  }
  assert.match(reply, /Updating the note: Rewrite the guide\./);
  assert.notEqual(contextUsed.turnIncomplete, true);
  assert.equal(noteEdits.length, 1);
  assert.equal(noteEdits[0]?.delivery, 'apply');
  if (ending === 'reads before correcting') {
    assert.equal(calls, 4, 'reading for the correction does not deliver the failed draft');
    assert.match(noteEdits[0]?.markdown ?? '', /lock the door/);
    assert.doesNotMatch(reply, /objections/);
  } else {
    assert.match(noteEdits[0]?.markdown ?? '', /Turn the lights on\.$/);
    assert.match(reply, /The lock step is missing\./);
  }
});

test('web tools are ready from the first round when the question needs the web', async t => {
  const searchKey = process.env.BRAVE_SEARCH_API_KEY;
  process.env.BRAVE_SEARCH_API_KEY = 'fixture';
  t.after(() => { if (searchKey === undefined) delete process.env.BRAVE_SEARCH_API_KEY; else process.env.BRAVE_SEARCH_API_KEY = searchKey; });
  const db = new Pool();
  t.after(() => db.end());
  mockChatQuery(t.mock, db, async (sql: string, args?: unknown[]) => chatCoreGuidanceRows(sql, args) ?? { rows: [] });
  mockFoundry(t.mock, 'chatWithToolsStream', async (_model, _messages, tools) => {
    assert.ok(['tavily_search', 'fetch_web_page'].every(name => tools.some(tool => tool.function.name === name)));
    return { content: 'I checked.', finishReason: 'stop', toolCalls: [] };
  });
  assert.equal(await handleConversationTurn(db, [], 'What changed in the EU AI Act this week?', 'standard', 'general', sessionId, undefined, undefined, {},
    { routing: { ...chatRouting, decided: true, families: ['web'] }, onDelta() {}, onAudit() {} }), 'I checked.');
});

test('a repair after a formatting complaint uses exact edits instead of conversational mode or another rewrite', async () => {
  const db = new Pool();
  const query = mockChatQuery(mock, db, async (sql: string) => ({ rows: sql.includes('SELECT content, revision FROM notes')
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
    assert.match(reply, /Updating the note: Correct typo without changing formatting\./);
    assert.doesNotMatch(reply, /saved|applied/i);
  } finally { review.mock.restore(); completion.mock.restore(); query.mock.restore(); await db.end(); }
});

const typoNote = (revision: number) => ({ revision, content: { contentJson: JSON.stringify([
  { type: 'heading', content: [{ text: 'Guest guide' }] },
  { type: 'paragraph', content: [{ text: 'Tunr the lights on.' }] },
  { type: 'paragraph', content: [{ text: 'Lock teh door.' }] },
]) } });
const typoEdit = (id: string, find: string, markdown: string) => ({ id, type: 'function' as const, function: { name: 'propose_note_edit',
  arguments: JSON.stringify({ edits: [{ action: 'replace_text', find, markdown, summary: `Correct ${find}` }] }) } });

test('a correctable rejection after a queued edit gets a forced corrected batch instead of ending the job unfinished', async () => {
  const db = new Pool();
  const query = mockChatQuery(mock, db, async (sql: string) => ({ rows: sql.includes('SELECT content, revision FROM notes') ? [typoNote(12)] : [] }));
  const review = mock.method(getFoundryClient('discover-editorial'), 'chat', async () => JSON.stringify({ pass: true, findings: [] }));
  let calls = 0;
  const completion = mockFoundry(mock, 'chatWithToolsStream', async (_model, _messages, _tools, _tokens, choice) => {
    calls++;
    if (calls === 1) return { content: null, toolCalls: [{ id: 'load-edit', type: 'function' as const,
      function: { name: 'load_tools', arguments: '{"names":["propose_note_edit"]}' } }], finishReason: 'tool_calls' };
    if (calls === 2) return { content: null, toolCalls: [typoEdit('first', 'Tunr', 'Turn'), typoEdit('second', 'Lokc teh', 'Lock the')], finishReason: 'tool_calls' };
    assert.deepEqual(choice, { type: 'function', function: { name: 'propose_note_edit' } });
    return { content: null, toolCalls: [typoEdit('corrected', 'teh', 'the')], finishReason: 'tool_calls' };
  });
  const noteEdits: NoteEditProposal[] = [];
  try {
    const reply = await handleConversationTurn(db, [], 'Fix the two typos in this note.', 'standard', 'general', sessionId,
      { type: 'note', title: 'Guest guide', detail: 'Tunr the lights on. Lock teh door.' }, undefined,
      { noteId: outputId, noteEdits }, { onDelta: () => {}, onAudit: () => {} });
    assert.equal(calls, 3, 'the mismatch is repaired in one forced round');
    assert.deepEqual(noteEdits.map(edit => [edit.find, edit.markdown, edit.delivery]), [['Tunr', 'Turn', 'apply'], ['teh', 'the', 'apply']]);
    assert.match(reply, /^Updating the note: /);
    assert.doesNotMatch(reply, /didn't pass the checks/);
  } finally { review.mock.restore(); completion.mock.restore(); query.mock.restore(); await db.end(); }
});

test('a rejection she cannot correct in the turn stops with the blocker instead of retrying', async () => {
  const db = new Pool();
  const noteEdits: NoteEditProposal[] = [];
  // Once an edit is queued, the saved note moves on, which only the user can resolve.
  const query = mockChatQuery(mock, db, async (sql: string) => ({ rows: sql.includes('SELECT content, revision FROM notes')
    ? [typoNote(noteEdits.length > 0 ? 13 : 12)] : [] }));
  let calls = 0;
  const completion = mockFoundry(mock, 'chatWithToolsStream', async () => {
    calls++;
    if (calls === 1) return { content: null, toolCalls: [{ id: 'load-edit', type: 'function' as const,
      function: { name: 'load_tools', arguments: '{"names":["propose_note_edit"]}' } }], finishReason: 'tool_calls' };
    return { content: null, toolCalls: [typoEdit('first', 'Tunr', 'Turn'), typoEdit('second', 'teh', 'the')], finishReason: 'tool_calls' };
  });
  try {
    const reply = await handleConversationTurn(db, [], 'Fix the two typos in this note.', 'standard', 'general', sessionId,
      { type: 'note', title: 'Guest guide', detail: 'Tunr the lights on. Lock teh door.' }, undefined,
      { noteId: outputId, noteEdits }, { onDelta: () => {}, onAudit: () => {} });
    assert.equal(calls, 2, 'an uncorrectable rejection is not retried');
    assert.match(reply, /The note changed while I was working on it/);
    assert.deepEqual(noteEdits, [], 'edits against the older note are not offered, because they could not be applied');
    assert.doesNotMatch(reply, /Refresh it before|^Updating/);
  } finally { completion.mock.restore(); query.mock.restore(); await db.end(); }
});

test('time limit after RTR-style edit production preserves the preview without claiming completion or requesting a retry', async () => {
  const db = new Pool();
  const query = mockChatQuery(mock, db, async (sql: string, args?: unknown[]) => ({ rows: args?.[0] === 'note-edit-consistency'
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

const pilotNote = [
  { type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: 'Pilot notes', styles: {} }] },
  { type: 'paragraph', content: [{ type: 'text', text: 'Background.', styles: {} }] },
];
const queuedTakeaway: NoteEditProposal = { action: 'append', markdown: '## Takeaways\n\n- The staff onboarding pilot result was **15%**.',
  summary: 'Add takeaways', expectedRevision: 3, delivery: 'apply' };
const markdownCorrection: NoteEditProposal = { action: 'replace_text', find: '- The staff onboarding pilot result was **15%**.',
  markdown: '- The staff onboarding pilot recorded **15% more errors**.', summary: 'Correct the result' };

test('a correction copied from markdown queued this turn is made in the queued addition, so the editor applies it', () => {
  assert.match(checkEditsAgainstNote([queuedTakeaway, markdownCorrection], pilotNote, 1).join(' '), /match exactly once/);
  const fold = foldQueuedCorrections([queuedTakeaway], [markdownCorrection], pilotNote);
  assert.ok(fold);
  assert.equal(fold.folded, 1);
  assert.deepEqual(fold.edits, []);
  assert.deepEqual(fold.prior, [{ ...queuedTakeaway, markdown: '## Takeaways\n\n- The staff onboarding pilot recorded **15% more errors**.' }]);
  assert.deepEqual(checkEditsAgainstNote(fold.prior, pilotNote), []);
  assert.deepEqual(editorRejections(fold.prior, pilotNote), []);
  const editor = new JsonNoteEditor(pilotNote);
  assert.equal(applyNoteEdits(editor, fold.prior).applied, 1);
  const added = editor.document[editor.document.length - 1];
  assert.equal(added?.type, 'bulletListItem');
  assert.equal(inlineText(added), 'The staff onboarding pilot recorded 15% more errors.');

  // A find copied from the parsed text already matches, and the same passage in the saved note is never rewritten.
  const plain: NoteEditProposal = { action: 'replace_text', find: 'result was 15%', markdown: 'recorded 15% more errors', summary: 'Correct the result' };
  assert.deepEqual(checkEditsAgainstNote([queuedTakeaway, plain], pilotNote, 1), []);
  assert.deepEqual(editorRejections([queuedTakeaway, plain], pilotNote, 1), []);
  const savedAlready = [...pilotNote, { type: 'bulletListItem', content: [{ type: 'text', text: 'The staff onboarding pilot result was 15%.', styles: {} }] }];
  assert.equal(foldQueuedCorrections([queuedTakeaway], [markdownCorrection], savedAlready), null);
});

test('a correction to a replacement queued this turn becomes one replacement of the saved table cell', () => {
  const cell = (text: string) => [{ type: 'text', text, styles: {} }];
  const prepTable = [
    { type: 'heading', props: { level: 1 }, content: cell('Pilot prep') },
    { type: 'table', content: { type: 'tableContent', rows: [
      { cells: [cell('Pilot'), cell('Result')] },
      { cells: [cell('address checks'), cell('Pending result')] },
    ] } },
  ];
  const first: NoteEditProposal = { action: 'replace_text', find: 'Pending result', markdown: '43% reduction in waiting time', summary: 'Fill in the result' };
  const shorten: NoteEditProposal = { action: 'replace_text', find: '43% reduction in waiting time', markdown: '43%', summary: 'Give the figure alone' };
  const fold = foldQueuedCorrections([first], [shorten], prepTable);
  assert.deepEqual(fold, { prior: [{ ...first, markdown: '43%' }], edits: [], folded: 1 });
  assert.deepEqual(checkEditsAgainstNote(fold.prior, prepTable), []);
  assert.deepEqual(editorRejections(fold.prior, prepTable), []);
  const editor = new JsonNoteEditor(prepTable);
  assert.equal(applyNoteEdits(editor, fold.prior).applied, 1);
  assert.match(JSON.stringify(editor.document), /"43%"/);
  assert.doesNotMatch(JSON.stringify(editor.document), /Pending result|reduction in waiting time/);
  // A chain that restores the saved text is not a correction, and text already saved in the note is left to the editor.
  assert.equal(foldQueuedCorrections([first], [{ ...shorten, markdown: 'Pending result' }], prepTable), null);
  assert.equal(foldQueuedCorrections([first], [{ ...shorten, find: 'address checks' }], prepTable), null);
});

test('a section added this turn and then deleted or replaced is changed in the queued addition', () => {
  const queued: NoteEditProposal = { action: 'append', markdown: '## Takeaways\n\nFirst point.\n\n## Next steps\n\nBook the review.', summary: 'Add sections' };
  const remove: NoteEditProposal = { action: 'delete_section', heading: 'Takeaways', summary: 'Remove takeaways' };
  assert.deepEqual(foldQueuedSectionEdits([queued], [remove], pilotNote),
    { prior: [{ ...queued, markdown: '## Next steps\n\nBook the review.' }], edits: [], folded: 1 });
  const replace: NoteEditProposal = { action: 'replace_section', heading: 'Takeaways', markdown: 'Corrected point.', summary: 'Correct takeaways' };
  assert.deepEqual(foldQueuedSectionEdits([queued], [replace], pilotNote)?.prior,
    [{ ...queued, markdown: '## Takeaways\n\nCorrected point.\n\n## Next steps\n\nBook the review.' }]);
  // Deleting the only queued section drops the addition; a section already saved in the note is left to the editor.
  assert.deepEqual(foldQueuedSectionEdits([{ ...queued, markdown: '## Takeaways\n\nFirst point.' }], [remove], pilotNote), { prior: [], edits: [], folded: 1 });
  assert.equal(foldQueuedSectionEdits([queued], [{ ...remove, heading: 'Pilot notes' }], pilotNote), null);
});

test('propose_note_edit folds a queued-text correction into the shared queue instead of rejecting the batch', async () => {
  const db = new Pool();
  const query = mock.method(db, 'query', async (_sql: string, args?: unknown[]) => ({ rows: args?.[0] === 'note-edit-consistency'
    ? [{ content: 'Fixture consistency setting' }] : [{ revision: 3, content: { contentJson: JSON.stringify(pilotNote) } }] }));
  const consistency = mock.method(getFoundryClient('note-edit-consistency'), 'chat', async () => JSON.stringify({ ready: true, reason: 'Consistent.' }));
  const noteEdits: NoteEditProposal[] = [];
  const turn = { noteId: outputId, noteEdits };
  try {
    const addition = { action: queuedTakeaway.action, markdown: queuedTakeaway.markdown, summary: queuedTakeaway.summary };
    assert.match(JSON.stringify(await executeToolCall(db, 'propose_note_edit', JSON.stringify({ edits: [addition] }), undefined, turn)), /"proposed":1/);
    const result = JSON.stringify(await executeToolCall(db, 'propose_note_edit', JSON.stringify({ edits: [markdownCorrection] }), undefined, turn));
    assert.match(result, /"proposed":1/);
    assert.match(result, /"updatedQueuedEdits":1/);
    assert.equal(turn.noteEdits, noteEdits);
    assert.deepEqual(noteEdits, [{ ...queuedTakeaway, markdown: '## Takeaways\n\n- The staff onboarding pilot recorded **15% more errors**.' }]);
  } finally { consistency.mock.restore(); query.mock.restore(); await db.end(); }
});

test('an edit the shared editor would skip is rejected before it is queued, even when its text matches', () => {
  const linked = [
    { type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: 'Pilot notes', styles: {} }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'See ', styles: {} }, { type: 'noteMention', props: { originalText: 'Plan' } },
      { type: 'text', text: ' today.', styles: {} }] },
  ];
  const crossing: NoteEditProposal = { action: 'replace_text', find: 'See Plan today', markdown: 'Read it', summary: 'Shorten' };
  assert.deepEqual(checkEditsAgainstNote([crossing], linked), []);
  assert.deepEqual(editorRejections([crossing], linked), [], 'a linked item does not block the edit');
  const embedded = [linked[0]!, { type: 'paragraph', content: [{ type: 'text', text: 'See ', styles: {} },
    { type: 'link', href: 'https://example.test', content: [{ type: 'inlineImage', text: 'Plan' }] }, { type: 'text', text: ' today.', styles: {} }] }];
  assert.match(editorRejections([crossing], embedded).join(' '), /^edit 1: .*embedded content/);
});

test('a mismatched assessment stem and answer batch is rejected before the editor receives it', async () => {
  const db = new Pool();
  const blocks = [
    { type: 'heading', content: [{ text: 'Assessment' }] },
    { type: 'paragraph', content: [{ text: '16. Which description explains the lifecycle?' }] },
    { type: 'paragraph', content: [{ text: 'A. Discover, operate and improve.' }] },
  ];
  const query = mockChatQuery(mock, db, async (_sql: string, args?: unknown[]) => ({ rows: args?.[0] === 'note-edit-consistency'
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
  const query = mockChatQuery(mock, db, async (sql: string) => {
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
  const query = mockChatQuery(mock, db, async (sql: string) => {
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
  const query = mockChatQuery(mock, db, (sql: string, values?: unknown[]) => pg.query(sql, values));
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
  const query = mockChatQuery(mock, db, async () => ({
    rows: [{ title: 'Design review', summary: 'Review the claims workflow', source_id: 'ibm-paste-fixture', published_at: new Date() }],
  }));
  try {
    const result = await executeToolCall(db, 'get_today_schedule', '{}');
    assert.ok(typeof result === 'object' && result !== null && 'schedule' in result);
    assert.match(String(result.schedule), /Design review/);
    query.mock.restore();
    const failed = mockChatQuery(mock, db, async () => { throw new Error('Diary unavailable'); });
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
  const query = mockChatQuery(mock, db, async (sql: string) => {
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
