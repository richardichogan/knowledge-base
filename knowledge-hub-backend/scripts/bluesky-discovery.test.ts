import 'dotenv/config';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { AtpAgent } from '@atproto/api';
import { getFoundryClient } from '../src/ai/foundryClient.js';
import { env } from '../src/config/env.js';
import { discoverAndFollowBluesky } from '../src/publishing/blueskyDiscovery.js';
import { publishingFixture } from './publishing-fixture.js';

async function setup(t: TestContext) {
  const fixture = await publishingFixture();
  await fixture.pg.exec(`CREATE TABLE builtin_routine_settings (id text PRIMARY KEY, enabled boolean, revision integer);
    CREATE TABLE discovery_sources (title text, group_name text, is_active boolean);`);
  await fixture.pg.exec(readFileSync(new URL('../src/db/migrations/184_bluesky_discovery.sql', import.meta.url), 'utf8'));
  const previousEnvironment = env.NODE_ENV;
  const previousIdentifier = env.BLUESKY_IDENTIFIER;
  env.NODE_ENV = 'production';
  env.BLUESKY_IDENTIFIER = 'fixture.bsky.social';
  t.after(async () => {
    env.NODE_ENV = previousEnvironment;
    env.BLUESKY_IDENTIFIER = previousIdentifier;
    await fixture.close();
  });
  t.mock.getter(env, 'BLUESKY_APP_PASSWORD', () => 'fixture-password');
  t.mock.getter(AtpAgent.prototype, 'session', () => ({ did: 'did:plc:owner' }));
  t.mock.method(AtpAgent.prototype, 'login', async () => ({}));
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Unexpected external request'); });
  const api = new AtpAgent({ service: 'https://fixture.test' });
  const feed = Object.getPrototypeOf(api.app.bsky.feed);
  const actor = Object.getPrototypeOf(api.app.bsky.actor);
  t.mock.method(actor, 'getProfile', async ({ actor: did }: { actor: string }) =>
    ({ data: { did, handle: `${did}.test`, viewer: {} } }));
  t.mock.method(feed, 'getAuthorFeed', async ({ actor: did }: { actor: string }) => ({
    data: { feed: [{ post: { author: { did }, uri: `at://${did}/post/1`, record: { text: 'Recent original post' } } }] },
  }));
  t.mock.method(getFoundryClient('bluesky-discovery'), 'chatBulk',
    async (messages, _tokens, _timeout, _effort, schema) => schema?.name === 'bluesky_discovery_queries'
      ? JSON.stringify({ queries: ['cloud engineering'] })
      : JSON.stringify({ relevant: !messages[1]?.content?.includes('did:plc:irrelevant'), reason: 'Assessed recent posts.' }));
  return { fixture, feed };
}

test('discovers paginated accounts once and follows only relevant candidates', async t => {
  const { fixture, feed } = await setup(t);
  t.mock.method(feed, 'searchPosts', async ({ cursor }: { cursor?: string }) => ({
    data: cursor
      ? { posts: [{ author: { did: 'did:plc:relevant', handle: 'relevant.test' } }] }
      : { cursor: 'next', posts: [
        { author: { did: 'did:plc:relevant', handle: 'relevant.test' } },
        { author: { did: 'did:plc:irrelevant', handle: 'irrelevant.test' } },
      ] },
  }));
  const follow = t.mock.method(AtpAgent.prototype, 'follow', async (did: string) => ({ uri: `at://owner/follow/${did}`, cid: 'fixture' }));
  await discoverAndFollowBluesky(fixture.db, 0);
  assert.equal(follow.mock.callCount(), 1);
  assert.equal(follow.mock.calls[0]?.arguments[0], 'did:plc:relevant');
  const accounts = await fixture.db.query('SELECT subject_did,status FROM bluesky_discovery_accounts ORDER BY subject_did');
  assert.deepEqual(accounts.rows, [
    { subject_did: 'did:plc:irrelevant', status: 'irrelevant' },
    { subject_did: 'did:plc:relevant', status: 'followed' },
  ]);
});

test('an interrupted follow is checked and never resent when its outcome is uncertain', async t => {
  const { fixture, feed } = await setup(t);
  t.mock.method(feed, 'searchPosts', async () => ({
    data: { posts: [{ author: { did: 'did:plc:relevant', handle: 'relevant.test' } }] },
  }));
  const follow = t.mock.method(AtpAgent.prototype, 'follow', async () => { throw new Error('Connection interrupted'); });
  await assert.rejects(discoverAndFollowBluesky(fixture.db, 0), /Connection interrupted/);
  await assert.rejects(discoverAndFollowBluesky(fixture.db, 0), /outcome is uncertain/);
  await discoverAndFollowBluesky(fixture.db, 0);
  assert.equal(follow.mock.callCount(), 1);
  const result = await fixture.db.query('SELECT status FROM bluesky_discovery_accounts');
  assert.equal(result.rows[0]?.status, 'uncertain');
});
