/**
 * ai/athenaMemory.ts — Athena's learned memory.
 *
 *  - instruction: a standing instruction ("blog posts always include X"),
 *    scoped to everywhere / a persona / a project / a kind of output.
 *  - example:     a reply the user liked (👍), used as a style/structure
 *    reference for the same persona.
 *  - profile:     the user profile, moved here from config/static-context.md
 *    so it can be edited in the app.
 *
 * Active instructions are injected into the system prompt on every turn whose
 * scope matches (not searched for, so they can't be missed). Suggestions (from
 * 👎 feedback or the weekly review) stay inactive until approved.
 */

import type { Pool, PoolClient } from 'pg';
import { ValidationError } from '../types/errors.js';
import { OPERATIONAL_GUIDANCE, operationalGuidance, promptGuidance } from './operationalGuidance.js';
import { whenSections } from './guidanceConditions.js';
import { textTokens } from './knowledge/reviewContext.js';
import { orderByRelevance } from './memorySelection.js';
import { parseSkillConfig } from './skillConfig.js';

export type MemoryKind = 'instruction' | 'example' | 'profile' | 'memory' | 'rule';
export type MemoryScopeType = 'global' | 'persona' | 'project' | 'output' | 'agent' | 'feature' | 'skill';
export type MemoryStatus = 'active' | 'paused' | 'suggested' | 'dismissed';
export type MemoryOrigin = 'chat' | 'feedback' | 'weekly' | 'manual' | 'profile-import' | 'agent-review';

export interface AthenaMemory {
  id: string;
  kind: MemoryKind;
  content: string;
  scopeType: MemoryScopeType;
  scopeValue: string | null;
  status: MemoryStatus;
  origin: MemoryOrigin;
  sourceSessionId: string | null;
  sourceExcerpt: string | null;
  lastAppliedAt: string | null;
  createdAt: string;
  updatedAt: string;
  revision: number;
}

export type MemoryPatch = Partial<Pick<AthenaMemory, 'content' | 'scopeType' | 'scopeValue' | 'status' | 'kind'>>;

export function parseMemoryPatch(input: Record<string, unknown>): MemoryPatch {
  const patch: MemoryPatch = {};
  if ('content' in input) {
    if (typeof input.content !== 'string' || input.content.trim() === '') throw new ValidationError('Content must not be empty.');
    patch.content = input.content.trim();
  }
  if ('scopeType' in input) {
    const scope = (['global', 'persona', 'project', 'output', 'agent', 'feature', 'skill'] as const).find(value => value === input.scopeType);
    if (!scope) throw new ValidationError('Invalid scope.');
    patch.scopeType = scope;
  }
  if ('scopeValue' in input) {
    if (input.scopeValue !== null && typeof input.scopeValue !== 'string') throw new ValidationError('Invalid scope value.');
    patch.scopeValue = typeof input.scopeValue === 'string' ? input.scopeValue.trim() || null : null;
  }
  if ('status' in input) {
    const status = (['active', 'paused', 'suggested', 'dismissed'] as const).find(value => value === input.status);
    if (!status) throw new ValidationError('Invalid status.');
    patch.status = status;
  }
  if ('kind' in input) {
    const kind = (['memory', 'instruction', 'rule'] as const).find(value => value === input.kind);
    if (!kind) throw new ValidationError('Invalid category.');
    patch.kind = kind;
  }
  if (patch.scopeType !== undefined && patch.scopeType !== 'global' && !patch.scopeValue) {
    throw new ValidationError('A non-global scope needs its scope value.');
  }
  if (patch.scopeType === undefined && 'scopeValue' in patch && !patch.scopeValue) {
    throw new ValidationError('Choose global scope to clear the scope value.');
  }
  if (patch.scopeType === 'feature' && !operationalGuidance(patch.scopeValue)) {
    throw new ValidationError('Unknown operational guidance.');
  }
  if (patch.scopeType === 'feature' && patch.kind !== undefined && patch.kind !== 'instruction') {
    throw new ValidationError('Operational guidance must be an instruction.');
  }
  if (Object.keys(patch).length === 0) throw new ValidationError('Provide a change to save.');
  return patch;
}

interface MemoryRow {
  id: string;
  kind: MemoryKind;
  content: string;
  scope_type: MemoryScopeType;
  scope_value: string | null;
  status: MemoryStatus;
  origin: MemoryOrigin;
  source_session_id: string | null;
  source_excerpt: string | null;
  last_applied_at: string | null;
  created_at: string;
  updated_at: string;
  revision: number;
}

const COLUMNS = `id::text, kind, content, scope_type, scope_value, status, origin, source_session_id::text,
  source_excerpt, last_applied_at, created_at, updated_at, revision`;

function toMemory(r: MemoryRow): AthenaMemory {
  return {
    id: r.id,
    kind: r.kind,
    content: r.content,
    scopeType: r.scope_type,
    scopeValue: r.scope_value,
    status: r.status,
    origin: r.origin,
    sourceSessionId: r.source_session_id,
    sourceExcerpt: r.source_excerpt,
    lastAppliedAt: r.last_applied_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    revision: r.revision,
  };
}

// Prompt budget: instructions are short; examples are trimmed hard.
const MAX_INSTRUCTIONS_IN_PROMPT = 60;
const EXAMPLES_PER_PERSONA = 2;
const EXAMPLE_CHARS = 2_500;

export interface NewMemory {
  kind?: MemoryKind;
  content: string;
  scopeType?: MemoryScopeType;
  scopeValue?: string | null;
  status?: MemoryStatus;
  origin?: MemoryOrigin;
  sourceSessionId?: string | null;
  sourceExcerpt?: string | null;
}

export async function createMemory(db: Pool | PoolClient, m: NewMemory): Promise<AthenaMemory> {
  const scopeType = m.scopeType ?? 'global';
  const { rows } = await db.query<MemoryRow>(
    `INSERT INTO athena_memories (kind, content, scope_type, scope_value, status, origin, source_session_id, source_excerpt)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING ${COLUMNS}`,
    [
      m.kind ?? 'instruction',
      m.content.trim(),
      scopeType,
      scopeType === 'global' ? null : (m.scopeValue?.trim() || null),
      m.status ?? 'active',
      m.origin ?? 'chat',
      m.sourceSessionId ?? null,
      m.sourceExcerpt?.slice(0, 1_000) ?? null,
    ],
  );
  return toMemory(rows[0]!);
}

export async function listMemories(db: Pool | PoolClient): Promise<AthenaMemory[]> {
  const { rows } = await db.query<MemoryRow>(
    `SELECT ${COLUMNS} FROM athena_memories WHERE status <> 'dismissed' ORDER BY kind, scope_type, scope_value NULLS FIRST, created_at DESC`,
  );
  return rows.map(toMemory);
}

export async function updateMemory(
  db: Pool | PoolClient,
  id: string,
  patch: MemoryPatch,
  expectedRevision: number,
): Promise<AthenaMemory | null> {
  const current = await db.query<{ scope_type: MemoryScopeType; scope_value: string | null }>(
    'SELECT scope_type, scope_value FROM athena_memories WHERE id::text=$1 AND revision=$2', [id, expectedRevision]);
  const saved = current.rows[0];
  if (saved?.scope_type === 'skill') {
    if ((patch.scopeType !== undefined && patch.scopeType !== 'skill')
      || ('scopeValue' in patch && patch.scopeValue !== saved.scope_value)
      || patch.kind !== undefined) throw new ValidationError('A skill cannot be moved to another category or identifier.');
    if (patch.content !== undefined) {
      const config = parseSkillConfig(patch.content);
      if (saved.scope_value === 'imagine-demo-brief' && !config.contract) throw new ValidationError('The IMAGINE skill needs its output contract.');
    }
  } else if (patch.scopeType === 'skill') {
    throw new ValidationError('Create skills through the Skills editor.');
  }
  const { rows } = await db.query<MemoryRow>(
    `UPDATE athena_memories SET
        content     = COALESCE($2, content),
        scope_type  = COALESCE($3, scope_type),
        scope_value = CASE WHEN COALESCE($3, scope_type) = 'global' THEN NULL WHEN $5 THEN $4 ELSE scope_value END,
        status      = COALESCE($6, status),
        kind        = COALESCE($7, kind),
        revision    = revision + 1,
        updated_at  = NOW()
      WHERE id::text = $1 AND revision = $8
        AND ($7::text IS NULL OR (kind = 'instruction' AND $7 = 'rule'))
        AND (COALESCE($3, scope_type) <> 'feature'
          OR (COALESCE($7, kind) = 'instruction' AND
            CASE WHEN $5 THEN $4 ELSE scope_value END = ANY($9::text[])))
      RETURNING ${COLUMNS}`,
    [id, patch.content ?? null, patch.scopeType ?? null, patch.scopeValue ?? null, 'scopeValue' in patch, patch.status ?? null,
      patch.kind ?? null, expectedRevision, OPERATIONAL_GUIDANCE.map(item => item.id)],
  );
  return rows[0] ? toMemory(rows[0]) : null;
}

export async function deleteMemory(db: Pool | PoolClient, id: string, expectedRevision: number): Promise<boolean> {
  const result = await db.query(
    `DELETE FROM athena_memories WHERE id::text = $1 AND revision = $2`,
    [id, expectedRevision],
  );
  return (result.rowCount ?? 0) > 0;
}

/** Memories created in a session since a point in time (to confirm "Remembered: …" in the UI). */
export async function memoriesCreatedSince(db: Pool, sessionId: string, since: Date): Promise<AthenaMemory[]> {
  const { rows } = await db.query<MemoryRow>(
    `SELECT ${COLUMNS} FROM athena_memories WHERE source_session_id::text = $1 AND created_at >= $2 ORDER BY created_at`,
    [sessionId, since.toISOString()],
  );
  return rows.map(toMemory);
}

// ── Profile (was config/static-context.md) ────────────────────────────────────

/**
 * The user profile text. On first use, imports the legacy blob file into the
 * memory table so it becomes editable in the app; afterwards the table wins.
 */
export async function getProfileText(db: Pool, loadLegacyBlob: () => Promise<string>): Promise<string> {
  const { rows } = await db.query<{ content: string; status: MemoryStatus }>(
    `SELECT content, status FROM athena_memories WHERE kind = 'profile' ORDER BY created_at LIMIT 1`,
  );
  const existing = rows[0];
  if (existing !== undefined) return existing.status === 'active' ? existing.content : '';
  const legacy = await loadLegacyBlob();
  if (legacy.trim() === '') return '';
  await db.query(
    `INSERT INTO athena_memories (kind, content, scope_type, status, origin)
     SELECT 'profile', $1, 'global', 'active', 'profile-import'
     WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind = 'profile')`,
    [legacy],
  );
  return legacy;
}

// ── Prompt injection ──────────────────────────────────────────────────────────

/**
 * The wording that introduces each kind of saved record in a prompt: the "[when: rules|memory|preferences|examples|lessons]"
 * sections of the saved-guidance-framing guidance. A missing section leaves only the heading and the records.
 * "[when: withheld]" is the notice for records left out by relevance selection; "{{count}}" is the number left out.
 */
export async function savedGuidanceFraming(db: Pool): Promise<(key: 'rules' | 'memory' | 'preferences' | 'examples' | 'lessons' | 'withheld') => string[]> {
  const sections = whenSections(await promptGuidance('saved-guidance-framing', {}, db));
  return key => {
    const text = sections.get(key);
    return text === undefined ? [] : [text];
  };
}

/** Relevance selection for buildStandingInstructionsBlock; absent, every record in scope is sent. */
export interface StandingSelection {
  /** Tokens available to the whole block (standingBudget). */
  budget: number;
  /** What the turn is about: the user's message and previous message, the page and the routed families. */
  query: string;
  onSelected?: (selected: { kept: number; withheld: number; items: StandingChoice[] }) => void;
}

/** One saved record the selection considered, with why it was sent or left out. */
export interface StandingChoice {
  id: string; kind: string; section: 'rules' | 'memory' | 'preferences' | 'examples'; scope: string;
  kept: boolean;
  /** "always: rule", "always: persona scope", "always: workstream scope", "relevance rank N", "liked reply N" or "over budget". */
  reason: string;
  preview: string;
  tokens: number;
}

const CHOICE_PREVIEW_CHARS = 100;

/**
 * Standing instructions + approved examples that apply to this turn,
 * formatted for the system prompt. Output-scoped instructions are always
 * included, labelled with their output type, so they apply whenever Athena
 * produces that kind of thing.
 *
 * With a selection, rules and records scoped to the turn's persona or workstream are always sent; global and
 * output-scoped preferences and facts follow by relevance, then liked replies, while they fit the budget. Records
 * left out are counted in the framing's "withheld" notice, which points to list_memories.
 */
export async function buildStandingInstructionsBlock(
  db: Pool,
  opts: {
    persona?: string | undefined; projectId?: string | null | undefined; includeExamples?: boolean;
    excludeProjectMemories?: boolean; selection?: StandingSelection | undefined;
  },
): Promise<string> {
  const persona = opts.persona ?? 'general';
  const projectId = opts.projectId ?? '';
  const { rows } = await db.query<MemoryRow>(
    `SELECT ${COLUMNS} FROM athena_memories
      WHERE status = 'active' AND kind = 'instruction'
        AND (scope_type IN ('global', 'output')
             OR (scope_type = 'persona' AND scope_value = $1)
             OR (scope_type = 'project' AND scope_value = $2))
      ORDER BY created_at DESC
      LIMIT $3`,
    [persona, projectId, MAX_INSTRUCTIONS_IN_PROMPT],
  );
  const examples = opts.includeExamples === false ? { rows: [] } : await db.query<MemoryRow>(
    `SELECT ${COLUMNS} FROM athena_memories
      WHERE status = 'active' AND kind = 'example' AND scope_type = 'persona' AND scope_value = $1
      ORDER BY created_at DESC LIMIT $2`,
    [persona, EXAMPLES_PER_PERSONA],
  );
  const additional = await db.query<MemoryRow>(
    `SELECT ${COLUMNS} FROM athena_memories
      WHERE status = 'active' AND kind IN ('memory', 'rule')
        AND (scope_type IN ('global', 'output')
             OR (scope_type = 'persona' AND scope_value = $1)
             OR (scope_type = 'project' AND scope_value = $2))
        AND NOT ($3::boolean AND scope_type = 'project' AND kind = 'memory')
      ORDER BY created_at DESC`, [persona, projectId, opts.excludeProjectMemories === true],
  );
  if (rows.length === 0 && examples.rows.length === 0 && additional.rows.length === 0) return '';

  const label = (m: MemoryRow): string => {
    if (m.scope_type === 'output') return ` (when producing: ${m.scope_value ?? 'that output'})`;
    if (m.scope_type === 'persona') return ` (${m.scope_value ?? ''} persona)`;
    if (m.scope_type === 'project') return ` (workstream: ${m.scope_value ?? ''})`;
    return '';
  };
  const line = (m: MemoryRow): string => `- ${m.content}${label(m)}`;
  const example = (m: MemoryRow, i: number): string => `### Example ${(i + 1).toString()}\n${m.content.slice(0, EXAMPLE_CHARS)}`;

  const lead = await savedGuidanceFraming(db);
  const rules = additional.rows.filter(m => m.kind === 'rule');
  const facts = additional.rows.filter(m => m.kind === 'memory');
  const headings = {
    rules: ['## Mandatory user rules', ...lead('rules')],
    memory: ['## Saved memory', ...lead('memory')],
    preferences: ['## Standing preferences from the user', ...lead('preferences')],
    examples: ['', '## Replies the user liked for this persona', ...lead('examples')],
  };
  const kept = new Set<string>();
  const notice = lead('withheld');
  const selection = opts.selection;
  if (selection === undefined) {
    for (const m of [...rows, ...examples.rows, ...additional.rows]) kept.add(m.id);
  } else {
    type Section = keyof typeof headings;
    const scoped = (m: MemoryRow): boolean => m.scope_type === 'persona' || m.scope_type === 'project';
    const ranked = orderByRelevance([...rows, ...facts].filter(m => !scoped(m)), m => `${m.content} ${m.scope_value ?? ''}`, selection.query);
    const scopeReason = (m: MemoryRow): string => `always: ${m.scope_type === 'project' ? 'workstream' : 'persona'} scope`;
    const candidate = (section: Section, always: boolean, reason: (m: MemoryRow, i: number) => string) =>
      (m: MemoryRow, i = 0): { m: MemoryRow; section: Section; always: boolean; cost: number; reason: string } =>
        ({ m, section, always, cost: textTokens(section === 'examples' ? example(m, i) : line(m)), reason: reason(m, i) });
    const candidates = [
      ...rules.map(m => candidate('rules', true, () => 'always: rule')(m)),
      ...facts.filter(scoped).map(m => candidate('memory', true, scopeReason)(m)),
      ...rows.filter(scoped).map(m => candidate('preferences', true, scopeReason)(m)),
      ...ranked.map((m, i) => candidate(m.kind === 'memory' ? 'memory' : 'preferences', false, () => `relevance rank ${(i + 1).toString()}`)(m)),
      ...examples.rows.map((m, i) => candidate('examples', false, () => `liked reply ${(i + 1).toString()}`)(m, i)),
    ];
    const headingCost = (section: Section): number => textTokens(headings[section].join('\n'));
    const total = candidates.reduce((sum, c) => sum + c.cost, 0)
      + [...new Set(candidates.map(c => c.section))].reduce((sum, section) => sum + headingCost(section), 0);
    // When anything has to be left out, the notice saying so is paid for from the same budget.
    const budget = total <= selection.budget ? total : selection.budget - textTokens(notice.join('\n'));
    const opened = new Set<Section>();
    let used = 0;
    for (const c of candidates) {
      const cost = c.cost + (opened.has(c.section) ? 0 : headingCost(c.section));
      if (!c.always && used + cost > budget) continue;
      used += cost;
      opened.add(c.section);
      kept.add(c.m.id);
    }
    const flat = (text: string): string => {
      const one = text.replace(/\s+/g, ' ').trim();
      return one.length > CHOICE_PREVIEW_CHARS ? `${one.slice(0, CHOICE_PREVIEW_CHARS - 1)}…` : one;
    };
    selection.onSelected?.({
      kept: kept.size, withheld: candidates.length - kept.size,
      items: candidates.map(c => {
        const sent = kept.has(c.m.id);
        return {
          id: c.m.id, kind: c.m.kind, section: c.section,
          scope: c.m.scope_value === null || c.m.scope_value === '' ? c.m.scope_type : `${c.m.scope_type}: ${c.m.scope_value}`,
          kept: sent, reason: sent ? c.reason : `over budget (${c.reason})`, preview: flat(c.m.content), tokens: c.cost,
        };
      }),
    });
  }
  const keep = (list: MemoryRow[]): MemoryRow[] => list.filter(m => kept.has(m.id));
  const parts: string[] = [];
  if (keep(rules).length > 0) parts.push(...headings.rules, ...keep(rules).map(line));
  if (keep(facts).length > 0) parts.push(...headings.memory, ...keep(facts).map(line));
  if (keep(rows).length > 0) parts.push(...headings.preferences, ...keep(rows).map(line));
  if (keep(examples.rows).length > 0) parts.push(...headings.examples, ...keep(examples.rows).map(example));
  const withheld = rows.length + examples.rows.length + additional.rows.length - kept.size;
  if (withheld > 0) parts.push(...notice.map(text => text.replace(/\{\{count\}\}/g, withheld.toString())));

  void db.query(`UPDATE athena_memories SET last_applied_at = NOW() WHERE id::text = ANY($1::text[])`, [[...kept]]).catch(() => undefined);
  return parts.join('\n');
}
