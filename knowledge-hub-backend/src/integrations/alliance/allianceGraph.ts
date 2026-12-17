/**
 * integrations/alliance/allianceGraph.ts — Microsoft Graph access to the
 * Alliance (work) tenant, as the signed-in user (delegated Files.Read.All, plus
 * Files.ReadWrite so chat uploads can be saved to the user's own OneDrive).
 *
 * Separate from integrations/graph (themicrosoftcloudblog tenant: calendar,
 * mail, To Do). The refresh token is stored in the database — encrypted with
 * a key derived from the app's client secret — rather than written to .env,
 * so it survives container restarts and is rotated automatically on refresh.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { env } from '../../config/env.js';
import { BYTES_PER_KIB, HTTP_STATUS } from '../../config/constants.js';
import { getSyncState, upsertSyncState } from '../../db/queries.js';

export const ALLIANCE_SCOPES = ['offline_access', 'openid', 'profile', 'User.Read', 'Files.Read.All', 'Files.ReadWrite'].join(' ');

/** Scopes to request at sign-in; Mail.Read is delegated and user-consentable. */
export function allianceScopes(mailEnabled: boolean = env.ALLIANCE_MAIL_ENABLED): string {
  return mailEnabled ? `${ALLIANCE_SCOPES} Mail.Read` : ALLIANCE_SCOPES;
}

/** True when a granted-scope string from the token endpoint includes delegated Mail.Read. */
export function scopesIncludeMailRead(granted: string | undefined): boolean {
  return (granted ?? '').split(/\s+/).some((scope) => scope.replace(/^https:\/\/graph\.microsoft\.com\//i, '').toLowerCase() === 'mail.read');
}

/** True when a granted-scope string allows writing to the user's OneDrive. */
export function scopesIncludeFileWrite(granted: string | undefined): boolean {
  return (granted ?? '').split(/\s+/).some((scope) => /^files\.readwrite(?:\.all)?$/i.test(scope.replace(/^https:\/\/graph\.microsoft\.com\//i, '')));
}

const TOKEN_STATE_KEY = 'alliance-graph-auth';
const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
const TOKEN_REFRESH_BUFFER_MS = 60_000;

interface StoredAuth {
  refreshToken: string;
  upn: string;
  connectedAt: string;
  /** Scopes requested at sign-in; refreshes reuse them so a later config change cannot break the token. */
  requestedScopes?: string;
  /** Scopes the token endpoint last reported as granted. */
  grantedScopes?: string;
}

let cachedAccess: { token: string; expiresAt: number } | null = null;

/** True when the Alliance app registration settings are present. */
export function isAllianceConfigured(): boolean {
  return Boolean(env.ALLIANCE_GRAPH_CLIENT_ID && env.ALLIANCE_GRAPH_TENANT_ID && env.ALLIANCE_GRAPH_CLIENT_SECRET);
}

function authority(): string {
  return `https://login.microsoftonline.com/${env.ALLIANCE_GRAPH_TENANT_ID ?? 'common'}/oauth2/v2.0`;
}

// ── Token storage (AES-256-GCM; key = SHA-256 of the client secret) ──────────

function key(): Buffer {
  return createHash('sha256').update(env.ALLIANCE_GRAPH_CLIENT_SECRET ?? '').digest();
}

function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

function decrypt(encoded: string): string {
  const raw = Buffer.from(encoded, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

async function loadAuth(db: Pool): Promise<StoredAuth | null> {
  const state = await getSyncState(db, TOKEN_STATE_KEY);
  if (state?.lastCursor == null || state.lastCursor === '') return null;
  try {
    return JSON.parse(decrypt(state.lastCursor)) as StoredAuth;
  } catch {
    // Secret rotated (key changed) or corrupt — treat as disconnected.
    return null;
  }
}

async function saveAuth(db: Pool, auth: StoredAuth): Promise<void> {
  await upsertSyncState(db, TOKEN_STATE_KEY, { lastSyncAt: new Date(), lastCursor: encrypt(JSON.stringify(auth)), lastError: null });
}

/** Clears the stored sign-in (e.g. after the refresh token is rejected). */
export async function clearAllianceAuth(db: Pool, reason: string): Promise<void> {
  cachedAccess = null;
  await db.query(`UPDATE sync_state SET last_cursor = NULL, last_error = $2, updated_at = NOW() WHERE source = $1`, [TOKEN_STATE_KEY, reason]);
}

// ── Sign-in (authorization code flow) ─────────────────────────────────────────

/** Microsoft sign-in URL for the Alliance tenant. */
export function buildAllianceLoginUrl(state: string): string {
  const url = new URL(`${authority()}/authorize`);
  url.searchParams.set('client_id', env.ALLIANCE_GRAPH_CLIENT_ID ?? '');
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', env.ALLIANCE_GRAPH_REDIRECT_URI);
  url.searchParams.set('response_mode', 'query');
  url.searchParams.set('scope', allianceScopes());
  url.searchParams.set('state', state);
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
}

async function tokenRequest(scope: string, params: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(`${authority()}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.ALLIANCE_GRAPH_CLIENT_ID ?? '',
      client_secret: env.ALLIANCE_GRAPH_CLIENT_SECRET ?? '',
      scope,
      ...params,
    }).toString(),
  });
  if (!res.ok) throw new Error(`Alliance token request failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as TokenResponse;
}

/**
 * Completes sign-in: exchanges the code, checks the account (if an allowed
 * UPN is configured), and stores the refresh token. Returns the account UPN.
 */
export async function completeAllianceSignIn(db: Pool, code: string): Promise<string> {
  const requestedScopes = allianceScopes();
  const tokens = await tokenRequest(requestedScopes, { grant_type: 'authorization_code', code, redirect_uri: env.ALLIANCE_GRAPH_REDIRECT_URI });
  if (!tokens.refresh_token) throw new Error('No refresh token returned — offline_access was not granted.');

  const meRes = await fetch(`${GRAPH_BASE}/me?$select=userPrincipalName,mail`, {
    headers: { Authorization: `Bearer ${tokens.access_token}` },
  });
  if (!meRes.ok) throw new Error(`Could not read the signed-in account: ${meRes.status}`);
  const me = (await meRes.json()) as { userPrincipalName?: string; mail?: string };
  const upn = me.userPrincipalName ?? me.mail ?? 'unknown';

  const allowed = env.ALLIANCE_ALLOWED_UPN?.trim().toLowerCase();
  if (allowed && upn.toLowerCase() !== allowed) {
    throw new Error(`Signed in as ${upn}, but only ${env.ALLIANCE_ALLOWED_UPN ?? ''} may connect OneDrive.`);
  }

  await saveAuth(db, {
    refreshToken: tokens.refresh_token, upn, connectedAt: new Date().toISOString(),
    requestedScopes, grantedScopes: tokens.scope ?? requestedScopes,
  });
  cachedAccess = { token: tokens.access_token, expiresAt: Date.now() + tokens.expires_in * 1000 };
  return upn;
}

/** Valid access token for the Alliance tenant, refreshing (and rotating the refresh token) as needed. */
export async function getAllianceAccessToken(db: Pool): Promise<string> {
  if (cachedAccess && cachedAccess.expiresAt - TOKEN_REFRESH_BUFFER_MS > Date.now()) return cachedAccess.token;
  const auth = await loadAuth(db);
  if (auth === null) throw new Error('OneDrive (Alliance) is not connected.');
  let tokens: TokenResponse;
  try {
    tokens = await tokenRequest(auth.requestedScopes ?? ALLIANCE_SCOPES, { grant_type: 'refresh_token', refresh_token: auth.refreshToken });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // invalid_grant = token revoked/expired (password change, CA policy, 90 days idle): needs a fresh sign-in.
    if (message.includes('invalid_grant')) await clearAllianceAuth(db, 'Sign-in expired — reconnect OneDrive.');
    throw err;
  }
  const grantedScopes = tokens.scope ?? auth.grantedScopes;
  if ((tokens.refresh_token && tokens.refresh_token !== auth.refreshToken) || grantedScopes !== auth.grantedScopes) {
    await saveAuth(db, { ...auth, refreshToken: tokens.refresh_token ?? auth.refreshToken, ...(grantedScopes !== undefined && { grantedScopes }) });
  }
  cachedAccess = { token: tokens.access_token, expiresAt: Date.now() + tokens.expires_in * 1000 };
  return tokens.access_token;
}

/** GET a Graph resource (path relative to /v1.0, or an absolute @odata.nextLink). */
export async function allianceGraphGet<T>(db: Pool, pathOrUrl: string): Promise<T> {
  const token = await getAllianceAccessToken(db);
  const url = pathOrUrl.startsWith('https://') ? pathOrUrl : `${GRAPH_BASE}${pathOrUrl}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Graph GET ${pathOrUrl} failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as T;
}

/** Downloads a drive item's file content. */
export async function allianceDownload(db: Pool, itemId: string): Promise<Buffer> {
  const token = await getAllianceAccessToken(db);
  const res = await fetch(`${GRAPH_BASE}/me/drive/items/${encodeURIComponent(itemId)}/content`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(`Download of ${itemId} failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

export interface UploadedDriveItem {
  id: string;
  name: string;
  size?: number;
  cTag?: string;
  webUrl?: string;
  lastModifiedDateTime?: string;
}

// Upload-session chunks must be multiples of 320 KiB; 10 MiB keeps each request well inside Graph's limits.
const UPLOAD_FRAGMENT_KIB = 320;
const FRAGMENTS_PER_CHUNK = 32;
const UPLOAD_CHUNK_BYTES = UPLOAD_FRAGMENT_KIB * BYTES_PER_KIB * FRAGMENTS_PER_CHUNK;
const UPLOAD_ERROR_CHARS = 300;
const UPLOAD_CHUNK_TIMEOUT_MS = 120_000;

/**
 * Uploads a file to a path under the user's OneDrive root (folders are created as needed).
 * An existing file with the same name is kept: the upload is renamed (e.g. "Plan 1.docx").
 */
export async function allianceUploadFile(db: Pool, path: string, buffer: Buffer): Promise<UploadedDriveItem> {
  const token = await getAllianceAccessToken(db);
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  const created = await fetch(`${GRAPH_BASE}/me/drive/root:/${encoded}:/createUploadSession`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'rename' } }),
  });
  if (!created.ok) throw new Error(`OneDrive upload of ${path} could not start: ${created.status} ${(await created.text()).slice(0, UPLOAD_ERROR_CHARS)}`);
  const session: unknown = await created.json();
  return completeDriveUpload(path, buffer, session, id => allianceGraphGet<UploadedDriveItem>(db,
    `/me/drive/items/${encodeURIComponent(id)}?$select=id,name,size,cTag,webUrl,lastModifiedDateTime`));
}

export async function completeDriveUpload(path: string, buffer: Buffer, session: unknown,
  readItem: (id: string) => Promise<UploadedDriveItem>): Promise<UploadedDriveItem> {
  if (!session || typeof session !== 'object' || !('uploadUrl' in session) || typeof session.uploadUrl !== 'string'
    || !URL.canParse(session.uploadUrl) || new URL(session.uploadUrl).protocol !== 'https:') {
    throw new Error(`OneDrive did not return an upload session for ${path}.`);
  }
  const { uploadUrl } = session;
  let uploadedId: string | undefined;
  for (let start = 0; start < buffer.length; start += UPLOAD_CHUNK_BYTES) {
    const end = Math.min(start + UPLOAD_CHUNK_BYTES, buffer.length);
    // The upload URL is pre-authorised; Graph rejects a bearer token on it.
    const res = await fetch(uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Range': `bytes ${start.toString()}-${(end - 1).toString()}/${buffer.length.toString()}` },
      body: new Uint8Array(buffer.subarray(start, end)),
      signal: AbortSignal.timeout(UPLOAD_CHUNK_TIMEOUT_MS),
    });
    if (!res.ok) {
      await fetch(uploadUrl, { method: 'DELETE' }).catch(() => undefined);
      throw new Error(`OneDrive upload of ${path} failed: ${res.status} ${(await res.text()).slice(0, UPLOAD_ERROR_CHARS)}`);
    }
    if (res.status === HTTP_STATUS.OK || res.status === HTTP_STATUS.CREATED) {
      const item: unknown = await res.json();
      if (end !== buffer.length || !item || typeof item !== 'object' || !('id' in item)
        || typeof item.id !== 'string' || !item.id.trim()) throw new Error(`OneDrive did not confirm the full upload of ${path}.`);
      uploadedId = item.id;
    } else if (res.status !== HTTP_STATUS.ACCEPTED) {
      throw new Error(`Unexpected OneDrive upload status for ${path}: ${res.status}.`);
    }
  }
  if (!uploadedId) throw new Error(`OneDrive did not confirm the upload of ${path}.`);
  // Re-read so the cTag matches what the sync will see, and the next sync skips the file.
  const item = await readItem(uploadedId);
  if (item?.id !== uploadedId || typeof item.name !== 'string' || !item.name.trim()
    || (item.size !== undefined && item.size !== buffer.length)) throw new Error(`OneDrive could not verify the saved file for ${path}.`);
  return item;
}

export interface AllianceStatus {
  configured: boolean;
  connected: boolean;
  account: string | null;
  connectedAt: string | null;
  lastError: string | null;
  /** True when the stored sign-in was granted delegated Mail.Read. */
  mailAccess: boolean;
  /** True when the stored sign-in can save files to OneDrive (chat uploads). */
  fileWrite: boolean;
}

/** Connection status for the UI health indicator. */
export async function getAllianceStatus(db: Pool): Promise<AllianceStatus> {
  if (!isAllianceConfigured()) {
    return { configured: false, connected: false, account: null, connectedAt: null, lastError: null, mailAccess: false, fileWrite: false };
  }
  const auth = await loadAuth(db);
  const row = await db.query<{ last_error: string | null }>(`SELECT last_error FROM sync_state WHERE source = $1`, [TOKEN_STATE_KEY]);
  return {
    configured: true,
    connected: auth !== null,
    account: auth?.upn ?? null,
    connectedAt: auth?.connectedAt ?? null,
    lastError: row.rows[0]?.last_error ?? null,
    mailAccess: scopesIncludeMailRead(auth?.grantedScopes),
    fileWrite: scopesIncludeFileWrite(auth?.grantedScopes),
  };
}
