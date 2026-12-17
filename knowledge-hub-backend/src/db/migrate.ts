import 'dotenv/config';
import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getDb, closeDb } from './db.js';
import { transactionOnClient } from './transaction.js';
import { env } from '../config/env.js';
import type { Pool } from 'pg';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

/**
 * Runs the schema.sql and any numbered migrations/*.sql files that haven't
 * been applied yet. SQL and tracking commit together under a session lock.
 * Exported so it can also be called once on server startup (idempotent —
 * every statement is IF NOT EXISTS / tracked), not just via `npm run migrate`.
 */
export async function applyMigrations(db: Pool, schemaSql: string, migrations: { filename: string; sql: string }[]): Promise<void> {
  const client = await db.connect();
  let locked = false;
  let discard = false;
  try {
    await client.query('SELECT pg_advisory_lock(741903, 1)');
    locked = true;
    await transactionOnClient(client, async () => {
      await client.query(schemaSql);
      await client.query(`CREATE TABLE IF NOT EXISTS applied_migrations (
        filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    });
    for (const { filename, sql } of migrations) {
      await transactionOnClient(client, async () => {
        const { rows } = await client.query('SELECT filename FROM applied_migrations WHERE filename = $1', [filename]);
        if (rows.length === 0) {
          console.warn(`  apply ${filename}`);
          await client.query(sql);
          await client.query('INSERT INTO applied_migrations (filename) VALUES ($1)', [filename]);
        }
      });
    }
  } catch (error) {
    discard = true;
    throw error;
  } finally {
    if (locked) {
      try {
        const result = await client.query<{ unlocked: boolean }>('SELECT pg_advisory_unlock(741903, 1) AS unlocked');
        if (result.rows[0]?.unlocked !== true) {
          discard = true;
          console.error('[Migrations] Advisory lock release was not confirmed; discarding the connection.');
        }
      }
      catch (error) { discard = true; console.error('[Migrations] Could not release advisory lock:', error); }
    }
    client.release(discard);
  }
}

export async function runMigrations(db: Pool = getDb(), mode = env.DATABASE_MIGRATION_MODE): Promise<void> {
  if (mode !== 'verify' && mode !== 'apply') throw new Error('DATABASE_MIGRATION_MODE must be verify or apply.');
  const migrationsDir = join(__dirname, 'migrations');
  const files = readdirSync(migrationsDir)
    .filter(f => f.endsWith('.sql'))
    .sort();
  if (!files.length) throw new Error('The application migration inventory is empty.');
  if (mode === 'verify') {
    const { rows } = await db.query<{ filename: string }>('SELECT filename FROM applied_migrations');
    const applied = new Set(rows.map(row => row.filename));
    const missing = files.filter(filename => !applied.has(filename));
    if (missing.length) throw new Error(`Database verification failed. Unapplied migrations: ${missing.join(', ')}`);
    console.warn('[Migrations] Verified the migration ledger without applying schema or migration SQL.');
    return;
  }
  const schemaSql = readFileSync(join(__dirname, 'schema.sql'), 'utf-8');
  await applyMigrations(db, schemaSql, files.map(filename => ({
    filename, sql: readFileSync(join(migrationsDir, filename), 'utf-8'),
  })));
  console.warn('Migration complete.');
}

// Only run as a standalone CLI script (npm run migrate) when this module is
// the entry point — not when imported by server.ts on startup.
if (process.argv[1] === __filename) {
  const { assertSafeDatabase } = await import('../runtime.js');
  assertSafeDatabase(env.DATABASE_MODE, env.DATABASE_URL, env.NODE_ENV);
  runMigrations()
    .then(async () => {
      await closeDb();
    })
    .catch((err: unknown) => {
      console.error('Migration failed:', err);
      process.exit(1);
    });
}
