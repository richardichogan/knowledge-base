import assert from 'node:assert/strict';
import test from 'node:test';
import { emailAccountConnections } from '../src/integrations/email/accountConnections.js';
import type { OwnerEmailAccount } from '../src/config/ownerProfile.js';

const UPN = 'alex@contoso.onmicrosoft.com';
const PERSONAL: OwnerEmailAccount[] = [
  { id: 'outlook', email: 'alex@outlook.example', provider: 'Outlook.com', detail: '' },
  { id: 'gmail', email: 'alex@gmail.example', provider: 'Gmail', detail: 'Custom detail.' },
];

test('requested email accounts are listed without claiming mailbox access', () => {
  const accounts = emailAccountConnections(UPN, undefined, undefined, PERSONAL);
  assert.deepEqual(accounts.map((a) => a.email), [UPN, 'alex@outlook.example', 'alex@gmail.example']);
  assert.ok(accounts.every((a) => a.status === 'not-connected'));
  assert.match(accounts[0]!.detail, /turned off.*does not grant mail/);
  assert.match(accounts[1]!.detail, /own mailbox authorisation/);
  assert.equal(accounts[2]!.detail, 'Custom detail.');
});

test('without an Alliance UPN only the profile accounts are listed, and a profile alliance entry is ignored', () => {
  const accounts = emailAccountConnections(undefined, undefined, undefined,
    [{ id: 'alliance', email: 'someone@contoso.example', provider: 'Microsoft 365', detail: '' }, ...PERSONAL]);
  assert.deepEqual(accounts.map((a) => a.id), ['outlook', 'gmail']);
  assert.deepEqual(emailAccountConnections(undefined, undefined, undefined, []), []);
});

test('uses configured Alliance UPN and never returns IMAP credentials or other accounts', () => {
  const accounts = emailAccountConnections('correct@tenant.onmicrosoft.com', JSON.stringify([
    { email: 'ALEX@gmail.example', host: 'imap.gmail.com', user: 'user', pass: 'secret-sentinel' },
    { email: 'unrelated@example.com', host: 'imap.example.com', user: 'other', pass: 'another-secret' },
    { email: 'alex@outlook.example', host: 'outlook.office365.com' },
  ]), undefined, PERSONAL);
  assert.equal(accounts[0]?.email, 'correct@tenant.onmicrosoft.com');
  assert.equal(accounts[2]?.status, 'configured');
  assert.equal(accounts[1]?.status, 'not-connected');
  assert.doesNotMatch(JSON.stringify(accounts), /secret-sentinel|another-secret|unrelated@example/);
  assert.match(accounts[2]!.detail, /does not verify access/);
});

test('invalid configuration is reported, not silently shown as disconnected', () => {
  assert.throws(() => emailAccountConnections(undefined, '{', undefined, PERSONAL), SyntaxError);
  assert.throws(() => emailAccountConnections(undefined, '{}', undefined, PERSONAL), /must be an array/);
  assert.throws(() => emailAccountConnections(undefined, '[null]', undefined, PERSONAL), /invalid account/);
});

test('Alliance mail status reflects the flag and the granted scope', () => {
  const enabledNoGrant = emailAccountConnections(UPN, undefined, { enabled: true, mailAccess: false }, PERSONAL)[0]!;
  assert.equal(enabledNoGrant.status, 'not-connected');
  assert.match(enabledNoGrant.detail, /no Mail\.Read.*Reconnect Alliance/);
  const granted = emailAccountConnections(UPN, undefined, { enabled: true, mailAccess: true }, PERSONAL)[0]!;
  assert.equal(granted.status, 'configured');
  assert.match(granted.detail, /Mail\.Read is granted/);
  assert.equal(emailAccountConnections(UPN, undefined, { enabled: false, mailAccess: true }, PERSONAL)[0]!.status, 'not-connected');
});