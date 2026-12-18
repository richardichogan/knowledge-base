/**
 * services/sourcesStatus.ts — connection status and sync metadata for Tier 1 sources.
 */
import type { Pool } from 'pg';
import { SYNC_CADENCE_MINUTES } from '../config/constants.js';

export interface SourceStatus {
  source: string;
  lastSyncAt: string | null;
  itemCount: number;
  lastError: string | null;
  syncCadenceMinutes: number | null;
  status: 'error' | 'ok' | 'never-synced';
}

export async function listSourceStatuses(db: Pick<Pool, 'query'>): Promise<SourceStatus[]> {
  const result = await db.query<{
    source: string;
    last_sync_at: Date | null;
    item_count: number | null;
    last_error: string | null;
  }>(`SELECT source, last_sync_at, item_count, last_error FROM sync_state WHERE source NOT LIKE 'connection-credential:%' AND source NOT LIKE 'integration:mural:%' AND source NOT LIKE 'integration:mcp-endpoint:%' ORDER BY source`);

  return result.rows.map((row: { source: string; last_sync_at: Date | null; item_count: number | null; last_error: string | null }) => ({
    source: row.source,
    lastSyncAt: row.last_sync_at?.toISOString() ?? null,
    itemCount: row.item_count ?? 0,
    lastError: row.last_error ?? null,
    syncCadenceMinutes: SYNC_CADENCE_MINUTES[row.source] ?? null,
    status: row.last_error ? 'error' : row.last_sync_at ? 'ok' : 'never-synced',
  }));
}
