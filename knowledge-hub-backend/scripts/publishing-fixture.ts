import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import type { Pool } from 'pg';

export async function addPublishingSchema(pg: PGlite): Promise<void> {
  await pg.exec(readFileSync(new URL('../src/db/migrations/100_discover_publishing.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/101_publishing_schedule.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/168_publishing_editor_presence.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/184_bluesky_discovery.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/185_bluesky_replies.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/186_bluesky_hashtag_words.sql', import.meta.url), 'utf8'));
  await pg.exec(`CREATE TABLE IF NOT EXISTS content_items(
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),title TEXT NOT NULL,body TEXT DEFAULT '',url TEXT,source TEXT,
    metadata JSONB DEFAULT '{}',workflow_state TEXT,published_at TIMESTAMPTZ DEFAULT NOW(),
    indexed_at TIMESTAMPTZ DEFAULT NOW(),relevance_score DOUBLE PRECISION);
  CREATE TABLE IF NOT EXISTS athena_memories(
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),kind TEXT NOT NULL,status TEXT NOT NULL,scope_type TEXT,
    scope_value TEXT,content TEXT NOT NULL,created_at TIMESTAMPTZ DEFAULT NOW());
  `);
}
export async function publishingFixture(): Promise<{ pg: PGlite; db: Pool; close: () => Promise<void> }> {
  const pg = new PGlite();
  await pg.exec(readFileSync(new URL('../src/db/migrations/099_managed_jobs.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/110_agent_jobs.sql', import.meta.url), 'utf8'));
  await pg.exec(`ALTER TABLE agent_jobs ADD COLUMN protocol_version INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE agent_jobs ADD COLUMN assignment_id UUID;
    CREATE TABLE scheduled_job_claims(job TEXT NOT NULL,period TEXT NOT NULL,status TEXT NOT NULL,
      environment TEXT,started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),finished_at TIMESTAMPTZ,PRIMARY KEY(job,period));`);
  await addPublishingSchema(pg);
  // Publishing prompt wording is seeded guidance; load it so model calls see the shipped prompts.
  await pg.exec('ALTER TABLE athena_memories ADD COLUMN IF NOT EXISTS origin TEXT');
  await pg.exec(`ALTER TABLE athena_memories ADD COLUMN IF NOT EXISTS source_session_id UUID;
    ALTER TABLE athena_memories ADD COLUMN IF NOT EXISTS source_excerpt TEXT;
    ALTER TABLE athena_memories ADD COLUMN IF NOT EXISTS last_applied_at TIMESTAMPTZ;
    ALTER TABLE athena_memories ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();
    ALTER TABLE athena_memories ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;
    CREATE TABLE IF NOT EXISTS builtin_routine_settings(id TEXT PRIMARY KEY,enabled BOOLEAN NOT NULL,schedule JSONB NOT NULL,revision INTEGER NOT NULL DEFAULT 1);`);
  await pg.exec(readFileSync(new URL('../src/db/migrations/220_publishing_creative_prompt_guidance.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/223_editorial_rewrites_and_headlines.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/279_publishing_editorial_tasks.sql', import.meta.url), 'utf8'));
  await pg.exec(readFileSync(new URL('../src/db/migrations/282_bluesky_automatic_replies.sql', import.meta.url), 'utf8'));
  let queue = Promise.resolve();
  async function acquire(): Promise<() => void> {
    const previous = queue;
    let release!: () => void;
    queue = new Promise<void>(resolve => { release = resolve; });
    await previous;
    return release;
  }
  const raw = async (sql: string, values?: unknown[]) => {
    if (/pg_advisory_(?:xact_)?lock|pg_advisory_unlock|pg_try_advisory_(?:xact_)?lock/.test(sql)) return { rows: [{ locked: true }], rowCount: 1 };
    const result = await pg.query(sql, values);
    return { ...result, rowCount: result.rows.length || result.affectedRows || 0 };
  };
  const db = {
    query: async (sql: string, values?: unknown[]) => { const release = await acquire(); try { return await raw(sql, values); } finally { release(); } },
    connect: async () => {
      let unlock: (() => void) | undefined;
      return {
        query: async (sql: string, values?: unknown[]) => {
          if (sql === 'BEGIN') { unlock = await acquire(); return raw(sql, values); }
          if (unlock) {
            try { return await raw(sql, values); } finally { if (sql === 'COMMIT' || sql === 'ROLLBACK') { unlock(); unlock = undefined; } }
          }
          const release = await acquire(); try { return await raw(sql, values); } finally { release(); }
        },
        release: () => { unlock?.(); unlock = undefined; },
      };
    },
  } as unknown as Pool;
  return { pg, db, close: () => pg.close() };
}
