/** Turns repairs that passed the outcome evaluation into a guarded guidance migration. Reads reports; writes local files only. */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { fingerprint, guidanceMigration, mergeCandidates, migrationGuidance, promotionPlan, type FamilyResult } from './athena-outcome-loop.js';

const usage = [
  'merge   --baseline=<report.jsonl[,report.jsonl...]> --out=<new settings.json>',
  'promote --baseline=<reports> --confirmation=<report.jsonl[,report.jsonl...]> --settings=<settings.json> --migration=<new NNN_name.sql>',
].join('\n');
const [command, ...args] = process.argv.slice(2);
const option = (key: string) => {
  const value = args.find(arg => arg.startsWith(`--${key}=`))?.slice(key.length + 3);
  if (!value) throw new Error(`Require:\n${usage}`);
  return value;
};

type Result = FamilyResult & { setting: string; addition?: string };

/** Batched runs are combined only when they evaluated the same code, fixtures and models. */
function reports(paths: string, expect?: Record<string, unknown>) {
  const headers: Record<string, unknown>[] = [];
  const results: Result[] = [];
  for (const path of paths.split(',')) {
    const [header, ...lines] = readFileSync(path, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as Record<string, unknown>);
    if (!header || typeof header.baseline !== 'string') throw new Error(`Not an outcome report: ${path}`);
    const first = expect ?? headers[0] ?? header;
    for (const key of ['revision', 'source', 'fixtures', 'models']) {
      if (JSON.stringify(header[key]) !== JSON.stringify(first[key])) throw new Error(`${path} ran on a different ${key}.`);
    }
    headers.push(header);
    for (const r of lines) {
      if (r.phase !== undefined || typeof r.family !== 'string' || typeof r.setting !== 'string' || typeof r.reason !== 'string' || typeof r.changes !== 'number') continue;
      if (results.some(existing => existing.family === r.family)) throw new Error(`${r.family} appears in more than one report.`);
      results.push({ family: r.family, setting: r.setting, reason: r.reason, changes: r.changes, ...(typeof r.addition === 'string' && { addition: r.addition }) });
    }
  }
  return { headers, results };
}

if (command === 'merge') {
  const baseline = reports(option('baseline'));
  if (baseline.headers.some(header => header.settings !== null)) throw new Error('Run the baseline on migration-seeded guidance, without --settings.');
  const merged = mergeCandidates(Object.fromEntries(migrationGuidance()),
    baseline.results.flatMap(r => r.reason === 'passed' && r.addition ? [{ setting: r.setting, addition: r.addition }] : []));
  if (merged.skipped.length) console.log(`Not seeded by a migration, so not promotable: ${merged.skipped.join(', ')}`);
  const changed = Object.keys(merged.additions);
  const passed = baseline.results.filter(r => r.reason === 'passed').map(r => r.family);
  if (!changed.length) {
    console.log('No passing repairs to confirm.');
  } else {
    writeFileSync(option('out'), JSON.stringify(Object.fromEntries(changed.map(setting => [setting, merged.settings[setting]])), null, 2) + '\n',
      { flag: 'wx', mode: 0o600 });
    console.log(`Merged ${changed.join(', ')}. Confirm with --repairs=0 --settings=<out> on: ${passed.join(',')}`);
  }
} else if (command === 'promote') {
  const baseline = reports(option('baseline'));
  const confirmation = reports(option('confirmation'), baseline.headers[0]);
  const text = readFileSync(option('settings'), 'utf8');
  if (confirmation.headers.some(header => header.settings !== fingerprint(text))) throw new Error('The confirmation did not run with these settings.');
  const merged = JSON.parse(text) as Record<string, string>;
  const seeds = migrationGuidance();
  const base = Object.fromEntries(Object.keys(merged).flatMap(setting => seeds.has(setting) ? [[setting, seeds.get(setting)!]] : []));
  const plan = promotionPlan({ base, merged, live: base, baseline: baseline.results, confirmation: confirmation.results });
  if (plan.problems.length) {
    console.error(`Not promoted:\n${plan.problems.join('\n')}`);
    process.exitCode = 1;
  } else {
    const path = option('migration');
    if (!/^\d{3}_[a-z0-9_]+\.sql$/.test(basename(path))) throw new Error('Name the migration NNN_snake_case.sql.');
    const repaired = baseline.results.filter(r => r.reason === 'passed' && r.addition).map(r => r.family);
    const confirmed = confirmation.results.filter(r => r.reason === 'passed' && r.changes === 0).map(r => r.family);
    writeFileSync(path, guidanceMigration([
      `Outcome-evaluation repairs proposed for ${repaired.join(', ')} and combined per setting.`,
      `Confirmed unchanged on every family that passed the baseline (${confirmed.join(', ')}).`,
      'Each addition is appended once; wording the user has changed is kept.',
    ], plan.changes), { flag: 'wx' });
    console.log(`Wrote ${path} for ${plan.changes.map(change => change.setting).join(', ')}.`);
  }
} else {
  throw new Error(`Require:\n${usage}`);
}
