import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const asModule = (text) => `data:text/javascript;base64,${Buffer.from(text).toString('base64')}`;
const compile = (path) => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
}).outputText;
const sessionUrl = asModule(compile('../src/services/authSession.ts'));
const mockUrl = asModule(`
export class InteractionRequiredAuthError extends Error {}
export class BrowserAuthError extends Error {
  constructor(errorCode) { super(errorCode); this.errorCode = errorCode; }
}
export const BrowserAuthErrorCodes = { timedOut: 'timed_out', iframeClosedPrematurely: 'iframe_closed_prematurely', popupWindowError: 'popup_window_error', emptyWindowError: 'empty_window_error' };
export const BrowserCacheLocation = { LocalStorage: 'localStorage' };
export const CacheLookupPolicy = { AccessTokenAndRefreshToken: 'refresh' };
export class PublicClientApplication {
  constructor() { globalThis.authMock = this; this.account = { username: 'test' }; this.redirects = 0; this.popups = 0; this.calls = 0; this.requests = []; }
  async initialize() {}
  async handleRedirectPromise() { return null; }
  getActiveAccount() { return this.account; }
  getAllAccounts() { return this.account ? [this.account] : []; }
  setActiveAccount(value) { this.account = value; }
  async acquireTokenSilent(request) {
    this.calls++;
    this.requests.push(request);
    if (this.failure === 'expired') throw new InteractionRequiredAuthError('expired');
    if (this.failure === 'network') throw new Error('network');
    if (this.failure === 'iframe-blocked') {
      if (request.cacheLookupPolicy === 'refresh') throw new InteractionRequiredAuthError('expired');
      throw new BrowserAuthError('timed_out');
    }
    if (this.failure === 'iframe-network') {
      if (request.cacheLookupPolicy === 'refresh') throw new Error('network');
      throw new BrowserAuthError('timed_out');
    }
    return { accessToken: 'test-token' };
  }
  async loginRedirect(request) { this.redirects++; this.lastRedirect = { type: 'login', request }; }
  async acquireTokenRedirect(request) { this.redirects++; this.lastRedirect = { type: 'token', request }; }
  async popup(type, request) {
    this.popups++;
    this.lastPopup = { type, request };
    if (this.popupFailure === 'blocked') throw new BrowserAuthError('popup_window_error');
    if (this.popupFailure) throw new Error(this.popupFailure);
    this.failure = null;
    return { account: { username: 'renewed' }, accessToken: 'test-token' };
  }
  loginPopup(request) { return this.popup('login', request); }
  acquireTokenPopup(request) { return this.popup('token', request); }
}
`);
globalThis.window = Object.assign(new EventTarget(), {
  location: { origin: 'https://example.test' },
  localStorage: { getItem: key => key === 'kh_last_interactive_signin' ? String(Date.now() - 21 * 3600000) : null, setItem: () => {} },
});
let source = compile('../src/services/auth.ts');
source = source.replaceAll("'@azure/msal-browser'", JSON.stringify(mockUrl))
  .replaceAll("'./authSession'", JSON.stringify(sessionUrl))
  .replaceAll("'../notes/noteDraftStorage'", JSON.stringify(asModule('export function clearAllNoteDrafts() {}')))
  .replaceAll("import.meta.env", "({ VITE_ENTRA_CLIENT_ID: 'test-client', VITE_ENTRA_TENANT_ID: 'test-tenant' })");
const auth = await import(asModule(source));
const { authSession, SessionExpiredError } = await import(sessionUrl);
const mock = globalThis.authMock;
const warn = console.warn;
let warnings = 0;
console.warn = () => { warnings++; };
await auth.initAuth();
window.dispatchEvent(new Event('pointerdown'));
assert.equal(mock.popups, 0, 'old interactive sign-in never opens a popup on an unrelated gesture');
assert.equal(await auth.getApiToken(), 'test-token');
assert.equal(mock.requests[0].cacheLookupPolicy, undefined, 'normal silent renewal allows the iframe fallback');
mock.failure = 'expired';
const results = await Promise.allSettled([auth.getApiToken(), auth.getApiToken(), auth.getApiToken()]);
assert.ok(results.every(r => r.status === 'rejected' && r.reason instanceof SessionExpiredError));
assert.equal(mock.calls, 2, 'parallel requests share one renewal');
assert.equal(mock.redirects, 0, 'silent renewal does not navigate until the user acts');
assert.equal(authSession.isExpired(), true);
await assert.rejects(auth.getApiToken(), SessionExpiredError);
assert.equal(mock.calls, 2, 'expired requests do not repeat renewal');
mock.popupFailure = 'Popup cancelled';
await assert.rejects(auth.reauthenticate(), /Popup cancelled/);
assert.equal(authSession.isExpired(), true);
await assert.rejects(auth.getApiToken(), SessionExpiredError, 'cancelled popup cannot clear expired session');
mock.popupFailure = null;
await Promise.all([auth.reauthenticate(), auth.reauthenticate(), auth.signIn()]);
assert.equal(mock.popups, 2, 'concurrent interactive requests share one popup after retry');
assert.equal(mock.redirects, 0, 'interactive renewal never redirects Athena');
assert.equal(mock.lastPopup.type, 'token', 'signed-in account uses acquireTokenPopup');
assert.equal(mock.lastPopup.request.account.username, 'test');
assert.equal(mock.account.username, 'renewed', 'popup result becomes the active account');
assert.equal(authSession.isExpired(), false, 'successful popup closes the expiration prompt');
assert.equal(await auth.getApiToken(), 'test-token', 'API requests resume without reloading');
mock.failure = 'network';
await assert.rejects(auth.getApiToken(), /network/);
assert.equal(authSession.isExpired(), false, 'network errors are not mislabeled as expired auth');
assert.equal(mock.redirects, 0);
mock.account = null;
await assert.rejects(auth.getApiToken(), SessionExpiredError);
assert.equal(mock.popups, 2, 'missing account does not automatically open a popup');
await auth.signIn();
assert.equal(mock.popups, 3, 'missing account uses one explicit login popup');
assert.equal(mock.lastPopup.type, 'login');
assert.equal(authSession.isExpired(), false);
assert.equal(mock.redirects, 0, 'initial sign-in never redirects Athena either');
mock.failure = 'iframe-blocked';
await assert.rejects(auth.getApiToken(), SessionExpiredError);
assert.equal(mock.requests.at(-1).cacheLookupPolicy, 'refresh', 'blocked iframe checks refresh-token status');
assert.equal(authSession.isExpired(), true, 'expired refresh token exposes explicit sign-in');
await auth.reauthenticate();
mock.failure = 'iframe-network';
await assert.rejects(auth.getApiToken(), /network/);
assert.equal(authSession.isExpired(), false, 'network failure is not presented as expired sign-in');
mock.account = null;
mock.popupFailure = 'blocked';
assert.equal(await auth.signIn(), 'redirecting', 'initial sign-in falls back to redirect when popups are blocked');
assert.equal(mock.lastRedirect.type, 'login');
assert.equal(mock.redirects, 1);
await assert.rejects(auth.reauthenticate(), /popup_window_error/, 'expired-session renewal does not redirect and discard work');
assert.equal(mock.redirects, 1);
console.warn = warn;
assert.equal(warnings, 7, 'renewal failures are logged');
console.log('Auth regression checks passed: silent renewal, single popup concurrency, cancellation/retry, no redirects, API resumption, network errors and initial popup sign-in.');
