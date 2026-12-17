import assert from 'node:assert/strict';
import test from 'node:test';
import { ALLIANCE_SCOPES, allianceScopes, completeDriveUpload, scopesIncludeMailRead } from '../src/integrations/alliance/allianceGraph.js';
import { allianceInboxPath, allianceMessageToContentItem } from '../src/integrations/alliance/allianceMailSync.js';

test('OneDrive confirms every chunk and reads the renamed item only after a complete upload', async t => {
  const session = { uploadUrl: 'https://upload.example.invalid/session' };
  const buffer = Buffer.alloc(10 * 1024 * 1024 + 1);
  const saved = { id: 'item', name: 'Report 1.txt', size: buffer.length, cTag: 'stored' };
  const ranges: string[] = [];
  const replies: Response[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, session.uploadUrl);
    assert.equal(init.method, 'PUT');
    const headers = new Headers(init.headers);
    assert.equal(headers.has('authorization'), false);
    ranges.push(String(headers.get('content-range')));
    const next = replies.shift();
    assert.ok(next, 'unexpected upload attempt');
    return next;
  });
  const noRead = () => assert.fail('unconfirmed upload must not be read back');
  const upload = (data: unknown = session) => completeDriveUpload('Report.txt', buffer, data, noRead);
  for (const invalid of [null, {}, { uploadUrl: 'http://upload.example.invalid' }]) {
    await assert.rejects(upload(invalid), /upload session/);
  }
  assert.deepEqual(ranges, []);
  replies.push(Response.json(saved, { status: 201 }));
  await assert.rejects(upload(), /full upload/);
  const accepted = () => Response.json({}, { status: 202 });
  replies.push(accepted(), accepted());
  await assert.rejects(upload(), /did not confirm/);
  replies.push(accepted(), Response.json({}));
  await assert.rejects(upload(), /full upload/);
  for (const item of [{ ...saved, id: 'other' }, { ...saved, size: buffer.length - 1 }, saved]) {
    ranges.length = 0;
    replies.push(accepted(), Response.json({ id: saved.id }, { status: 201 }));
    const result = completeDriveUpload('Report.txt', buffer, session, async id => {
      assert.equal(id, saved.id);
      assert.equal(replies.length, 0);
      return item;
    });
    if (item === saved) assert.deepEqual(await result, saved);
    else await assert.rejects(result, /could not verify/);
    assert.deepEqual(ranges, ['bytes 0-10485759/10485761', 'bytes 10485760-10485760/10485761']);
  }
});

test('Mail.Read is only requested when Alliance mail is enabled', () => {
  assert.equal(allianceScopes(false), ALLIANCE_SCOPES);
  assert.doesNotMatch(allianceScopes(false), /Mail/);
  assert.equal(allianceScopes(true), `${ALLIANCE_SCOPES} Mail.Read`);
});

test('granted scopes are checked for delegated Mail.Read only', () => {
  assert.equal(scopesIncludeMailRead('openid profile https://graph.microsoft.com/Mail.Read Files.Read.All'), true);
  assert.equal(scopesIncludeMailRead('Mail.Read User.Read'), true);
  assert.equal(scopesIncludeMailRead('Mail.Send Mail.ReadBasic Files.Read.All'), false);
  assert.equal(scopesIncludeMailRead(undefined), false);
});

test('inbox query covers the window and Alliance messages map to email items', () => {
  const path = allianceInboxPath(new Date('2026-09-15T00:00:00.000Z'));
  const [base, query] = path.split('?');
  assert.equal(base, '/me/mailFolders/inbox/messages');
  assert.equal(new URLSearchParams(query).get('$filter'), 'receivedDateTime ge 2026-09-15T00:00:00.000Z');
  const item = allianceMessageToContentItem({
    id: 'AAMk1', subject: null, bodyPreview: 'preview', body: { contentType: 'html', content: '<p>x</p>' },
    from: { emailAddress: { name: 'Jo', address: 'jo@example.com' } },
    receivedDateTime: '2026-10-14T08:00:00Z', webLink: 'https://outlook.office.com/x', isRead: false,
  }, 'alex@contoso.onmicrosoft.com');
  assert.equal(item.source, 'email');
  assert.equal(item.sourceId, 'alliance-AAMk1');
  assert.equal(item.title, '[alliance] (no subject)');
  assert.match(item.body, /From: Jo <jo@example\.com>[\s\S]*preview$/);
  assert.deepEqual(item.tags, ['email', 'alliance']);
});
