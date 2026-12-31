import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { AtpAgent } from '@atproto/api';
import { getFoundryClient } from '../src/ai/foundryClient.js';
import { env } from '../src/config/env.js';
import { activateBlueskyReplies, assertAutomaticBlueskyRepliesSucceeded, collectBlueskyReplies, decideBlueskyReply, editBlueskyReply, hasAutomaticBlueskyReplyWork, queueAutomaticBlueskyReplies, readBlueskyReply, selectBlueskyDiscoveryReplies, sendApprovedBlueskyReplies, setBlueskyReplyEditor } from '../src/publishing/blueskyReplies.js';
import { reviewBlueskyReplyTics } from '../src/publishing/blueskyReplyReview.js';
import { publishingFixture } from './publishing-fixture.js';

async function setup(t: TestContext) {
  const fixture = await publishingFixture();
  const identifier = env.BLUESKY_IDENTIFIER;
  Object.assign(env, { BLUESKY_IDENTIFIER: 'owner.test' });
  t.mock.getter(env, 'BLUESKY_APP_PASSWORD', () => 'fixture-password');
  t.mock.getter(AtpAgent.prototype, 'session', () => ({ did: 'did:plc:owner', handle: 'owner.test' }));
  t.mock.method(AtpAgent.prototype, 'login', async () => ({}));
  t.after(async () => { Object.assign(env, { BLUESKY_IDENTIFIER: identifier }); await fixture.close(); });
  const result = await fixture.db.query<{ id: string }>(`INSERT INTO bluesky_reply_drafts(
    account_did,source_uri,source_cid,root_uri,root_cid,source_author_did,source_author_handle,source_text,source_created_at,kind,copy,status)
    VALUES('did:plc:owner','at://did:plc:other/app.bsky.feed.post/reply','parent-cid',
      'at://did:plc:owner/app.bsky.feed.post/root','root-cid','did:plc:other','other.test','Original',NOW(),'reply','Draft','draft') RETURNING id`);
  return { ...fixture, id: result.rows[0]!.id };
}

test('reply edits require the saved version and protect an open editor from Athena', async t => {
  const { db, id } = await setup(t);
  const editor = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const registration = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  await setBlueskyReplyEditor(db, id, 1, editor, registration, 'owner', true);
  await assert.rejects(editBlueskyReply(db, id, 1, 'Athena edit', 'chat:session'), /editor is open/);
  await assert.rejects(decideBlueskyReply(db, id, 1, 'approve', 'owner'), /Finish editing/);
  await editBlueskyReply(db, id, 1, 'User edit', 'owner');
  await setBlueskyReplyEditor(db, id, 1, editor, registration, 'owner', false);
  await assert.rejects(editBlueskyReply(db, id, 1, 'Stale edit', 'owner'), /changed/);
  assert.equal((await readBlueskyReply(db, id)).copy, 'User edit');
});

test('approval respects the posting pause', async t => {
  const { db, id } = await setup(t);
  const post = t.mock.method(AtpAgent.prototype, 'post', async () => ({ uri: 'at://did:plc:owner/app.bsky.feed.post/new', cid: 'new' }));
  assert.equal(await decideBlueskyReply(db, id, 1, 'approve', 'owner'), 'paused');
  assert.equal((await readBlueskyReply(db, id)).status, 'approved');
  assert.equal(post.mock.callCount(), 0);
});

test('rejecting a draft never sends it', async t => {
  const { db, id } = await setup(t);
  const post = t.mock.method(AtpAgent.prototype, 'post', async () => ({ uri: 'at://did:plc:owner/app.bsky.feed.post/new', cid: 'new' }));
  assert.equal(await decideBlueskyReply(db, id, 1, 'reject', 'owner'), 'rejected');
  assert.equal((await readBlueskyReply(db, id)).status, 'rejected');
  assert.equal(post.mock.callCount(), 0);
});

test('collection includes new replies to account posts, without backfilling or duplicating', async t => {
  const { db } = await setup(t);
  const agent = new AtpAgent({ service: 'https://fixture.test' });
  const notifications = Object.getPrototypeOf(agent.app.bsky.notification);
  const feed = Object.getPrototypeOf(agent.app.bsky.feed);
  const parent = 'at://did:plc:owner/app.bsky.feed.post/root';
  const ref = { uri: parent, cid: 'root-cid' };
  const makeReply = (uri: string, indexedAt: string) => ({
    uri, cid: 'cid', indexedAt, reason: 'reply', author: { did: 'did:plc:other', handle: 'other.test' },
    record: { $type: 'app.bsky.feed.post', text: 'A new reply', createdAt: indexedAt, reply: { root: ref, parent: ref } },
  });
  const start = new Date(Date.now() - 60_000);
  await activateBlueskyReplies(db, start);
  t.mock.method(notifications, 'listNotifications', async () => ({ data: { notifications: [
    makeReply('at://did:plc:other/app.bsky.feed.post/new', new Date().toISOString()),
    makeReply('at://did:plc:other/app.bsky.feed.post/old', new Date(start.getTime() - 60_000).toISOString()),
  ] } }));
  t.mock.method(feed, 'getPosts', async () => ({ data: { posts: [
    { uri: parent, author: { handle: 'owner.test' }, record: { text: 'My post' } },
  ] } }));
  await collectBlueskyReplies(db);
  await collectBlueskyReplies(db);
  const rows = await db.query("SELECT source_uri FROM bluesky_reply_drafts WHERE source_uri LIKE '%/new' OR source_uri LIKE '%/old'");
  assert.deepEqual(rows.rows, [{ source_uri: 'at://did:plc:other/app.bsky.feed.post/new' }]);
});

test('daily discovery selects at most two saved posts and does not repeat the selection', async t => {
  const { db } = await setup(t);
  const run = (await db.query<{ id: string }>(`INSERT INTO bluesky_discovery_runs(account_did,since_at,until_at,queries,status)
    VALUES('did:plc:owner',NOW(),NOW(),'[]','running') RETURNING id`)).rows[0]!.id;
  const first = 'at://did:plc:one/app.bsky.feed.post/one';
  const second = 'at://did:plc:two/app.bsky.feed.post/two';
  for (const [uri, author] of [[first, 'one.test'], [second, 'two.test']]) {
    await db.query(`INSERT INTO bluesky_discovery_posts(run_id,uri,cid,author_did,author_handle,text,created_at,likes,replies,reposts)
      VALUES($1,$2,'cid','did:plc:other',$3,'Relevant post',NOW(),1,1,1)`, [run, uri, author]);
  }
  const select = t.mock.method(getFoundryClient('bluesky-discovery'), 'chatBulk', async () => JSON.stringify({ uris: [first, second] }));
  await selectBlueskyDiscoveryReplies(db, run, 'did:plc:owner', ['cloud']);
  await selectBlueskyDiscoveryReplies(db, run, 'did:plc:owner', ['cloud']);
  const rows = await db.query("SELECT source_uri FROM bluesky_reply_drafts WHERE discovery_run_id=$1 ORDER BY source_uri", [run]);
  assert.deepEqual(rows.rows.map(row => row.source_uri), [first, second]);
  assert.equal(select.mock.callCount(), 1);
});

test('approval sends the exact saved reply with the original thread references', async t => {
  const { db, id } = await setup(t);
  await db.query("UPDATE publishing_feeds SET enabled=TRUE WHERE id='bluesky'");
  const post = t.mock.method(AtpAgent.prototype, 'post', async () => ({ uri: 'at://did:plc:owner/app.bsky.feed.post/new', cid: 'new' }));
  assert.equal(await decideBlueskyReply(db, id, 1, 'approve', 'owner'), 'sent');
  assert.equal(post.mock.callCount(), 1);
  const record = post.mock.calls[0]!.arguments[0];
  assert.ok(record);
  assert.equal(record.text, 'Draft');
  assert.deepEqual(record.reply, {
    parent: { uri: 'at://did:plc:other/app.bsky.feed.post/reply', cid: 'parent-cid' },
    root: { uri: 'at://did:plc:owner/app.bsky.feed.post/root', cid: 'root-cid' },
  });
  assert.equal((await readBlueskyReply(db, id)).status, 'sent');
  await assert.rejects(decideBlueskyReply(db, id, 1, 'approve', 'owner'), /changed/);
  assert.equal(post.mock.callCount(), 1);
});

test('an uncertain send is recorded and never retried automatically', async t => {
  const { db, id } = await setup(t);
  await db.query("UPDATE publishing_feeds SET enabled=TRUE WHERE id='bluesky'");
  const post = t.mock.method(AtpAgent.prototype, 'post', async () => { throw new Error('Connection interrupted'); });
  await assert.rejects(decideBlueskyReply(db, id, 1, 'approve', 'owner'), /may or may not have been published/);
  await sendApprovedBlueskyReplies(db);
  const delivery = await db.query<{ status: string }>("SELECT status FROM publishing_deliveries WHERE identity=$1", [`bluesky-reply:${id}`]);
  assert.equal(delivery.rows[0]?.status, 'unconfirmed');
  assert.equal(post.mock.callCount(), 1);
});

test('automatic replies regenerate saved drafts, respect the reply switch and bypass only the feed pause', async t => {
  const { db, id } = await setup(t);
  const post = t.mock.method(AtpAgent.prototype, 'post', async () => ({ uri: 'at://did:plc:owner/app.bsky.feed.post/new', cid: 'new' }));
  assert.equal(await hasAutomaticBlueskyReplyWork(db), true);
  await queueAutomaticBlueskyReplies(db);
  const queued = await readBlueskyReply(db, id);
  assert.equal(queued.status, 'preparing');
  assert.equal(queued.version, 2);
  assert.equal(queued.autoReply, true);
  const audit = await db.query<{ detail: { previousCopy: string } }>("SELECT detail FROM publishing_events WHERE event='bluesky-reply-auto-regeneration'");
  assert.equal(audit.rows[0]?.detail.previousCopy, 'Draft');
  await db.query("UPDATE bluesky_reply_drafts SET status='approved',copy='Quite. A reply' WHERE id=$1", [id]);
  const startedAt = new Date(Date.now() - 1_000);
  await sendApprovedBlueskyReplies(db, true);
  assert.equal(post.mock.callCount(), 0);
  await assert.rejects(assertAutomaticBlueskyRepliesSucceeded(db, startedAt), /disallowed opening/);
  await db.query("UPDATE bluesky_reply_drafts SET copy='A better reply' WHERE id=$1", [id]);
  await db.query(`INSERT INTO builtin_routine_settings(id,enabled,schedule) VALUES('bluesky-auto-replies',FALSE,'{}')`);
  await sendApprovedBlueskyReplies(db, true);
  assert.equal(post.mock.callCount(), 0);
  await db.query("UPDATE builtin_routine_settings SET enabled=TRUE WHERE id='bluesky-auto-replies'");
  await sendApprovedBlueskyReplies(db, true);
  assert.equal(post.mock.callCount(), 1);
  assert.equal((await readBlueskyReply(db, id)).status, 'sent');
});

test('automatic regeneration does not overwrite open editors or unresolved delivery', async t => {
  const { db, id } = await setup(t);
  const editor = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const registration = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  await setBlueskyReplyEditor(db, id, 1, editor, registration, 'owner', true);
  assert.equal(await hasAutomaticBlueskyReplyWork(db), false);
  await queueAutomaticBlueskyReplies(db);
  assert.equal(await hasAutomaticBlueskyReplyWork(db), false);
  assert.equal((await readBlueskyReply(db, id)).status, 'draft');
  await setBlueskyReplyEditor(db, id, 1, editor, registration, 'owner', false);
  await db.query(`INSERT INTO publishing_deliveries(identity,destination,account,status)
    VALUES($1,'bluesky','owner.test','unconfirmed')`, [`bluesky-reply:${id}`]);
  await queueAutomaticBlueskyReplies(db);
  assert.equal(await hasAutomaticBlueskyReplyWork(db), false);
  const unchanged = await readBlueskyReply(db, id);
  assert.equal(unchanged.status, 'draft');
  assert.equal(unchanged.copy, 'Draft');
  assert.equal(unchanged.version, 1);
});

test('weekly review only saves verified recurring phrases once', async t => {
  const { db } = await setup(t);
  for (let index = 0; index < 3; index++) {
    const reply = (await db.query<{ id: string }>(`INSERT INTO bluesky_reply_drafts(
      account_did,source_uri,source_cid,root_uri,root_cid,source_author_did,source_author_handle,source_text,source_created_at,kind,copy,status)
      VALUES('did:plc:owner',$1,'cid','root','cid','did:plc:other','other.test','source',NOW(),'reply',$2,'sent') RETURNING id`,
    [`at://test/${index}`, index < 2 ? 'Quite. Maybe it helps.' : 'Quite. This helps.'])).rows[0]!;
    await db.query(`INSERT INTO publishing_deliveries(identity,destination,account,status,published_at,version)
      VALUES($1,'bluesky','owner.test','sent',NOW(),1)`, [`bluesky-reply:${reply.id}`]);
  }
  t.mock.method(getFoundryClient('bluesky-replies'), 'chatBulk', async () => JSON.stringify({ phrases: ['Quite', 'Maybe', 'invented'] }));
  assert.equal(await reviewBlueskyReplyTics(db), 1);
  assert.equal(await reviewBlueskyReplyTics(db), 0);
  const tics = await db.query<{ phrase: string }>('SELECT phrase FROM bluesky_reply_tics');
  assert.deepEqual(tics.rows, [{ phrase: 'quite' }]);
  const audits = await db.query("SELECT 1 FROM publishing_events WHERE event='bluesky-reply-language-reviewed'");
  assert.equal(audits.rowCount, 2);
});
