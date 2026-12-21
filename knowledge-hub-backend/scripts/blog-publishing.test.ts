import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';

process.env['BLOG_POSTS_API_KEY'] = 'isolated-fixture-key';
process.env['BLOG_POSTS_URL'] = 'https://blog.fixture.test/api/v2/posts/';
const { BLOG_CATEGORIES, BLOG_CATEGORY_RULES, BLOG_PACKAGE_CONTRACT } = await import('../src/ai/blogHouseStyle.js');
const { parsePublishBody, sendToBlog } = await import('../src/services/blogPublisher.js');
const { parseBlogDraft, generateBlogDraft, generateIdeasBlogDraft, POST_TYPES } = await import('../src/ai/blogDraft.js');

const fields = {
  title: 'An enterprise view', excerpt: 'Preview.', summary: 'A short summary.', content: '<p>A grounded view.</p>',
  keyTakeaways: [], categories: ['AI', 'Copilot'], tags: ['Dynamics 365'],
};

test('taxonomy matches the blog rejection contract', () => {
  assert.deepEqual(BLOG_CATEGORIES, [
    'AI', 'Copilot', 'Microsoft Azure', 'Bicep', 'Virtual Machines', 'Cost Management',
    'Security', 'Entra', 'Azure AD', 'Governance', 'GitHub', 'Development', 'PowerShell',
    'Microsoft 365', 'SharePoint Online', 'Architecture', 'Thought Leadership', 'Training',
  ]);
  assert.ok(BLOG_PACKAGE_CONTRACT.includes(BLOG_CATEGORY_RULES));
});

test('all publishing formats canonicalise and deduplicate accepted categories, keeping topical tags', () => {
  for (const postType of POST_TYPES) {
    const post = parsePublishBody({ ...fields, postType, categories: [' ai ', 'COPILOT', 'Microsoft azure', 'AI'] });
    assert.deepEqual(post.categories, ['AI', 'Copilot', 'Microsoft Azure']);
    assert.deepEqual(post.tags, ['Dynamics 365']);
    assert.equal(post.postType, postType);
  }
});

test('unsupported categories fail before delivery with actionable guidance, including quick takes', () => {
  for (const postType of POST_TYPES) {
    for (const category of ['Dynamics 365', 'Power Platform', 'AI & Copilot', 'Azure', 'Quick Take']) {
      assert.throws(() => parsePublishBody({ ...fields, postType, categories: [category] }), error =>
        error instanceof Error && error.message.includes(category) &&
        error.message.includes('Use any of: AI, Copilot, Microsoft Azure') &&
        error.message.includes('belong in tags'));
    }
  }
});

test('the CMS tag limit is enforced before publishing without changing the article', () => {
  const tags = Array.from({ length: 30 }, (_, i) => `Technology ${i}`);
  const post = parsePublishBody({ ...fields, tags });
  assert.deepEqual(post.tags, tags);
  assert.equal(post.content, fields.content);
  assert.throws(() => parsePublishBody({ ...fields, tags: [...tags, 'One more'] }), /at most 30 tags/);
  assert.match(BLOG_PACKAGE_CONTRACT, /at most 30 tags/);
});

test('definite CMS validation rejections are not reported as uncertain server failures', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(
    JSON.stringify({ error: 'Validation failed', details: ['tags has more than 30 items'] }),
    { status: 400 },
  ));
  const result = await sendToBlog(parsePublishBody(fields));
  assert.equal(result.httpStatus, 400);
  assert.equal(result.payload.success, false);
  if (!result.payload.success) assert.match(result.payload.error.message, /400 Validation failed tags/);
});
test('a CMS request timeout remains uncertain rather than enabling a duplicate retry', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'Request timed out' }), { status: 408 }));
  const result = await sendToBlog(parsePublishBody(fields));
  assert.equal(result.httpStatus, 502);
  assert.equal(result.payload.success, false);
});

test('Discover sends the reviewed draft directly; changed copy, a different item or a different owner never reach the CMS', async t => {
  const { getDb } = await import('../src/db/db.js');
  const { discoverRouter } = await import('../src/routes/discover.js');
  const { errorHandler } = await import('../src/middleware/errorHandler.js');
  const { critiqueBlogCandidate } = await import('../src/ai/blogEditorial.js');
  const { jobData, verifiedPost } = await import('../src/services/blogJobs.js');
  const pg = new PGlite();
  t.after(() => pg.close());
  const item = randomUUID(), other = randomUUID(), job = randomUUID(), assignment = randomUUID();
  const subject = `discover:${item}`;
  const draft = { ...fields, postType: 'quick' as const, sourceUrl: null };
  const signature = verifiedPost(draft);
  const critique = await critiqueBlogCandidate(draft, draft, JSON.stringify({ text: 'A grounded view.' }), signature, {
    chat: async (_model, _messages, _tokens, _ms, _signal, schema) => JSON.stringify(schema?.name === 'blog_paragraph_review'
      ? { action: 'keep', after: '', findings: [] } : schema?.name === 'blog_editorial_review' ? { findings: [], majorRisks: [] } : { findings: [] }),
  });
  assert.equal(critique.complete && critique.verification.verified, true);
  await pg.exec(`CREATE TABLE agent_assignments(id UUID PRIMARY KEY, owner_id TEXT);
    CREATE TABLE content_items(id UUID PRIMARY KEY, source TEXT, workflow_state TEXT, metadata JSONB);
    CREATE TABLE agent_jobs(id UUID PRIMARY KEY, assignment_id UUID, specialist TEXT, subject_id TEXT, status TEXT, input JSONB, result JSONB);
    CREATE TABLE ai_workflow_runs(id UUID PRIMARY KEY,job_id UUID,status TEXT,outcome TEXT,started_at TIMESTAMPTZ);`);
  await pg.query('INSERT INTO agent_assignments VALUES($1,$2)', [assignment, 'owner']);
  await pg.query("INSERT INTO content_items VALUES ($1,'discovered-article','saved','{}'),($2,'discovered-article','saved','{}')", [item, other]);
  await pg.query("INSERT INTO agent_jobs VALUES ($1,$2,'blog-writer',$3,'done',$4,$5)", [job, assignment, subject,
    JSON.stringify({ blogCheckpoint: { draft, originalDraft: draft, stages: critique.stages } }),
    JSON.stringify({ data: { ...jobData(job, subject, draft, critique.verification), verifiedSignature: signature } })]);
  t.mock.method(getDb(), 'query', (sql: string, values?: unknown[]) => pg.query(sql, values));
  t.mock.method(getDb(), 'connect', async () => ({
    query: (sql: string, values?: unknown[]) => sql.startsWith('SELECT pg_advisory_')
      ? Promise.resolve({ rows: [{}], rowCount: 1 })
      : pg.query(sql, values),
    release() {},
  }));
  const app = express(); app.use(express.json());
  let owner = 'owner';
  app.use((req, _res, next) => { Object.assign(req, { userId: owner }); next(); });
  app.use('/discover', discoverRouter); app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve())));
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const localFetch = globalThis.fetch;
  const cms = t.mock.method(globalThis, 'fetch', async (...[url, init]: Parameters<typeof fetch>) => {
    assert.equal(String(url), 'https://blog.fixture.test/api/v2/posts/');
    assert.equal(init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(init?.body)), parsePublishBody({ ...draft, status: 'published' }));
    return Response.json({ url: 'https://blog.fixture.test/posted' }, { status: 201 });
  });
  const publish = (id: string, content = draft.content) => localFetch(`http://127.0.0.1:${address.port}/discover/${id}/blog-publish`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...draft, content, status: 'published', jobId: job }) });
  assert.equal((await publish(item, '<p>Unreviewed copy.</p>')).status, 409);
  assert.equal((await publish(other)).status, 404);
  owner = 'other-owner';
  assert.equal((await publish(item)).status, 404);
  assert.equal(cms.mock.callCount(), 0);
  owner = 'owner';
  const sent = await publish(item);
  assert.equal(sent.status, 200);
  assert.equal((await sent.json()).data.status, 'published');
  assert.equal(cms.mock.callCount(), 1);
  assert.equal((await pg.query<{ workflow_state: string }>('SELECT workflow_state FROM content_items WHERE id=$1', [item])).rows[0]?.workflow_state, 'published');
});

test('a post with a dead link is not sent, and the verified replacement is named', async t => {
  const sends = t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 201 }));
  const dead = 'https://partner.microsoft.com/en-us/training/advanced-specialization-made-up';
  const good = 'https://learn.microsoft.com/partner-center/membership/ms-learn-associate';
  const deps = {
    check: async (url: string) => url === dead ? { url, status: 'broken' as const, reason: 'Page Not Found' } : { url, status: 'ok' as const, reason: 'ok' },
    search: async () => [{ url: good, title: 'Link your Microsoft Learn account', snippet: '' }],
    choose: async () => good,
  };
  const result = await sendToBlog(parsePublishBody({ ...fields, content: `<p>Read the <a href="${dead}">training guide</a>.</p>` }), deps);
  assert.equal(result.httpStatus, 422);
  assert.equal(sends.mock.callCount(), 0);
  if (!result.payload.success) {
    assert.equal(result.payload.error.code, 'DEAD_LINKS');
    assert.ok(result.payload.error.message.includes(good));
  }
  const fine = await sendToBlog(parsePublishBody({ ...fields, content: `<p>Read the <a href="${good}">guide</a>.</p>` }), deps);
  assert.equal(fine.payload.success, true);
});

test('generated drafts enforce canonical categories instead of returning an unpublishable package', () => {
  const parsed = parseBlogDraft(JSON.stringify({ ...fields, categories: [' ai ', 'AI', 'copilot', 'Quick Take'] }), null);
  assert.deepEqual(parsed.categories, ['AI', 'Copilot']);
  assert.throws(() => parseBlogDraft(JSON.stringify({ ...fields, categories: ['Dynamics 365'] }), null),
    /unsupported blog categories: Dynamics 365/);
});

test('editorial style patterns never prevent article or quick-take delivery', () => {
  for (const status of ['draft', 'published'] as const) {
    const content = '<p>In enterprise IT, identity and permissions now travel with the agent.</p>';
    assert.equal(parsePublishBody({ ...fields, status, content }).content, content);
    const triplet = 'Engineering process, policy, and evidence already meet.';
    const contrast = 'It is not a switch, it is a boundary.';
    const allowed = `<p>${triplet} ${triplet} ${contrast} ${contrast}</p>`;
    assert.equal(parsePublishBody({ ...fields, status, postType: 'article', content: allowed }).content, allowed);
    assert.equal(parsePublishBody({
      ...fields, status, postType: 'article', content: `<p>${triplet} ${triplet} ${triplet}</p>`,
    }).content, `<p>${triplet} ${triplet} ${triplet}</p>`);
    assert.doesNotThrow(() => parsePublishBody({
      ...fields, status, postType: 'article', content: `<p>${contrast} ${contrast} ${contrast}</p>`,
    }));
    const lessLike = 'This looks less like storage, and more like governance.';
    const factualContrast = 'The service uses a queue rather than a database.';
    assert.equal(parsePublishBody({ ...fields, status, postType: 'article',
      content: `<p>${lessLike} ${lessLike} ${factualContrast}</p>` }).content, `<p>${lessLike} ${lessLike} ${factualContrast}</p>`);
    assert.doesNotThrow(() => parsePublishBody({ ...fields, status, postType: 'article',
      content: `<p>${lessLike} ${lessLike} ${lessLike}</p>` }));
    assert.equal(parsePublishBody({ ...fields, status, postType: 'article', excerpt: contrast,
      content: `<p>${contrast} ${contrast}</p>` }).content, `<p>${contrast} ${contrast}</p>`);
    assert.doesNotThrow(() => parsePublishBody({ ...fields, status, postType: 'quick', content: `<p>${triplet}</p>` }));
  }
});

test('weekly publication preserves citation punctuation and does not reimpose a style gate after editorial approval', () => {
  const content = '<p>In plain terms, Microsoft updated Azure.</p><p><a href="https://example.com/identity">AI agents are coming—are your identity controls prepared?</a></p>';
  const post = parsePublishBody({ ...fields, postType: 'weekly', status: 'published', title: 'Microsoft – the weekly updates', content });
  assert.equal(post.content, content);
  assert.equal(post.title, 'Microsoft – the weekly updates');
  assert.throws(() => parsePublishBody({ ...fields, postType: 'weekly', content: '' }), /required to publish/);
  assert.throws(() => parsePublishBody({ ...fields, postType: 'weekly', slug: 'Invalid Slug' }), /Slug/);
});

test('publication preserves reviewed punctuation and treats quick-take layout and length as editorial advice', () => {
  const content = `<h2>Context</h2><p>${'word '.repeat(605)}A judgement — with context.</p>`;
  const post = parsePublishBody({ ...fields, postType: 'quick', title: 'A'.repeat(65), content,
    keyTakeaways: ['One.', 'Two.', 'Three.'] });
  assert.equal(post.content, content);
  assert.equal(post.keyTakeaways.length, 3);
});

test('source and ideas drafts use the accepted taxonomy for both quick takes and articles', async () => {
  const prompts: string[] = [];
  const client = { chat: async (_model: string, messages: Array<{ content: string }>, _tokens?: number, _timeout?: number, _signal?: AbortSignal, schema?: { name: string }) => {
    if (schema?.name === 'blog_research_plan') return JSON.stringify({ queries: [] });
    if (schema?.name === 'blog_editorial_review') return JSON.stringify({ findings: [], majorRisks: [] });
    if (schema?.name === 'blog_paragraph_review') return JSON.stringify({ action: 'keep', after: '', findings: [] });
    if (messages[0]!.content.includes('Review factual claims') || messages[0]!.content.includes('Review style, length and coherence')) {
      return JSON.stringify({ findings: [] });
    }
    prompts.push(messages[0]!.content);
    return JSON.stringify(fields);
  } };
  for (const length of ['short', 'long'] as const) {
    const source = await generateBlogDraft({ title: 'News', body: 'Source facts.', source: 'discovered-article', url: null }, null, length, [], client);
    const ideas = await generateIdeasBlogDraft('Theme', [{ body: 'An idea.', sourceTitle: null }], length, [], client);
    assert.equal(source.postType, length === 'short' ? 'quick' : 'article');
    assert.equal(ideas.postType, source.postType);
  }
  assert.equal(prompts.length, 4);
  assert.ok(prompts.every(prompt => prompt.includes(BLOG_CATEGORY_RULES)));
});

test('delivery uses the configured endpoint and preserves quick post type independently of categories', async t => {
  t.mock.method(globalThis, 'fetch', async (url: string | URL | Request, options?: RequestInit) => {
    assert.equal(url, 'https://blog.fixture.test/api/v2/posts/');
    assert.equal(options?.method, 'POST');
    const post = JSON.parse(String(options?.body));
    assert.equal(post.postType, 'quick');
    assert.deepEqual(post.categories, ['AI', 'Copilot']);
    assert.deepEqual(post.tags, ['Dynamics 365']);
    return new Response(JSON.stringify({ url: 'https://blog.fixture.test/post' }), { status: 201 });
  });
  const result = await sendToBlog(parsePublishBody({ ...fields, postType: 'quick', status: 'draft' }));
  assert.equal(result.payload.success, true);
});

test('an excerpt over the blog limit is left out so the post still publishes; a fitting one is sent unchanged', async t => {
  const sent: Array<Record<string, unknown>> = [];
  t.mock.method(globalThis, 'fetch', async (_url: string | URL | Request, options?: RequestInit) => {
    const body = JSON.parse(String(options?.body)) as Record<string, unknown>;
    sent.push(body);
    if (typeof body['excerpt'] === 'string' && body['excerpt'].length > 300) {
      return new Response(JSON.stringify({ error: 'Validation failed', details: ['excerpt must be 300 characters or fewer'] }), { status: 400 });
    }
    return new Response(JSON.stringify({ url: 'https://blog.fixture.test/post' }), { status: 201 });
  });
  const long = 'Word '.repeat(61).trim();
  const fitting = 'x'.repeat(300);
  const longPost = parsePublishBody({ ...fields, postType: 'weekly', excerpt: long });
  assert.equal((await sendToBlog(longPost)).payload.success, true);
  assert.equal(longPost.excerpt, long);
  assert.equal(sent[0]!['excerpt'], undefined);
  assert.equal(sent[0]!['content'], fields.content);
  assert.equal((await sendToBlog(parsePublishBody({ ...fields, postType: 'weekly', excerpt: fitting }))).payload.success, true);
  assert.equal(sent[1]!['excerpt'], fitting);
});

test('the editor category endpoint serves the same taxonomy used by generation and publishing', async t => {
  const { default: express } = await import('express');
  const { discoverRouter } = await import('../src/routes/discover.js');
  const app = express();
  app.use('/api/discover', discoverRouter);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close(error => { if (error) reject(error); else resolve(); });
  }));
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const response = await fetch(`http://127.0.0.1:${address.port}/api/discover/blog-categories`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { success: true, data: BLOG_CATEGORIES });
});
