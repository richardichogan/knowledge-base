/**
 * services/auth.ts — Microsoft sign-in (Entra ID, IBM Alliance tenant) via MSAL.
 *
 * Enabled when VITE_ENTRA_CLIENT_ID and VITE_ENTRA_TENANT_ID are set, including
 * local development against production data. Without them, sign-in is skipped;
 * this is only appropriate for isolated local/test backends.
 */
import {
  PublicClientApplication,
  InteractionRequiredAuthError,
  BrowserAuthError,
  BrowserAuthErrorCodes,
  BrowserCacheLocation,
  CacheLookupPolicy,
  type AccountInfo,
} from '@azure/msal-browser';
import { authSession, SessionExpiredError } from './authSession';
import { clearAllNoteDrafts } from '../notes/noteDraftStorage';

const CLIENT_ID = import.meta.env['VITE_ENTRA_CLIENT_ID'] as string | undefined ?? '';
const TENANT_ID = import.meta.env['VITE_ENTRA_TENANT_ID'] as string | undefined ?? '';

export const AUTH_ENABLED = CLIENT_ID !== '' && TENANT_ID !== '';

// The account last used here, so Microsoft skips the account picker next time.
const HINT_KEY = 'kh_signin_hint';

function readHint(): string | undefined {
  try { return window.localStorage.getItem(HINT_KEY) ?? undefined; } catch { return undefined; }
}

function saveHint(username: string): void {
  try { window.localStorage.setItem(HINT_KEY, username); } catch { /* storage unavailable */ }
}

const API_SCOPES = [`api://${CLIENT_ID}/access_as_user`];

const msal = AUTH_ENABLED
  ? new PublicClientApplication({
      auth: {
        clientId: CLIENT_ID,
        authority: `https://login.microsoftonline.com/${TENANT_ID}`,
        // A path of its own: Entra ignores the port on localhost addresses, so the
        // bare origin would collide with the backend's http://localhost:3000.
        redirectUri: `${window.location.origin}/signin`,
      },
      // localStorage so one sign-in covers every tab and survives restarts.
      cache: { cacheLocation: BrowserCacheLocation.LocalStorage },
    })
  : null;

/**
 * Completes a sign-in redirect if we're returning from one and picks the
 * signed-in account. Returns the account, or null if nobody is signed in.
 */
export async function initAuth(): Promise<AccountInfo | null> {
  if (msal === null) return null;
  await msal.initialize();
  const result = await msal.handleRedirectPromise();
  const account = result?.account ?? msal.getActiveAccount() ?? msal.getAllAccounts()[0] ?? null;
  if (account !== null) {
    msal.setActiveAccount(account);
    saveHint(account.username);
  }
  return account;
}

export async function signIn(): Promise<'signed-in' | 'redirecting'> {
  try {
    await reauthenticate();
    return 'signed-in';
  } catch (error) {
    if (msal === null || !(error instanceof BrowserAuthError) ||
        (error.errorCode !== BrowserAuthErrorCodes.popupWindowError &&
         error.errorCode !== BrowserAuthErrorCodes.emptyWindowError)) throw error;
    console.warn('[auth] Sign-in popup could not open; using redirect.', error);
    const account = msal.getActiveAccount();
    const loginHint = readHint();
    const request = { scopes: API_SCOPES, ...(loginHint !== undefined && { loginHint }) };
    if (account === null) await msal.loginRedirect(request);
    else await msal.acquireTokenRedirect({ ...request, account });
    return 'redirecting';
  }
}

let signingOut = false;
const DRAFT_EPOCH_KEY = 'kh-note-draft-session-v1';
const DRAFT_IDENTITY_EVENT = 'kh-note-draft-identity';
export const noteDraftIdentity = {
  get(): string | null {
    if (signingOut) return null;
    if (msal === null) return 'local-development';
    const account = msal.getActiveAccount();
    return account === null ? null : `${account.tenantId}:${account.homeAccountId}`;
  },
  epoch(): string { return window.localStorage.getItem(DRAFT_EPOCH_KEY) ?? 'initial'; },
  snapshot(): string {
    try { return `${noteDraftIdentity.get() ?? ''}:${noteDraftIdentity.epoch()}`; }
    catch { return `${noteDraftIdentity.get() ?? ''}:storage-unavailable`; }
  },
  subscribe(listener: () => void): () => void {
    window.addEventListener('storage', listener);
    window.addEventListener(DRAFT_IDENTITY_EVENT, listener);
    return () => { window.removeEventListener('storage', listener); window.removeEventListener(DRAFT_IDENTITY_EVENT, listener); };
  },
};

export async function signOut(): Promise<void> {
  signingOut = true;
  try {
    window.localStorage.setItem(DRAFT_EPOCH_KEY, crypto.randomUUID());
    window.dispatchEvent(new Event(DRAFT_IDENTITY_EVENT));
    clearAllNoteDrafts(window.localStorage);
  }
  catch (error) {
    console.error('[auth] Local draft removal failed; sign-out stopped.', error);
    throw new Error('Local note drafts could not be removed. Clear this site\'s local storage and retry sign-out.');
  }
  if (msal === null) return;
  return msal.logoutRedirect({ postLogoutRedirectUri: window.location.origin });
}

let interactiveInFlight: Promise<void> | null = null;

/** Open one user-initiated popup, leaving Athena and unsaved work mounted. */
export function reauthenticate(): Promise<void> {
  if (msal === null) return Promise.resolve();
  interactiveInFlight ??= authenticateInPopup().finally(() => { interactiveInFlight = null; });
  return interactiveInFlight;
}

async function authenticateInPopup(): Promise<void> {
  if (msal === null) return;
  const account = msal.getActiveAccount();
  const loginHint = readHint();
  const request = { scopes: API_SCOPES, ...(loginHint !== undefined && { loginHint }) };
  const result = account === null
    ? await msal.loginPopup(request)
    : await msal.acquireTokenPopup({ ...request, account });
  if (result.account === null) throw new Error('Microsoft sign-in returned no account. Please try again.');
  msal.setActiveAccount(result.account);
  signingOut = false;
  window.dispatchEvent(new Event(DRAFT_IDENTITY_EVENT));
  saveHint(result.account.username);
  authSession.setExpired(false);
}

/**
 * Access token for the Athena API ('' when sign-in is disabled). Renews
 * silently; interactive renewal is explicitly requested through the UI.
 */
export function getApiToken(): Promise<string> {
  if (authSession.isExpired()) return Promise.reject(new SessionExpiredError());
  // One renewal shared by every request on the page, so a dozen parallel calls
  // don't each try to renew and then race each other to the sign-in page.
  inFlight ??= renewToken().finally(() => { inFlight = null; });
  return inFlight;
}

let inFlight: Promise<string> | null = null;

/** Get a fresh ID token for the existing active account and registered /signin redirect. */
export async function acquireRegisteredIdToken(clientId: string, tenantId: string): Promise<string> {
  if (!msal || CLIENT_ID.toLowerCase() !== clientId || TENANT_ID.toLowerCase() !== tenantId) {
    throw new Error('The active Microsoft registration does not match Imagine.');
  }
  const account = msal.getActiveAccount();
  if (!account || signingOut || authSession.isExpired()) throw new SessionExpiredError();
  try {
    const result = await msal.acquireTokenSilent({ account, scopes: API_SCOPES, forceRefresh: true,
      cacheLookupPolicy: CacheLookupPolicy.RefreshToken });
    const claims = result.idTokenClaims;
    if (!result.idToken || !claims || !('aud' in claims) || claims.aud !== clientId ||
        !('tid' in claims) || claims.tid !== tenantId ||
        result.account?.localAccountId !== account.localAccountId ||
        msal.getActiveAccount()?.homeAccountId !== account.homeAccountId || signingOut) {
      throw new Error();
    }
    return result.idToken;
  } catch (error) {
    if (error instanceof InteractionRequiredAuthError) {
      authSession.setExpired(true);
      throw new SessionExpiredError();
    }
    throw new Error('Could not obtain an Imagine identity token. Sign in to Athena again.');
  }
}

async function renewToken(): Promise<string> {
  if (msal === null) return '';
  const account = msal.getActiveAccount();
  if (account === null) {
    authSession.setExpired(true);
    throw new SessionExpiredError();
  }
  try {
    // Let MSAL try the cached token, refresh token and, where supported, the
    // existing Microsoft session in a hidden iframe before prompting.
    const result = await msal.acquireTokenSilent({
      scopes: API_SCOPES,
      account,
    });
    return result.accessToken;
  } catch (err) {
    console.warn('[auth] Silent token renewal failed.', err);
    if (err instanceof InteractionRequiredAuthError) {
      authSession.setExpired(true);
      throw new SessionExpiredError();
    }
    if (err instanceof BrowserAuthError &&
        (err.errorCode === BrowserAuthErrorCodes.timedOut || err.errorCode === BrowserAuthErrorCodes.iframeClosedPrematurely)) {
      try {
        const result = await msal.acquireTokenSilent({
          scopes: API_SCOPES,
          account,
          cacheLookupPolicy: CacheLookupPolicy.AccessTokenAndRefreshToken,
        });
        return result.accessToken;
      } catch (retryError) {
        console.warn('[auth] Renewal without an iframe failed.', retryError);
        if (retryError instanceof InteractionRequiredAuthError) {
          authSession.setExpired(true);
          throw new SessionExpiredError();
        }
        throw retryError;
      }
    }
    throw err;
  }
}
