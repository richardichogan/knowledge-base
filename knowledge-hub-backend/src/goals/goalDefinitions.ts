/**
 * goals/goalDefinitions.ts — the shape and validation of the owner's goals and Deal desk opportunities. The goals and
 * opportunities themselves are owner data held in the owner profile (config/ownerProfile.ts), never in code.
 */
export type GoalId = string;
export type GoalHealth = 'on-track' | 'at-risk' | 'slipping';
export const AUTO_METRICS = ['days-since-podcast', 'posts-last-7-days', 'inbox-open', 'decisions-over-14-days'] as const;
export type AutoMetric = typeof AUTO_METRICS[number];

interface MeasureBase { id: string; label: string }
export interface CountMeasure extends MeasureBase { kind: 'count'; period: 'quarter' | 'month'; target: number; unit: string }
export interface MilestoneMeasure extends MeasureBase { kind: 'milestone'; deadline: string }
export interface AutoMeasure extends MeasureBase { kind: 'auto'; metric: AutoMetric; target: number; direction: 'at-most' | 'at-least'; unit: string }
export type MeasureDefinition = CountMeasure | MilestoneMeasure | AutoMeasure;

export interface GoalDefinition {
  id: GoalId; name: string; why: string; projects: string[]; homeProject: string; measures: MeasureDefinition[];
}

/** One tracked deal: its workstream, display name, words that identify it in briefings and the workstreams its assessments use. */
export interface Opportunity { projectId: string; name: string; keywords: string[]; assessmentProjects: string[] }

const LIMITS = { name: 200, why: 500, keyword: 100, label: 200, unit: 50, items: 50 };
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function invalid(path: string, expected: string): never {
  throw new Error(`${path} must be ${expected}.`);
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid(path, 'an object');
  return value as Record<string, unknown>;
}

function list(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value) || value.length > LIMITS.items) invalid(path, `a list of at most ${String(LIMITS.items)} items`);
  return value;
}

function text(value: unknown, path: string, max: number): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > max) invalid(path, `text of 1 to ${String(max)} characters`);
  return value.trim();
}

function id(value: unknown, path: string): string {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) invalid(path, 'an id of letters, digits, hyphens or underscores');
  return value;
}

function count(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) invalid(path, 'a whole number of 0 or more');
  return value;
}

function oneOf<T extends string>(value: unknown, values: readonly T[], path: string): T {
  if (typeof value !== 'string' || !values.includes(value as T)) invalid(path, `one of ${values.join(', ')}`);
  return value as T;
}

function unique(values: string[], path: string): void {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) invalid(path, `free of duplicates (${value} repeats)`);
    seen.add(value);
  }
}

function parseMeasure(value: unknown, path: string): MeasureDefinition {
  const m = record(value, path);
  const base = { id: id(m['id'], `${path}.id`), label: text(m['label'], `${path}.label`, LIMITS.label) };
  const kind = oneOf(m['kind'], ['count', 'milestone', 'auto'] as const, `${path}.kind`);
  if (kind === 'milestone') {
    const deadline = m['deadline'];
    if (typeof deadline !== 'string' || !DATE_PATTERN.test(deadline) || Number.isNaN(Date.parse(`${deadline}T00:00:00Z`))) invalid(`${path}.deadline`, 'a YYYY-MM-DD date');
    return { ...base, kind, deadline };
  }
  const target = count(m['target'], `${path}.target`);
  const unit = text(m['unit'], `${path}.unit`, LIMITS.unit);
  if (kind === 'count') return { ...base, kind, period: oneOf(m['period'], ['quarter', 'month'] as const, `${path}.period`), target, unit };
  return { ...base, kind, metric: oneOf(m['metric'], AUTO_METRICS, `${path}.metric`),
    direction: oneOf(m['direction'], ['at-most', 'at-least'] as const, `${path}.direction`), target, unit };
}

/** Validates the owner's goals; measure ids must be unique across all goals because progress is recorded by measure. */
export function parseGoals(value: unknown, path = 'goals'): GoalDefinition[] {
  const goals = list(value, path).map((item, i): GoalDefinition => {
    const at = `${path}[${String(i)}]`;
    const g = record(item, at);
    return {
      id: id(g['id'], `${at}.id`), name: text(g['name'], `${at}.name`, LIMITS.name), why: text(g['why'], `${at}.why`, LIMITS.why),
      homeProject: id(g['homeProject'], `${at}.homeProject`),
      projects: list(g['projects'], `${at}.projects`).map((p, j) => id(p, `${at}.projects[${String(j)}]`)),
      measures: list(g['measures'], `${at}.measures`).map((m, j) => parseMeasure(m, `${at}.measures[${String(j)}]`)),
    };
  });
  unique(goals.map(g => g.id), `${path} ids`);
  unique(goals.flatMap(g => g.measures.map(m => m.id)), `${path} measure ids`);
  return goals;
}

export function parseOpportunities(value: unknown, path = 'opportunities'): Opportunity[] {
  const opportunities = list(value, path).map((item, i): Opportunity => {
    const at = `${path}[${String(i)}]`;
    const o = record(item, at);
    return {
      projectId: id(o['projectId'], `${at}.projectId`), name: text(o['name'], `${at}.name`, LIMITS.name),
      keywords: list(o['keywords'], `${at}.keywords`).map((k, j) => text(k, `${at}.keywords[${String(j)}]`, LIMITS.keyword)),
      assessmentProjects: list(o['assessmentProjects'], `${at}.assessmentProjects`).map((p, j) => id(p, `${at}.assessmentProjects[${String(j)}]`)),
    };
  });
  unique(opportunities.map(o => o.projectId), `${path} projectIds`);
  return opportunities;
}
