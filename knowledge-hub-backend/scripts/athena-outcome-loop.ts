import { createHash, randomInt } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

export type Verdict = { status: 'pass' | 'fail' | 'uncertain'; findings: string[] };
type Phase = 'baseline' | 'retry' | 'holdout';
export type Attempt = Verdict & { id: string; phase: Phase; version: string; streak: number };
export const fingerprint = (value: string): string => createHash('sha256').update(value).digest('hex');

export function shuffleCases<T>(cases: readonly T[], choose: (max: number) => number = randomInt): T[] {
  const shuffled = [...cases];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const index = choose(i + 1);
    if (!Number.isInteger(index) || index < 0 || index > i) throw new Error('Invalid case ordering');
    [shuffled[i], shuffled[index]] = [shuffled[index]!, shuffled[i]!];
  }
  return shuffled;
}

export function applySettingsOverrides(
  settings: Map<string, string>, values: Record<string, unknown>, registered: ReadonlySet<string>,
): Record<string, string> {
  const entries = Object.entries(values);
  if (!entries.length) throw new Error('Empty settings export');
  for (const [key, value] of entries) {
    if (!registered.has(key) || typeof value !== 'string' || !value.trim()) {
      throw new Error('Invalid evaluation settings');
    }
  }
  const overrides: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (typeof value !== 'string') throw new Error('Invalid evaluation settings');
    settings.set(key, value);
    overrides[key] = value;
  }
  return overrides;
}

export function validQualityScore(status: unknown, score: unknown): boolean {
  if (status === 'uncertain') return score === null;
  return (status === 'pass' || status === 'fail') && typeof score === 'number'
    && Number.isInteger(score) && score >= 0 && score <= 10;
}

export function rankQuality(families: readonly {
  family: string; version: string; reason: string; scores: readonly number[];
}[]) {
  return families.map(({ scores, ...family }) => ({
    ...family, scoredCases: scores.length,
    averageScore: scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null,
  })).sort((a, b) => {
    if (a.averageScore === null) return b.averageScore === null ? a.family.localeCompare(b.family) : 1;
    if (b.averageScore === null) return -1;
    return b.averageScore - a.averageScore || a.family.localeCompare(b.family);
  });
}

/** Stage locally only; multiple different repairs for one setting need separate review. */
export function stageCandidates(candidates: readonly { setting: string; base: string; addition: string }[]): {
  settings: Record<string, string>; conflicts: string[];
} {
  const grouped = new Map<string, Map<string, string>>();
  for (const { setting, base, addition } of candidates) {
    if (!addition.trim()) continue;
    const versions = grouped.get(setting) ?? new Map<string, string>();
    versions.set(JSON.stringify([base, addition]), `${base}\n${addition}`);
    grouped.set(setting, versions);
  }
  const settings: Record<string, string> = {};
  const conflicts: string[] = [];
  for (const [setting, versions] of grouped) {
    if (versions.size === 1) settings[setting] = [...versions.values()][0]!;
    else conflicts.push(setting);
  }
  return { settings, conflicts };
}

/** Feature guidance as the migrations seed it, with guarded appends applied once. Reads the files; never executes SQL. */
export function migrationGuidance(dir: URL = new URL('../src/db/migrations/', import.meta.url)): Map<string, string> {
  const settings = new Map<string, string>();
  for (const file of readdirSync(dir).filter(f => /^\d+_.*\.sql$/.test(f)).sort()) {
    const sql = readFileSync(new URL(file, dir), 'utf8');
    const pattern = /'instruction',\s*(?:\$prompt\$([\s\S]*?)\$prompt\$|'((?:''|[^'])*)'),\s*'feature',\s*'([^']+)',\s*'active'/g;
    for (const match of sql.matchAll(pattern)) settings.set(match[3]!, match[1] ?? match[2]!.replaceAll("''", "'"));
    if (/INSERT INTO athena_memories[\s\S]*?'feature'/.test(sql)) {
      // Multi-row seeds place the setting id before or after each $prompt$ body; a seed never replaces an existing setting.
      for (const match of sql.matchAll(/\$prompt\$([\s\S]*?)\$prompt\$/g)) {
        const before = /\(\s*(?:gen_random_uuid\(\)\s*,\s*)?'([a-z0-9-]+)'\s*,\s*$/.exec(sql.slice(Math.max(0, match.index! - 120), match.index!));
        const after = /^\s*,\s*'([a-z0-9-]+)'/.exec(sql.slice(match.index! + match[0].length));
        const id = before?.[1] ?? after?.[1];
        if (id && !settings.has(id)) settings.set(id, match[1]!);
      }
    }
    // A guarded rewrite applies only to the wording it was written against, as in the migration.
    for (const match of sql.matchAll(/SET content = \$new\$([\s\S]*?)\$new\$,[\s\S]*?scope_value = '([^']+)'[\s\S]*?AND content = \$old\$([\s\S]*?)\$old\$/g)) {
      if (settings.get(match[2]!) === match[3]) settings.set(match[2]!, match[1]!);
    }
    for (const match of sql.matchAll(/SET content = content \|\| E'\\n' \|\| \$add\$([\s\S]*?)\$add\$,[\s\S]*?scope_value = '([^']+)'/g)) {
      const current = settings.get(match[2]!);
      if (current !== undefined && !current.includes(match[1]!)) settings.set(match[2]!, `${current}\n${match[1]!}`);
    }
  }
  return settings;
}

/** Appends each confirmed repair once; wording the user has since changed is kept. */
export function guidanceMigration(comment: readonly string[], changes: readonly { setting: string; addition: string }[]): string {
  if (!changes.length) throw new Error('No confirmed guidance changes');
  const statements = changes.map(({ setting, addition }) => {
    if (!/^[a-z0-9-]+$/.test(setting) || !addition.trim() || addition.includes('$add$')) throw new Error(`Unsafe guidance change: ${setting}`);
    return [`UPDATE athena_memories`, `SET content = content || E'\\n' || $add$${addition}$add$,`, `    updated_at = NOW()`,
      `WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = '${setting}'`,
      `  AND STRPOS(content, $add$${addition}$add$) = 0;`].join('\n');
  });
  return `${comment.map(line => `-- ${line.replaceAll(/\s+/g, ' ')}`).join('\n')}\n${statements.join('\n\n')}\n`;
}

export type FamilyResult = { family: string; reason: string; changes: number };

/** Repairs that passed against one exported base. Distinct repairs for a shared setting are combined; confirmation decides. */
export function mergeCandidates(base: Readonly<Record<string, string>>, candidates: readonly { setting: string; addition: string }[]): {
  settings: Record<string, string>; additions: Record<string, string>; skipped: string[];
} {
  const found = new Map<string, string[]>();
  const skipped = new Set<string>();
  for (const { setting, addition } of candidates) {
    const text = addition.trim();
    const current = base[setting];
    if (!text) continue;
    if (current === undefined) { skipped.add(setting); continue; }
    const additions = found.get(setting) ?? [];
    if (!current.includes(text) && !additions.includes(text)) additions.push(text);
    found.set(setting, additions);
  }
  const settings = { ...base };
  const additions: Record<string, string> = {};
  for (const [setting, texts] of found) {
    if (!texts.length) continue;
    additions[setting] = texts.join('\n');
    settings[setting] = `${base[setting]}\n${additions[setting]}`;
  }
  return { settings, additions, skipped: [...skipped].sort() };
}

/** All or nothing: every family that passed before must pass the combined repairs unchanged, against unchanged live guidance. */
export function promotionPlan(options: {
  base: Readonly<Record<string, string>>; merged: Readonly<Record<string, string>>; live: Readonly<Record<string, string>>;
  baseline: readonly FamilyResult[]; confirmation: readonly FamilyResult[];
}): { changes: { setting: string; addition: string }[]; problems: string[] } {
  const problems: string[] = [];
  const changes: { setting: string; addition: string }[] = [];
  for (const setting of Object.keys(options.base)) {
    if (!Object.hasOwn(options.merged, setting)) problems.push(`${setting}: missing from the confirmed settings`);
  }
  for (const [setting, value] of Object.entries(options.merged)) {
    const base = options.base[setting];
    if (value === base) continue;
    if (base === undefined || !value.startsWith(`${base}\n`) || !value.slice(base.length + 1).trim()) {
      problems.push(`${setting}: not an addition to the evaluated guidance`);
      continue;
    }
    if (options.live[setting] !== base) problems.push(`${setting}: live guidance changed after the evaluation`);
    changes.push({ setting, addition: value.slice(base.length + 1) });
  }
  const confirmed = new Map<string, FamilyResult[]>();
  for (const result of options.confirmation) confirmed.set(result.family, [...confirmed.get(result.family) ?? [], result]);
  for (const { family } of options.baseline.filter(result => result.reason === 'passed')) {
    const results = confirmed.get(family) ?? [];
    const failed = results.find(result => result.reason !== 'passed' || result.changes !== 0);
    if (!results.length) problems.push(`${family}: not confirmed`);
    else if (failed) problems.push(`${family}: ${failed.reason} in confirmation`);
  }
  return { changes: problems.length ? [] : changes, problems };
}

/** Enforced at the transport, including retries and indirect model requests. */
export class OutcomeBudget {
  calls = 0;
  stopped = '';
  constructor(readonly limit: number, readonly deadline: AbortSignal) {}

  startRequest(): void {
    if (!this.stopped && this.calls >= this.limit) this.stopped = 'budget-exhausted';
    this.check();
    this.calls++;
  }

  check(): void {
    if (!this.stopped && this.deadline.aborted) this.stopped = 'deadline';
    if (this.stopped) throw new Error(this.stopped);
  }
}

/** Only unseen cases count. Never give the improver the case, its answer or the judge's instructions. */
export async function improveOutcomes(options: {
  cases: readonly string[];
  baseline: string;
  target: number;
  maxChanges: number;
  run: (id: string, addition: string) => Promise<Verdict>;
  propose: (findings: readonly string[], previous: string) => Promise<string>;
  record: (attempt: Attempt) => void;
}) {
  const { cases, target, maxChanges } = options;
  if (!Number.isInteger(target) || target < 5 || target > 10 || !Number.isSafeInteger(maxChanges) || maxChanges < 0
    || cases.length <= target || new Set(cases).size !== cases.length) throw new Error('Invalid evaluation plan');
  let addition = '';
  let index = 0;
  let streak = 0;
  const tried = new Set(['']);
  const regressions = new Set<string>();
  let replay: string[] = [];
  const version = () => fingerprint(JSON.stringify([options.baseline, addition]));
  const finish = (reason: 'passed' | 'inconclusive' | 'repair-limit' | 'no-candidate' | 'cases-exhausted') =>
    ({ reason, version: version(), changes: tried.size - 1, streak, ...(reason === 'passed' && addition && { addition }) });
  while (replay.length || index < cases.length) {
    const phase: Phase = replay.length ? 'retry' : index ? 'holdout' : 'baseline';
    const id = replay.shift() ?? cases[index++]!;
    const result = await options.run(id, addition);
    const passed = result.status === 'pass' && result.findings.length === 0;
    streak = passed && phase === 'holdout' ? streak + 1 : 0;
    options.record({ ...result, id, phase, version: version(), streak });
    if (passed) {
      if (streak === target) return finish('passed');
      continue;
    }
    if (result.status !== 'fail' || !result.findings.length) return finish('inconclusive');
    if (tried.size > maxChanges) return finish('repair-limit');
    if (cases.length - index < target) return finish('cases-exhausted');
    const proposal = (await options.propose([...result.findings], addition)).trim();
    if (tried.has(proposal) || proposal.length > 1200) return finish('no-candidate');
    addition = proposal;
    tried.add(addition);
    regressions.add(id);
    replay = [...regressions];
  }
  return finish('cases-exhausted');
}
