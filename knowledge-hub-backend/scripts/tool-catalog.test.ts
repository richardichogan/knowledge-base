import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { Pool } from 'pg';
import { ToolCatalog, ToolUsageGuidance, catalogueListsTool, loadEntryReadersWithin } from '../src/ai/toolCatalog.js';
import type { LlmToolDefinition } from '../src/ai/foundryClient.js';
import { mockFoundry } from './fixtures/mockFoundry.js';
import { mockChatQuery } from './fixtures/chatCoreGuidance.js';
import { declaredRetrievalScope, isOutsideCollectionTool, resolveSearchFilter } from '../src/ai/knowledge/retrievalScope.js';
import { TurnBudget } from '../src/ai/knowledge/budgets.js';
import { handleConversationTurn } from '../src/ai/conversationService.js';
import { executeToolCall } from '../src/ai/chatTools.js';
import { appendChatImages, splitChatImages } from '../src/utils/chatImages.js';
import { visualGuidance, visualRequest } from '../src/ai/visualRequests.js';

const definitions: LlmToolDefinition[] = [
  { type: 'function', function: { name: 'search_knowledge_base', description: 'Find saved material.', parameters: { type: 'object' } } },
  { type: 'function', function: { name: 'create_diagram', description: 'Create an editable diagram.', parameters: { type: 'object' } } },
];

test('capabilities stay discoverable without keywords; loading does not execute or invent tools', () => {
  const catalog = new ToolCatalog(definitions);
  assert.equal(catalog.state('create_diagram'), 'loadable');
  assert.equal(catalog.state('invented_tool'), 'prohibited');
  assert.deepEqual(catalog.loadPermitted(['invented_tool']), []);
  assert.match(catalog.describe(), /^diagrams: create_diagram$/m);
  assert.deepEqual(catalog.schemas().map(tool => tool.function.name), ['load_tools', 'search_knowledge_base']);
  assert.throws(() => catalog.load(['create_diagram', 'invented_tool']), /permitted capability/);
  assert.deepEqual(catalog.schemas().map(tool => tool.function.name), ['load_tools', 'search_knowledge_base'], 'failed loads are atomic');
  assert.deepEqual(catalog.load(['create_diagram']).loaded, ['create_diagram']);
  assert.equal(catalog.state('create_diagram'), 'loaded');
  assert.ok(catalog.schemas().includes(definitions[1]!));
  const anotherTurn = new ToolCatalog(definitions);
  assert.equal(anotherTurn.schemas().length, 2, 'loaded state is not persisted across user turns');
});

test('the catalogue lists every permitted capability by name, grouped by area in a fixed order', () => {
  const catalog = new ToolCatalog([
    { type: 'function', function: { name: 'manage_goals', description: 'Manage goals.', parameters: { type: 'object' } } },
    { type: 'function', function: { name: 'create_task', description: 'Create a task.', parameters: { type: 'object' } } },
    ...definitions]);
  const text = catalog.describe({ guidance: 'Choose from meaning.' });
  assert.deepEqual(text.split('\n'), ['## Available capability catalogue', 'Choose from meaning.',
    'knowledge: search_knowledge_base [loaded]', 'diagrams: create_diagram', 'tasks: create_task', 'other: manage_goals']);
  assert.doesNotMatch(text, /Create an editable diagram|Manage goals/, 'load_tools supplies descriptions with the schema');
  assert.deepEqual(catalog.load(['create_task']).loaded, ['create_task']);
  assert.ok(catalogueListsTool(text, 'create_task') && !catalogueListsTool(text, 'create'));
  assert.ok(catalogueListsTool('update_diagram: Change a saved diagram.', 'update_diagram'), 'earlier traces still read');
});

test('family entry readers load with their routed family, and for every family while routing is undecided', () => {
  const tools: LlmToolDefinition[] = ['search_knowledge_base', 'search_library', 'list_tasks', 'get_today_schedule', 'create_task']
    .map(name => ({ type: 'function', function: { name, description: name, parameters: { type: 'object' } } }));
  const none = new ToolCatalog(tools);
  assert.deepEqual(none.loadEntryReaders(new Set()), []);
  assert.deepEqual(none.schemas().map(tool => tool.function.name), ['load_tools', 'search_knowledge_base', 'search_library'],
    'the retrieval readers are always loaded');
  const tasks = new ToolCatalog(tools);
  assert.deepEqual(tasks.loadEntryReaders(new Set(['tasks'])), ['list_tasks'], 'a write tool is never an entry reader');
  assert.equal(tasks.state('get_today_schedule'), 'loadable');
  assert.deepEqual(new ToolCatalog(tools).loadEntryReaders(), ['get_today_schedule', 'list_tasks']);
});

test('over the tools budget, routed families are left out lowest score first and stay loadable with their rules', () => {
  const tools: LlmToolDefinition[] = ['search_knowledge_base', 'list_tasks', 'get_today_schedule', 'search_diagrams', 'manage_goals']
    .map(name => ({ type: 'function', function: { name, description: name, parameters: { type: 'object' } } }));
  const rules = ['Always say what changed.', '[tools: list_tasks]', '- Task rules.', '[tools: get_today_schedule]', '- Calendar rules.',
    '[tools: search_diagrams]', '- Diagram rules.', '[tools: manage_goals]', '- Goal rules.'].join('\n');
  // One hundred per schema sent and one per usage line, so each choice has a distinct size.
  const measure = (trial: ToolCatalog, usageText: string): number => trial.schemas().length * 100 + usageText.split('\n').length;
  const routed = ['tasks', 'calendar', 'diagrams'];

  const roomy = new ToolCatalog(tools);
  const roomyFit = loadEntryReadersWithin(roomy, new ToolUsageGuidance(rules), routed, measure, 1_000);
  assert.deepEqual(roomyFit.dropped, []);
  assert.equal(roomyFit.tokens, roomyFit.before);
  assert.deepEqual(['list_tasks', 'get_today_schedule', 'search_diagrams'].map(name => roomy.state(name)), ['loaded', 'loaded', 'loaded']);

  const catalog = new ToolCatalog(tools);
  const usage = new ToolUsageGuidance(rules);
  const fit = loadEntryReadersWithin(catalog, usage, routed, measure, 450, { tasks: 0.9, calendar: 0.2, diagrams: 0.6 });
  assert.deepEqual(fit.dropped, ['calendar'], 'the lowest-scored family goes first');
  assert.equal(fit.before, 504);
  assert.equal(fit.tokens, 403);
  assert.deepEqual([...fit.families!].sort(), ['diagrams', 'tasks']);
  assert.equal(catalog.state('get_today_schedule'), 'loadable', 'a left-out family stays listed and loadable');
  assert.equal(catalog.state('list_tasks'), 'loaded');
  assert.equal(usage.initial(catalog, fit.families), ['Always say what changed.', '- Task rules.', '- Diagram rules.'].join('\n'),
    'measuring does not mark rules sent, and the left-out family brings none');
  assert.equal(usage.loaded(['get_today_schedule']), '- Calendar rules.', 'its rules arrive when load_tools supplies the schema');

  const undecided = new ToolCatalog(tools);
  const undecidedFit = loadEntryReadersWithin(undecided, new ToolUsageGuidance(rules), undefined, measure, 503);
  assert.equal(undecidedFit.before, 505, 'undecided routing puts every rule in focus');
  assert.deepEqual(undecidedFit.dropped, ['calendar'], 'rules outside every family go first, then the last family in the fixed order');
  assert.deepEqual([...undecidedFit.families!].sort(), ['diagrams', 'knowledge', 'tasks'],
    'only families with a permitted capability are ranked');
  assert.equal(undecided.state('get_today_schedule'), 'loadable');
});

test('tool usage rules are sent only with the permitted tools they name, once a turn', () => {
  const catalog = new ToolCatalog([...definitions,
    { type: 'function', function: { name: 'create_task', description: 'Create a task.', parameters: { type: 'object' } } }]);
  const usage = new ToolUsageGuidance([
    'Always say what changed.',
    '[tools: Search_Knowledge_Base]', '- Search rules.',
    '[tools: create_diagram]', '- Diagram rules.',
    '[tools: create_task, search_ica]', '- Task rules.',
    '[tools: search_ica]', '- ICA rules.',
    '[tools: ]', '- Unparsed header rules.',
  ].join('\n'));
  assert.equal(usage.initial(catalog, new Set(['diagrams'])),
    ['Always say what changed.', '- Search rules.', '- Diagram rules.', '[tools: ]', '- Unparsed header rules.'].join('\n'),
    'loaded and routed tools bring their rules; an unparsed header is never silently dropped');
  assert.equal(usage.loaded(['create_task']), '- Task rules.');
  assert.equal(usage.loaded(['create_task', 'create_diagram']), '', 'each section is sent once a turn');
  assert.equal(new ToolUsageGuidance('[tools: create_task]\n- Task rules.').initial(catalog), '- Task rules.',
    'undecided routing sends the rules for every permitted tool');
  assert.equal(new ToolUsageGuidance('[tools: search_ica]\n- ICA rules.').initial(catalog), '', 'an unpermitted tool never brings its rules');
});

test('structured scope validates and enforces explicit filters without reading user words', () => {
  const now = new Date('2026-10-26T12:00:00Z');
  const { scope } = declaredRetrievalScope({
    sources: ['discovered-article', 'note'], states: ['to-review', 'saved'], dateField: 'discovered',
    within: { period: 'yesterday' },
  }, now);
  assert.deepEqual(scope.families, ['discover-article', 'note']);
  assert.equal(scope.filter.within?.startUtc, '2026-10-24T23:00:00.000Z');
  assert.equal(scope.filter.within?.endUtc, '2026-10-26T00:00:00.000Z');
  assert.deepEqual(resolveSearchFilter({}, scope, now), scope.filter);
  assert.deepEqual(resolveSearchFilter({ sources: ['email'] }, scope, now).sources, [], 'a query cannot widen the declared collections');
  assert.equal(isOutsideCollectionTool('search_library', scope), true);
  assert.equal(isOutsideCollectionTool('search_knowledge_base', scope), false);
  assert.throws(() => declaredRetrievalScope({ sources: ['invented-tag'] }), /recognised values/);
  assert.throws(() => declaredRetrievalScope({ tags: ['manually-approve-me'] }), /Unknown retrievalScope/);
  assert.throws(() => declaredRetrievalScope({ within: { period: 'not a period' } }), /supported period/);
  assert.throws(() => declaredRetrievalScope({ parkedOnly: 'yes' }), /boolean/);
  assert.throws(() => declaredRetrievalScope({ dateField: ['published'] }), /Unknown dateField/);
  assert.throws(() => declaredRetrievalScope({ within: { period: 'today', start: '2026-01-01' } }), /either/);
  assert.equal(resolveSearchFilter({ parkedOnly: false }, declaredRetrievalScope({ parkedOnly: true }).scope).parkedOnly, true);
});

for (const boundary of [
  { sources: ['discovered-article'] },
  { states: ['saved'] },
  { parkedOnly: true },
  { within: { period: 'yesterday' } },
  { projectId: 'platform' },
]) test(`declared boundaries reject same-round bypasses and later widening: ${JSON.stringify(boundary)}`, async () => {
  const db = new Pool();
  const query = mockChatQuery(mock, db, async (sql: string) => ({
    rows: sql === 'SELECT id FROM projects WHERE id=$1' ? [{ id: 'platform' }] : [],
  }));
  let calls = 0;
  const completion = mockFoundry(mock, 'chatWithTools', async (_model, messages, tools) => {
    calls++;
    if (calls === 1) return { content: null, toolCalls: [
      { id: 'scope', type: 'function' as const, function: { name: 'load_tools', arguments: JSON.stringify({ names: ['search_knowledge_base'], retrievalScope: boundary }) } },
      { id: 'bypass', type: 'function' as const, function: { name: 'read_past_chat', arguments: '{"sessionId":"outside"}' } },
    ], finishReason: 'tool_calls' };
    assert.ok(!tools.some(tool => tool.function.name === 'read_past_chat'));
    if (calls === 2) {
      assert.match(String(messages.at(-1)?.content), /prohibited by the current permission or retrieval scope/);
      return { content: null, toolCalls: [{ id: 'widen', type: 'function' as const,
        function: { name: 'load_tools', arguments: '{"names":["search_knowledge_base"],"retrievalScope":{}}' } }], finishReason: 'tool_calls' };
    }
    assert.match(String(messages.at(-1)?.content), /cannot be changed within this turn/);
    return { content: 'The retrieval boundary remains in place.', toolCalls: [], finishReason: 'stop' };
  });
  try {
    await handleConversationTurn(db, [], 'Keep to the agreed source boundary.', 'standard', 'general',
      undefined, undefined, undefined, {}, { onAudit: () => {} });
    assert.equal(calls, 3);
  } finally { completion.mock.restore(); query.mock.restore(); await db.end(); }
});

test('meeting imports reject invented input and note edits default to preserving formatting', async () => {
  const db = new Pool();
  const query = mockChatQuery(mock, db, async () => { throw new Error('Invalid input must not reach storage'); });
  try {
    const imported = await executeToolCall(db, 'import_meeting_list', '{"text":"Invented meeting"}',
      undefined, { userMessage: 'Discuss the meeting import format.' });
    assert.match(JSON.stringify(imported), /No meetings imported/);
    const edited = await executeToolCall(db, 'propose_note_edit',
      JSON.stringify({ edits: [{ action: 'replace_all', markdown: 'Unrequested replacement', summary: 'Rewrite' }] }),
      undefined, { noteId: '11111111-1111-4111-8111-111111111111', noteEdits: [] });
    assert.match(JSON.stringify(edited), /not permission to rewrite or reformat/);
    assert.equal(query.mock.callCount(), 0);
  } finally { query.mock.restore(); await db.end(); }
});

test('a full-document read expands capacity without resetting consumed work', () => {
  const budget = new TurnBudget();
  budget.admitSource('Already read');
  budget.retrievalExecutions = 2;
  budget.useDocumentReviewLimits();
  assert.equal(budget.sourceChars, 12);
  assert.equal(budget.retrievalExecutions, 2);
  assert.equal(budget.remainingSourceChars(), 240_000 - 12);
});

for (const request of [
  'Do not create a diagram. Explain why the current design is confusing.',
  'Can you fix this? I mean your last answer, not the note.',
  'We are discussing whether to save it; do not save or remember anything.',
  'No, the other one. Just tell me the difference.',
  'plese explain, dont chnage the doc',
]) test(`active chat leaves interpretation to the model: ${request}`, async () => {
  const db = new Pool();
  const statements: string[] = [];
  const query = mockChatQuery(mock, db, async (sql: string) => { statements.push(sql); return { rows: [] }; });
  const completion = mockFoundry(mock, 'chatWithTools', async (_model, messages, tools, _tokens, choice) => {
    assert.equal(choice, 'auto');
    assert.match(JSON.stringify(messages), /Interpret intent from the whole exchange/);
    assert.ok(messages.some(message => typeof message.content === 'string' && message.content.includes(request)));
    assert.ok(tools.some(tool => tool.function.name === 'load_tools'));
    return { content: 'I will explain the difference without changing either document.', toolCalls: [], finishReason: 'stop' };
  });
  try {
    const reply = await handleConversationTurn(db, [
      { role: 'user', content: 'Compare the two ideas.' },
      { role: 'assistant', content: 'We can discuss either one without changing your note.' },
    ], request, 'standard', 'general', undefined, { type: 'note', title: 'Reference only', detail: 'Existing content.' },
    undefined, { noteId: '11111111-1111-4111-8111-111111111111', noteEdits: [] });
    assert.match(reply, /without changing/);
    assert.equal(completion.mock.callCount(), 1, 'no phrase-driven repair or forced action');
    assert.ok(!statements.some(sql => /(?:INSERT INTO|UPDATE|DELETE FROM)\s+(?:notes|tasks|content_items|tags|tag_candidates)\b/i.test(sql)));
  } finally { completion.mock.restore(); query.mock.restore(); await db.end(); }
});

test('read-only turns cannot load a write capability even if the model requests it', async () => {
  const db = new Pool();
  const query = mockChatQuery(mock, db, async (sql: string) => {
    if (sql.includes('SELECT content, revision FROM notes')) return { rows: [{
      content: { contentJson: [{ type: 'paragraph', content: [{ type: 'text', text: 'Saved text.' }] }] }, revision: 1,
    }] };
    if (sql.includes('FROM projects') || sql.includes('FROM athena_memories')) return { rows: [] };
    throw new Error('Invalid input must not reach storage.');
  });
  let calls = 0;
  const completion = mockFoundry(mock, 'chatWithTools', async (_model, messages, tools) => {
    calls++;
    assert.ok(!tools.some(tool => tool.function.name === 'create_task'));
    if (calls === 1) return { content: null, toolCalls: [{ id: 'denied', type: 'function' as const,
      function: { name: 'load_tools', arguments: '{"names":["create_task"]}' } }], finishReason: 'tool_calls' };
    assert.match(String(messages.at(-1)?.content), /permitted capability/);
    return { content: 'This turn is read-only; no task was created.', toolCalls: [], finishReason: 'stop' };
  });
  try {
    const reply = await handleConversationTurn(db, [], 'Explain the next step.', 'standard', 'general',
      undefined, undefined, undefined, {}, { readOnlyTools: true, onAudit: () => {} });
    assert.match(reply, /no task was created/);
    assert.equal(calls, 2);
  } finally { completion.mock.restore(); query.mock.restore(); await db.end(); }
});

test('a generated picture is carried once in the reply, and a pasted screenshot is not a request for one', () => {
  const id = '3e9f050d-ea8d-4ef1-a60a-c2c4b3787000';
  const made = [{ id, title: 'Leave of absence (E7)' }];
  // Whatever the model wrote about the picture, the reply ends with exactly one line for it.
  const reply = appendChatImages(`Here it is.\n\n![my own link](/api/images/${id}/file)`, made);
  assert.equal(reply, `Here it is.\n\n![Leave of absence E7](/api/images/${id}/file)`);
  assert.deepEqual(splitChatImages(reply), { text: 'Here it is.', images: [{ id, title: 'Leave of absence E7' }] });
  assert.equal(appendChatImages('Nothing was made.', []), 'Nothing was made.');
  // Only the authenticated image route is a picture; any other image address stays as text.
  const foreign = 'See ![x](https://example.com/a.png)';
  assert.deepEqual(splitChatImages(foreign), { text: foreign, images: [] });

  assert.deepEqual(visualRequest('[Viewing image: "pasted.png"]\nIs this what you were thinking?'), { picture: false, diagram: false });
  assert.deepEqual(visualRequest('Help me visualize what the first diagram would look like so we can draw it in our canvas.'), { picture: false, diagram: true });
  assert.deepEqual(visualRequest('Make me an infographic of the leave process'), { picture: true, diagram: false });
  assert.match(visualGuidance({ ariadne: true, createDiagram: true, createImage: true }), /Never answer with a description.*text art.*handing off to Ariadne/s);
  assert.match(visualGuidance({ ariadne: false, createDiagram: false, createImage: false }), /not permitted in this turn/);
});
