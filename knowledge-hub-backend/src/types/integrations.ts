export type IntegrationCategory = 'api' | 'mcp' | 'other';

export function integrationCategory(id: string): IntegrationCategory {
  if (id === 'learn-mcp' || id === 'tavily' || id === 'tavily-backup' || id === 'github-mcp') return 'mcp';
  if (id === 'share-email' || id === 'local-folders' || id === 'stream-deck' || id.startsWith('email:')) return 'other';
  return 'api';
}

export interface IntegrationStatus {
  id: string;
  category: IntegrationCategory;
  system: string;
  connection: string;
  status: 'Configured' | 'Connected' | 'Not configured' | 'Not connected' | 'Error';
  lastActivityAt: string | null;
  activityKind: 'sync' | 'use';
  error: string | null;
  details: Record<string, unknown>;
}
