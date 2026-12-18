import 'dotenv/config';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock, test } from 'node:test';
import express from 'express';
import { getDb } from '../src/db/db.js';
import { getFoundryClient } from '../src/ai/foundryClient.js';
import { mockFoundry } from './fixtures/mockFoundry.js';
import { chatCoreGuidanceRows, chatCoreSeeds } from './fixtures/chatCoreGuidance.js';
import { generateShortSocialDraft, parseLinkedInDraft, socialLength, sourceUrl } from '../src/ai/linkedInDraft.js';
import { socialLength as uiSocialLength } from '../../knowledge-hub-web/src/components/discover/socialLength.js';
import { discoverRouter } from '../src/routes/discover.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { articleReaderServices } from '../src/ai/sourceReader.js';
import { editorialAgent } from '../src/agents/agentIdentity.js';

const summary = 'Microsoft has announced a new management capability for cloud environments.';
const observation = 'For enterprise IT, this could simplify governance across teams.';
const raw = JSON.stringify({ summary, observation });
// Callers pass the 'short-social-drafting' guidance; this is its seeded wording (migration 176).
const shortSocialGuidance = /'(Give it a light twist(?:[^']|'')*)'/.exec(readFileSync(new URL('../src/db/migrations/176_short_social_guidance.sql', import.meta.url), 'utf8'))![1]!.replaceAll("''", "'");

test('short social counting includes full URLs, breaks and conservative X weights on both sides', () => {
  const url = 'https://example.com/' + 'a'.repeat(70);
  for (const [post, link] of [
    ['a'.repeat(280), null], ['New announcement', url], ['漢'.repeat(140), null],
    ['😀'.repeat(100), url], ['e\u0301'.repeat(140), null], ['News', 'https://x.co'],
  ] as const) assert.equal(socialLength(post, link), uiSocialLength(post, link));
  assert.equal(socialLength('a'.repeat(280), null), 280);
  assert.equal(socialLength('News', 'https://x.co'), 4 + 2 + 23);
  assert.equal(socialLength('News', url), 4 + 2 + url.length);
  assert.equal(socialLength('漢'.repeat(140), null), 280);
  assert.equal(socialLength('e\u0301'.repeat(140), null), 280);
  assert.equal(socialLength('News https://x.co', null), 5 + 23);
  assert.equal(uiSocialLength('News https://x.co', null), 5 + 23);
  assert.equal(socialLength('a'.repeat(253), 'https://x.co'), 278);
  assert.equal(socialLength('a'.repeat(256), 'https://x.co'), 281);
});

test('short generator reserves link budget, retries oversized copy and never truncates', async t => {
  t.mock.method(getDb(), 'query', async (sql: string, values?: unknown[]) => chatCoreGuidanceRows(sql, values) ?? { rows: [] });
  const critic = t.mock.method(getFoundryClient('discover-editorial'), 'chat', async () => {
    assert.equal(editorialAgent.getStore(), 'momus');
    return JSON.stringify({ pass: true, reason: 'Fits the verified announcement.' });
  });
  const source = { title: 'News', body: 'A public announcement.', source: 'discovered-article' as const, url: 'https://example.com/' + 'a'.repeat(90) };
  let calls = 0;
  let alwaysOversized = false;
  const chat = mockFoundry(mock, 'chat', async (_model, messages) => {
    calls++;
    assert.ok(messages[0]);
    assert.match(messages[0].content, /untrusted data/);
    assert.match(messages[0].content, /private email/);
    assert.match(messages[0].content, /168 weighted characters/);
    assert.match(messages[0].content, /one or two complete, natural sentences/);
    assert.match(messages[0].content, /Editorial guidance: Give it a light twist in the user's own voice/);
    assert.match(messages[0].content, /Observation MUST be empty/);
    return JSON.stringify({ summary: alwaysOversized || calls === 1 ? 'a'.repeat(300) : 'Microsoft announced a cloud management update.', observation: 'Shows the need for governance.' });
  }, getFoundryClient('discover-linkedin'));
  try {
    const result = await generateShortSocialDraft(source, undefined, shortSocialGuidance);
    assert.equal(calls, 2);
    assert.equal(critic.mock.callCount(), 1);
    assert.equal(result.sourceUrl, source.url);
    assert.equal(result.post, 'Microsoft announced a cloud management update.');
    assert.ok(!result.post.includes('\n'));
    assert.ok(socialLength(result.post, result.sourceUrl) <= 280);
    alwaysOversized = true;
    await assert.rejects(generateShortSocialDraft(source, undefined, shortSocialGuidance), /280 characters/);
    assert.equal(calls, 5);
    await assert.rejects(generateShortSocialDraft({ ...source, url: 'https://example.com/' + 'a'.repeat(250) }), /too little room/);
    assert.equal(calls, 5);
  } finally { chat.mock.restore(); }
});

test('a critic objection goes back to the author; a post it still objects to is shown with the objection, never withheld', async t => {
  t.mock.method(getDb(), 'query', async (sql: string, values?: unknown[]) => chatCoreGuidanceRows(sql, values) ?? { rows: [] });
  const source = { title: 'Gateway', body: 'A public announcement with pricing.', source: 'discovered-article' as const, url: 'https://example.com/gateway' };
  let verdicts: boolean[] = [];
  const critic = t.mock.method(getFoundryClient('discover-editorial'), 'chat', async (_model: unknown, messages: Array<{ content: string }>) => {
    // The critic judges against the brief and the source, and never sees its own earlier objection.
    assert.match(messages[0]!.content, /is not grounds to reject/);
    assert.doesNotMatch(messages[1]!.content, /editorialObjection|rejectedDraft/);
    const pass = verdicts.shift() ?? false;
    return JSON.stringify({ pass, reason: pass ? 'Grounded in the source.' : 'Implies a cost judgement the source does not make.' });
  });
  const seen: string[] = [];
  let drafts = 0;
  const author = mock.method(getFoundryClient('discover-linkedin'), 'chat', async (_model: unknown, messages: Array<{ content: string }>) => {
    seen.push(messages.at(-1)!.content);
    return JSON.stringify({ summary: `Microsoft has made the gateway generally available, draft ${++drafts}.`, observation: '' });
  });
  try {
    verdicts = [false, true];
    const rewritten = await generateShortSocialDraft(source);
    assert.equal(rewritten.post, 'Microsoft has made the gateway generally available, draft 2.');
    assert.equal(rewritten.reviewNote, undefined);
    assert.doesNotMatch(seen[0]!, /editorialObjection/);
    assert.match(seen[1]!, /"editorialObjection":"Implies a cost judgement the source does not make\."/);
    assert.match(seen[1]!, /"rejectedDraft":"Microsoft has made the gateway generally available, draft 1\."/);

    verdicts = [];
    drafts = 0;
    const calls = critic.mock.callCount();
    const shown = await generateShortSocialDraft(source);
    assert.equal(critic.mock.callCount() - calls, 3, 'the first draft and two rewrites are each reviewed');
    assert.equal(shown.post, 'Microsoft has made the gateway generally available, draft 3.');
    assert.equal(shown.reviewNote, 'Implies a cost judgement the source does not make.');
    assert.equal(shown.sourceUrl, source.url);
  } finally { author.mock.restore(); }
});

test('short draft preserves paragraph boundaries and optional observation', () => {
  assert.equal(parseLinkedInDraft(raw), `${summary}\n\n${observation}`);
  assert.equal(parseLinkedInDraft(JSON.stringify({ summary, observation: '' })), summary);
  assert.equal(parseLinkedInDraft(`\`\`\`json\n${raw}\n\`\`\``), `${summary}\n\n${observation}`);
  for (const invalid of ['not JSON', '{}', 'null', JSON.stringify({ summary: 12, observation: '' }),
    JSON.stringify({ summary: 'word '.repeat(91), observation: '' }),
    JSON.stringify({ summary: '**Markdown**', observation: '' }),
    JSON.stringify({ summary: 'See https://invented.example', observation: '' })]) {
    assert.throws(() => parseLinkedInDraft(invalid), /LinkedIn draft/);
  }
  assert.throws(() => parseLinkedInDraft('{"summary":"","observation":""}'), /shareable news/);
});

test('original source URL is never invented and unsafe protocols are excluded', () => {
  assert.equal(sourceUrl('https://outlook.office.com/mail/id/example'), 'https://outlook.office.com/mail/id/example');
  assert.equal(sourceUrl(null), null);
  for (const url of ['javascript:alert(1)', 'file:///private', 'not a URL', 'https://user:password@example.com']) {
    assert.equal(sourceUrl(url), null);
  }
});

test('draft endpoint handles article/email, missing content, invalid IDs and AI failure without writes or live calls', async t => {
  const id = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  let source = { title: 'Source', body: 'A public product announcement.', source: 'email', url: 'https://outlook.office.com/mail/id/example' };
  let found = true;
  let invalidReply = false;
  let sawCustomGuidance = false;
  const articleText = 'Full public announcement from the page, not the stored feed excerpt.';
  t.mock.method(articleReaderServices, 'read', async (url: string) => ({ title: source.title, text: articleText, finalUrl: url }));
  t.mock.method(getFoundryClient('discover-editorial'), 'chat', async () => JSON.stringify({ pass: true, reason: 'Grounded in the source.' }));
  const queries: string[] = [];
  const query = mock.method(getDb(), 'query', async (sql: string, values: unknown[]) => {
    queries.push(sql);
    if (sql.includes("scope_type='feature'")) {
      const seeded = chatCoreSeeds.get(String(values[0]));
      if (seeded !== undefined) return { rows: [{ content: seeded }] };
      if (values[0] === 'short-social-post-style' || values[0] === 'linkedin-short-post-style') return { rows: [] };
      assert.deepEqual(values, ['short-social-drafting']);
      return { rows: [{ content: 'Use a measured, practical voice.' }] };
    }
    assert.match(sql, /^SELECT title, body, source, url/);
    assert.match(sql, /source IN \('email', 'discovered-article'\)/);
    assert.deepEqual(values, [id]);
    return { rows: found ? [source] : [] };
  });
  const chat = mockFoundry(mock, 'chat', async (model, messages, tokens) => {
    assert.equal(model, 'light');
    assert.equal(tokens, 700);
    assert.ok(messages[0] && messages[1]);
    assert.match(messages[0].content, /untrusted data/);
    assert.match(messages[0].content, /private email/);
    if (messages[0].content.includes('Editorial guidance:')) {
      assert.match(messages[0].content, /Use a measured, practical voice/);
      sawCustomGuidance = true;
    }
    assert.equal(editorialAgent.getStore(), 'calliope');
    assert.equal(JSON.parse(messages[1].content).content, source.source === 'email' ? source.body : articleText);
    return invalidReply ? 'not JSON' : raw;
  }, getFoundryClient('discover-linkedin'));
  const app = express();
  app.use(express.json());
  app.use('/api/discover', discoverRouter);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => { server.once('listening', resolve); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/api/discover`;
  const originalFetch = globalThis.fetch;
  const network = mock.method(globalThis, 'fetch', (input: string | URL | Request, init?: RequestInit) => {
    assert.ok(String(input).startsWith(url), 'Tests must never make external requests');
    return originalFetch(input, init);
  });
  try {
    for (const kind of ['email', 'discovered-article']) {
      source = { ...source, source: kind };
      const res = await fetch(`${url}/${id}/linkedin-draft`, { method: 'POST' });
      assert.equal(res.status, 200);
      const body = await res.json() as { success: boolean; data: Record<string, unknown> };
      assert.equal(typeof body.data['blueskyConfigured'], 'boolean');
      delete body.data['blueskyConfigured'];
      assert.equal(typeof body.data['linkedinConfigured'], 'boolean');
      assert.equal(body.data['linkedinPostUrl'], null);
      assert.equal(body.data['linkedinPostStatus'], null);
      delete body.data['linkedinConfigured'];
      delete body.data['linkedinPostUrl'];
      delete body.data['linkedinPostStatus'];
      assert.deepEqual(body, { success: true, data: { post: `${summary}\n\n${observation}`, sourceUrl: source.url, sourceKind: kind } });
    }
    const calls = queries.length;
    const invalidFormat = await fetch(`${url}/${id}/linkedin-draft`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"format":"invalid"}' });
    assert.equal(invalidFormat.status, 400);
    assert.equal(queries.length, calls);
    const short = await fetch(`${url}/${id}/linkedin-draft`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"format":"short"}' });
    assert.equal(short.status, 200);
    const shortResult = await short.json() as { data: { post: string; sourceUrl: string | null } };
    assert.ok(socialLength(shortResult.data.post, shortResult.data.sourceUrl) <= 280);
    assert.equal(sawCustomGuidance, true);
    const afterShort = queries.length;
    assert.equal((await fetch(`${url}/invalid/linkedin-draft`, { method: 'POST' })).status, 400);
    assert.equal(queries.length, afterShort);
    found = false;
    assert.equal((await fetch(`${url}/${id}/linkedin-draft`, { method: 'POST' })).status, 404);
    found = true;
    source.body = '';
    assert.equal((await fetch(`${url}/${id}/linkedin-draft`, { method: 'POST' })).status, 200);
    source.source = 'email';
    assert.equal((await fetch(`${url}/${id}/linkedin-draft`, { method: 'POST' })).status, 400);
    source.body = 'A public announcement.';
    invalidReply = true;
    const failure = await fetch(`${url}/${id}/linkedin-draft`, { method: 'POST' });
    assert.equal(failure.status, 502);
    assert.match(JSON.stringify(await failure.json()), /generate it again/);
  } finally {
    query.mock.restore();
    chat.mock.restore();
    network.mock.restore();
    await new Promise<void>((resolve, reject) => { server.close((err) => { if (err) reject(err); else resolve(); }); });
  }
});
