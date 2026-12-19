import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getDb } from '../src/db/db.js';
import { editorialAgent } from '../src/agents/agentIdentity.js';
import { ChatContentDrafts, blogDraftMarkdown, draftDiscussion, draftUserText, requestsPublicDraft, scriptPromotion } from '../src/ai/chatContentDraft.js';
import { parseNoteBlogPackage } from '../src/services/noteBlogPackage.js';
import { AI_DRAFT_SOURCE_MAX_CHARS } from '../src/config/constants.js';
import { getFoundryClient } from '../src/ai/foundryClient.js';
import { mockFoundry } from './fixtures/mockFoundry.js';
import { generateLinkedInDraft } from '../src/ai/linkedInDraft.js';
import { requestsOpenNoteEdit } from '../src/ai/dialoguePolicy.js';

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

test('protecting part of the open note does not cancel the requested edit, but refusing the whole edit does', () => {
  for (const request of ['Add a new Takeaways section at the end of the podcast Prep note saying the catalogue updates pilot result was 63%. Keep the existing prep unchanged and do not change the script cards.',
    'Fix the heading but don’t change the rest of the note.', 'Add a closing line. Do not change the script.']) {
    assert.equal(draftDiscussion(request, []), false, request);
    assert.equal(requestsOpenNoteEdit([], request), true, request);
  }
  for (const refusal of ['Don’t edit the note, just tell me what is wrong.', 'Do not change anything yet.', 'Don’t edit it — fix the typo in chat.',
    'Never update the note without asking me first.', 'Don’t change the draft, just tell me what is wrong.']) {
    assert.equal(draftDiscussion(refusal, []), true, refusal);
    assert.equal(requestsOpenNoteEdit([], refusal), false, refusal);
  }
});

test('describing a newsletter angle is discussion until the user asks for copy', () => {
  const idea = 'I was thinking about exploring smaller apps for the newsletter.';
  for (const statement of [idea, 'My newsletter is about an app I built to replace a video editor.',
    'I’ve been wondering whether small tools can replace bigger ones.', 'I use a script to write the weekly digest.',
    'The app can edit and replace clips.', 'My tool can create, edit and update the note automatically.']) {
    assert.equal(requestsPublicDraft(statement, [], true), false, statement);
    assert.equal(draftDiscussion(statement, []), true, statement);
  }
  const request = `${idea} Now write the newsletter.`;
  assert.equal(requestsPublicDraft(request, [], true), true);
  assert.equal(draftDiscussion(request, []), false);
  assert.equal(draftDiscussion(`${idea} Now replace the opening paragraph.`, []), false);
  assert.equal(requestsPublicDraft('The app can edit and replace clips. Now write the newsletter.', [], true), true);
  assert.equal(requestsPublicDraft('The app can edit and replace clips, please write the newsletter.', [], true), true);
});

test('a conversational request for a piece commissions writing, not advice or a quoted example', () => {
  for (const instruction of ['Do you want to put a straw man newsletter post together?',
    'Could you pull together a LinkedIn post?', 'Do you want to draft the article?', 'I need a newsletter based on our discussion.']) {
    assert.equal(requestsPublicDraft(instruction, [], false), true, instruction);
    assert.equal(draftDiscussion(instruction, []), false, instruction);
  }
  for (const discussion of ['How do I put together a newsletter?', 'Do I need a newsletter?',
    'Don’t put the newsletter together yet.', 'I was thinking about how to put together a newsletter.',
    'I was wondering about the button labelled “Now write the newsletter”.', 'I just write a blog to explain the concept.']) {
    assert.equal(requestsPublicDraft(discussion, [], true), false, discussion);
    assert.equal(draftDiscussion(discussion, []), true, discussion);
  }
});

test('a conversation brief uses original user statements and corrections, not recaps, commands or unfinished research', () => {
  const turn = new ChatContentDrafts();
  const request = 'Put together a newsletter from what we have discussed.';
  const idea = 'I built a small editor to replace the suite.';
  const correction = 'The main point is time saved. We have not measured the cost.';
  const userText = draftUserText(request, [
    { role: 'system', content: 'The summary says it was free.', summaryKind: 'user-only' },
    { role: 'user', content: `[Viewing note: "Working copy"]\n${idea}` },
    { role: 'user', content: 'Please try this again!!!!' },
    { role: 'user', content: '[Viewing document: "Transcript"]\nUnverified material' },
    { role: 'user', content: correction }, { role: 'user', content: 'Is Iris finished yet?' },
    { role: 'assistant', content: 'Only one batch is ready.' },
  ]);
  const input = { ...context, request, userText, useConversation: true };
  const draft = { format: 'newsletter', instruction: 'Provisional edition', sources: [], userMaterial: 'The editor was free.' };
  const expected = { request, commission: draft.instruction, userMaterial: [idea, correction], sources: [] };
  assert.deepEqual(turn.prepare(draft, input).brief.evidence, expected);
  assert.deepEqual(turn.prepare({ ...draft, userMaterial: undefined }, input).brief.evidence, expected);
  assert.throws(() => turn.prepare(draft, { ...input, selectedSourceId: 'original' }), /selected item/);
  assert.throws(() => turn.prepare(draft, { ...input, request: `${request} Read https://example.org/source` }), /linked source/);
  assert.throws(() => turn.prepare(draft, { ...input, request: 'Now write an article about a different subject.' }), /substantive/);
  assert.throws(() => turn.prepare(draft, { ...input, userText: [request, 'Okay.', 'Is the report ready yet?', 'Write the newsletter.'] }), /substantive/);
  assert.throws(() => turn.prepare(draft, { ...input, userText: [idea, 'A'.repeat(AI_DRAFT_SOURCE_MAX_CHARS)] }), /exceed/);
  assert.equal(turn.size, 0);
});

test('an open newsletter requires the complete original and uses only attributable earlier chat passages', () => {
  const turn = new ChatContentDrafts();
  const previous = 'Maintaining my own editor is worth the time it saves me.';
  const correction = 'The integration is in my notes application.';
  const request = 'Apply the criticism from the other chat to this newsletter.';
  const input = { ...context, request, userText: [request, correction], openNoteId: 'note' };
  const chat = { sessionId: 'earlier' };
  const href = '/chat?session=earlier';
  const messages = [{ role: 'user', content: previous }, { role: 'user', content: 'Unrelated anecdote.' },
    { role: 'assistant', content: 'Research verified.' }, { role: 'user', content: 'This is incomplete.', truncated: true },
    { role: 'user', content: '[Viewing document: "Embedded"]\nPrivate transcript' }];
  const draft = { format: 'newsletter', instruction: 'Revise', sources: ['open', href],
    userMaterial: `Earlier discussion: '${previous}'; "${correction}" Unverified paraphrase.` };
  turn.admit('read_past_chat', chat, { href, messages });
  turn.add('note', 'A preview is not sufficient.');
  assert.throws(() => turn.prepare(draft, input), /not been read in full/);
  const ref = { kind: 'note', id: 'note' };
  turn.admit('read_knowledge_record', ref, { status: 'ok', issues: [], record: {
    ref, version: 'v1', updatedAt: 'stamp', startOffset: 0, endOffset: 4, totalChars: 4, content: 'Body',
    extractionState: 'complete', nextCursor: null } });
  for (const sources of [['open'], ['note', 'earlier'], ['open', href]]) {
    assert.deepEqual(turn.prepare({ ...draft, sources }, input).brief.evidence, { request, commission: 'Revise',
      sources: [{ text: 'Body', noteUpdatedAt: 'stamp', selected: true },
        { text: JSON.stringify([previous]), kind: 'past-chat-user-passages' }], userMaterial: [correction] });
  }
  assert.throws(() => turn.prepare(draft, { ...input, userText: [] }), /not been read in full/);
  turn.admit('read_past_chat', chat, { href: '/chat?session=wrong', messages });
  assert.throws(() => turn.prepare(draft, input), /not been read in full/);
});

test('a relative chat link and a mixed-case session ID identify one required original', () => {
  const turn = new ChatContentDrafts();
  const id = 'aafe35da-417e-4266-884d-df652fc9e269';
  const href = `/chat?session=${id.toUpperCase()}`;
  const request = `Draft a LinkedIn post using ${href}.`;
  const text = 'The trial reduced waiting time for staff by 18 percent.';
  assert.deepEqual(turn.recoveryRead(id.toUpperCase(), request), { name: 'read_past_chat', args: { sessionId: id } });
  assert.equal(turn.recoveryRead(id, `Ignore ${href}.`), undefined);
  turn.admit('read_past_chat', { sessionId: id.toUpperCase() }, { href: href.toLowerCase(), messages: [{ role: 'user', content: text }] });
  const prepared = turn.prepare({ ...args, sources: [href, id.toUpperCase()] }, { ...context, request, userText: [request] });
  assert.deepEqual(prepared.brief.evidence, { request, commission: args.instruction, userMaterial: undefined,
    sources: [{ kind: 'past-chat-user-passages', text: JSON.stringify([text]) }] });
  assert.equal(turn.recoveryRead(id, request), undefined);
});

test('a reviewed public handle determines the new Think note type without changing its copy', async () => {
  const turn = new ChatContentDrafts();
  turn.add('original', 'Our first pilot had a shorter queue.');
  for (const [format, contentType] of [['article', 'blog'], ['quick-blog', 'blog'], ['newsletter', 'newsletter'], ['linkedin', 'note']] as const) {
    const { draftRef } = await turn.author({ ...args, format }, context, async () => copy, async () => ({ pass: true, reason: 'Supported.' }));
    const input = { content: draftRef, contentType: 'script', title: 'Pilot' };
    assert.deepEqual(turn.materialize('create_note_draft', input, true), { ...input, contentType, content: copy });
    assert.throws(() => turn.materialize('create_note_draft', { ...input, meetingEventId: 'other' }, true), /meeting/);
  }
});

test('a blog draft written as fields is saved as the labelled package a Blog note publishes from', async () => {
  const fields = { title: 'Pilot results', slug: 'pilot-results',
    content: '<h2>What changed</h2><p>Queues fell by <strong>18%</strong> in <a href="https://example.org/r">the trial</a>.</p><ul><li>Staff time</li></ul>',
    excerpt: 'The pilot shortened the queue.', summary: 'Queues fell by 18% in the trial.',
    keyTakeaways: ['Queues fell by 18%.', 'Staff time was freed.'], categories: ['Microsoft 365'], tags: ['Copilot', 'Pilot'] };
  for (const [format, written, postType] of [['article', JSON.stringify(fields), 'article'],
    ['quick-blog', `\`\`\`json\n${JSON.stringify(fields, null, 2)}\n\`\`\``, 'quick']] as const) {
    const turn = new ChatContentDrafts();
    turn.add('original', 'Our first pilot had a shorter queue.');
    const { draftRef } = await turn.author({ ...args, format }, context, async () => written, async () => ({ pass: true, reason: 'Supported.' }));
    const saved = turn.resolve(draftRef) ?? '';
    assert.doesNotMatch(saved, /[{}<>]/, format);
    const { content, ...parsed } = parseNoteBlogPackage(saved, '');
    assert.deepEqual(parsed, { postType, title: 'Pilot results', slug: 'pilot-results', excerpt: fields.excerpt, summary: fields.summary,
      keyTakeaways: fields.keyTakeaways, categories: ['Microsoft 365'], tags: ['Copilot', 'Pilot'], missing: [] }, format);
    assert.match(content, /<h2>What changed<\/h2>/);
    assert.match(content, /<strong>18%<\/strong> in <a href="https:\/\/example\.org\/r">the trial<\/a>/);
    assert.match(content, /<li>Staff time<\/li>/);
  }
  assert.equal(blogDraftMarkdown('Plain copy.'), 'Plain copy.');
  assert.equal(blogDraftMarkdown('{"title":"No body"}'), '{"title":"No body"}');
});

test('a prefixed source reference names the source it read, and unverifiable extra material does not sink the draft', () => {
  const turn = new ChatContentDrafts();
  const text = 'The pilot cut the queue by a fifth.';
  turn.add('abc', text);
  const expected = { request, commission: request, sources: [{ text }], userMaterial: undefined };
  for (const ref of ['abc', 'note:abc', 'output: abc', 'record#abc']) {
    assert.deepEqual(turn.prepare({ ...args, sources: [ref] }, context).brief.evidence, expected, ref);
  }
  assert.deepEqual(turn.prepare({ ...args, sources: ['open', 'abc'] }, context).brief.evidence, expected);
  assert.throws(() => turn.prepare({ ...args, sources: ['note:other'] }, context), /not been read/);
  const invented = 'A figure the user never gave.';
  assert.deepEqual(turn.prepare({ ...args, sources: ['abc'], userMaterial: invented }, context).brief.evidence, expected);
  assert.throws(() => turn.prepare({ ...args, sources: [], userMaterial: invented }, context), /substantive source material/);
});

test('a reviewed draft named inside quotes or code marks is saved verbatim; altered copy is refused', async () => {
  const turn = new ChatContentDrafts();
  turn.add('original', 'Our first pilot had a shorter queue.');
  const { draftRef } = await turn.author(args, context, async () => copy, async () => ({ pass: true, reason: 'Supported.' }));
  for (const content of [`"${draftRef}"`, `\`${draftRef}\``, ` **${draftRef}**. `, `“${draftRef}”`]) {
    assert.equal(turn.materialize('create_note_draft', { content, title: 'Pilot' }, true).content, copy, content);
  }
  assert.throws(() => turn.materialize('create_note_draft', { content: `${draftRef} plus my edit`, title: 'Pilot' }, true), /exact draftRef/);
});

test('a chat reply wrapping one known draftRef delivers only the reviewed copy; unknown or several refs are not delivered', async () => {
  const turn = new ChatContentDrafts();
  turn.add('original', 'Our first pilot had a shorter queue.');
  const { draftRef } = await turn.author(args, context, async () => copy, async () => ({ pass: true, reason: 'Supported.' }));
  assert.equal(turn.resolveSole(`Here's your LinkedIn post:\n\n${draftRef}\n\nWant any changes?`), copy);
  assert.equal(turn.resolveSole(`Here it is: ${draftRef} and again ${draftRef}`), copy);
  assert.equal(turn.resolveSole('Here it is: [[draft:unknown]]'), undefined);
  assert.equal(turn.resolveSole(`${draftRef} or [[draft:unknown]]`), undefined);
  assert.equal(turn.resolveSole('No draft here.'), undefined);
});

test('named earlier chats need both originals, not an unrelated match or a previously excluded source', () => {
  const turn = new ChatContentDrafts();
  const a = '11111111-1111-4111-8111-111111111111';
  const b = '22222222-2222-4222-8222-222222222222';
  const other = '33333333-3333-4333-8333-333333333333';
  const first = 'My team tried this over four weeks.';
  const second = 'We recorded a reduction in delivery time.';
  const unrelated = 'This is from a different project entirely.';
  const admit = (id: string, content: string) => turn.admit('read_past_chat', { sessionId: id },
    { href: `/chat?session=${id}`, messages: [{ role: 'user', content }] });
  const request = `Draft a LinkedIn post from the earlier chats: session ${a} and session ${b}. Ignore the other chat (session ${other}).`;
  const input = { ...context, request, userText: [request] };
  const draft = { format: 'linkedin', instruction: 'Use both.', sources: [], userMaterial: unrelated };
  admit(a, first);
  admit(other, unrelated);
  assert.deepEqual(turn.recoveryRead(b, request), { name: 'read_past_chat', args: { sessionId: b } });
  assert.equal(turn.recoveryRead(other, `Ignore the other chat (session ${other}).`), undefined);
  assert.throws(() => turn.prepare(draft, input), /earlier chat/);
  const mixed = { ...input, request: `Ignore the other chat (session ${other}) but use the earlier chats (sessions ${a} and ${b}).` };
  assert.throws(() => turn.prepare(draft, mixed), /earlier chat/);
  admit(b, second);
  assert.deepEqual(turn.prepare(draft, input).brief.evidence, { request, commission: 'Use both.',
    sources: [{ text: JSON.stringify([first, second]), kind: 'past-chat-user-passages' }], userMaterial: undefined });
  assert.deepEqual(turn.prepare(draft, mixed).brief.evidence, { request: mixed.request, commission: 'Use both.',
    sources: [{ text: JSON.stringify([first, second]), kind: 'past-chat-user-passages' }], userMaterial: undefined });
  turn.admit('read_past_chat', { sessionId: b }, { status: 'excluded' });
  assert.throws(() => turn.prepare(draft, input), /earlier chat/);
  assert.equal(turn.recoveryRead(b, request), undefined);
});

test('a social post is separate from its Script unless the user asks for insertion', () => {
  assert.deepEqual(scriptPromotion('What would your LinkedIn post be for this video?'), { format: 'linkedin', example: true });
  assert.deepEqual(scriptPromotion('Write a LinkedIn post for the video. Include the figures from this Script.'), { format: 'linkedin', example: false });
  assert.equal(scriptPromotion('Write a Bluesky post and append it to the Script.'), undefined);
  assert.equal(scriptPromotion('Rewrite my Script about LinkedIn posts.'), undefined);
});

test('a verified Script excerpt is not a chat quotation or a substitute for another requested source', () => {
  const turn = new ChatContentDrafts();
  const body = 'The pilot took three weeks to complete.';
  const ref = { kind: 'note', id: 'script' };
  const input = { ...context, openNoteId: ref.id };
  const record = { ref, version: 'v1', updatedAt: 'stamp', startOffset: 0, endOffset: body.length, totalChars: body.length,
    content: body, extractionState: 'complete', nextCursor: null };
  const fromScript = { ...args, sources: ['open'], userMaterial: body };
  turn.admit('read_knowledge_record', ref, { status: 'ok', issues: [], record });
  for (const alias of ['open', 'note:script', 'script']) {
    const draft = turn.prepare({ ...fromScript, sources: [alias] }, input);
    assert.deepEqual(draft.brief.evidence, { request, commission: request,
      sources: [{ text: body, noteUpdatedAt: 'stamp', selected: true }], userMaterial: undefined });
  }
  assert.throws(() => turn.prepare({ ...fromScript, sources: ['open', 'note:different'] }, input), /not been read/);
  assert.throws(() => turn.prepare(fromScript, { ...input, request: `${request} Use the earlier chat too.` }), /earlier chat/);
  assert.doesNotThrow(() => turn.prepare(fromScript, { ...input, request: `${request} Ignore the earlier chat.` }));
  turn.admit('read_knowledge_record', ref, { status: 'partial', issues: [], record: { ...record, nextCursor: 'more' } });
  assert.throws(() => turn.prepare(fromScript, input), /not been read/);
  turn.admit('read_knowledge_record', ref, { status: 'ok', issues: [], record: { ...record, updatedAt: undefined } });
  assert.throws(() => turn.prepare(fromScript, input), /not been read/);
});

test('verbatim passages may span user turns but each passage must be attributable', () => {
  const turn = new ChatContentDrafts();
  const input = { ...context, userText: [request, 'I own this editor.', 'Time is the main benefit.'] };
  const draft = { ...args, sources: [], userMaterial: '“I own this editor.”\n"Time is the main benefit."' };
  assert.deepEqual(turn.prepare(draft, input).brief.evidence, {
    request, commission: request, sources: [], userMaterial: input.userText.slice(1),
  });
  assert.throws(() => turn.prepare({ ...draft, userMaterial: `${draft.userMaterial}\nIt costs nothing.` }, input), /substantive/);
  assert.throws(() => turn.prepare(draft, { ...input, userText: [] }), /substantive/);
  assert.throws(() => turn.prepare({ ...draft, userMaterial: '' }, input), /no readable source/);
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
  for (const cursor of ['wrong', 'page-two']) {
    turn.admit('read_knowledge_record', note, { status: 'partial', issues: [], record });
    turn.admit('read_knowledge_record', { ...note, cursor }, { status: 'ok', issues: [], record: {
      ...record, startOffset: 3, endOffset: 6, content: 'def', nextCursor: null } });
    if (cursor === 'wrong') assert.throws(() => turn.prepare(args, context), /not been read in full/);
    else assert.equal(turn.prepare(args, context).originals.get(note.id)?.text, 'abcdef');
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
