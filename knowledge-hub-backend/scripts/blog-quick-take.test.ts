import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { blogEvidence, findBlogVoiceSamples, findEarlierPosts, generateBlogDraft, keepAllowedLinks, readBlogSource, writeBlogCandidate } from '../src/ai/blogDraft.js';
import { findTropes, fixDashes } from '../src/ai/styleCheck.js';
import { AiOutputLimitError, KnowledgeHubError } from '../src/types/errors.js';
import { hasDraftableSource, readArticle, SourceUnreadableError, type ArticleReaderServices } from '../src/ai/sourceReader.js';
import { classifyFailure } from '../src/agents/workforce/dispatcher.js';
import { aiFailureCode } from '../src/ai/aiWorkflow.js';
import { readRoadmapItem } from '../src/integrations/discovery/feedReader.js';
import { createContentDraft, distinctHeadline, writeEditorialDestinations } from '../src/agents/workforce/contentDraft.js';
import { useBlogGuidance } from './fixtures/blogGuidance.js';

const source = { title: 'Copilot plugin registry', body: 'Microsoft announced a plugin registry for Copilot.', source: 'discovered-article', url: 'https://example.com/news' } as const;
const words = (n: number) => Array.from({ length: n }, (_, index) => index % 20 === 19 ? 'word.' : index % 20 === 0 ? 'Word' : 'word').join(' ');
const reply = (title: string, n: number, extra = '') => JSON.stringify({
  title, excerpt: 'Hook.', summary: 'The registry is an admin story.', content: `<p>${words(n)}${extra}</p>`,
  keyTakeaways: ['One.', 'Two.', 'Three.'], categories: ['AI', 'Copilot', 'Quick Take'], tags: ['Copilot'],
});
const verified = JSON.stringify({ findings: [] });

test('manual and structured authors receive editable headline direction and comparisons outside factual sources', async t => {
  const titles = ['AI security findings need a traceable evidence trail', 'Copilot Fusion needs a measured effort default'];
  const overrides = new Map([['blog-headline-variety', 'Compare headline shapes here.']]);
  useBlogGuidance(t, overrides);
  const brief = { evidence: source, tokens: 500, requirements: 'Test', voiceSamples: titles.map(title => ({ title, sample: 'Example.' })) };
  await createContentDraft({ ...brief, formats: ['article'] }, { model: 'bulk', client: { chatBulk: async messages => {
    assert.match(messages[0]!.content, /Compare headline shapes here/);
    assert.deepEqual(JSON.parse(messages[1]!.content).recentHeadlines, titles);
    assert.deepEqual(JSON.parse(messages.at(-1)!.content), source);
    return 'Can you reproduce what the AI found?';
  } } });
  overrides.set('blog-headline-variety', 'Updated headline direction.');
  await writeEditorialDestinations({ destinations: ['blog'], package: false, mode: 'missing', sources: [source],
    context: { recentHeadlines: titles }, guidance: '', tokens: 500, schema: { name: 'blog', schema: {} } },
  { model: 'structured', complete: async (system, evidence) => {
    assert.match(system, /Updated headline direction/);
    assert.doesNotMatch(system, /states the claim/);
    assert.deepEqual(evidence, { recentHeadlines: titles, sources: [source] });
    return { title: "I'd start Copilot Fusion on Standard" };
  } });
});

test('a new headline is corrected before review; repeated or copied replacements have a hard stop', async t => {
  useBlogGuidance(t, new Map([['blog-headline-patterns', 'needs\nis really a'], ['blog-headline-repair', 'Fixture correction']]));
  const choices = ['One rollout, two outcomes', 'Two teams tried the same update'];
  let calls = 0;
  const transport = { model: 'structured' as const, complete: async (system: string, evidence: unknown) => {
    assert.match(system, /Fixture correction/);
    assert.match(JSON.stringify(evidence), /Original body/);
    return { title: choices[calls++] ?? 'Another product needs a checklist' };
  } };
  const write = (value: string) => distinctHeadline(value, 'Original body', ['One rollout, two outcomes'], transport);
  assert.equal(await write('A change of direction'), 'A change of direction');
  assert.equal(calls, 0);
  assert.equal(await write('Example NEEDS a plan'), choices[1]);
  await assert.rejects(write('Example is really a planning story'), /two corrections/);
  assert.equal(calls, 4);
});

test('manual and package headline repairs preserve the article, source, slug and companions', async t => {
  useBlogGuidance(t, new Map([['blog-headline-patterns', 'needs'], ['blog-headline-repair', 'Fixture correction']]));
  const repeated = 'The registry needs an owner';
  const title = 'Who owns the plugin registry?';
  const raw = reply(repeated, 350);
  const candidate = (initial: string) => writeBlogCandidate({
    chat: async (_model, _messages, _tokens, _timeout, _signal, schema) => {
      if (schema?.name === 'blog_headline') return JSON.stringify({ title });
      return initial;
    },
  }, 'Write article', JSON.stringify(source), true, source.url);
  const unchanged = await candidate(raw.replace(repeated, 'Registry ownership'));
  assert.deepEqual(await candidate(raw), { ...unchanged, title });
  for (const mode of ['initial', 'missing', 'regenerate'] as const) {
    const blog = { ...JSON.parse(raw), sourceUrl: source.url, slug: 'plugin-registry', postType: 'quick' };
    const generated = mode === 'initial' ? { blog, linkedin: { copy: 'An independent companion.' }, bluesky: null } : blog;
    const nullable = { anyOf: [{ type: 'object', properties: {} }, { type: 'null' }] };
    const result = await writeEditorialDestinations({ destinations: mode === 'initial' ? ['blog', 'linkedin'] : ['blog'],
      package: mode === 'initial', mode, sources: [source], context: {}, guidance: '', tokens: 4000,
      schema: { name: 'fixture', schema: { properties: { blog: nullable, linkedin: nullable, bluesky: nullable } } } },
    { model: 'structured', complete: async (_system, _evidence, _tokens, schema) =>
      schema.name === 'blog_headline' ? { title } : structuredClone(generated) });
    assert.deepEqual(result, mode === 'initial' ? { ...generated, blog: { ...blog, title } } : { ...blog, title });
  }
});

test('editorial packages require every selected destination without requiring unselected destinations', async t => {
  useBlogGuidance(t, new Map([['bluesky-source-comment', 'Fixture source guidance']]));
  const blog = { title: 'A practical update', content: '<p>Source facts.</p>' };
  const nullable = { anyOf: [{ type: 'object', properties: {} }, { type: 'null' }] };
  const originalSchema = { name: 'package', schema: { properties: { blog: nullable, linkedin: nullable, bluesky: nullable } } };
  let calls = 0;
  for (const allDestinations of [true, false]) {
    const result = await writeEditorialDestinations({
      destinations: allDestinations ? ['blog', 'linkedin', 'bluesky'] : ['blog', 'linkedin'],
      package: true, mode: 'initial', sources: [source], copyAllowance: 200,
      context: {}, guidance: '', tokens: 500, schema: originalSchema,
    }, { model: 'structured', complete: async (_system, _evidence, _tokens, schema) => {
      calls++;
      assert.deepEqual(schema.schema.properties, {
        blog: nullable.anyOf[0], linkedin: nullable.anyOf[0], bluesky: allDestinations ? nullable.anyOf[0] : nullable,
      });
      return { blog, linkedin: { copy: 'A companion.' }, bluesky: allDestinations ? { copy: 'A post.' } : null };
    } });
    assert.deepEqual(result, { blog, linkedin: { copy: 'A companion.' }, bluesky: allDestinations ? { copy: 'A post.' } : null });
  }
  assert.equal(calls, 2);
  assert.deepEqual(originalSchema.schema.properties, { blog: nullable, linkedin: nullable, bluesky: nullable });
});

test('related links are not treated as source evidence', () => {
  const source = { title: 'Source', body: 'Source facts.', earlierPosts: [{ title: 'Related', url: 'https://example.test/related' }] };
  assert.deepEqual(JSON.parse(blogEvidence(JSON.stringify(source))), { title: source.title, body: source.body });
});

test('style checks ignore source URLs but still flag surrounding prose', () => {
  const url = 'https://example.test/news/quietly-announced';
  assert.deepEqual(findTropes(url), []);
  assert.deepEqual(findTropes(`The service quietly changed. ${url}`), ['stock AI phrasing: "quietly"']);
});

test('direct generation sends only the flagged sentence to the editor', async () => {
  const before = 'This is a game-changer.';
  const clean = 'Administrators can inspect permissions.';
  let corrections = 0;
  const client = { chat: async (_model: string, messages: Array<{ content: string }>, _tokens?: number, _timeout?: number, _signal?: AbortSignal, schema?: { name: string }) => {
    if (schema?.name === 'blog_research_plan') return JSON.stringify({ queries: [] });
    if (schema?.name === 'blog_editorial_review') return JSON.stringify({ findings: [], majorRisks: [] });
    if (schema?.name === 'blog_draft') return JSON.stringify({ ...JSON.parse(reply('Registry review', 350)), content: `<p>${clean} ${before}</p>` });
    if (schema?.name === 'blog_paragraph_review') return JSON.stringify({ action: 'keep', after: '', findings: [] });
    const request = JSON.parse(messages[1]!.content);
    if (schema?.name === 'blog_review_findings' && messages[0]!.content.includes('Review style')) {
      const passage = request.passages.find((entry: { field: string; before: string }) =>
        entry.field === 'content' && entry.before === before);
      return passage ? JSON.stringify({ findings: [{ id: passage.id, reason: 'Stock wording', kind: 'style', claim: '', contradiction: '', sourceIds: [] }] }) : verified;
    }
    if (schema?.name === 'blog_passage_edits') {
      corrections++;
      assert.doesNotMatch(messages[1]!.content, /Administrators can inspect permissions/);
      return JSON.stringify({ edits: [{ id: request.findings[0].id, after: 'The registry changes the process.', remove: '' }] });
    }
    return verified;
  } };
  const result = await generateBlogDraft(source, source.url, 'short', [], client);
  assert.equal(result.content.split('\n<hr>')[0], `<p>${clean} The registry changes the process.</p>`);
  assert.equal(corrections, 1);
});

test('a clipped candidate response is retried once without changing the generation request', async () => {
  const calls: Array<{ messages: unknown; tokens: number | undefined }> = [];
  const client = { chat: async (_model: string, messages: Array<{ content: string }>, tokens?: number, _timeout?: number, _signal?: AbortSignal, schema?: { name: string }) => {
    if (schema?.name === 'blog_research_plan') return JSON.stringify({ queries: [] });
    if (schema?.name === 'blog_editorial_review') return JSON.stringify({ findings: [], majorRisks: [] });
    if (schema?.name === 'blog_paragraph_review') return JSON.stringify({ action: 'keep', after: '', findings: [] });
    calls.push({ messages, tokens });
    if (calls.length === 1) throw new AiOutputLimitError();
    if (calls.length === 2) {
      assert.deepEqual(messages, calls[0]!.messages);
      assert.equal(tokens, calls[0]!.tokens! * 2);
      return reply('Registry preview', 350);
    }
    return verified;
  } };
  await generateBlogDraft(source, source.url, 'short', [], client);
  assert.equal(calls.length, 4);
  let failures = 0;
  await assert.rejects(generateBlogDraft(source, source.url, 'short', [], { chat: async (_model, _messages, _tokens, _timeout, _signal, schema) => {
    if (schema?.name === 'blog_research_plan') return JSON.stringify({ queries: [] });
    failures++;
    throw new AiOutputLimitError();
  } }), AiOutputLimitError);
  assert.equal(failures, 2);
});

test('quick take keeps the source link only in the footer and retains supplied earlier-post links', async () => {
  const extra = ' <a href="https://example.com/news">source</a> <a href="https://themicrosoftcloudblog.com/2026/01/old/">old</a> <a href="https://invented.example/x">made up</a>';
  let calls = 0;
  const client = { chat: async (_model: string, _messages: unknown, _tokens?: number, _timeout?: number, _signal?: AbortSignal, schema?: { name: string }) => {
    if (schema?.name === 'blog_research_plan') return JSON.stringify({ queries: [] });
    if (schema?.name === 'blog_editorial_review') return JSON.stringify({ findings: [], majorRisks: [] });
    if (schema?.name === 'blog_paragraph_review') return JSON.stringify({ action: 'keep', after: '', findings: [] });
    return ++calls === 1 ? reply('Registry is an admin story', 350, extra) : verified;
  } };
  const draft = await generateBlogDraft(source, source.url, 'short', [{ title: 'Old', url: 'https://themicrosoftcloudblog.com/2026/01/old/' }], client as never);
  assert.doesNotMatch(draft.content.split('<hr>')[0]!, /href="https:\/\/example.com\/news"/);
  assert.match(draft.content, /Source: <a href="https:\/\/example.com\/news">Copilot plugin registry/);
  assert.match(draft.content, /2026\/01\/old\/">old/);
  assert.doesNotMatch(draft.content, /invented/);
  assert.match(draft.content, /made up/);
  assert.equal(keepAllowedLinks('<a href="x">y</a>', []), 'y');
});

test('style detection reports all occurrences without combining independent fields', () => {
  assert.deepEqual(findTropes('One.', 'Two.', 'Three.'), []);
  const found = findTropes('Load-bearing. This is pivotal. It is seamless.');
  assert.equal(found.filter(issue => issue.startsWith('stock AI phrasing:')).length, 3);
  assert.ok(findTropes('The useful bit is not the demo polish, it is the assumption underneath.').some(issue => issue.includes('construction')));
  assert.ok(findTropes('Identity, data protection, and threat information need the same control path.').some(issue => issue.includes('triplet')));
  assert.equal(fixDashes('<a href="https://example.com/a–b">Review — today</a>'),
    '<a href="https://example.com/a–b">Review — today</a>');
  assert.equal(fixDashes('<p>Review — today</p>'), '<p>Review, today</p>');
});

test('introductory clauses followed by two items do not trigger triplet repairs', async () => {
  const sentences = [
    'In enterprise IT, identity and permissions now travel with the agent.',
    'Before deployment, admins and developers review access.',
    'For security teams, audit evidence and permissions need review.',
    'With logging enabled, errors and warnings appear in the console.',
  ];
  for (const sentence of sentences) assert.deepEqual(findTropes(sentence), [], sentence);
  for (const sentence of [
    'Engineering process, policy, and evidence already meet.',
    'Build with clear policy objects, audit evidence, and failure modes that security can inspect.',
    'Identity, data protection, and threat information need the same control path.',
    'Check later scans, separate tooling, or a developer remembering the task.',
    'Faster. Cheaper. Safer.',
  ]) assert.ok(findTropes(sentence).some(issue => issue.includes('triplet')), sentence);

  const content = sentences.map(sentence => `<p>${sentence}</p>`).join('');
  let calls = 0;
  const client = { chat: async (_model: string, _messages: unknown, _tokens?: number, _timeout?: number, _signal?: AbortSignal, schema?: { name: string }) => {
    if (schema?.name === 'blog_research_plan') return JSON.stringify({ queries: [] });
    if (schema?.name === 'blog_editorial_review') return JSON.stringify({ findings: [], majorRisks: [] });
    if (schema?.name === 'blog_paragraph_review') return JSON.stringify({ action: 'keep', after: '', findings: [] });
    calls++;
    return calls === 1 ? JSON.stringify({ ...JSON.parse(reply('Agent permissions', 350)), content }) : verified;
  } };
  const draft = await generateBlogDraft(source, source.url, 'short', [], client);
  assert.equal(draft.content.split('\n<hr>')[0], content);
  assert.equal(calls, 3, 'Clean copy receives fact and style review without a rewrite');
});

test('long posts keep the article format with no regeneration', async () => {
  let calls = 0;
  const client = { chat: async (_model: string, _messages: unknown, _tokens?: number, _timeout?: number, _signal?: AbortSignal, schema?: { name: string }) => {
    if (schema?.name === 'blog_research_plan') return JSON.stringify({ queries: [] });
    if (schema?.name === 'blog_editorial_review') return JSON.stringify({ findings: [], majorRisks: [] });
    if (schema?.name === 'blog_paragraph_review') return JSON.stringify({ action: 'keep', after: '', findings: [] });
    return ++calls === 1 ? reply('Long title', 800) : verified;
  } };
  const draft = await generateBlogDraft(source, source.url, 'long', [], client as never);
  assert.equal(calls, 3);
  assert.equal(draft.postType, 'article');
  assert.equal(draft.keyTakeaways.length, 3);
});

test('manual article drafting reads source evidence and never silently falls back to a feed description', async () => {
  const full = 'Full source evidence describing preview availability.';
  const noExtract = async (): Promise<null> => null;
  assert.equal((await readBlogSource(source, async url => {
    assert.equal(url, source.url);
    return { title: source.title, text: full };
  }, async () => { throw new Error('A readable page must not be extracted'); })).body, full);
  assert.equal((await readBlogSource(source, async () => { throw new Error('Page returned HTTP 403'); },
    async url => { assert.equal(url, source.url); return 'Extracted full article.'; })).body, 'Extracted full article.');
  await assert.rejects(readBlogSource(source, async () => { throw new Error('Page returned HTTP 403'); }, noExtract),
    /could not be read \(Page returned HTTP 403\).*No draft was written/);
  await assert.rejects(readBlogSource(source, async () => ({ title: '', text: 'Verify you are human' }), noExtract), /could not be read/);
  const email = { ...source, source: 'email' as const };
  assert.equal(await readBlogSource(email, async () => { throw new Error('Email must not trigger a page read'); }), email);
});

const reading = (read: ArticleReaderServices['read'], extract: ArticleReaderServices['extract']): ArticleReaderServices => ({ read, extract });
const neverExtract: ArticleReaderServices['extract'] = async () => { throw new Error('A readable page must not be extracted'); };
const long = 'Full article text. '.repeat(60);

test('roadmap authorship reads only the entry with the selected Microsoft link and GUID, never the listing or a cached teaser', async () => {
  const id = '582559';
  const url = `https://www.microsoft.com/en-gb/microsoft-365/roadmap?id=${id}`;
  const item = (guid: string, linked: string, title: string, description: string) => `<item><guid isPermaLink="false">${guid}</guid>
    <link>https://www.microsoft.com/microsoft-365/roadmap?id=${linked}</link><title>${title}</title><description>${description}</description></item>`;
  const xml = (entries: string) => async () => `<rss><channel>${entries}</channel></rss>`;
  const selected = item(id, id, 'Purview DLP for Cowork', `&lt;p&gt;${'Complete policy detail. '.repeat(35)}&lt;/p&gt;&lt;br&gt;GA date: January CY2027`);
  const adjacent = item('12', '12', 'Copilot Autopilot', 'An unrelated feature.');
  const page = await readRoadmapItem(id, xml(adjacent + selected));
  const read = await readBlogSource({ ...source, url }, async () => ({ ...page, roadmapItemId: id }), neverExtract);
  assert.equal(read.title, 'Purview DLP for Cowork');
  assert.equal(read.roadmapItemId, id);
  assert.match(read.body, /GA date: January CY2027$/);
  assert.doesNotMatch(read.body, /Autopilot|unrelated|&lt;/);
  for (const entries of [adjacent, selected + selected, item('12', id, 'Wrong', 'Wrong source')]) {
    await assert.rejects(readRoadmapItem(id, xml(entries)), /unique entry.*582559/);
  }
  await assert.rejects(readBlogSource({ ...source, url }, async () => ({ title: 'Microsoft Copilot Roadmap', text: long }), neverExtract),
    /roadmap item 582559.*No draft was written/);
  await assert.rejects(generateBlogDraft({ ...source, url, title: 'Microsoft Copilot Roadmap', body: 'News about Autopilot.' }, url,
    'short', [], { chat: async () => assert.fail('Unscoped evidence must never reach authoring or verification') }), /new draft from the selected item/);
});

test('PROOF single source reader: a readable page is used and reports how it was read', async () => {
  const article = await readArticle(source.url, source.title, reading(async () => ({ title: 'Page title', text: long, finalUrl: 'https://example.com/final' }), neverExtract));
  assert.deepEqual(article, { title: 'Page title', text: long, finalUrl: 'https://example.com/final', method: 'page' });
});

test('PROOF single source reader: a refused page (403) is read through extraction and says so', async () => {
  const article = await readArticle(source.url, source.title, reading(async () => { throw new Error('Page returned HTTP 403'); }, async (url, title) => {
    assert.equal(url, source.url);
    assert.equal(title, source.title);
    return long;
  }));
  assert.equal(article.method, 'extract');
  assert.equal(article.text, long);
  assert.equal(article.finalUrl, source.url);
});

test('PROOF single source reader: sign-in and bot-check pages are never treated as the article', async () => {
  for (const wall of ['Please verify you are human', 'Checking your browser before accessing', 'Enable JavaScript and cookies to continue', 'Subscribe to continue reading']) {
    const article = await readArticle(source.url, source.title, reading(async () => ({ title: '', text: `${wall} ${long}` }), async () => long));
    assert.equal(article.method, 'extract', wall);
  }
});

test('PROOF single source reader: when nothing can read the article the real reason is reported and nothing is drafted from a summary', async () => {
  const services = reading(async () => { throw new Error('Page returned HTTP 403'); }, async () => null);
  await assert.rejects(readArticle(source.url, source.title, services), (error: unknown) => {
    assert.ok(error instanceof SourceUnreadableError);
    assert.equal(error.message, 'The source article on example.com could not be read (Page returned HTTP 403), and the extraction service could not read it either, so its claims cannot be verified. No draft was written.');
    assert.equal(error.denied, true);
    assert.equal(aiFailureCode(error), 'source-forbidden');
    return true;
  });
  const timeout = reading(async () => { throw new Error('connect ETIMEDOUT'); }, async () => null);
  await assert.rejects(readArticle(source.url, source.title, timeout), (error: unknown) => error instanceof SourceUnreadableError && error.denied === false && /connect ETIMEDOUT/.test(error.message));
});

test('PROOF single source reader: the minimum text length applies to both page and extraction', async () => {
  const thin = reading(async () => ({ title: 'T', text: 'too short' }), async () => 'also short');
  await assert.rejects(readArticle(source.url, source.title, thin, 500), /could not be read \(the page held only 9 characters of text\)/);
  assert.equal((await readArticle(source.url, source.title, reading(async () => ({ title: 'T', text: 'too short' }), async () => long), 500)).method, 'extract');
});

test('PROOF unreadable sources reach the user with their real reason, not "unexpected error"', () => {
  const error = new SourceUnreadableError('https://www.computerweekly.com/news/x', 'Page returned HTTP 403', true);
  assert.ok(error instanceof KnowledgeHubError);
  const failure = classifyFailure(error, new AbortController().signal);
  assert.equal(failure.kind, 'failed');
  assert.match(failure.reason, /computerweekly\.com could not be read \(Page returned HTTP 403\)/);
  assert.doesNotMatch(failure.reason, /unexpected error/);
  // A fault nobody anticipated says what it was, with anything that grants access removed.
  const unknown = classifyFailure(new Error('connect ECONNREFUSED https://user:hunter2@example.com/feed?sig=abc123&x=1'), new AbortController().signal).reason;
  assert.match(unknown, /stopped on an unexpected error: connect ECONNREFUSED/);
  assert.match(unknown, /No unchecked output was accepted\.$/);
  assert.doesNotMatch(unknown, /hunter2|abc123/);
  assert.match(classifyFailure(new TypeError('items is not iterable'), new AbortController().signal).reason, /unexpected error: TypeError: items is not iterable\. No unchecked/);
});

test('PROOF a website article with no stored text is draftable by its address; a textless addressless item is not', () => {
  assert.equal(hasDraftableSource({ body: '', source: 'discovered-article', url: 'https://example.com/a' }), true);
  assert.equal(hasDraftableSource({ body: '  ', source: 'discovered-article', url: null }), false);
  assert.equal(hasDraftableSource({ body: '', source: 'email', url: 'https://outlook.office.com/m' }), false, 'an email cannot be read from a link');
  assert.equal(hasDraftableSource({ body: 'Has its own text', source: 'email', url: null }), true);
});

test('PROOF an empty-body website article is read from its address when drafting, never from the feed summary', async () => {
  const empty = { ...source, body: '' };
  const read = await readBlogSource(empty, async () => ({ title: 'Read title', text: long, finalUrl: 'https://example.com/final' }), neverExtract);
  assert.equal(read.body, long);
  assert.equal(read.url, 'https://example.com/final');
  assert.equal(read.title, 'Read title');
  await assert.rejects(readBlogSource(empty, async () => { throw new Error('Page returned HTTP 403'); }, async () => null), /No draft was written/);
});

test('earlier posts are ranked by overlap with the source and limited to blog posts', async () => {
  const db = new PGlite();
  await db.exec(`CREATE TABLE content_items (id text, source_id text, body text, published_at timestamptz, source text, title text, summary text NOT NULL DEFAULT '', url text, tags text[] NOT NULL DEFAULT '{}');
    INSERT INTO content_items (source,title,summary,url,tags) VALUES
      ('cms-blog', 'Copilot extensibility needs governance', 'plugins and admins', 'https://blog/a', '{Copilot,plugins}'),
      ('cms-blog', 'Azure landing zones', 'networking', 'https://blog/b', '{Azure}'),
      ('discovered-article', 'Copilot plugin registry news', '', 'https://news/c', '{Copilot}');`);
  const posts = await findEarlierPosts(db as unknown as Pool, 'Copilot plugin registry for admins');
  assert.deepEqual(posts, [{ title: 'Copilot extensibility needs governance', url: 'https://blog/a' }]);
  assert.deepEqual(await findEarlierPosts(db as unknown as Pool, '!!'), []);
  await db.close();
});

test('blog voice and earlier posts filter excluded IDs and aliases before applying limits', async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE content_items (id text, source_id text, body text, published_at timestamptz,
      source text, title text, summary text, url text, tags text[]);
      INSERT INTO content_items VALUES
      ('one','external-one',repeat('x', 250),now(),'cms-blog','Copilot excluded','Copilot','https://blog/one','{Copilot}'),
      ('two','external-two',repeat('y', 250),now(),'cms-blog','Copilot retained','Copilot','https://blog/two','{Copilot}');`);
    const pool = db as unknown as Pool;
    assert.deepEqual((await findBlogVoiceSamples(pool, new Set(['external-one']))).map(item => item.title), ['Copilot retained']);
    assert.deepEqual((await findEarlierPosts(pool, 'Copilot', 1, new Set(['earlier-post:one']))).map(item => item.title), ['Copilot retained']);
  } finally { await db.close(); }
});
