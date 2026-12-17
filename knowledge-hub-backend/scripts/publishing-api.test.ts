import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import { createServer } from 'node:http';
import { publishingFixture } from './publishing-fixture.js';
import type { PublishingFeed } from '../src/publishing/contracts.js';

process.env.DATABASE_URL = 'postgresql://isolated.invalid/publishing-api';
const { createPublishingRouter } = await import('../src/routes/publishing.js');
const { createJobsRouter } = await import('../src/routes/jobs.js');
const { executePublishingTool } = await import('../src/ai/publishingTools.js');
const { env } = await import('../src/config/env.js');
const { errorHandler } = await import('../src/middleware/errorHandler.js');
const { feeds, saveFeed } = await import('../src/publishing/store.js');

test('Athena reads and proposes revision-checked changes to the central Bluesky hashtag list', async t => {
  const fixture = await publishingFixture();
  t.after(fixture.close);
  const state = { readCardIds: new Set<string>(), changed: false };
  const read = await executePublishingTool(fixture.db, { action: 'read_hashtag_words' }, 'chat', { state }) as { words: string[]; revision: number };
  assert.ok(read.words.includes('GitHub'));
  assert.ok(read.words.includes('Copilot'));
  const words = [...read.words, 'Snowflake'];
  const proposed = await executePublishingTool(fixture.db, { action: 'save_hashtag_words', revision: read.revision, words }, 'chat', { state }) as {
    confirmationRequired: boolean; proposal: { payload: { id: 'bluesky'; revision: number; enabled: boolean; policy: unknown } };
  };
  assert.equal(proposed.confirmationRequired, true);
  assert.ok(!(await feeds(fixture.db)).find(feed => feed.id === 'bluesky')!.policy.hashtagWords!.includes('Snowflake'));
  const p = proposed.proposal.payload;
  await saveFeed(fixture.db, p.id, p.revision, p.enabled, p.policy, 'human');
  assert.ok((await feeds(fixture.db)).find(feed => feed.id === 'bluesky')!.policy.hashtagWords!.includes('Snowflake'));
  await assert.rejects(saveFeed(fixture.db, p.id, p.revision, p.enabled, p.policy, 'human'), /changed/i);
});

test('chat proposes the same two feed settings; only user confirmation changes them, with audit and stale-write guards', async () => {
  const fixture = await publishingFixture();
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => { Object.assign(req, { userId: 'human' }); next(); });
  app.use('/api/publishing', createPublishingRouter(() => fixture.db));
  app.use('/api/jobs', createJobsRouter(() => fixture.db));
  app.use(errorHandler);
  const server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const origin = `http://127.0.0.1:${address.port}`;
  async function call(path: string, method = 'GET', data?: unknown) {
    const response = await fetch(`${origin}/api${path}`, {
      method, headers: { 'Content-Type': 'application/json' }, ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    return { status: response.status, body: await response.json() as { success: boolean; data: unknown } };
  }
  const mode = env.NODE_ENV; Object.assign(env, { NODE_ENV: 'production' });
  try {
    const initial = (await call('/publishing/feeds')).body.data as PublishingFeed[];
    assert.equal(initial.length, 2); assert.ok(initial.every(f => !f.enabled));
    const feed = initial.find(f => f.id === 'bluesky')!;
    await executePublishingTool(fixture.db, { action: 'save', ...feed, enabled: true, confirmed: true }, 'chat');
    assert.ok(((await call('/publishing/feeds')).body.data as PublishingFeed[]).every(f => !f.enabled), 'model confirmation is not permission');
    await assert.rejects(executePublishingTool(fixture.db, { action: 'approve', confirmed: true }, 'chat'), /Unknown/);
    const proposals = (await call('/jobs/proposals?sessionId=chat')).body.data as Array<{ id: string }>;
    assert.equal(proposals.length, 1);
    assert.equal((await call(`/jobs/proposals/${proposals[0]!.id}/confirm`, 'POST', {})).status, 200);
    const changed = ((await call('/publishing/feeds')).body.data as PublishingFeed[]).find(f => f.id === 'bluesky')!;
    assert.equal(changed.enabled, true); assert.equal(changed.revision, 2);
    assert.equal((await call('/publishing/feeds/bluesky', 'PUT', { ...feed, enabled: false })).status, 409);
    assert.equal((await call('/publishing/feeds/unknown', 'PUT', feed)).status, 422);
    assert.equal((await call('/publishing/topics/not-a-uuid')).status, 422);
    assert.equal((await call('/publishing/history?offset=-1')).status, 422);
    assert.equal((await call('/publishing/topics?offset=bogus')).status, 422);
    assert.ok(((await call('/publishing/audit')).body.data as unknown[]).length);
    const pending = (await fixture.db.query<{ id: string }>(`INSERT INTO publishing_deliveries(identity,destination,account,status,attempted_at)
      VALUES('uncertain','bluesky','fixture','unconfirmed',NOW()-INTERVAL '20 minutes') RETURNING id`)).rows[0]!;
    const at = new Date().toISOString();
    assert.equal((await call(`/publishing/deliveries/${pending.id}/reconcile`, 'POST', { delivered: true, url: 'https://bsky.app/profile/fixture/post/id', publishedAt: at, reason: 'Verified on the profile.' })).status, 200);
    const resolved = (await fixture.db.query<{ status: string; published_at: Date }>('SELECT status,published_at FROM publishing_deliveries WHERE id=$1', [pending.id])).rows[0]!;
    assert.equal(resolved.status, 'sent'); assert.equal(new Date(resolved.published_at).toISOString(), at);
    assert.equal((await call(`/publishing/deliveries/${pending.id}/reconcile`, 'POST', { delivered: false })).status, 422);
    const topic = (await fixture.db.query<{ id: string }>("INSERT INTO publishing_topics(title,fingerprint,state,error) VALUES('Saved draft','recovery-fixture','held','Truncated model JSON') RETURNING id")).rows[0]!;
    await fixture.db.query(`INSERT INTO publishing_sources(item_id,topic_id,title,url,discovered_at)
      VALUES(gen_random_uuid(),$1,'Saved source','https://learn.microsoft.com/fixture',NOW())`, [topic.id]);
    const draft = (await fixture.db.query<{ id: string }>(`INSERT INTO publishing_drafts(topic_id,destination,variant,content,held,review,approval,expires_at)
      VALUES($1,'bluesky','source','{"copy":"The complete saved draft."}',TRUE,'revise','approved',NOW()+INTERVAL '1 day') RETURNING id`, [topic.id])).rows[0]!;
    assert.equal((await call(`/publishing/drafts/${draft.id}/review`, 'POST', { version: 2 })).status, 409);
    assert.equal((await call(`/publishing/drafts/${draft.id}/review`, 'POST', { version: 1 })).status, 200);
    const detail = await call(`/publishing/topics/${topic.id}`);
    const result = detail.body.data as { topic: { state: string; error: string | null }; drafts: Array<{ held: boolean; review: string; approval: string; version: number; content: { copy: string } }> };
    assert.equal(result.topic.state, 'ready'); assert.equal(result.topic.error, null);
    assert.equal(result.drafts[0]!.held, false); assert.equal(result.drafts[0]!.review, 'pending');
    assert.equal(result.drafts[0]!.approval, 'pending'); assert.equal(result.drafts[0]!.version, 1);
    assert.equal(result.drafts[0]!.content.copy, 'The complete saved draft.');
    assert.equal((await call(`/publishing/drafts/${draft.id}/decision`, 'POST', { version: 1, action: 'approve' })).status, 422);
    assert.equal((await fixture.db.query<{ enabled: boolean }>("SELECT enabled FROM publishing_feeds WHERE id='blog-linkedin'")).rows[0]!.enabled, false);
    await fixture.db.query(`INSERT INTO publishing_deliveries(identity,destination,account,topic_id,draft_id,version,status)
      VALUES('recovery-uncertain','bluesky','fixture',$1,$2,1,'unconfirmed')`, [topic.id, draft.id]);
    assert.equal((await call(`/publishing/drafts/${draft.id}/review`, 'POST', { version: 1 })).status, 422);
    assert.equal((await fixture.db.query("SELECT id FROM publishing_events WHERE topic_id=$1 AND event='review-requested'", [topic.id])).rows.length, 1);
    Object.assign(env, { NODE_ENV: 'development' });
    assert.equal((await call('/publishing/feeds/bluesky', 'PUT', { ...changed, enabled: false })).status, 200);
    const localFeed = ((await call('/publishing/feeds')).body.data as PublishingFeed[]).find(f => f.id === 'bluesky')!;
    assert.equal(localFeed.enabled, false);
    await executePublishingTool(fixture.db, { action: 'save', ...localFeed }, 'chat');
    assert.equal(((await call('/publishing/feeds')).body.data as PublishingFeed[]).find(f => f.id === 'bluesky')!.revision, localFeed.revision,
      'chat still proposes rather than applying settings in development');
    const localProposals = (await call('/jobs/proposals?sessionId=chat')).body.data as Array<{ id: string }>;
    assert.equal((await call(`/jobs/proposals/${localProposals[0]!.id}/confirm`, 'POST', {})).status, 200,
      'human-confirmed feed settings work in development without enabling job execution');
    const localTopic = (await fixture.db.query<{ id: string }>(`INSERT INTO publishing_topics(title,fingerprint,state)
      VALUES('Local reviewed post','local-reviewed-post','ready') RETURNING id`)).rows[0]!;
    const schedulable = (await fixture.db.query<{ id: string }>(`INSERT INTO publishing_drafts(topic_id,destination,variant,content,review,reviewed_at,expires_at)
      VALUES($1,'bluesky','source','{"copy":"Complete reviewed hook.","account":"fixture"}','pass',NOW(),NOW()+INTERVAL '1 day') RETURNING id`, [localTopic.id])).rows[0]!;
    await fixture.db.query(`INSERT INTO publishing_versions(draft_id,version,content)
      SELECT id,version,content FROM publishing_drafts WHERE id=$1`, [schedulable.id]);
    assert.equal((await call(`/publishing/drafts/${schedulable.id}/decision`, 'POST', { version: 1, action: 'approve' })).status, 200);
    assert.equal((await fixture.db.query("SELECT approval FROM publishing_drafts WHERE id=$1", [schedulable.id])).rows[0]!.approval, 'approved');
    assert.equal((await call('/publishing/feeds')).status, 200, 'development reads remain available');
  } finally { Object.assign(env, { NODE_ENV: mode }); await new Promise<void>(resolve => server.close(() => resolve())); await fixture.close(); }
});
