/**
 * graphAuth.ts
 *
 * OAuth2 routes for the Microsoft Graph consent flow.
 * Unauthenticated (a browser redirect cannot carry the API token), so each flow is bound to a
 * single-use, short-lived `state`, and the signed-in account must be the owner's configured
 * '/me' Graph mailbox before anything is saved.
 *
 * GET  /auth/graph          → redirects the browser to the Microsoft consent page
 * GET  /auth/graph/callback → verifies state and account, then saves the refresh token
 */

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Router } from 'express';
import type { Request, Response } from 'express';
import { env } from '../config/env.js';
import { HTTP_STATUS, MS_PER_MINUTE } from '../config/constants.js';
import { ownerProfile } from '../config/ownerProfile.js';
import { saveGraphRefreshToken } from '../integrations/graph/graphClient.js';
import { escapeHtml } from '../utils/html.js';

export const graphAuthRouter = Router();

const SCOPES = [
  'openid',
  'email',
  'profile',
  'Mail.Read',
  'Mail.Read.Shared',
  'Calendars.Read',
  'Tasks.ReadWrite',
  'offline_access',
].join(' ');
const STATE_TTL_MINUTES = 10;
const STATE_TTL_MS = STATE_TTL_MINUTES * MS_PER_MINUTE;
const STATE_BYTES = 32;
const MAX_PENDING_STATES = 20;
const MAX_ERROR_DETAIL = 500;
const REFRESH_TOKEN_LINE = /^GRAPH_REFRESH_TOKEN=.*$/m;
const pendingStates = new Map<string, number>();

const redirectUri = (): string => env.GRAPH_REDIRECT_URI ?? 'http://localhost:3000/auth/graph/callback';
const authority = (): string => `https://login.microsoftonline.com/${env.GRAPH_TENANT_ID ?? 'common'}/oauth2/v2.0`;
const page = (title: string, detail = ''): string =>
  `<h2>${escapeHtml(title)}</h2>${detail ? `<p>${escapeHtml(detail.slice(0, MAX_ERROR_DETAIL))}</p>` : ''}`;

/** Issues a single-use state for one consent flow; expired and excess states are discarded. */
export function issueGraphAuthState(now = Date.now()): string {
  for (const [state, expiresAt] of pendingStates) if (expiresAt <= now) pendingStates.delete(state);
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next();
    if (oldest.done) break;
    pendingStates.delete(oldest.value);
  }
  const state = randomBytes(STATE_BYTES).toString('base64url');
  pendingStates.set(state, now + STATE_TTL_MS);
  return state;
}

/** True once for a state issued here within its lifetime. */
export function consumeGraphAuthState(state: unknown, now = Date.now()): boolean {
  if (typeof state !== 'string') return false;
  const expiresAt = pendingStates.get(state);
  pendingStates.delete(state);
  return expiresAt !== undefined && expiresAt > now;
}

/** The signed-in account names from an ID token received directly from the token endpoint over TLS. */
export function idTokenAccounts(idToken: unknown): string[] {
  if (typeof idToken !== 'string') return [];
  try {
    const claims = JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
    return ['preferred_username', 'email', 'upn']
      .map(claim => claims[claim])
      .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
      .map(value => value.trim().toLowerCase());
  } catch {
    return [];
  }
}

/** The account the Graph sign-in must belong to: the owner's '/me' mailbox, when one is configured. */
export const expectedGraphAccount = (): string | null =>
  ownerProfile().graphMailboxes.find(mailbox => mailbox.apiPath === '/me')?.account.trim().toLowerCase() || null;

/** Local development keeps a copy in .env; production relies on the database alone. */
function saveLocalEnvToken(refreshToken: string): void {
  if (env.NODE_ENV !== 'development') return;
  const envPath = resolve(process.cwd(), '.env');
  if (!existsSync(envPath)) return;
  const content = readFileSync(envPath, 'utf8');
  const line = `GRAPH_REFRESH_TOKEN=${refreshToken}`;
  writeFileSync(envPath, REFRESH_TOKEN_LINE.test(content) ? content.replace(REFRESH_TOKEN_LINE, () => line) : `${content}\n${line}\n`, 'utf8');
}

/** Step 1 — redirect to the Microsoft consent page */
graphAuthRouter.get('/', (_req: Request, res: Response): void => {
  const url = new URL(`${authority()}/authorize`);
  url.searchParams.set('client_id', env.GRAPH_CLIENT_ID ?? '');
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', redirectUri());
  url.searchParams.set('scope', SCOPES);
  url.searchParams.set('response_mode', 'query');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('state', issueGraphAuthState());
  res.redirect(url.toString());
});

/** Step 2 — verify the flow and account, then persist the refresh token */
graphAuthRouter.get('/callback', (req: Request, res: Response): void => {
  const query = (key: string): string | null => {
    const value = req.query[key];
    return typeof value === 'string' ? value : null;
  };
  if (!consumeGraphAuthState(req.query['state'])) {
    res.status(HTTP_STATUS.BAD_REQUEST).send(page('Sign-in request expired or not recognised', 'Start again from /auth/graph.'));
    return;
  }
  const code = query('code');
  const error = query('error');
  if (error !== null || !code) {
    res.status(HTTP_STATUS.BAD_REQUEST).send(page(`OAuth error: ${error ?? 'No code received'}`, query('error_description') ?? ''));
    return;
  }

  const params = new URLSearchParams({
    client_id: env.GRAPH_CLIENT_ID ?? '',
    client_secret: env.GRAPH_CLIENT_SECRET ?? '',
    code,
    redirect_uri: redirectUri(),
    grant_type: 'authorization_code',
    scope: SCOPES,
  });

  void fetch(`${authority()}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  })
    .then(async (tokenRes): Promise<void> => {
      if (!tokenRes.ok) {
        res.status(HTTP_STATUS.BAD_GATEWAY).send(page('Token exchange failed', await tokenRes.text()));
        return;
      }
      const tokens = await tokenRes.json() as { refresh_token?: string; id_token?: string };
      if (!tokens.refresh_token) {
        res.status(HTTP_STATUS.BAD_GATEWAY).send(page('No refresh token', 'Ensure the offline_access scope is granted.'));
        return;
      }
      const accounts = idTokenAccounts(tokens.id_token);
      const expected = expectedGraphAccount();
      if (expected && !accounts.includes(expected)) {
        res.status(HTTP_STATUS.FORBIDDEN).send(page('Wrong Microsoft account', 'Sign in with the mailbox configured in the owner profile. Nothing was saved.'));
        return;
      }

      await saveGraphRefreshToken(tokens.refresh_token);
      saveLocalEnvToken(tokens.refresh_token);
      process.env['GRAPH_REFRESH_TOKEN'] = tokens.refresh_token;

      res.send(`${page('Microsoft Graph authorised', 'Sign-in saved — Athena keeps it renewed automatically.')}
        <p>Mail, Calendar and Tasks sync will now work for <strong>${escapeHtml(accounts[0] ?? 'the signed-in account')}</strong>.</p>
        <p>You can close this tab.</p>`);
    })
    .catch((err: unknown) => {
      res.status(HTTP_STATUS.INTERNAL_ERROR).send(page('Error', err instanceof Error ? err.message : String(err)));
    });
});