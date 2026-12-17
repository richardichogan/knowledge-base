import assert from 'node:assert/strict';
import { after, before, test, type TestContext } from 'node:test';
import express from 'express';
import { getDb } from '../src/db/db.js';
import { setOwnerProfileForTests } from '../src/config/ownerProfile.js';
import { consumeGraphAuthState, graphAuthRouter, issueGraphAuthState } from '../src/routes/graphAuth.js';

const MINUTE = 60_000;
const idToken = (claims: Record<string, unknown>): string =>
  `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`;

before(() => setOwnerProfileForTests({ graphMailboxes: [{ apiPath: '/me', account: 'Owner@Example.com', accountLabel: 'Work', projectContext: 'personal' }] }));
after(() => setOwnerProfileForTests());

async function serve(t: TestContext): Promise<string> {
  const app = express();
  app.use('/auth/graph', graphAuthRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => { server.once('listening', resolve); });
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return `http://127.0.0.1:${address.port}/auth/graph`;
}

async function startState(base: string): Promise<string> {
  const response = await fetch(base, { redirect: 'manual' });
  assert.equal(response.status, 302);
  const state = new URL(response.headers.get('location') ?? '').searchParams.get('state');
  assert.ok(state);
  return state;
}

test('a Graph consent state works once and only within its lifetime', () => {
  const now = Date.now();
  const state = issueGraphAuthState(now);
  assert.equal(consumeGraphAuthState(state, now + 1), true);
  assert.equal(consumeGraphAuthState(state, now + 2), false, 'single use');
  const stale = issueGraphAuthState(now);
  assert.equal(consumeGraphAuthState(stale, now + 11 * MINUTE), false, 'expired');
  assert.equal(consumeGraphAuthState('never-issued', now), false);
  assert.equal(consumeGraphAuthState(undefined, now), false);
});

test('the Graph callback rejects unknown states and never reflects markup', async t => {
  const base = await serve(t);
  const attack = encodeURIComponent('<img src=x onerror=alert(1)>');
  const unknown = await fetch(`${base}/callback?state=forged&code=c&error=${attack}`);
  assert.equal(unknown.status, 400);
  assert.doesNotMatch(await unknown.text(), /<img/);

  const state = await startState(base);
  const denied = await fetch(`${base}/callback?state=${state}&error=${attack}&error_description=${attack}`);
  assert.equal(denied.status, 400);
  const body = await denied.text();
  assert.doesNotMatch(body, /<img/);
  assert.match(body, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('the Graph callback refuses an account other than the owner mailbox and saves nothing', async t => {
  const base = await serve(t);
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    if (!String(input instanceof Request ? input.url : input).startsWith('https://login.microsoftonline.com/')) return realFetch(input, init);
    return new Response(JSON.stringify({ refresh_token: 'refresh', id_token: idToken({ preferred_username: 'someone.else@example.com' }) }),
      { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  const query = t.mock.method(getDb(), 'query', async () => assert.fail('nothing may be saved'));

  const state = await startState(base);
  const response = await fetch(`${base}/callback?state=${state}&code=attacker-code`);
  assert.equal(response.status, 403);
  assert.match(await response.text(), /Wrong Microsoft account/);
  assert.equal(query.mock.callCount(), 0);
});
