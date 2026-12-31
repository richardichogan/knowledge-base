import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { assembleMessages, assembleSmallTalkMessages, type ChatGuidance, type PageSendOptions, type PageShortening } from '../src/ai/contextBuilder.js';
import { CONTEXT_LAYER_BUDGETS, ContextManifest } from '../src/ai/contextManifest.js';
import { conditionedGuidance, guidanceSelectionRecord, selectChatGuidance, selectGuidance, selectedAway } from '../src/ai/guidanceConditions.js';
import { readFileSync } from 'node:fs';
import { textTokens } from '../src/ai/knowledge/reviewContext.js';
import { buildWorkingState, type ReadRecordFactItem } from '../src/ai/workingState.js';
import { activeTopicHistory, excludeUnrelatedPage, excludeUnrelatedWorkstream, startDecisionRouting, topicShiftInstruction as routingTopicShiftInstruction } from '../src/ai/decisionRouting.js';
import { ROUTING_PROMPTS } from '../src/ai/promptGuidance/routing.js';
import pg from 'pg';
import { env } from '../src/config/env.js';
import { buildDialogueTurnPrompt, chatDraftNoteAction, commissionsSpokenScript, continuesChatDraft, dialogueRepairInstruction, dialogueTurnMode, draftRequestedInChat, episodeStageSaved, executionFollowThroughRepair, inViewReviewScope, isDialogueOnlyTurn, requestsOpenNoteEdit, requestsWrittenContent, unconfirmedNoteEditClaim } from '../src/ai/dialoguePolicy.js';
import { DIALOGUE_SCENARIOS, SYNTHETIC_DIALOGUE_CONTEXT, dialogueFindings } from './athena-dialogue-fixtures.js';
import { chatCoreGuidance } from './fixtures/chatCoreGuidance.js';
import { additionalDraftWork, exactWordRequest, excludesNewResearch, excludesTaskCreation, meetsExactWordCount, requestsTaskCreation, wordCount } from '../src/ai/dialoguePolicy.js';
import { blogSkill } from './skill-test-fixture.js';
import { skillInstructions } from '../src/ai/skillConfig.js';
import type { AthenaPersona, ConversationMessage } from '../src/types/aiContext.js';
import type { ContentItem } from '../src/types/contentItem.js';
import type { MemoryItem } from '../src/ai/memoryRetriever.js';

const mutableEnv: { -readonly [K in keyof typeof env]: (typeof env)[K] } = env;
const routingDb = new pg.Pool();
let routingRows = ROUTING_PROMPTS.map(({ id }) => ({ scope_value: id, content: `fixture ${id}` }));
mock.method(routingDb, 'query', async () => ({ rows: routingRows }));
const topicShiftInstruction = (score: unknown, message = ''): string =>
  routingTopicShiftInstruction(score, message, 'fixture topic boundary');
const personas: AthenaPersona[] = [
  'general', 'brainstorming', 'copilot_coach', 'blog_post', 'demo_designer',
  'web_designer', 'podcast_prep', 'podcast_show_notes',
];

test('Decision-1 removes the old topic and summary from active context without changing saved history', async () => {
  for (const score of [undefined, null, NaN, -1, 0.49, 1.1, '0.9']) {
    assert.equal(topicShiftInstruction(score), '');
  }
  const guidance = topicShiftInstruction(0.7549166986653255);
  const history: ConversationMessage[] = [
    { role: 'system', content: 'Earlier newsletter summary' },
    { role: 'user', content: 'Let us work on the newsletter.' },
    { role: 'assistant', content: 'What should the newsletter cover?' },
  ];
  const active = activeTopicHistory(history, guidance);
  const messages = await assembleMessages(SYNTHETIC_DIALOGUE_CONTEXT, active, 'What have we learned over the last few days/week?', 'general', undefined, guidance, chatCoreGuidance());
  assert.ok(messages[0]?.content.includes(guidance));
  assert.deepEqual(messages.slice(1, -2), []);
  assert.equal(messages.at(-1)?.content, 'What have we learned over the last few days/week?');
  assert.equal(history.length, 3);
  assert.equal(activeTopicHistory(history, topicShiftInstruction(0.0019)), history);
  assert.equal(activeTopicHistory(history, topicShiftInstruction(undefined)), history);
});

test('a research status check and a provisional newsletter keep the active discussion without joining unrelated topics', () => {
  const status = "Any idea whether Iris is finished yet, so we can check to see what's going on with that?";
  const request = "Okay, no worries. So whilst we're waiting for that to happen, do you want to put a straw man newsletter post together and let's see what we've got so far.";
  const history: ConversationMessage[] = [{ role: 'user', content: 'My argument is about time saved, not cost.' }];
  assert.equal(activeTopicHistory(history, topicShiftInstruction(0.566822, status)), history);
  history.push({ role: 'user', content: status }, { role: 'assistant', content: 'Only one batch is ready.' });
  assert.equal(activeTopicHistory(history, topicShiftInstruction(0.6943403778453601, request)), history);
  assert.equal(dialogueTurnMode(history, request), 'deliver');
  assert.deepEqual(chatDraftNoteAction(history, request), { tool: 'create_note_draft' });
  const noteId = '11111111-1111-4111-8111-111111111111';
  history.push({ role: 'assistant', content: `Link: /think?noteId=${noteId}` });
  assert.equal(chatDraftNoteAction(history, status), null);
  assert.deepEqual(chatDraftNoteAction(history, 'Could you pull together the newsletter?'), { tool: 'update_note', noteId });
  assert.equal(chatDraftNoteAction(history, 'Could you pull together the newsletter in chat?'), null);
  assert.equal(requestsWrittenContent('Could you pull together the newsletter in chat?', 'reply'), true);
  assert.equal(requestsWrittenContent('I use a script to write the blog in chat.', 'reply'), false);
  assert.equal(topicShiftInstruction(0.74, 'What do you mean?'), '');
  assert.equal(topicShiftInstruction(0.74, 'Now draft the newsletter.'), '');
  for (const changed of ['New topic: what have we got so far on staffing?', 'Write an article about sales so far.', 'What is YAML?']) {
    assert.deepEqual(activeTopicHistory(history, topicShiftInstruction(0.74, changed)), []);
  }
  assert.deepEqual(activeTopicHistory(history, topicShiftInstruction(0.9, request)), []);
});

test('Decision-1 topic prediction uses the latest turn and preserves long-task promotion', async () => {
  const previousEndpoint = env.DECISION1_ENDPOINT;
  const previousKey = env.DECISION1_API_KEY;
  mutableEnv.DECISION1_ENDPOINT = 'https://decision.example.invalid';
  mutableEnv.DECISION1_API_KEY = 'test-key';
  let promoted = false;
  const fetch = mock.method(globalThis, 'fetch', async (_url: Parameters<typeof globalThis.fetch>[0], init?: Parameters<typeof globalThis.fetch>[1]) => {
    const body = JSON.parse(String(init?.body));
    assert.ok(body.questions.topic_shift);
    assert.equal(body.state.includes('A different topic'), true);
    return new Response(JSON.stringify({ answers: { topic_shift: { noul: 0.9 }, long_task: { noul: 0.9 } } }), { status: 200 });
  });
  try {
    const result = await startDecisionRouting({
      db: routingDb,
      userMessage: 'A different topic',
      history: [{ role: 'user', content: 'Earlier design work' }],
      onLongTask: () => { promoted = true; },
    });
    assert.equal(result.topicShift, 'fixture routing-topic-shift-context');
    assert.equal(promoted, true);
  } finally {
    fetch.mock.restore();
    mutableEnv.DECISION1_ENDPOINT = previousEndpoint;
    mutableEnv.DECISION1_API_KEY = previousKey;
  }
});

test('page selection keeps explicit, ambiguous and attached sources', () => {
  const prediction = { topicShift: '', confidentTopicShift: false, confidentTopicContinuity: false, pageUnrelated: true, workstreamUnrelated: false,
    decided: true, authorisesEdit: false, noteEdit: false, replacesWholeNote: false };
  const page = { type: 'note', id: 'note-123', title: 'Release notes', detail: 'Actual content' };
  assert.equal(excludeUnrelatedPage(false, prediction, page, 'What is the weather?'), false);
  assert.equal(excludeUnrelatedPage(true, prediction, page, 'What is the weather?'), true);
  assert.equal(excludeUnrelatedPage(true, prediction, page, 'What do you think about this?'), false);
  assert.equal(excludeUnrelatedPage(true, prediction, page, 'Summarise Release notes'), false);
  assert.equal(excludeUnrelatedPage(true, prediction, page, 'Read note-123'), false);
  assert.equal(excludeUnrelatedPage(true, prediction, { ...page, type: 'document' }, 'What is the weather?'), false);
  assert.equal(excludeUnrelatedPage(true, prediction, { ...page, workContentId: 'work-123' }, 'What is the weather?'), true);
  assert.equal(excludeUnrelatedPage(true, prediction, { ...page, images: 'An attached image' }, 'What is the weather?'), false);
  assert.equal(excludeUnrelatedPage(true, prediction, { ...page, type: 'canvas' }, 'What is the weather?'), true);
  assert.equal(excludeUnrelatedPage(true, prediction, { ...page, designId: 'design-123' }, 'What is the weather?'), true);
  assert.equal(excludeUnrelatedPage(true, prediction, { ...page, designId: 'design-123' }, 'Check design-123'), false);
  assert.equal(excludeUnrelatedPage(true, prediction, { ...page, workContentId: 'work-123' }, 'What is the weather?', undefined, ['work-123']), false);
  assert.equal(excludeUnrelatedPage(true, prediction, page, 'What is the weather?', undefined, ['NOTE-456'], 'map:note-456'), false);
  assert.equal(excludeUnrelatedPage(true, prediction, { ...page, podcastEpisodeId: 'episode-123' }, 'Read episode-123'), false);
  assert.equal(excludeUnrelatedPage(true, prediction, { ...page, type: 'document', id: 'doc:123' }, 'What is the weather?'), true);
  assert.equal(excludeUnrelatedPage(true, prediction, { ...page, selectedIds: { nodes: ['node'], edges: [] } }, 'What is the weather?'), false);
  assert.equal(excludeUnrelatedPage(true, prediction, { ...page, type: 'comparison' }, 'What is the weather?'), false);
  assert.equal(excludeUnrelatedPage(true, prediction, page, 'Fix the mistakes'), false);
  assert.equal(excludeUnrelatedPage(true, prediction, page, 'Do it'), false);
  assert.equal(excludeUnrelatedPage(true, prediction, page, 'Write a LinkedIn post about Azure'), true);
  assert.equal(excludeUnrelatedPage(true, { ...prediction, pageUnrelated: false }, page, 'What is the weather?'), false);
});

test('workstream selection preserves explicit and uncertain references and identity changes', () => {
  const workstream = { id: 'workstream-123', name: 'Cloud project' };
  const prediction = { topicShift: '', confidentTopicShift: false, confidentTopicContinuity: false, pageUnrelated: false, workstreamUnrelated: true, workstreamId: workstream.id, workstreamName: workstream.name,
    decided: true, authorisesEdit: false, noteEdit: false, replacesWholeNote: false };
  assert.equal(excludeUnrelatedWorkstream(true, prediction, workstream, 'What is the weather?'), true);
  assert.equal(excludeUnrelatedWorkstream(false, prediction, workstream, 'What is the weather?'), false);
  assert.equal(excludeUnrelatedWorkstream(true, prediction, workstream, 'What about this?'), false);
  assert.equal(excludeUnrelatedWorkstream(true, prediction, workstream, 'Discuss Cloud project'), false);
  assert.equal(excludeUnrelatedWorkstream(true, prediction, { ...workstream, id: 'changed' }, 'What is the weather?'), false);
  assert.equal(excludeUnrelatedWorkstream(true, prediction, { ...workstream, name: 'Renamed' }, 'What is the weather?'), false);
});

test('Decision-1 page selection requires a valid score of at least 0.9', async () => {
  const previousEndpoint = env.DECISION1_ENDPOINT;
  const previousKey = env.DECISION1_API_KEY;
  mutableEnv.DECISION1_ENDPOINT = 'https://decision.example.invalid';
  mutableEnv.DECISION1_API_KEY = 'test-key';
  let score: unknown;
  const fetch = mock.method(globalThis, 'fetch', async () =>
    new Response(JSON.stringify({ answers: { page_unrelated: { noul: score }, workstream_unrelated: { noul: score } } }), { status: 200 }));
  try {
    const page = { type: 'note', id: 'note-123', title: 'Release notes', detail: 'Actual content' };
    const workstream = { id: 'workstream-123', name: 'Cloud project' };
    for (const [value, expected] of [[undefined, false], [null, false], [-1, false], [0.899, false],
      [0.9, true], [1, true], [1.01, false], ['0.9', false]] as const) {
      score = value;
      const prediction = await startDecisionRouting({ db: routingDb, userMessage: 'What is the weather?', history: [], pageContext: page, workstream });
      assert.equal(prediction.pageUnrelated, expected, `score ${String(value)}`);
      assert.equal(prediction.workstreamUnrelated, expected, `workstream score ${String(value)}`);
    }
  } finally {
    fetch.mock.restore();
    mutableEnv.DECISION1_ENDPOINT = previousEndpoint;
    mutableEnv.DECISION1_API_KEY = previousKey;
  }
});

test('a failed relevance prediction preserves the page and workstream', async () => {
  const previousEndpoint = env.DECISION1_ENDPOINT;
  const previousKey = env.DECISION1_API_KEY;
  mutableEnv.DECISION1_ENDPOINT = 'https://decision.example.invalid';
  mutableEnv.DECISION1_API_KEY = 'test-key';
  const fetch = mock.method(globalThis, 'fetch', async () => { throw new Error('Decision-1 unavailable'); });
  try {
    const prediction = await startDecisionRouting({ db: routingDb, userMessage: 'What is the weather?', history: [],
      pageContext: { type: 'canvas', title: 'Current canvas' }, workstream: { id: 'work', name: 'Work' } });
    assert.equal(prediction.pageUnrelated, false);
    assert.equal(prediction.workstreamUnrelated, false);
    assert.equal(prediction.confidentTopicContinuity, false);
    assert.equal(prediction.decided, false);
    assert.equal(prediction.authorisesEdit, false);
  } finally {
    fetch.mock.restore();
    mutableEnv.DECISION1_ENDPOINT = previousEndpoint;
    mutableEnv.DECISION1_API_KEY = previousKey;
  }
});

test('Decision-1.1 decides whole-note replacement regardless of wording', async () => {
  const previousEndpoint = env.DECISION1_ENDPOINT;
  const previousKey = env.DECISION1_API_KEY;
  mutableEnv.DECISION1_ENDPOINT = 'https://decision.example.invalid';
  mutableEnv.DECISION1_API_KEY = 'test-key';
  let answers: Record<string, { noul: number }> = {};
  const fetch = mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ answers }), { status: 200 }));
  try {
    const route = () => startDecisionRouting({ db: routingDb, userMessage: 'now repalce the note text with the above!!', history: [],
      pageContext: { type: 'note', id: 'note-1', title: 'Software that fits the way I work' } });
    answers = { authorises_edit: { noul: 0.99 }, replaces_whole_note: { noul: 0.97 }, needs_note_edit: { noul: 0.95 } };
    let prediction = await route();
    assert.deepEqual([prediction.decided, prediction.authorisesEdit, prediction.noteEdit, prediction.replacesWholeNote], [true, true, true, true]);
    answers = { authorises_edit: { noul: 0.2 }, replaces_whole_note: { noul: 0.97 }, needs_note_edit: { noul: 0.95 } };
    prediction = await route();
    assert.equal(prediction.decided, true);
    assert.equal(prediction.replacesWholeNote, false, 'whole-note replacement still needs edit authorisation');
  } finally {
    fetch.mock.restore();
    mutableEnv.DECISION1_ENDPOINT = previousEndpoint;
    mutableEnv.DECISION1_API_KEY = previousKey;
  }
});

test('incomplete or invalid Decision-1.1 edit scores are not treated as a decision', async () => {
  const previousEndpoint = env.DECISION1_ENDPOINT;
  const previousKey = env.DECISION1_API_KEY;
  mutableEnv.DECISION1_ENDPOINT = 'https://decision.example.invalid';
  mutableEnv.DECISION1_API_KEY = 'test-key';
  let answers: Record<string, { noul: unknown }> = {};
  const fetch = mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ answers }), { status: 200 }));
  try {
    for (const value of [undefined, null, -1, 1.01, '0.9']) {
      answers = { authorises_edit: { noul: 0.9 }, needs_note_edit: { noul: 0.9 }, replaces_whole_note: { noul: value } };
      const prediction = await startDecisionRouting({ db: routingDb, userMessage: 'Replace the note', history: [] });
      assert.equal(prediction.decided, false, `score ${String(value)}`);
      assert.equal(prediction.replacesWholeNote, false);
    }
  } finally {
    fetch.mock.restore();
    mutableEnv.DECISION1_ENDPOINT = previousEndpoint;
    mutableEnv.DECISION1_API_KEY = previousKey;
  }
});

test('routing reads current guidance on each turn and remains undecided when a setting is missing', async () => {
  const previousEndpoint = env.DECISION1_ENDPOINT;
  const previousKey = env.DECISION1_API_KEY;
  const previousRows = routingRows;
  mutableEnv.DECISION1_ENDPOINT = 'https://decision.example.invalid';
  mutableEnv.DECISION1_API_KEY = 'test-key';
  const instructions: string[] = [];
  const fetch = mock.method(globalThis, 'fetch', async (_url: Parameters<typeof globalThis.fetch>[0], init?: Parameters<typeof globalThis.fetch>[1]) => {
    const body = JSON.parse(String(init?.body));
    instructions.push(body.questions.authorises_edit.instructions);
    return new Response(JSON.stringify({ answers: {} }), { status: 200 });
  });
  try {
    await startDecisionRouting({ db: routingDb, userMessage: 'Edit', history: [] });
    routingRows = routingRows.map(row => row.scope_value === 'routing-authorises-edit' ? { ...row, content: 'updated fixture' } : row);
    await startDecisionRouting({ db: routingDb, userMessage: 'Edit', history: [] });
    routingRows = routingRows.filter(row => row.scope_value !== 'routing-authorises-edit');
    const prediction = await startDecisionRouting({ db: routingDb, userMessage: 'Edit', history: [] });
    assert.deepEqual(instructions, ['fixture routing-authorises-edit', 'updated fixture']);
    assert.equal(prediction.decided, false);
  } finally {
    fetch.mock.restore();
    routingRows = previousRows;
    mutableEnv.DECISION1_ENDPOINT = previousEndpoint;
    mutableEnv.DECISION1_API_KEY = previousKey;
  }
});

test('an unreadable routing settings store leaves routing undecided without calling the model', async t => {
  const db = new pg.Pool();
  t.after(() => db.end());
  t.mock.method(db, 'query', async () => { throw new Error('Settings unavailable'); });
  const previousEndpoint = env.DECISION1_ENDPOINT;
  const previousKey = env.DECISION1_API_KEY;
  mutableEnv.DECISION1_ENDPOINT = 'https://decision.example.invalid';
  mutableEnv.DECISION1_API_KEY = 'test-key';
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected model request'); });
  try {
    const prediction = await startDecisionRouting({ db, userMessage: 'Edit the note', history: [] });
    assert.equal(prediction.decided, false);
    assert.equal(fetch.mock.callCount(), 0);
  } finally {
    mutableEnv.DECISION1_ENDPOINT = previousEndpoint;
    mutableEnv.DECISION1_API_KEY = previousKey;
  }
});

test('describing what software does is not a writing request, even with a working draft', () => {
  const noteId = '11111111-1111-4111-8111-111111111111';
  const history: ConversationMessage[] = [{ role: 'assistant', content: `Link: /think?noteId=${noteId}` }];
  const idea = 'Its newsletter day today. I was thinking about exploring the tools I built to replace bigger apps.';
  assert.equal(dialogueTurnMode([], idea), 'explore');
  for (const thought of [idea, 'I use it to create diagrams for my blog.', 'The new app can update the note automatically.',
    'The new app can edit and replace clips.', 'My tool can create, edit and update the note automatically.']) {
    assert.equal(requestsWrittenContent(thought), false, thought);
    assert.equal(requestsOpenNoteEdit(history, thought), false, thought);
    assert.equal(chatDraftNoteAction(history, thought), null, thought);
  }
  assert.deepEqual(chatDraftNoteAction(history, `${idea} Now replace the opening paragraph.`), { tool: 'update_note', noteId });
  assert.equal(requestsOpenNoteEdit([], 'Could you please update the note?'), true);
  assert.equal(requestsWrittenContent('I need you to rewrite the introduction.'), true);
});

test('a training opening and its follow-up use spoken Script rules, not a podcast or a programming script', () => {
  const request = '[Viewing image: "Course outline"]\nPlease write a script for a training session today the session if 1 hour, but I want a structured opeining section that covers.';
  assert.equal(commissionsSpokenScript(request, []), true);
  assert.equal(commissionsSpokenScript('write it and I just want a structured section not the full one hour!!!',
    [{ role: 'user', content: request }, { role: 'assistant', content: 'Which section?' }]), true);
  for (const other of ['Write a script to deploy this app.', 'Write a podcast script.', 'Write a Python script.',
    'Should I write a script for the introduction?', 'Write a LinkedIn post promoting the Script.']) {
    assert.equal(commissionsSpokenScript(other, []), false, other);
  }
});

test('merging earlier material into a new script commissions a fresh spoken Script, not an edit of the last draft', () => {
  const request = 'Thanks. Now merge the best parts of both into a new script in think: the result and caveat from the first session and the pilot duration from the second.';
  assert.equal(commissionsSpokenScript(request, []), true);
  const history: ConversationMessage[] = [{ role: 'assistant', content: 'Link: /think?noteId=11111111-1111-4111-8111-111111111111' }];
  assert.deepEqual(chatDraftNoteAction(history, request), { tool: 'create_note_draft' });
  for (const other of ['Combine both sessions into a Python script.', 'Merge the two branches into main.', 'Merge these notes into one summary.']) {
    assert.equal(commissionsSpokenScript(other, []), false, other);
  }
});

test('a task commission is distinct from discussing, listing or explicitly declining tasks', () => {
  for (const command of ['Please create these tasks.', 'Please add that action to Plan as a task.',
    'I asked you to create the task, not summarise it. Do it now.']) {
    assert.equal(requestsTaskCreation(command), true, command);
    assert.equal(excludesTaskCreation(command), false);
  }
  for (const question of ['Create a task list in chat.', 'Create a task template.', 'Should I create a task?',
    'Can you explain how to create a task?', 'Just summarise the briefing. Do not create any tasks.']) {
    assert.equal(requestsTaskCreation(question), false, question);
  }
  assert.ok(excludesTaskCreation('Just summarise the briefing. Do not create any tasks.'));
  assert.equal(excludesTaskCreation('Write the sentence "do not create tasks".'), false);
});

test('an additional commission is distinct from a reference to research in progress', () => {
  assert.deepEqual(additionalDraftWork('Draft a newsletter while Iris is researching.'), { notes: 1, research: false });
  for (const request of ['Draft a newsletter while Iris is researching.', 'Draft the blog. Research is already underway.',
    'Write the article but do not start more research.', 'Write it without asking Iris.']) {
    assert.ok(excludesNewResearch(request), request);
  }
  assert.equal(excludesNewResearch('Write a newsletter and ask Iris to research the figures.'), false);
  assert.deepEqual(additionalDraftWork('Write a newsletter and ask Iris to research the figures.'), { notes: 1, research: true });
  assert.equal(additionalDraftWork('Create two separate blog posts in Think.').notes, 2);
  assert.equal(additionalDraftWork('Write a blog post and a separate LinkedIn post.').notes, 2);
});

test('an exact word count set for a short piece is recognised and checked word for word', () => {
  assert.equal(exactWordRequest('Give the team a friendly greeting in exactly five words.'), 5);
  assert.equal(exactWordRequest('Write a tagline in exactly 12 words'), 12);
  for (const loose of ['Write about five words on the pilot.', 'Write a greeting in exactly 500 words.', 'Keep it short.']) {
    assert.equal(exactWordRequest(loose), undefined, loose);
  }
  assert.equal(wordCount('Hello team, it’s pilot-launch day!'), 6);
  assert.equal(meetsExactWordCount('Hello Pilot team, warm wishes!', 5), true);
  assert.equal(meetsExactWordCount('Here it is:\nHello Pilot team, warm wishes!', 5), true, 'the piece beside a lead-in line');
  assert.equal(meetsExactWordCount('Hello Pilot team, I hope you are well!', 5), false);
});

test('requested note updates cannot be replaced by prose or an unsupported save claim', () => {
  // Phrasings taken from real chats where the edit was missed.
  for (const demand of ['just bloody re-write it!!!', 'so fix it!!!', 'YOU DID NOT REPLACE THE TEXT!!!!', 'completeyl re-write.',
    'i have deleted the sections, do the bloody rewrite and do it properly', "don't worry about 1 & 2, but fix point 3 please",
    'can we just add a line about what the tool allows me to do', 'feel free to add activities for the audience',
    'you need to re-write the intro a little', 'then re-draft it without the link!!!', 'I SAID TO MAKE THIS A SCRIPT + DEMO!!!!']) {
    assert.equal(requestsOpenNoteEdit([], `[Viewing note: "Script" (id:1)] ${demand}`), true, demand);
  }
  for (const piece of ['Then give me the draft.', 'give me a linkedin post i can use to publish this to linkedin']) {
    assert.equal(requestsWrittenContent(piece), true, piece);
    assert.equal(requestsOpenNoteEdit([], `[Viewing note: "Script" (id:1)] ${piece}`), false, piece);
  }
  assert.equal(requestsOpenNoteEdit([], 'Did you update the note?'), false);
  // "ok, do it" follows the destination of the last offer: the open note, or a reply in chat.
  assert.equal(requestsOpenNoteEdit([{ role: 'assistant', content: 'Shall I replace the entire article with this version?' }], 'ok, do it'), true);
  assert.equal(requestsOpenNoteEdit([{ role: 'assistant', content: 'I can show you the full revised text here in chat first.' }], 'ok, do it'), false);
  assert.equal(requestsOpenNoteEdit([], 'Re-write/amend the actual note!!!'), true);
  assert.equal(requestsOpenNoteEdit([], 'Merge the best version and save it with save_output.'), true);
  assert.equal(requestsOpenNoteEdit([], 'Fix the issues you highlighted.'), true);
  assert.equal(requestsOpenNoteEdit([], 'Read-only: do not update the note.'), false);
  assert.equal(requestsOpenNoteEdit([], 'Can you fix this? I mean your last answer, not the note.'), false);
  assert.equal(requestsOpenNoteEdit([], 'Compare these two documents.'), false);
  assert.ok(executionFollowThroughRepair([], 'Update the note', 'Here is the revised article.', new Set(), true));
  assert.equal(executionFollowThroughRepair([], 'Update the note', 'Prepared the edits.', new Set(['propose_note_edit']), true, true), null);
  // On a Podcast episode a saved script edit is the requested write, and a missing write is steered to the stage's own tool.
  assert.equal(episodeStageSaved(new Set(['read_podcast_script', 'update_podcast_script'])), true);
  assert.equal(episodeStageSaved(new Set(['read_podcast_script', 'search_past_chats'])), false);
  const stageRepair = executionFollowThroughRepair([], 'Rewrite the Copilot Fusion script', 'Here is the rewrite.', new Set(), 'propose_note_edit', false, true);
  assert.deepEqual(stageRepair, { episode: true, missingWrite: null, promise: false, missingRead: false });
  assert.match(chatCoreGuidance()['chat-execution-repair'] ?? '', /update_podcast_script after read_podcast_script/);
  for (const claim of ['Done. I have updated the note.', 'Replaced the giveaway answers.', 'I’ve saved the changes.']) {
    assert.equal(unconfirmedNoteEditClaim(claim), true, claim);
  }
  assert.equal(unconfirmedNoteEditClaim('Prepared the edits; the editor will report whether they saved.'), false);
  // Naming the chat window as the place for the copy is a chat-only request; a window that is the subject is not.
  assert.equal(draftRequestedInChat('the location is this bloody window, get on with it'), true);
  assert.equal(draftRequestedInChat('Just put the pitch in this window.'), true);
  assert.equal(draftRequestedInChat('Write a post about this maintenance window.'), false);
  // The chat can be where the replacement text is, not where the answer goes (19 December production session).
  for (const source of ['replace the note with the draft in the chat', 'now replace the note text with the draft you showed in this chat window',
    'overwrite the note with the new draft in this chat']) assert.equal(draftRequestedInChat(source), false, source);
  for (const destination of ['Show me the new version in this chat before you update the note', 'Put the new version in this chat',
    "Don't update the note with the draft in the chat", 'you said you were going to show the new draft in this chat window!!!!']) {
    assert.equal(draftRequestedInChat(destination), true, destination);
  }
});

test('a follow-up to a draft asked for in chat stays in chat; a note action or accepted note offer does not', () => {
  const asked: ConversationMessage[] = [
    { role: 'user', content: 'Please draft a short message about the pilot using the open note, here in chat, not in a note.' },
    { role: 'assistant', content: 'I will put the draft in this conversation and leave the note unchanged.' },
  ];
  for (const followUp of ['Please give me the actual message now.', 'Write the message in full here.', 'go on then',
    'Show me the draft in this chat, using the pilot result in the open note.']) {
    assert.equal(continuesChatDraft(asked, followUp), true, followUp);
  }
  assert.equal(continuesChatDraft([], 'Please give me the actual message now.'), false);
  assert.equal(continuesChatDraft(asked, 'Now update the note with that.'), false);
  assert.equal(continuesChatDraft([{ role: 'user', content: "Explain in chat what's wrong with the intro." },
    { role: 'assistant', content: 'The intro buries the result.' }], 'OK fix those issues'), false);
  assert.equal(continuesChatDraft([...asked, { role: 'user', content: 'Give me the message.' },
    { role: 'assistant', content: 'Here it is.\n\nShall I update the note with this version?' }], 'do it'), false);
  assert.equal(continuesChatDraft([{ role: 'user', content: '[Viewing note: "A" (id:1)]\nDraft it here in chat.' },
    { role: 'assistant', content: 'Here is the draft.' }], '[Viewing note: "B" (id:2)]\nGive me the message.'), false);
});

test('accepting an offered saved-state check requires a read, not speculation or another offer', () => {
  const history: ConversationMessage[] = [{ role: 'assistant', content: 'If you want, I can check the latest revision and tell you whether the property changes are still there.' }];
  assert.ok(executionFollowThroughRepair(history, 'yes', 'Yes, likely. We probably clobbered the pass.', new Set()));
  for (const name of ['load_tools', 'read_skills', 'read_agents', 'search_diagrams', 'list_tasks', 'get_discover_sources', 'read_diagram_versions']) {
    assert.ok(executionFollowThroughRepair(history, 'yes', 'I checked it.', new Set([name]))?.missingRead, name);
  }
  assert.equal(executionFollowThroughRepair(history, 'yes', 'The saved revision contains the updated properties.', new Set(['read_diagram'])), null);
  assert.equal(executionFollowThroughRepair([{ role: 'assistant', content: 'Do you prefer teal?' }], 'yes', 'Teal it is.', new Set()), null);
});

test('promises to execute now receive a bounded repair without treating advice or approval as tool results', () => {
  assert.ok(executionFollowThroughRepair([], 'redo it', 'I’m going to **re-read the current saved diagram** and update it.', new Set()));
  assert.ok(executionFollowThroughRepair([], 'update the note', 'I will update the note.', new Set(['read_note'])));
  assert.equal(executionFollowThroughRepair([], 'What can you do?', 'I can update a note when you ask.', new Set()), null);
  assert.equal(executionFollowThroughRepair([], 'Review this', 'Ariadne is working on a separate candidate.', new Set(['hand_off_to_specialist'])), null);
  const instruction = executionFollowThroughRepair([{ role: 'assistant', content: 'Shall I check the current saved revision?' }], 'yes', 'Yes, likely.', new Set());
  assert.deepEqual(instruction, { episode: false, missingWrite: null, promise: false, missingRead: true });
  const repair = chatCoreGuidance()['chat-execution-repair'] ?? '';
  assert.match(repair, /accepted read is not permission to write/i);
  assert.match(repair, /Do not repeat a mutation/);
});

test('a short follow-up carries the exchange it answers next to it when page material sits between them', async () => {
  const guidance = { ...chatCoreGuidance(), 'chat-recent-exchange': 'fixture latest exchange' };
  const page = { type: 'note', title: 'Walking briefing', detail: 'A long note about walking.' };
  const history: ConversationMessage[] = [
    { role: 'user', content: 'Write me a newsletter.' }, { role: 'assistant', content: 'Which topic?' },
    { role: 'user', content: 'The conclusion is weak.' }, { role: 'assistant', content: 'Shall I rewrite the conclusion?' },
  ];
  const last = async (turns: ConversationMessage[], user: string): Promise<string> =>
    String((await assembleMessages(SYNTHETIC_DIALOGUE_CONTEXT, turns, user, 'general', page, '', guidance)).at(-1)?.content);
  const followUp = await last(history, 'do it');
  assert.ok(followUp.indexOf('A long note') < followUp.indexOf('fixture latest exchange'), 'the exchange follows the page');
  assert.match(followUp, /"userSaid":"The conclusion is weak\."/);
  assert.match(followUp, /"youReplied":"Shall I rewrite the conclusion\?"/);
  assert.doesNotMatch(followUp, /Which topic/);
  assert.ok(followUp.endsWith('do it'));
  assert.doesNotMatch(await last(history, 'x'.repeat(241)), /fixture latest exchange/);
  assert.doesNotMatch(await last([], 'do it'), /fixture latest exchange/);
});

test('review-scope compatibility helpers and model-led prompts preserve the chosen conversational context', async () => {
  const page = { type: 'note', title: 'Walking briefing', detail: 'A source-grounded briefing that resumes after interruptions.' };
  for (const user of ['what do you think?', '[Viewing note: "Walking briefing"]\nwhat do you think?', 'Your thoughts?']) {
    assert.equal(inViewReviewScope(user, page), 'clarify', user);
  }
  assert.equal(dialogueTurnMode([], '[Viewing note: "Walking briefing"]\nwhat do you think?'), 'explore');
  assert.equal(dialogueTurnMode([], '[Viewing note: "Walking briefing"]\nRewrite this sentence.'), 'deliver');
  const question = 'Do you want a quick reaction to the concept or a full review of the specification?';
  const history: ConversationMessage[] = [{ role: 'assistant', content: question }];
  for (const user of ['The latter.', 'Full review please.', 'The second.', 'review']) {
    assert.equal(inViewReviewScope(user, page, history), 'specification');
    const messages = await assembleMessages(SYNTHETIC_DIALOGUE_CONTEXT, history, user, 'general', page, '', chatCoreGuidance());
    assert.match(messages.at(-2)!.content, /Interpret intent from the whole exchange/);
    assert.doesNotMatch(messages.at(-2)!.content, /Current turn:/);
    assert.ok(messages.some(message => message.role === 'assistant' && message.content === question));
    assert.ok(messages.at(-1)!.content.endsWith(user));
  }
  for (const user of ['The former.', 'Just a quick reaction to the concept.', 'Quick concept review.']) {
    assert.equal(inViewReviewScope(user, page, history), 'concept');
  }
  assert.equal(inViewReviewScope('what do you think?', { ...page, detail: 'x'.repeat(200_000) }), 'clarify',
    'large documents must not be read before depth is chosen');
  for (const user of ['Compare this against the earlier specification.', 'What do you think? Search for similar designs.', 'Rewrite this note.', 'What can you do?']) {
    assert.equal(inViewReviewScope(user, page), undefined, user);
  }
  const externalReference = 'Any thoughts on the notes from the Lena call?';
  assert.equal(inViewReviewScope(externalReference, page), undefined,
    'a reference to other saved material is not a review of the open document');
  assert.equal(isDialogueOnlyTurn([], externalReference), false,
    'referenced material must be retrieved before continuing the discussion');
  assert.equal(inViewReviewScope('what do you think?', undefined), undefined);
  assert.equal(inViewReviewScope('Full review of this specification.', page), 'specification');
  assert.equal(inViewReviewScope('Review this.', page), 'specification');
  assert.equal(inViewReviewScope('can you pease review so far, expand on areas that may not make sense and review the language, our guests spoeak bulgarian and spanish, but limited english', page), 'specification');
  assert.equal(inViewReviewScope('Review the language for guests with limited English.', { ...page, title: 'House Manual' }), 'specification');
  assert.equal(inViewReviewScope('A quick concept review.', page), 'concept');
  assert.equal(inViewReviewScope('Review this in full.', page), 'specification');
  assert.equal(inViewReviewScope('review', page, [
    { role: 'assistant', content: 'Do you want a quick reaction, or a detailed review of the document?' },
  ]), 'specification');
  for (const scope of ['concept', 'specification'] as const) {
    const agreed: ConversationMessage[] = [
      { role: 'user', content: `[Viewing note: "Walking briefing"]\nA ${scope === 'concept' ? 'quick concept' : 'full'} review please.` },
      { role: 'assistant', content: 'Understood. I will keep to that depth.' },
    ];
    assert.equal(inViewReviewScope('What do you think?', page, agreed), scope, 'use the review depth already chosen');
    const id = '123e4567-e89b-12d3-a456-426614174000';
    const identified: ConversationMessage[] = [
      { role: 'user', content: `[Viewing note: "Original title" (id:${id})]\nA ${scope === 'concept' ? 'quick concept' : 'full'} review please.` },
    ];
    assert.equal(inViewReviewScope('What do you think?', { ...page, id }, identified), scope);
    assert.equal(inViewReviewScope('What do you think?', { ...page, id: 'different', title: 'Original title' }, identified), 'clarify');
    assert.equal(inViewReviewScope('What do you think?', { ...page, title: 'Another document' }, agreed), 'clarify',
      'a depth choice for a different document is not carried over blindly');
  }
  assert.equal(inViewReviewScope('The latter. Search for comparisons as well.', page, history), undefined,
    'an additional evidence request must not be suppressed by a short-answer prefix');
  assert.equal(inViewReviewScope('A quick concept review, then save a copy.', page, history), undefined,
    'an explicit authorised action must not be suppressed by a depth-only response');
  assert.equal(dialogueRepairInstruction([], 'what do you think?', question, 'clarify'), null);
  assert.ok(dialogueRepairInstruction([], 'what do you think?', 'It is good. Build a runtime design next.', 'clarify'));
  assert.equal(dialogueRepairInstruction(history, 'The latter.', 'Detailed critique. '.repeat(200), 'specification'), null,
    'a requested full review must not be shortened back into an interview');
});

test('casual conversation and runtime questions do not search saved records', () => {
  for (const message of ['are you working', 'why did that take so long?', 'do you have a personality?', '[Viewing note: "Untitled"]\nhello']) {
    assert.equal(isDialogueOnlyTurn([], message), true, message);
  }
  for (const message of ['Find my personality notes.', 'Are you working on the project tasks?', 'Review the boiler instructions.']) {
    assert.equal(isDialogueOnlyTurn([], message), false, message);
  }
  assert.equal(isDialogueOnlyTurn([{ role: 'assistant', content: 'Save the agreed note now?' }], 'yes'), false,
    'an action confirmation must retain its tools');
});

for (const persona of personas) {
  test(`${persona}: turn policy follows legacy instructions AND previous replies`, async () => {
    const history: ConversationMessage[] = [
      { role: 'user', content: 'I am exploring a synthetic reporting design.' },
      { role: 'assistant', content: 'Should we optimise for reviewers or the coding agent?' },
    ];
    const latest = 'The coding agent, but I still need to review it.';
    const standing = 'Always deliver a full finished specification before asking anything.';
    const skillContext = persona === 'blog_post' ? skillInstructions(blogSkill) : '';
    const guidance = chatCoreGuidance();
    const messages = await assembleMessages(SYNTHETIC_DIALOGUE_CONTEXT, history, latest, persona, undefined, [standing, skillContext].filter(Boolean).join('\n\n'), guidance);
    assert.ok(messages[0]?.content.includes(standing));
    assert.deepEqual(messages.slice(1, -2), history, 'retain the actual prior question and user context');
    assert.deepEqual(messages.at(-2), { role: 'system', content: buildDialogueTurnPrompt(history, latest, undefined, persona, guidance) });
    assert.deepEqual(messages.at(-1), { role: 'user', content: latest });
    assert.equal(messages.filter(message => message.content.includes('## Dialogue turn contract')).length, 1);
    assert.ok(!messages[0]?.content.includes('it is fine to run longer'));
    assert.ok(!messages[0]?.content.includes('A missing question is not missing information'));
    for (const prompt of [messages[0]!.content, assembleSmallTalkMessages([], latest, persona, skillContext, '', guidance)[0]!.content]) {
      assert.match(prompt, /Do not open with reflexive praise/);
      assert.match(prompt, /Do not invent a connection, shared argument, causal relationship or benefit/);
      assert.match(prompt, /without suppressing your warmth, curiosity or occasional dry wit/);
      if (persona === 'blog_post') {
        assert.match(prompt, /do not assume they need one overarching thesis/);
        assert.match(prompt, /product addresses an incident without evidence/);
      }
    }
  });
}

const workingFacts = (text: string) => JSON.parse(text.slice(text.lastIndexOf('\n\n') + 2)) as Record<string, unknown>;

test('working state sends only the facts present, each with its own wording', () => {
  const text = buildWorkingState({ date: '2026-12-21', decisions: { decided: ['Use the synthetic schema'], open: [], dismissed: [] } },
    chatCoreGuidance(), undefined, 'working');
  assert.deepEqual(workingFacts(text), { date: '2026-12-21', decisions: { decided: ['Use the synthetic schema'] } });
  assert.match(text, /^## Working state for this turn/);
  assert.match(text, /date is the current UK date/);
  assert.match(text, /decided — agreed with the user/);
  for (const absent of [/open — still need/, /dismissed — the user removed/, /loadedWebBuild is/, /backgroundWork is/, /readRecord lists/]) {
    assert.doesNotMatch(text, absent);
  }
});

test('working state keeps the newest read-record entries that fit its budget and counts the rest', () => {
  const items: ReadRecordFactItem[] = Array.from({ length: 60 }, (_, index) => ({
    kind: 'note', id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, title: `Synthetic note ${index}`,
    completeness: 'partial', unit: 'chars', amountRead: 4_000, total: 12_000, lastReadAt: '2026-12-21T10:00:00.000Z',
  }));
  const text = buildWorkingState({ date: '2026-12-21', readRecord: { total: 75, items } }, chatCoreGuidance(), undefined, 'working');
  const record = workingFacts(text).readRecord as { total: number; items: ReadRecordFactItem[]; notShown: number };
  assert.ok(record.items.length > 0 && record.items.length < items.length, `${record.items.length} entries shown`);
  assert.deepEqual(record.items, items.slice(0, record.items.length), 'the newest entries, unchanged');
  assert.equal(record.total, 75);
  assert.equal(record.notShown, 75 - record.items.length);
  assert.ok(textTokens(text) <= CONTEXT_LAYER_BUDGETS.working);
  assert.match(text, /readRecord lists what you have read/);
  assert.doesNotMatch(text, /could not be loaded/);
});

test('an unavailable read record is reported as unavailable, never as empty', () => {
  const text = buildWorkingState({ date: '2026-12-21', readRecord: { unavailable: true } }, chatCoreGuidance(), undefined, 'working');
  assert.deepEqual(workingFacts(text).readRecord, { unavailable: true });
  assert.match(text, /The read record could not be loaded for this turn/);
  assert.doesNotMatch(text, /readRecord lists/);
});

test('the working state is its own system message directly before the user message', async () => {
  const guidance = chatCoreGuidance();
  const history: ConversationMessage[] = [{ role: 'user', content: 'Earlier synthetic question.' }, { role: 'assistant', content: 'Earlier answer.' }];
  const working = buildWorkingState({ date: '2026-12-21', loadedWebBuild: 'synthetic-build' }, guidance, undefined, 'working');
  const messages = await assembleMessages(SYNTHETIC_DIALOGUE_CONTEXT, history, 'What did we decide?', 'general', undefined, '', guidance,
    true, undefined, working);
  assert.deepEqual(messages.slice(1, 3), history);
  assert.match(messages.at(-3)!.content, /## Dialogue turn contract/);
  assert.deepEqual(messages.at(-2), { role: 'system', content: working });
  assert.equal(messages.at(-1)?.role, 'user');
  assert.ok(!messages[0]!.content.includes(working), 'the stable system prompt stays free of per-turn facts');

  const separate = assembleSmallTalkMessages(history, 'hello', 'general', '', working, guidance, undefined, true);
  assert.deepEqual(separate.at(-2), { role: 'system', content: working });
  assert.ok(!separate[0]!.content.includes(working));
  const inline = assembleSmallTalkMessages(history, 'hello', 'general', '', working, guidance, undefined, false);
  assert.ok(inline[0]!.content.includes(working), 'with the flag off the facts stay in the system prompt');
  assert.equal(inline.length, separate.length - 1);
});

test('policy encourages a natural, varied conversation without imposing a fixed reply length', () => {
  const policy = buildDialogueTurnPrompt([], '', undefined, 'general', chatCoreGuidance());
  assert.match(policy, /ask when the user's answer would change what you recommend/i);
  assert.match(policy, /vary your turns instead of repeating an observation-plus-question template/i);
  assert.match(policy, /never impose a fixed length or force a question/i);
  assert.doesNotMatch(policy, /At most four sentences and 100 words/);
  assert.match(policy, /use the user's answer explicitly to narrow or change the reasoning/);
  assert.match(policy, /Do not manufacture an endless interview/);
  assert.match(policy, /never ask a question merely to prove you are conversational/);
  assert.match(policy, /material ambiguity or risk/);
  assert.match(policy, /does not relax evidence requirements or tool permissions/);
});

test('brainstorming replaces interview pacing with a two-way session that holds the thread', () => {
  const guidance = chatCoreGuidance();
  const brainstorm = buildDialogueTurnPrompt([], 'I want to explore token economics', undefined, 'brainstorming', guidance);
  const general = buildDialogueTurnPrompt([], 'I want to explore token economics', undefined, 'general', guidance);
  assert.doesNotMatch(brainstorm, /At most four sentences and 100 words/);
  assert.doesNotMatch(brainstorm, /approval demo/);
  assert.match(brainstorm, /BRAINSTORM TOGETHER/);
  assert.match(brainstorm, /keep the user's original question or goal in view/);
  assert.match(brainstorm, /Do not echo or restate/);
  assert.match(brainstorm, /No more questions, draft it/, 'delivery exceptions remain');
  assert.match(general, /no fixed sentence or word limit/i);
  assert.doesNotMatch(general, /Maximum 100 words|Stay under 100 words/);
  assert.doesNotMatch(general, /BRAINSTORM TOGETHER/);
  for (const prompt of [brainstorm, general]) assert.match(prompt, /dictated by voice and transcribed/);
});

test('policy preserves correction, humour and direct-delivery exceptions', () => {
  const policy = buildDialogueTurnPrompt([], '', undefined, 'general', chatCoreGuidance());
  assert.match(policy, /If the user corrects you, update the premise/);
  assert.match(policy, /brief dry wit/);
  assert.match(policy, /no defensive joke/);
  assert.match(policy, /No more questions, draft it/);
  assert.match(policy, /clear factual question, comparison, rewrite, summary, edit/);
  assert.match(policy, /Once enough is settled/);
});

test('dialogue policy reads editable guidance and refuses to generate from missing settings', () => {
  const guidance = chatCoreGuidance();
  const customized = { ...guidance, 'dialogue-mode-deliver': 'Use the configured delivery mode.' };
  assert.match(buildDialogueTurnPrompt([], '', 'deliver', 'general', customized), /Use the configured delivery mode\./);
  assert.throws(() => buildDialogueTurnPrompt([], '', 'deliver', 'general', {}), /Required dialogue guidance/);
});

test('latest explicit delivery intent stays unchanged, including attached reference context', async () => {
  const request = 'Generate the specification from what we agreed. No more questions.';
  const messages = await assembleMessages(SYNTHETIC_DIALOGUE_CONTEXT, [], request, 'general',
    { type: 'document', title: 'Synthetic reference', detail: 'Screen IDs must remain stable.' }, '', chatCoreGuidance());
  const latest = messages.at(-1)!;
  assert.equal(latest.role, 'user');
  assert.ok(latest.content.endsWith(request));
  assert.ok(latest.content.includes('Screen IDs must remain stable.'));
  assert.equal(messages.at(-2)?.content, buildDialogueTurnPrompt([], request, undefined, 'general', chatCoreGuidance()));
});

test('high-confidence turn hints distinguish exploration, answered questions, delivery and correction', () => {
  const history: ConversationMessage[] = [{ role: 'assistant', content: 'Is the main consumer a reviewer or Copilot?' }];
  for (const message of ['Help me think this through.', 'What if every node were an agent?', 'I want to explore this design.']) {
    assert.equal(dialogueTurnMode([], message), 'explore', message);
  }
  for (const message of ['Rewrite this sentence.', 'Now draft an introduction.', 'We agreed YAML. Give me a small example.', 'Help me design a screen; no more questions.']) {
    assert.equal(dialogueTurnMode(history, message), 'deliver', message);
    assert.equal(dialogueRepairInstruction(history, message, 'Text '.repeat(160)), null, 'never impose interview pacing on a deliverable');
  }
  assert.equal(dialogueTurnMode(history, 'The latter.'), 'follow-up');
  assert.equal(dialogueTurnMode(history, 'What is YAML?'), 'unspecified', 'new factual question is not an interview answer');
  assert.equal(dialogueTurnMode(history, 'Thanks.'), 'unspecified', 'acknowledgement should not restart an interview');
  assert.equal(dialogueTurnMode(history, 'No, you are missing it. Stop writing essays.'), 'correction');
  assert.equal(dialogueTurnMode([], 'Unrecognised wording.'), 'unspecified', 'do not invent high-confidence intent');
  for (const message of ['What if every node were an agent?', 'Help me think through the concept.', 'The latter.']) {
    assert.ok(isDialogueOnlyTurn(history, message), message);
  }
  for (const message of ['Help me think through the concept; save a copy of the agreed outline.',
    'The latter, and save the design.', 'Search the earlier notes before we discuss this.',
    'Help me think through it using the previous specification.', 'Read the complete specification.',
    'What do you think of my schedule?', 'Help me think through the feedback from that meeting.']) {
    assert.ok(!isDialogueOnlyTurn(history, message), message);
  }
});

test('exploration and follow-ups are not mechanically rewritten into short interview turns', () => {
  const user = 'Help me think through a design.';
  assert.equal(dialogueRepairInstruction([], user, 'That choice is settled. Use the simpler contract.'), null);
  assert.equal(dialogueRepairInstruction([], user, 'Who reads it?'), null);
  assert.equal(dialogueRepairInstruction([], user, 'Who reads it?**'), null, 'markdown is not post-question reasoning');
  assert.equal(dialogueRepairInstruction([], user, 'Detail '.repeat(112)), null);
  assert.equal(dialogueRepairInstruction([], user, 'Who reads it? If it is an agent then here is the full implementation.'), null);
  assert.equal(dialogueRepairInstruction([], user, 'Who reads it? That changes the design.'), null);
  assert.equal(dialogueRepairInstruction([], user, 'Who reads it? What do they need?'), null);
  assert.equal(dialogueRepairInstruction([], user, 'The next consequential choice is whether this is UI or domain behaviour.'), null);
  assert.equal(dialogueRepairInstruction([], user, 'The useful question is whether readers want news or useful experiments.'), null);
  assert.equal(dialogueTurnMode([{ role: 'assistant', content: 'The useful question is whether readers want news or useful experiments.' }],
    'Hands-on Azure architects need experiments.'), 'follow-up');
  assert.equal(dialogueRepairInstruction([], 'Write the complete design now.', 'Detail '.repeat(200)), null);
  assert.equal(dialogueRepairInstruction([], 'No, stop writing essays.', 'Detail '.repeat(100)), 'dialogue-repair-correction');
});

test('fixture checks reject essays, interrogation and repeated known facts without requiring a question', () => {
  const expected = { mode: 'explore' as const, maxWords: 110 };
  assert.deepEqual(dialogueFindings('A schema makes this checkable.', expected), [], 'an exploratory reply need not end in a question');
  assert.deepEqual(dialogueFindings('A schema makes this checkable. **Which failure must the screen prevent?**', expected), []);
  assert.deepEqual(dialogueFindings(`${'Details '.repeat(120)}What matters?`, expected), [],
    'exploration is not rejected by a fixed word count');
  assert.ok(dialogueFindings('## Proposed design\nA schema. What matters?', expected).includes('essay headings during exploration'));
  assert.ok(dialogueFindings('What matters? Who reads it?', expected).some(f => f.includes('interrogation')));
  assert.ok(dialogueFindings('Would you like me to draft it?', expected).some(f => f.includes('generic offer')));
  assert.ok(dialogueFindings('Done. Anything else?', { mode: 'deliver', maxWords: 30 }).some(f => f.includes('unnecessary question')));
  assert.ok(dialogueFindings('Who is the audience?', { ...expected, avoids: /who.*audience/i }).some(f => f.includes('known information')));
});

test('regression corpus covers multi-turn narrowing, delivery, short answers, sarcasm and corrections', () => {
  assert.ok(DIALOGUE_SCENARIOS.some(s => s.id === 'rtr-specification' && s.turns.length >= 3));
  assert.ok(DIALOGUE_SCENARIOS.some(s => s.id === 'newsletter-intent' && s.turns.length >= 3));
  assert.ok(DIALOGUE_SCENARIOS.some(s => s.id === 'brainstorming-challenge' && s.turns.length >= 2));
  assert.ok(DIALOGUE_SCENARIOS.some(s => s.id === 'short-answer' && s.history?.length === 2));
  for (const id of ['direct-edit', 'clear-comparison', 'playful-sarcasm', 'frustrated-correction', 'complete-context']) {
    assert.ok(DIALOGUE_SCENARIOS.some(s => s.id === id), `missing ${id}`);
  }
});

test('a conditioned guidance section is sent only on turns its header matches, and other bracketed lines stay text', () => {
  const text = 'Always first.\n[family: podcast; page: note]\nPodcast or note.\n[always]\nAlways last.';
  const without = 'Always first.\nAlways last.';
  const withSection = 'Always first.\nPodcast or note.\nAlways last.';
  assert.deepEqual(selectGuidance(text, { families: new Set(['web']) }), { text: without, conditioned: [], dropped: 1,
    sections: [{ when: 'family: podcast; page: note', kept: false, preview: 'Podcast or note.' }] });
  assert.deepEqual(selectGuidance(text, { families: new Set(['podcast']) }), { text: withSection, conditioned: ['Podcast or note.'], dropped: 0,
    sections: [{ when: 'family: podcast; page: note', kept: true, preview: 'Podcast or note.' }] });
  assert.equal(selectGuidance(text, { page: ' Note ', families: new Set() }).text, withSection, 'the conditions in one header are alternatives');
  assert.equal(selectGuidance(text, { persona: 'general' }).text, withSection, 'every family matches while routing is undecided');
  assert.deepEqual(selectGuidance(text), { text: withSection, conditioned: [], dropped: 0, sections: [] }, 'without a turn every section is kept');
  assert.equal(selectGuidance('A\r\n[family: podcast]\r\nB\r\n[always]\r\nC', { families: new Set() }).text, 'A\r\nC');

  const personas = '[persona: brainstorming]\nBrainstorm.\n[persona: general]\nGeneral.';
  assert.equal(selectGuidance(personas, { persona: 'brainstorming' }).text, 'Brainstorm.');
  assert.equal(selectGuidance(personas, {}).text, 'General.', 'no persona is general');
  const tools = '[tools: create_task]\nTasks.';
  assert.equal(selectGuidance(tools, { families: new Set(), tools: name => name === 'create_task' }).text, 'Tasks.');
  assert.equal(selectGuidance(tools, { families: new Set() }).text, '');
  assert.equal(selectGuidance(tools, {}).text, 'Tasks.');

  for (const line of ['[when: workstream]', '[family:]', '[family: ,]', '[family: knowledge; colour: blue]', '[Note]', '- [family: podcast]']) {
    const plain = `${line}\nKept.`;
    assert.equal(selectGuidance(plain, { families: new Set() }).text, plain, `${line} is ordinary text`);
  }
  const untouched = '  Leading and trailing space.  \n\n\n\nGap kept.\n';
  assert.equal(selectGuidance(untouched, { families: new Set() }).text, untouched, 'text without a header is returned unchanged');
});

test('selecting chat guidance is idempotent, leaves chat-tool-usage to its own grammar and reports emptied entries', () => {
  const raw = {
    'chat-podcast-outside-prep': '[family: podcast]\nPodcast rule.',
    'chat-tool-usage': '[tools: create_task]\nTask rule.',
    'chat-corrections': 'Plain rule.',
    'chat-unseen-references': '',
  };
  const selected = selectChatGuidance(raw, { families: new Set(['knowledge']) });
  assert.equal(selected['chat-podcast-outside-prep'], '');
  assert.equal(selected['chat-tool-usage'], raw['chat-tool-usage']);
  assert.equal(selected['chat-corrections'], 'Plain rule.');
  assert.equal(selectedAway(selected, 'chat-podcast-outside-prep'), true);
  assert.equal(selectedAway(selected, 'chat-unseen-references'), false, 'an entry that is simply empty keeps its heading');
  assert.deepEqual(guidanceSelectionRecord(selected), { kept: 0, dropped: 1,
    sections: [{ entry: 'chat-podcast-outside-prep', when: 'family: podcast', kept: false, preview: 'Podcast rule.' }] });
  assert.equal(selectChatGuidance(selected, { families: new Set(['podcast']) }), selected, 'selected guidance is not selected again');
  assert.equal(selectChatGuidance(selected), selected);
  assert.deepEqual(guidanceSelectionRecord(raw), { kept: 0, dropped: 0, sections: [] });
});

test('migration 265 conditions shipped chat guidance without changing it when selection is off', async () => {
  const migration = readFileSync(new URL('../src/db/migrations/265_chat_guidance_conditions.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const statements = [...migration.matchAll(/SET content = \$new\$([\s\S]*?)\$new\$,[\s\S]*?scope_value = '([^']+)'[\s\S]*?AND content = \$old\$([\s\S]*?)\$old\$;/g)];
  assert.equal(statements.length, 6);
  const words = (text: string): string[] => text.split(/\s+/).filter(Boolean).sort();
  for (const [, next, id, old] of statements) {
    const sent = selectGuidance(next!).text;
    if (id === 'dialogue-policy-template') assert.deepEqual(words(sent), words(old!), 'the template only moves the note-edit sentences');
    else assert.equal(sent, old, `${id} is sent as shipped when selection is off`);
  }

  const raw = chatCoreGuidance();
  const message = 'What do you make of this?';
  const plain = await assembleMessages(SYNTHETIC_DIALOGUE_CONTEXT, [], message, 'general', undefined, '', raw, false);
  const dialogueGuidance = selectChatGuidance(raw, { persona: 'general', families: new Set() });
  const dialogue = await assembleMessages(SYNTHETIC_DIALOGUE_CONTEXT, [], message, 'general', undefined, '', dialogueGuidance, false);
  const header = /^\[(?:always|page|persona|family|tools)\b/im;
  for (const messages of [plain, dialogue]) assert.ok(messages.every(m => !header.test(m.content)), 'no header line is sent');
  assert.match(plain[0]!.content, /## Podcast planning outside Podcast Prep/);
  assert.doesNotMatch(dialogue[0]!.content, /## Podcast planning outside Podcast Prep/, 'an entry the turn leaves out loses its heading');
  assert.doesNotMatch(dialogue[0]!.content, /## Weighing sources and surfacing connections/);
  assert.doesNotMatch(dialogue[0]!.content, /## How to actually think, not just retrieve/, 'migration 266 sends it only when a record-returning family is routed');
  assert.equal(guidanceSelectionRecord(dialogueGuidance).kept, 0);
  assert.ok(guidanceSelectionRecord(dialogueGuidance).dropped > 0);

  const contract = (messages: ConversationMessage[]): string => messages.at(-2)!.content;
  assert.match(contract(plain), /An accepted note-edit batch is queued/);
  assert.match(contract(plain), /An editorial Spark is private/);
  assert.doesNotMatch(contract(dialogue), /An accepted note-edit batch is queued|An editorial Spark is private/);
  assert.match(contract(dialogue), /Execution follow-through/);
  const noteEdit = buildDialogueTurnPrompt([], 'Tighten the intro.', undefined, 'general',
    selectChatGuidance(raw, { page: 'note', families: new Set(['note_edit']) }));
  assert.match(noteEdit, /An accepted note-edit batch is queued[\s\S]*An editorial Spark is private/);
  for (const text of [contract(plain), contract(dialogue), noteEdit]) assert.doesNotMatch(text, /\{\{(?:pacing|example)\}\}/);

  const manifest = new ContextManifest();
  const knowledge = selectChatGuidance(raw, { persona: 'general', families: new Set(['knowledge']) });
  const knowledgeMessages = await assembleMessages(SYNTHETIC_DIALOGUE_CONTEXT, [], 'What do my notes say about pricing?', 'general', undefined, '', knowledge, false, manifest);
  assert.match(knowledgeMessages[0]!.content, /## How to actually think, not just retrieve\n[\s\S]*Use the conversation history/);
  const guidanceBlocks = new Set(['identity', 'voice', 'corrections', 'tone-and-intent', 'evidence-calibration', 'unseen-references',
    'formatting', 'constructive-challenge', 'tool-and-reasoning-rules', 'conflict-authority', 'dialogue-contract']);
  const situational = manifest.summary().items.filter(item => item.layer === 'situational' && guidanceBlocks.has(item.source));
  assert.ok(situational.some(item => item.source === 'tool-and-reasoning-rules'));
  const sentText = knowledgeMessages.map(m => m.content).join('\n');
  assert.equal(situational.reduce((total, item) => total + item.chars, 0),
    conditionedGuidance(knowledge).filter(part => sentText.includes(part)).reduce((total, part) => total + part.length, 0),
    'every kept section that is sent is measured as situational guidance');
});

test('a document longer than the page budget is sent as its outline and relevant passages, naming the read for the rest', async () => {
  const filler = 'Ordinary filler describing the section in some detail. '.repeat(6);
  const section = (heading: string, subject: string): string =>
    [`## ${heading}`, ...Array.from({ length: 80 }, (_, i) => `Paragraph ${i} about ${subject}. ${filler}`)].join('\n\n');
  const detail = ['# Launch plan', section('Audience', 'listeners and reach'), section('Pricing', 'subscription pricing tiers'),
    section('Risks', 'delivery risks')].join('\n\n');
  const question = 'What does it say about the pricing tiers?';
  const pageBlock = (messages: ConversationMessage[]): string => {
    const sent = messages.at(-1)!.content;
    return sent.slice(0, sent.indexOf('\n\n---\n\n'));
  };
  const keyDescriptor = Object.getOwnPropertyDescriptor(env, 'AZURE_OPENAI_API_KEY')!;
  Object.defineProperty(env, 'AZURE_OPENAI_API_KEY', { value: undefined, configurable: true });
  try {
    const result: { shortened?: PageShortening | undefined } = {};
    const shortened = pageBlock(await assembleMessages(SYNTHETIC_DIALOGUE_CONTEXT, [], question, 'general',
      { type: 'note', title: 'Launch plan', detail }, '', chatCoreGuidance(), false, undefined, '', {},
      { budget: CONTEXT_LAYER_BUDGETS.page, reserved: 0, recordId: 'note-1', result }));
    assert.ok(textTokens(detail) > CONTEXT_LAYER_BUDGETS.page);
    assert.ok(result.shortened !== undefined);
    assert.ok(result.shortened.room >= CONTEXT_LAYER_BUDGETS.page / 2);
    assert.ok(textTokens(shortened) <= result.shortened.room);
    assert.match(shortened, /Outline of the whole document[^\n]*\n# Launch plan\n## Audience\n## Pricing\n## Risks\n/);
    assert.match(shortened, /Paragraph \d+ about subscription pricing tiers/);
    assert.match(shortened, /\[\.\.\.\]/);
    assert.match(shortened, /longer than the room for the page/);
    const fact = JSON.parse(shortened.split('\n').find(line => line.startsWith('{"contentInContext"'))!);
    assert.equal(fact.contentInContext, 'partial');
    assert.ok(fact.sentChars < fact.totalChars);
    assert.deepEqual(fact.readWith, { tool: 'read_knowledge_record', kind: 'note', id: 'note-1', fullDocument: true });

    const short = { type: 'note', title: 'Launch plan', detail: section('Pricing', 'subscription pricing tiers').slice(0, 2_000) };
    const whole: { shortened?: PageShortening | undefined } = {};
    const sentWhole = pageBlock(await assembleMessages(SYNTHETIC_DIALOGUE_CONTEXT, [], question, 'general', short, '', chatCoreGuidance(),
      false, undefined, '', {}, { budget: CONTEXT_LAYER_BUDGETS.page, reserved: 0, recordId: 'note-1', result: whole }));
    assert.equal(whole.shortened, undefined);
    assert.ok(sentWhole.includes(short.detail));
    assert.doesNotMatch(sentWhole, /contentInContext|Outline of the whole document/);

    const unbudgeted = pageBlock(await assembleMessages(SYNTHETIC_DIALOGUE_CONTEXT, [], question, 'general',
      { type: 'note', title: 'Launch plan', detail }, '', chatCoreGuidance(), false));
    assert.ok(unbudgeted.includes(detail), 'without a page budget the document is sent whole, as before');
  } finally {
    Object.defineProperty(env, 'AZURE_OPENAI_API_KEY', keyDescriptor);
  }
});

test('under a page budget, recalled chats and then the lowest-ranked retrieval matches give way to the document, with a notice', async () => {
  const plan = (count: number): string => ['# Launch plan', ...Array.from({ length: count },
    (_, i) => `Paragraph ${i} of the launch plan sets out pricing, audiences and timing in ordinary detail.`)].join('\n\n');
  let count = 300;
  while (textTokens(plan(count)) < CONTEXT_LAYER_BUDGETS.page - 2_500) count += 5;
  const ragItems: ContentItem[] = Array.from({ length: 8 }, (_, i) => ({
    id: `match-${i + 1}`, source: 'cms-blog', sourceId: `match-${i + 1}`, title: `Retrieved match ${i + 1}`,
    summary: `Background match ${i + 1} about pricing.`, body: `Match ${i + 1} discusses pricing tiers at length. `.repeat(60),
    publishedAt: '2026-01-05T00:00:00Z', indexedAt: '2026-01-05T00:00:00Z', projectContext: 'Launch', metadata: {}, tags: [],
  }));
  const memoryItems: MemoryItem[] = Array.from({ length: 3 }, (_, i) => ({
    sessionId: `chat-${i + 1}`, sessionTitle: `Earlier chat ${i + 1}`, role: 'user',
    content: `Recalled remark ${i + 1} about pricing. `.repeat(20), createdAt: '2026-01-04T00:00:00Z',
  }));
  const context = { ...SYNTHETIC_DIALOGUE_CONTEXT, ragItems, ragQuery: 'pricing tiers', memoryItems };
  const send = async (guidance: ChatGuidance, detail: string) => {
    const result: NonNullable<PageSendOptions['result']> = {};
    const sent = (await assembleMessages(context, [], 'What does the plan say about pricing?', 'general',
      { type: 'note', title: 'Launch plan', detail }, '', guidance, false, undefined, '', {},
      { budget: CONTEXT_LAYER_BUDGETS.page, reserved: 0, recordId: 'note-1', result })).at(-1)!.content;
    return { result, block: sent.slice(0, sent.indexOf('\n\n---\n\n## The user\'s message')) };
  };
  const lastMatch = new RegExp(`Title: Retrieved match ${ragItems.length}\\n`);
  const keyDescriptor = Object.getOwnPropertyDescriptor(env, 'AZURE_OPENAI_API_KEY')!;
  Object.defineProperty(env, 'AZURE_OPENAI_API_KEY', { value: undefined, configurable: true });
  try {
    const fitted = await send(chatCoreGuidance(), plan(count));
    const withheld = fitted.result.withheld;
    assert.ok(withheld !== undefined, 'background that does not fit is left out');
    assert.equal(fitted.result.shortened, undefined, 'the document is sent whole');
    assert.ok(fitted.block.includes(plan(count)));
    assert.equal(withheld.pastChats, memoryItems.length, 'recalled chats are left out before any retrieval match');
    assert.ok(withheld.knowledgeBase >= 1 && withheld.knowledgeBase < ragItems.length);
    assert.doesNotMatch(fitted.block, /Recalled remark/);
    assert.match(fitted.block, /Title: Retrieved match 1\n/, 'the best-ranked match is kept');
    assert.doesNotMatch(fitted.block, lastMatch, 'the lowest-ranked match is left out first');
    assert.ok(fitted.block.includes(chatCoreGuidance()['chat-page-budget']!));
    const fact = JSON.parse(fitted.block.split('\n').find(line => line.startsWith('{"backgroundLeftOut"'))!);
    assert.deepEqual(fact.backgroundLeftOut, { ...withheld, searchWith: ['search_knowledge_base', 'search_past_chats'] });
    assert.ok(fitted.result.tokens! <= CONTEXT_LAYER_BUDGETS.page);

    const unworded = await send({ ...chatCoreGuidance(), 'chat-page-budget': '' }, plan(count));
    assert.equal(unworded.result.withheld, undefined, 'without the wording nothing is left out');
    assert.ok(unworded.result.shortened !== undefined, 'the document gives way instead');
    assert.match(unworded.block, /Recalled remark 3/);
    assert.match(unworded.block, lastMatch);
    assert.doesNotMatch(unworded.block, /backgroundLeftOut/);

    const roomy = await send(chatCoreGuidance(), plan(20));
    assert.equal(roomy.result.withheld, undefined, 'background that fits is sent whole');
    assert.match(roomy.block, /Recalled remark 3/);
    assert.match(roomy.block, lastMatch);
    assert.doesNotMatch(roomy.block, /backgroundLeftOut/);
  } finally {
    Object.defineProperty(env, 'AZURE_OPENAI_API_KEY', keyDescriptor);
  }
});
