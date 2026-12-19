import { createHash, randomInt } from 'node:crypto';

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
