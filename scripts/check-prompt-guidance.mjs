import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const backend = resolve(import.meta.dirname, '..', 'knowledge-hub-backend', 'src');

// Owner-specific background is kept only in the running instance's guidance, never in a migration.
// Each has exactly one active production row (read-only check, 2026-12-18).
const OWNER_ONLY = new Set(['owner-professional-profile', 'cfp-speaker-profile', 'chat-work-environment', 'offering-name-rule']);

/** Registered feature-guidance ids whose wording no migration seeds. */
export function unseededGuidance(registrySources, migrationSources) {
  const ids = new Set();
  for (const source of registrySources) {
    for (const match of source.matchAll(/\bid:\s*'([a-z0-9-]+)'/g)) ids.add(match[1]);
  }
  const seeded = new Set();
  for (const sql of migrationSources) {
    // Single-row seeds write 'feature', '<id>'; VALUES-list seeds end each tuple with '<id>'.
    if (!/INSERT INTO athena_memories/i.test(sql) || !/'feature'/.test(sql)) continue;
    for (const match of sql.matchAll(/'([a-z0-9]+(?:-[a-z0-9]+)+)'/g)) seeded.add(match[1]);
  }
  return [...ids].filter(id => !seeded.has(id) && !OWNER_ONLY.has(id)).sort();
}

function check() {
  const guidanceDir = join(backend, 'ai', 'promptGuidance');
  const registry = [join(backend, 'ai', 'operationalGuidance.ts'),
    ...readdirSync(guidanceDir).filter(file => file.endsWith('.ts')).map(file => join(guidanceDir, file))];
  const migrationDir = join(backend, 'db', 'migrations');
  const migrations = readdirSync(migrationDir).filter(file => file.endsWith('.sql')).map(file => join(migrationDir, file));
  const missing = unseededGuidance(registry.map(file => readFileSync(file, 'utf8')), migrations.map(file => readFileSync(file, 'utf8')));
  if (missing.length) {
    for (const id of missing) console.error(`Registered guidance has no seeded wording: ${id}`);
    process.exitCode = 1;
  } else {
    console.log(`Every registered guidance id is seeded by a migration (${migrations.length} migrations checked).`);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) check();
