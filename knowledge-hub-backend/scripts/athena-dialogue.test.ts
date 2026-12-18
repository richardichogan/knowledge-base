import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { assembleMessages, assembleSmallTalkMessages } from '../src/ai/contextBuilder.js';
import { activeTopicHistory, excludeUnrelatedPage, excludeUnrelatedWorkstream, startRoutingShadow, topicShiftInstruction } from '../src/ai/routingShadow.js';
import { env } from '../src/config/env.js';
import { DIALOGUE_POLICY_PROMPT, buildDialogueTurnPrompt, dialogueRepairInstruction, dialogueTurnMode, draftRequestedInChat, episodeStageSaved, executionFollowThroughRepair, inViewReviewScope, isDialogueOnlyTurn, requestsOpenNoteEdit, unconfirmedNoteEditClaim } from '../src/ai/dialoguePolicy.js';
import { DIALOGUE_SCENARIOS, SYNTHETIC_DIALOGUE_CONTEXT, dialogueFindings } from './athena-dialogue-fixtures.js';
import { chatCoreGuidance } from './fixtures/chatCoreGuidance.js';
import { blogSkill } from './skill-test-fixture.js';
import { skillInstructions } from '../src/ai/skillConfig.js';
import type { AthenaPersona, ConversationMessage } from '../src/types/aiContext.js';

const mutableEnv: { -readonly [K in keyof typeof env]: (typeof env)[K] } = env;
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
  const messages = await assembleMessages(SYNTHETIC_DIALOGUE_CONTEXT, active, 'What have we learned over the last few days/week?', 'general', undefined, guidance);
  assert.ok(messages[0]?.content.includes(guidance));
  assert.deepEqual(messages.slice(1, -2), []);
  assert.equal(messages.at(-1)?.content, 'What have we learned over the last few days/week?');
  assert.equal(history.length, 3);
  assert.equal(activeTopicHistory(history, topicShiftInstruction(0.0019)), history);
  assert.equal(activeTopicHistory(history, topicShiftInstruction(undefined)), history);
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
    const result = await startRoutingShadow({
      userMessage: 'A different topic',
      history: [{ role: 'user', content: 'Earlier design work' }],
      onLongTask: () => { promoted = true; },
    });
    assert.match(result.topicShift, /Decision-1 identified a new topic/);
    assert.equal(promoted, true);
  } finally {
    fetch.mock.restore();
    mutableEnv.DECISION1_ENDPOINT = previousEndpoint;
    mutableEnv.DECISION1_API_KEY = previousKey;
  }
});

test('page selection keeps explicit, ambiguous and attached sources', () => {
  const prediction = { topicShift: '', confidentTopicShift: false, confidentTopicContinuity: false, pageUnrelated: true, workstreamUnrelated: false };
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
  const prediction = { topicShift: '', confidentTopicShift: false, confidentTopicContinuity: false, pageUnrelated: false, workstreamUnrelated: true, workstreamId: workstream.id, workstreamName: workstream.name };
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
      const prediction = await startRoutingShadow({ userMessage: 'What is the weather?', history: [], pageContext: page, workstream });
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
    const prediction = await startRoutingShadow({ userMessage: 'What is the weather?', history: [],
      pageContext: { type: 'canvas', title: 'Current canvas' }, workstream: { id: 'work', name: 'Work' } });
    assert.equal(prediction.pageUnrelated, false);
    assert.equal(prediction.workstreamUnrelated, false);
    assert.equal(prediction.confidentTopicContinuity, false);
  } finally {
    fetch.mock.restore();
    mutableEnv.DECISION1_ENDPOINT = previousEndpoint;
    mutableEnv.DECISION1_API_KEY = previousKey;
  }
});

test('requested note updates cannot be replaced by prose or an unsupported save claim', () => {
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
  const stageRepair = executionFollowThroughRepair([], 'Rewrite the Copilot Fusion script', 'Here is the rewrite.', new Set(), 'propose_note_edit', false, true) ?? '';
  assert.match(stageRepair, /update_podcast_script after read_podcast_script/);
  assert.doesNotMatch(stageRepair, /call propose_note_edit now/);
  for (const claim of ['Done. I have updated the note.', 'Replaced the giveaway answers.', 'I’ve saved the changes.']) {
    assert.equal(unconfirmedNoteEditClaim(claim), true, claim);
  }
  assert.equal(unconfirmedNoteEditClaim('Prepared the edits; the editor will report whether they saved.'), false);
  // Naming the chat window as the place for the copy is a chat-only request; a window that is the subject is not.
  assert.equal(draftRequestedInChat('the location is this bloody window, get on with it'), true);
  assert.equal(draftRequestedInChat('Just put the pitch in this window.'), true);
  assert.equal(draftRequestedInChat('Write a post about this maintenance window.'), false);
});

test('accepting an offered saved-state check requires a read, not speculation or another offer', () => {
  const history: ConversationMessage[] = [{ role: 'assistant', content: 'If you want, I can check the latest revision and tell you whether the property changes are still there.' }];
  assert.ok(executionFollowThroughRepair(history, 'yes', 'Yes, likely. We probably clobbered the pass.', new Set()));
  assert.ok(executionFollowThroughRepair(history, 'yes', 'I can check it if you want.', new Set(['load_tools'])));
  assert.equal(executionFollowThroughRepair(history, 'yes', 'The saved revision contains the updated properties.', new Set(['read_diagram'])), null);
  assert.equal(executionFollowThroughRepair([{ role: 'assistant', content: 'Do you prefer teal?' }], 'yes', 'Teal it is.', new Set()), null);
});

test('promises to execute now receive a bounded repair without treating advice or approval as tool results', () => {
  assert.ok(executionFollowThroughRepair([], 'redo it', 'I’m going to **re-read the current saved diagram** and update it.', new Set()));
  assert.ok(executionFollowThroughRepair([], 'update the note', 'I will update the note.', new Set(['read_note'])));
  assert.equal(executionFollowThroughRepair([], 'What can you do?', 'I can update a note when you ask.', new Set()), null);
  assert.equal(executionFollowThroughRepair([], 'Review this', 'Ariadne is working on a separate candidate.', new Set(['hand_off_to_specialist'])), null);
  const instruction = executionFollowThroughRepair([{ role: 'assistant', content: 'Shall I check the current saved revision?' }], 'yes', 'Yes, likely.', new Set());
  assert.match(instruction ?? '', /accepted read is not permission to write/i);
  assert.match(instruction ?? '', /Do not repeat a mutation/);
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
    const messages = await assembleMessages(SYNTHETIC_DIALOGUE_CONTEXT, history, user, 'general', page);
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
    assert.deepEqual(messages.at(-2), { role: 'system', content: buildDialogueTurnPrompt(history, latest, undefined, persona) });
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

test('policy encourages a natural, varied conversation without imposing a fixed reply length', () => {
  assert.match(DIALOGUE_POLICY_PROMPT, /ask when the user's answer would change what you recommend/i);
  assert.match(DIALOGUE_POLICY_PROMPT, /vary your turns instead of repeating an observation-plus-question template/i);
  assert.match(DIALOGUE_POLICY_PROMPT, /never impose a fixed length or force a question/i);
  assert.doesNotMatch(DIALOGUE_POLICY_PROMPT, /At most four sentences and 100 words/);
  assert.match(DIALOGUE_POLICY_PROMPT, /use the user's answer explicitly to narrow or change the reasoning/);
  assert.match(DIALOGUE_POLICY_PROMPT, /Do not manufacture an endless interview/);
  assert.match(DIALOGUE_POLICY_PROMPT, /never ask a question merely to prove you are conversational/);
  assert.match(DIALOGUE_POLICY_PROMPT, /material ambiguity or risk/);
  assert.match(DIALOGUE_POLICY_PROMPT, /does not override safety, evidence requirements, tool permissions/);
});

test('brainstorming replaces interview pacing with a two-way session that holds the thread', () => {
  const brainstorm = buildDialogueTurnPrompt([], 'I want to explore token economics', undefined, 'brainstorming');
  const general = buildDialogueTurnPrompt([], 'I want to explore token economics', undefined, 'general');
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
  assert.match(DIALOGUE_POLICY_PROMPT, /If the user corrects you, update the premise/);
  assert.match(DIALOGUE_POLICY_PROMPT, /brief dry wit/);
  assert.match(DIALOGUE_POLICY_PROMPT, /no defensive joke/);
  assert.match(DIALOGUE_POLICY_PROMPT, /No more questions, draft it/);
  assert.match(DIALOGUE_POLICY_PROMPT, /clear factual question, comparison, rewrite, summary, edit/);
  assert.match(DIALOGUE_POLICY_PROMPT, /Once enough is settled/);
});

test('latest explicit delivery intent stays unchanged, including attached reference context', async () => {
  const request = 'Generate the specification from what we agreed. No more questions.';
  const messages = await assembleMessages(SYNTHETIC_DIALOGUE_CONTEXT, [], request, 'general',
    { type: 'document', title: 'Synthetic reference', detail: 'Screen IDs must remain stable.' });
  const latest = messages.at(-1)!;
  assert.equal(latest.role, 'user');
  assert.ok(latest.content.endsWith(request));
  assert.ok(latest.content.includes('Screen IDs must remain stable.'));
  assert.equal(messages.at(-2)?.content, buildDialogueTurnPrompt([], request));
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
  assert.match(dialogueRepairInstruction([], 'No, stop writing essays.', 'Detail '.repeat(100))!, /corrected meaning/);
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
