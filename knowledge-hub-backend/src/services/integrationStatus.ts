import type { Pool } from 'pg';
import { env } from '../config/env.js';
import { listConnectionCredentials } from './connectionCredentials.js';
import { getAllianceStatus } from '../integrations/alliance/allianceGraph.js';
import { emailAccountConnections } from '../integrations/email/accountConnections.js';
import { muralStatus } from './mural.js';
import { shareEmailStatus } from './shareEmail.js';
import type { IntegrationStatus } from '../types/integrations.js';
import { integrationCategory } from '../types/integrations.js';
import { readMcpEndpoint } from './mcpEndpoints.js';

/** Configuration is not a live connectivity probe. Never expose saved credentials. */
export async function listIntegrationStatus(db: Pool): Promise<IntegrationStatus[]> {
  const [credentials, alliance, mural, sharing, sync, deliveries, learnEndpoint, tavilyEndpoint, githubEndpoint] = await Promise.all([
    listConnectionCredentials(db), getAllianceStatus(db), muralStatus(db), shareEmailStatus(db),
    db.query<{ source: string; last_sync_at: Date | null; last_error: string | null }>(
      "SELECT source,last_sync_at,last_error FROM sync_state WHERE source NOT LIKE 'connection-credential:%' AND source NOT LIKE 'integration:mural:%'",
    ),
    db.query<{ destination: string; at: Date }>(
      'SELECT destination,MAX(COALESCE(published_at,attempted_at)) AS at FROM publishing_deliveries GROUP BY destination',
    ),
    readMcpEndpoint(db, 'learn-mcp'), readMcpEndpoint(db, 'tavily'), readMcpEndpoint(db, 'github-mcp'),
  ]);
  const rows: IntegrationStatus[] = credentials.map(credential => {
    const sources = sync.rows.filter(row => row.source === credential.id || row.source.startsWith(`${credential.id}-`));
    const lastSync = sources.map(row => row.last_sync_at).filter((at): at is Date => at !== null)
      .sort((a, b) => b.getTime() - a.getTime())[0];
    const use = deliveries.rows.find(row => row.destination === credential.id)?.at;
    const error = sources.find(row => row.last_error)?.last_error ?? null;
    return {
      id: credential.id, category: integrationCategory(credential.id), system: credential.id === 'tavily' ? 'Tavily MCP' : credential.id === 'tavily-backup' ? 'Tavily MCP backup' : credential.name,
      connection: credential.id === 'bluesky' ? env.BLUESKY_IDENTIFIER : credential.usingFallback ? `Shared ${credential.usingFallback}` : 'Token / API credential',
      status: error ? 'Error' : credential.configured ? 'Configured' : 'Not configured',
      lastActivityAt: (use ?? lastSync)?.toISOString() ?? null, activityKind: use ? 'use' : 'sync', error,
      details: { description: credential.detail, configured: credential.configured, usingFallback: credential.usingFallback,
        ...(credential.id === 'bluesky' ? { account: env.BLUESKY_IDENTIFIER, service: env.BLUESKY_SERVICE, search: 'Read-only public post search' } : {}),
        ...(credential.id === 'clarity' ? { endpoint: 'https://www.clarity.ms/export-data/api/v1/project-live-insights', dataRange: 'Last 1–3 days', requestLimit: '10 requests per project per day', rowLimit: '1,000 rows, no provider pagination' } : {}),
        ...(['tavily', 'tavily-backup'].includes(credential.id) ? { endpoint: tavilyEndpoint } : {}),
        credentialUpdatedAt: credential.updatedAt, connectivity: 'Not checked', ...(credential.helpUrl ? { helpUrl: credential.helpUrl } : {}) },
    };
  });
  const driveSync = sync.rows.find(row => row.source === 'onedrive-documents');
  rows.push({
    id: 'onedrive', category: 'api', system: 'OneDrive (Alliance)', connection: alliance.account ?? 'Microsoft sign-in',
    status: alliance.lastError || driveSync?.last_error ? 'Error' : alliance.connected ? 'Connected' : alliance.configured ? 'Not connected' : 'Not configured',
    lastActivityAt: driveSync?.last_sync_at?.toISOString() ?? null, activityKind: 'sync',
    error: alliance.lastError ?? driveSync?.last_error ?? null,
    details: { configured: alliance.configured, connected: alliance.connected, account: alliance.account, fileWrite: alliance.fileWrite },
  }, {
    id: 'mural', category: 'api', system: 'Mural', connection: mural.boardUrl,
    status: mural.connected ? 'Connected' : mural.configured ? 'Configured' : 'Not configured',
    lastActivityAt: null, activityKind: 'use', error: null, details: { ...mural },
  }, {
    id: 'share-email', category: 'other', system: 'SMTP2GO sharing', connection: sharing.from,
    status: sharing.configured ? 'Configured' : 'Not configured',
    lastActivityAt: null, activityKind: 'use', error: null, details: { ...sharing, connectivity: 'Not checked' },
  }, {
    id: 'learn-mcp', category: 'mcp', system: 'Microsoft Learn MCP', connection: 'Public Microsoft Learn endpoint',
    status: 'Configured', lastActivityAt: null, activityKind: 'use', error: null,
    details: { description: 'Built-in public MCP integration. No account or credential is required. Availability has not been checked.',
      endpoint: learnEndpoint },
  }, {
    id: 'github-mcp', category: 'mcp', system: 'GitHub MCP', connection: 'GitHub token',
    status: env.GITHUB_ACCESS_TOKEN ? 'Configured' : 'Not configured', lastActivityAt: null, activityKind: 'use', error: null,
    details: { endpoint: githubEndpoint, description: 'Read-only repository, issue and pull request tools use the existing GitHub connection. Connectivity has not been checked.' },
  });
  for (const account of emailAccountConnections(env.ALLIANCE_ALLOWED_UPN, env.EMAIL_ACCOUNTS,
    { enabled: env.ALLIANCE_MAIL_ENABLED, mailAccess: alliance.connected && alliance.mailAccess })) {
    rows.push({
      id: `email:${account.id}`, category: 'other', system: account.provider, connection: account.email,
      status: account.status === 'configured' ? 'Configured' : 'Not connected',
      lastActivityAt: null,
      activityKind: 'sync', error: null, details: { description: account.detail },
    });
  }
  return rows;
}
