/**
 * The chat read record: what Athena has actually read in a chat, taken by the server from reader tool results
 * (never from what the model says), merged per item and kept across turns, so a claim to have read something
 * can be checked against evidence. Design: docs/specs/athena-context-management.md §11.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Pool } from 'pg';
import type { LlmToolDefinition } from './foundryClient.js';
import { failedToolResult } from './chatFailures.js';
import { PAST_CHAT_READ_DEFAULT_MESSAGES } from './chatSessionStore.js';
import { getExcludedSources } from './contextUsage.js';
import type { RetrievalScope } from './knowledge/retrievalScope.js';
import { transaction } from '../db/transaction.js';
import { ValidationError } from '../types/errors.js';

export type ReadCompleteness = 'full' | 'partial' | 'digest' | 'preview';
export type ReadUnit = 'chars' | 'items';
export type StampSource = 'note' | 'task' | 'content-item' | 'project' | 'output' | 'chat' | 'podcast-transcript'
  | 'podcast-script' | 'podcast-campaign' | 'use-case' | 'build-spec' | 'build-task' | 'diagram';
export type ReadRange = [number, number];

export interface ReadObservation {
  kind: string;
  id: string;
  title: string | null;
  projectId: string | null;
  tool: string;
  completeness: ReadCompleteness;
  unit: ReadUnit;
  ranges: ReadRange[];
  total: number | null;
  version: string | null;
  stampSource: StampSource | null;
  stampKey: string | null;
}

/** Identities some readers take from the open page rather than from their arguments. */
export interface ReadContext {
  noteId?: string | undefined;
  podcastOwner?: string | undefined;
  designOwner?: string | undefined;
  buildSpecId?: string | undefined;
  useCaseId?: string | undefined;
  openCompanyId?: string | undefined;
  openWatchlistId?: string | undefined;
}

export interface ReadRecordEntry {
  kind: string;
  id: string;
  title: string | null;
  projectId: string | null;
  completeness: ReadCompleteness;
  unit: ReadUnit;
  amountRead: number | null;
  total: number | null;
  ranges: ReadRange[];
  version: string | null;
  stampSource: StampSource | null;
  stampKey: string | null;
  stamp: string | null;
  tool: string;
  firstReadAt: string;
  lastReadAt: string;
  lastTurnId: string | null;
}

interface ReadExtent {
  completeness: ReadCompleteness;
  unit: ReadUnit;
  ranges: ReadRange[];
  total: number | null;
  version: string | null;
}

const RANK: Readonly<Record<ReadCompleteness, number>> = { preview: 0, digest: 1, partial: 2, full: 3 };

function unionRanges(ranges: readonly ReadRange[], total: number | null): ReadRange[] {
  const clean = ranges
    .map(([start, end]): ReadRange => [Math.max(0, Math.floor(start)), Math.floor(total === null ? end : Math.min(end, total))])
    .filter(([start, end]) => Number.isFinite(start) && Number.isFinite(end) && end > start)
    .sort((a, b) => a[0] - b[0]);
  const merged: ReadRange[] = [];
  for (const [start, end] of clean) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/** Combined ranges that cover the whole item make the read full. */
function settle(extent: ReadExtent): ReadExtent {
  const ranges = unionRanges(extent.ranges, extent.total);
  const first = ranges[0];
  const covered = extent.total !== null && (extent.total === 0 || ranges.length === 1 && first !== undefined && first[0] === 0 && first[1] >= extent.total);
  return { completeness: covered ? 'full' : extent.completeness, unit: extent.unit, ranges, total: extent.total, version: extent.version };
}

/** A different version (or unit) starts again; within one version ranges combine and completeness never drops. */
function mergeExtent(previous: ReadExtent | undefined, next: ReadExtent): ReadExtent {
  if (!previous || previous.version !== next.version || previous.unit !== next.unit) return settle(next);
  return settle({
    completeness: RANK[previous.completeness] > RANK[next.completeness] ? previous.completeness : next.completeness,
    unit: next.unit,
    ranges: [...previous.ranges, ...next.ranges],
    total: next.total ?? previous.total,
    version: next.version,
  });
}

const amountRead = (ranges: readonly ReadRange[]): number | null =>
  ranges.length === 0 ? null : ranges.reduce((sum, [start, end]) => sum + end - start, 0);

/** This turn's reads, merged per item. */
export class ReadCollector {
  private readonly reads = new Map<string, ReadObservation>();

  add(observation: ReadObservation): void {
    const key = `${observation.kind}:${observation.id}`;
    const previous = this.reads.get(key);
    this.reads.set(key, {
      ...observation,
      title: observation.title ?? previous?.title ?? null,
      projectId: observation.projectId ?? previous?.projectId ?? null,
      ...mergeExtent(previous, observation),
    });
  }

  observations(): ReadObservation[] {
    return [...this.reads.values()];
  }
}

const activeCollector = new AsyncLocalStorage<ReadCollector>();

export function withReadCollector<T>(collector: ReadCollector, run: () => T): T {
  return activeCollector.run(collector, run);
}

export function currentReadCollector(): ReadCollector | undefined {
  return activeCollector.getStore();
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TITLE_CHARS = 300;
const BINDING_VERSION_CHARS = 200;
const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const text = (value: unknown): string | undefined => typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined;
const label = (value: unknown): string | null => {
  if (typeof value === 'string') return value === '' ? null : value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  return null;
};
const versioned = (value: unknown): string | null => {
  const version = label(value);
  return version === null ? null : `v${version}`;
};
const pair = (first: unknown, second: unknown): string => `${label(first) ?? ''}:${label(second) ?? ''}`;
const identity = (value: unknown): string | undefined => {
  const id = typeof value === 'number' && Number.isFinite(value) ? String(value) : text(value);
  return id !== undefined && UUID.test(id) ? id.toLowerCase() : id;
};
/** The key an item is recorded under (`kind:id`), normalised as the record normalises it. */
export const readItemKey = (kind: string, id: unknown): string | undefined => {
  const key = identity(id);
  return key === undefined ? undefined : `${kind}:${key}`;
};
const rows = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.map(record).filter((row): row is Record<string, unknown> => row !== undefined) : [];
const size = (value: unknown): number => typeof value === 'string' || Array.isArray(value) ? value.length : 0;
/** One page of characters or items from offset. */
const span = (offset: unknown, length: number): ReadRange[] => {
  const start = count(offset) ?? 0;
  return length > 0 ? [[start, start + length]] : [];
};
/** A paged reader's total is known once its last page has been read. */
const finalTotal = (offset: unknown, length: number, nextOffset: unknown): number | undefined =>
  nextOffset === null ? (count(offset) ?? 0) + length : undefined;

const STAMP_BY_KIND: Readonly<Record<string, StampSource>> = {
  note: 'note', task: 'task', 'content-item': 'content-item', project: 'project', output: 'output', chat: 'chat',
  'podcast-transcript': 'podcast-transcript', 'podcast-script': 'podcast-script', 'podcast-campaign': 'podcast-campaign',
  'use-case': 'use-case', 'build-spec': 'build-spec', 'build-task': 'build-task', diagram: 'diagram',
  'script-demo': 'note', 'script-directions': 'note', 'script-visuals': 'note', 'freeform-look': 'note', 'note-layout': 'note',
  'work-content': 'note', 'local-file': 'content-item',
};
const TEXT_KEYED: ReadonlySet<StampSource> = new Set<StampSource>(['task', 'project']);
const stampable = (source: StampSource, key: string): boolean => TEXT_KEYED.has(source) || UUID.test(key);

interface Read {
  kind: string;
  id: unknown;
  completeness: ReadCompleteness;
  title?: unknown;
  projectId?: unknown;
  unit?: ReadUnit;
  ranges?: ReadRange[];
  total?: unknown;
  version?: unknown;
  stampKey?: unknown;
}

function read(tool: string, entry: Read): ReadObservation[] {
  const id = identity(entry.id);
  if (id === undefined) return [];
  const source = STAMP_BY_KIND[entry.kind];
  const key = source === undefined ? undefined : identity(entry.stampKey ?? entry.id);
  const stamped = source !== undefined && key !== undefined && stampable(source, key);
  return [{
    kind: entry.kind,
    id,
    title: text(entry.title)?.slice(0, TITLE_CHARS) ?? null,
    projectId: identity(entry.projectId) ?? null,
    tool,
    completeness: entry.completeness,
    unit: entry.unit ?? 'chars',
    ranges: entry.ranges ?? [],
    total: count(entry.total) ?? null,
    version: label(entry.version),
    stampSource: stamped ? source : null,
    stampKey: stamped ? key : null,
  }];
}

const KNOWLEDGE_KINDS: ReadonlyMap<unknown, string> = new Map([
  ['note', 'note'], ['task', 'task'], ['project', 'project'], ['workstream', 'project'], ['output', 'output'], ['diagram', 'diagram'],
  ['content-item', 'content-item'], ['content_item', 'content-item'], ['item', 'content-item'], ['source', 'content-item'], ['node', 'graph-node'],
]);

function knowledgeRead(tool: string, result: Record<string, unknown>, diagramId: unknown): ReadObservation[] {
  const review = record(result['review']);
  const body = review ?? record(result['record']);
  const ref = record(body?.['ref']);
  const kind = tool === 'read_diagram' ? 'diagram' : KNOWLEDGE_KINDS.get(ref?.['kind']);
  const rawId = tool === 'read_diagram' ? diagramId : ref?.['id'];
  const id = typeof rawId === 'string' ? rawId.replace(/^content_item:/, '') : rawId;
  if (body === undefined || kind === undefined) return [];
  // A review is the reader's digest of the original, however much of it was read, so it never counts as a full read.
  if (review !== undefined) return read(tool, { kind, id, title: review['title'], version: review['version'], completeness: 'digest' });
  const coverage = record(result['coverage']);
  const total = count(body['totalChars']) ?? count(coverage?.['totalChars']);
  if (count(coverage?.['returnedChars']) === 0 && (total ?? 0) > 0) return [];
  const start = count(body['startOffset']) ?? 0;
  const end = count(body['endOffset']) ?? start + size(body['content']);
  return read(tool, {
    kind, id, title: body['title'], projectId: body['projectId'],
    version: kind === 'output' ? versioned(record(body['fields'])?.['version']) : body['version'],
    completeness: coverage?.['complete'] === true ? 'full' : 'partial',
    ranges: end > start ? [[start, end]] : [], total,
  });
}

const FULL_DIAGRAM = '"omittedShapes":0,"omittedConnectors":0,"truncatedDetails":false';
const DESIGN_KINDS: Readonly<Record<string, string>> = {
  read_design_workflow: 'design-workflow', read_design_package: 'design-package', read_imagine_harness: 'imagine-harness',
};
const NOTE_PART_KINDS: Readonly<Record<string, string>> = {
  read_script_demo: 'script-demo', read_script_directions: 'script-directions', read_script_storyboard: 'script-storyboard', read_script_visuals: 'script-visuals', read_freeform_look: 'freeform-look',
};

/** Reader results that recorded nothing: failures, missing items, and pages withheld for lack of context. */
function unread(result: Record<string, unknown>): boolean {
  return failedToolResult(result) || result['available'] === false || result['found'] === false
    || result['partial'] === true && (result['code'] !== undefined || Object.keys(result).every((key) => key === 'partial' || key === 'note'));
}

function observe(tool: string, args: Record<string, unknown>, result: Record<string, unknown>, context: ReadContext): ReadObservation[] {
  switch (tool) {
    case 'read_knowledge_record':
      return knowledgeRead(tool, result, undefined);
    case 'read_diagram':
      if ('status' in result || 'review' in result) return knowledgeRead(tool, result, args['diagramId']);
      return rows(result['results']).flatMap((row) => {
        const content = typeof row['content'] === 'string' ? row['content'] : '';
        const whole = content.includes(FULL_DIAGRAM);
        return read(tool, {
          kind: 'diagram', id: row['id'], title: row['title'], version: row['version'], completeness: whole ? 'full' : 'preview',
          ...(whole ? { ranges: span(0, content.length), total: content.length } : {}),
        });
      });
    case 'read_output':
      return read(tool, {
        kind: 'output', id: result['id'], title: result['title'], version: versioned(result['version']), completeness: 'partial',
        ranges: span(result['offset'], size(result['content'])), total: result['totalChars'],
      });
    case 'read_past_chat': {
      const messages = Array.isArray(result['messages']) ? result['messages'] : [];
      const whole = text(args['query']) === undefined && messages.length < PAST_CHAT_READ_DEFAULT_MESSAGES
        && !messages.some((message) => record(message)?.['truncated'] === true);
      return read(tool, {
        kind: 'chat', id: args['sessionId'], title: result['title'], unit: 'items', completeness: whole ? 'full' : 'partial',
        ranges: span(0, messages.length),
      });
    }
    case 'fetch_web_page': {
      const truncated = result['truncated'] === true;
      const length = size(result['content']);
      return read(tool, {
        kind: 'web', id: result['url'] ?? args['url'], title: result['title'], completeness: truncated ? 'preview' : 'full',
        ranges: span(0, length), ...(truncated ? {} : { total: length }),
      });
    }
    case 'list_tasks':
      return rows(result['tasks']).flatMap((row) => read(tool, { kind: 'task', id: row['id'], title: row['title'], completeness: 'preview' }));
    case 'find_files':
      return rows(result['files']).flatMap((row) => read(tool, { kind: 'content-item', id: row['id'], title: row['title'], completeness: 'preview' }));
    case 'get_project_details': {
      const project = record(result['project']);
      return project ? read(tool, { kind: 'project', id: project['id'], title: project['name'], completeness: 'full' }) : [];
    }
    case 'knowledge_list_tasks':
      if (result['status'] !== undefined && result['status'] !== 'ok') return [];
      return rows(result['items']).flatMap((row) => read(tool, {
        kind: 'task', id: row['id'], title: row['title'], projectId: row['projectId'], completeness: 'preview',
      }));
    case 'read_podcast_transcript':
      return read(tool, {
        kind: 'podcast-transcript', id: result['noteId'] ?? context.podcastOwner, title: result['filename'],
        version: label(result['uploadedAt']) ?? pair(result['filename'], result['totalCharacters']), completeness: 'partial',
        ranges: span(result['offset'], size(result['text'])), total: result['totalCharacters'],
      });
    case 'read_podcast_script': {
      const id = result['noteId'] ?? context.podcastOwner;
      if (Array.isArray(result['cards'])) {
        return read(tool, {
          kind: 'podcast-script', id, unit: 'items', version: result['revision'], completeness: 'partial',
          ...(args['cardId'] === undefined ? { ranges: span(args['offset'], result['cards'].length), total: result['totalCards'] } : {}),
        });
      }
      return read(tool, {
        kind: 'podcast-script', id, version: pair(result['revision'], result['noteRevision']), completeness: 'partial',
        ranges: span(result['offset'], size(result['content'])), total: result['totalCharacters'],
      });
    }
    case 'read_podcast_campaign': {
      const campaign = args['kind'] === 'teaser' || args['kind'] === 'campaign' ? args['kind'] : undefined;
      const noteId = identity(campaign === 'teaser' ? context.podcastOwner : text(result['noteId']));
      if (campaign === undefined || noteId === undefined) return [];
      const posts = record(result['plan'])?.['posts'];
      return read(tool, {
        kind: 'podcast-campaign', id: `${campaign}:${noteId}`, stampKey: noteId, unit: 'items', version: result['revision'], completeness: 'partial',
        ranges: span(args['offset'], size(posts)), total: result['totalPosts'],
      });
    }
    case 'read_build_spec':
      return read(tool, {
        kind: 'build-spec', id: result['specId'] ?? context.buildSpecId, title: result['title'], version: result['revision'], completeness: 'partial',
        ranges: span(result['offset'], size(result['markdown'])), total: result['markdownChars'],
      });
    case 'read_build_tasks':
      return read(tool, {
        kind: 'build-task-list', id: result['specId'] ?? context.buildSpecId, unit: 'items', completeness: 'partial',
        ranges: span(result['offset'], size(result['tasks'])), total: result['total'],
      });
    case 'read_build_task':
      return read(tool, {
        kind: 'build-task', id: result['id'], title: result['title'], version: result['updatedAt'], completeness: 'partial',
        ranges: span(result['offset'], size(result['bodyMarkdown'])), total: result['totalChars'],
      });
    case 'read_build_source_package': {
      if ('sourcePackage' in result && result['sourcePackage'] === null) return [];
      const length = size(result['json']);
      return read(tool, {
        kind: 'build-source-package', id: result['specId'] ?? context.buildSpecId, completeness: 'partial',
        ranges: span(args['offset'], length), total: finalTotal(args['offset'], length, result['nextOffset']),
      });
    }
    case 'read_design_workflow':
    case 'read_design_package':
    case 'read_imagine_harness':
      return read(tool, { kind: DESIGN_KINDS[tool] ?? tool, id: context.designOwner, title: result['title'], version: result['revision'], completeness: 'full' });
    case 'read_design_acceptance': {
      const length = size(result['json']);
      return read(tool, {
        kind: 'design-acceptance', id: context.designOwner, version: label(result['sourceCommit']) ?? 'none', completeness: 'partial',
        ranges: span(args['offset'], length), total: finalTotal(args['offset'], length, result['nextOffset']),
      });
    }
    case 'read_design_blueprint':
      return read(tool, {
        kind: 'design-blueprint', id: result['artifactId'], version: result['revision'], completeness: 'partial',
        ranges: span(result['offset'], size(result['content'])), total: result['totalCharacters'],
      });
    case 'read_design_readiness_repair': {
      const proposal = identity(result['proposalId']);
      const change = label(result['changeIndex']);
      const length = size(result['markdown']);
      return proposal === undefined || change === null ? [] : read(tool, {
        kind: 'design-readiness-repair', id: `${proposal}:${change}`, completeness: 'partial',
        ranges: span(args['offset'], length), total: finalTotal(args['offset'], length, result['nextOffset']),
      });
    }
    case 'read_imagine_blueprint_mapping': {
      const binding = result['binding'];
      const length = size(result['content']);
      return read(tool, {
        kind: 'imagine-mapping', id: context.designOwner, completeness: 'partial',
        version: record(binding) ? JSON.stringify(binding).slice(0, BINDING_VERSION_CHARS) : binding,
        ranges: span(args['offset'], length), total: finalTotal(args['offset'], length, result['nextOffset']),
      });
    }
    case 'read_work_content':
      return read(tool, {
        kind: 'work-content', id: args['noteId'] ?? context.noteId, title: result['title'],
        version: pair(result['revision'], result['noteRevision']), completeness: 'partial',
        ranges: span(result['offset'], size(result['body'])), total: result['totalChars'],
      });
    case 'read_use_case':
      return read(tool, {
        kind: 'use-case', id: result['id'] ?? context.useCaseId, title: result['title'], projectId: result['projectId'],
        version: result['updatedAt'], completeness: 'full',
      });
    case 'read_open_watchlist_draft':
      return read(tool, {
        kind: 'watchlist-draft', id: context.openWatchlistId ?? 'new',
        version: `b${label(result['baseRevision']) ?? ''}:s${label(result['savedRevision']) ?? ''}`, completeness: 'partial',
        ranges: span(result['offset'], size(result['content'])), total: result['totalChars'],
      });
    case 'read_shared_watchlist_draft':
      return read(tool, {
        kind: 'watchlist-draft', id: args['watchlistId'] ?? 'new', version: result['version'], completeness: 'partial',
        ranges: span(result['offset'], size(result['content'])), total: result['totalChars'],
      });
    case 'get_discover_watchlist_records': {
      if (args['watchlistId'] === undefined) return [];
      const watchlist = record(result['watchlist']);
      return read(tool, { kind: 'watchlist', id: args['watchlistId'], title: watchlist?.['name'] ?? watchlist?.['title'], completeness: 'preview' });
    }
    case 'read_project_progress_reviews':
      if (args['reviewId'] === undefined) return [];
      return read(tool, { kind: 'progress-review', id: result['id'] ?? args['reviewId'], projectId: result['projectId'], completeness: 'full' });
    case 'read_diagram_versions':
      if (args['versionId'] === undefined) return [];
      return read(tool, {
        kind: 'diagram-version', id: result['versionId'] ?? args['versionId'], title: result['name'], version: result['revision'], completeness: 'partial',
        ranges: span(result['offset'], size(result['content'])), total: result['totalChars'],
      });
    case 'read_image':
      if ('status' in result) return [];
      return read(tool, { kind: 'image', id: result['imageId'] ?? args['imageId'], title: result['title'], completeness: 'full' });
    case 'read_script_demo':
    case 'read_script_directions':
    case 'read_script_storyboard':
    case 'read_script_visuals':
    case 'read_freeform_look':
      return read(tool, { kind: NOTE_PART_KINDS[tool] ?? tool, id: context.noteId, completeness: 'full' });
    case 'read_note_layout':
      return read(tool, { kind: 'note-layout', id: context.noteId, completeness: 'preview' });
    case 'read_sparks':
      return rows(result['sparks']).flatMap((spark) => read(tool, {
        kind: 'spark', id: spark['id'], title: spark['title'], version: spark['version'], completeness: 'partial',
        ranges: span(args['offset'], size(spark['body'])), total: spark['totalChars'],
      }));
    case 'read_people': {
      const person = record(result['person']);
      if (args['personId'] === undefined || person === undefined) return [];
      return read(tool, { kind: 'person', id: person['id'], title: person['name'], completeness: 'full' });
    }
    case 'read_open_company': {
      const people = size(result['people']);
      return read(tool, {
        kind: 'company', id: context.openCompanyId, title: record(result['company'])?.['name'], unit: 'items', completeness: 'partial',
        ranges: span(args['offset'], people), total: finalTotal(args['offset'], people, result['nextOffset']),
      });
    }
    case 'read_local_file': {
      const truncated = result['truncated'] === true;
      const length = size(result['text']);
      return read(tool, {
        kind: 'local-file', id: result['contentItemId'] ?? result['path'], stampKey: result['contentItemId'],
        title: result['title'] ?? result['path'], completeness: truncated ? 'partial' : 'full',
        ranges: span(0, length), ...(truncated ? {} : { total: length }),
      });
    }
    case 'read_ai_ledger_record': {
      const type = label(result['type']);
      const id = identity(result['id']);
      return type === null || id === undefined ? [] : read(tool, {
        kind: 'ledger-record', id: `${type}:${id}`, completeness: 'partial',
        ranges: span(result['offset'], size(result['content'])), total: result['totalChars'],
      });
    }
    default:
      return [];
  }
}

/** Notes what a reader's result showed, when a turn is collecting reads. Never throws. */
export function recordRead(tool: string, args: Record<string, unknown>, result: unknown, context: ReadContext): void {
  const collector = activeCollector.getStore();
  const body = record(result);
  if (collector === undefined || body === undefined || unread(body)) return;
  try {
    for (const observation of observe(tool, args, body, context)) collector.add(observation);
  } catch (error) {
    console.warn(`[read-record] Could not note the ${tool} read:`, error);
  }
}

const epoch = (column: string): string => `(extract(epoch FROM ${column}) * 1000000)::bigint::text`;
const STAMP_QUERIES: Readonly<Record<StampSource, string>> = {
  note: `SELECT id::text AS key, ${epoch('updated_at')} AS stamp FROM notes WHERE id = ANY($1::uuid[])`,
  task: `SELECT id::text AS key, ${epoch('updated_at')} AS stamp FROM tasks WHERE id = ANY($1::text[])`,
  'content-item': `SELECT id::text AS key, ${epoch('updated_at')} AS stamp FROM content_items WHERE id = ANY($1::uuid[])`,
  project: `SELECT id::text AS key, ${epoch('updated_at')} AS stamp FROM projects WHERE id = ANY($1::text[])`,
  output: `SELECT output_id::text AS key, 'v' || max(version) AS stamp FROM chat_output_versions WHERE output_id = ANY($1::uuid[]) GROUP BY output_id`,
  chat: `SELECT session_id::text AS key, max(id)::text AS stamp FROM ai_chat_messages WHERE session_id = ANY($1::uuid[]) GROUP BY session_id`,
  'podcast-transcript': `SELECT note_id::text AS key, COALESCE(${epoch('transcript_uploaded_at')}, 'none') AS stamp FROM podcast_episodes WHERE note_id = ANY($1::uuid[])`,
  'podcast-script': `SELECT e.note_id::text AS key, COALESCE(${epoch('n.updated_at')}, 'r' || e.revision) AS stamp
    FROM podcast_episodes e LEFT JOIN notes n ON n.id = e.script_note_id WHERE e.note_id = ANY($1::uuid[])`,
  'podcast-campaign': `SELECT note_id::text AS key, revision::text AS stamp FROM podcast_campaigns WHERE note_id = ANY($1::uuid[])`,
  'use-case': `SELECT id::text AS key, ${epoch('updated_at')} AS stamp FROM use_cases WHERE id = ANY($1::uuid[])`,
  'build-spec': `SELECT id::text AS key, ${epoch('updated_at')} AS stamp FROM build_specs WHERE id = ANY($1::uuid[])`,
  'build-task': `SELECT id::text AS key, ${epoch('updated_at')} AS stamp FROM build_tasks WHERE id = ANY($1::uuid[])`,
  diagram: `SELECT canvas_id::text AS key, revision::text AS stamp FROM canvas_diagrams WHERE canvas_id = ANY($1::uuid[])`,
};

interface StampRef { stampSource: StampSource | null; stampKey: string | null }

/** Current stamps, one query per source; an item that no longer exists has no entry. */
async function currentStamps(db: Pool, refs: readonly StampRef[]): Promise<Map<string, string>> {
  const keys = new Map<StampSource, Set<string>>();
  for (const { stampSource, stampKey } of refs) {
    if (stampSource === null || stampKey === null || !stampable(stampSource, stampKey)) continue;
    const set = keys.get(stampSource) ?? new Set<string>();
    set.add(stampKey);
    keys.set(stampSource, set);
  }
  const stamps = new Map<string, string>();
  for (const [source, ids] of keys) {
    const { rows: found } = await db.query<{ key: string; stamp: string | null }>(STAMP_QUERIES[source], [[...ids]]);
    for (const row of found) if (row.stamp !== null) stamps.set(`${source}:${row.key}`, row.stamp);
  }
  return stamps;
}

const stampOf = (stamps: ReadonlyMap<string, string>, ref: StampRef): string | null =>
  ref.stampSource === null || ref.stampKey === null ? null : stamps.get(`${ref.stampSource}:${ref.stampKey}`) ?? null;

interface StoredRead {
  item_kind: string;
  item_id: string;
  completeness: ReadCompleteness;
  unit: ReadUnit;
  ranges: ReadRange[] | null;
  total: string | null;
  version: string | null;
  stamp_source: string | null;
  stamp: string | null;
}

/**
 * Saves this turn's reads. A stored read of an item that has changed since (its stamp differs) is replaced
 * rather than combined, so a full read always describes the item's current state.
 */
export async function upsertReadRecord(db: Pool, sessionId: string, turnId: string, observations: readonly ReadObservation[]): Promise<void> {
  if (observations.length === 0) return;
  const stamps = await currentStamps(db, observations);
  await transaction(db, async (client) => {
    const { rows: stored } = await client.query<StoredRead>(
      `SELECT item_kind, item_id, completeness, unit, ranges, total, version, stamp_source, stamp
         FROM ai_chat_read_record
        WHERE session_id = $1 AND (item_kind, item_id) IN (SELECT * FROM unnest($2::text[], $3::text[]))
        FOR UPDATE`,
      [sessionId, observations.map((o) => o.kind), observations.map((o) => o.id)],
    );
    const previous = new Map(stored.map((row) => [`${row.item_kind}:${row.item_id}`, row]));
    const merged = observations.map((observation) => {
      const stamp = stampOf(stamps, observation);
      const row = previous.get(`${observation.kind}:${observation.id}`);
      const current = row !== undefined && (row.stamp_source === null || row.stamp === stamp)
        ? { completeness: row.completeness, unit: row.unit, ranges: row.ranges ?? [], total: row.total === null ? null : Number(row.total), version: row.version }
        : undefined;
      return { observation, stamp, extent: mergeExtent(current, observation) };
    });
    await client.query(
      `INSERT INTO ai_chat_read_record (session_id, item_kind, item_id, title, project_id, completeness, unit, amount_read, total, ranges,
         version, stamp_source, stamp_key, stamp, tool, last_turn_id)
       SELECT $1::uuid, x.kind, x.id, x.title, x.project_id, x.completeness, x.unit, x.amount_read, x.total, x.ranges::jsonb,
              x.version, x.stamp_source, x.stamp_key, x.stamp, x.tool, $2::text
         FROM unnest($3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::bigint[], $10::bigint[], $11::text[],
                     $12::text[], $13::text[], $14::text[], $15::text[], $16::text[])
           AS x(kind, id, title, project_id, completeness, unit, amount_read, total, ranges, version, stamp_source, stamp_key, stamp, tool)
       ON CONFLICT (session_id, item_kind, item_id) DO UPDATE SET
         title = COALESCE(EXCLUDED.title, ai_chat_read_record.title),
         project_id = COALESCE(EXCLUDED.project_id, ai_chat_read_record.project_id),
         completeness = EXCLUDED.completeness, unit = EXCLUDED.unit, amount_read = EXCLUDED.amount_read, total = EXCLUDED.total,
         ranges = EXCLUDED.ranges, version = EXCLUDED.version, stamp_source = EXCLUDED.stamp_source, stamp_key = EXCLUDED.stamp_key,
         stamp = EXCLUDED.stamp, tool = EXCLUDED.tool, last_read_at = now(), last_turn_id = EXCLUDED.last_turn_id`,
      [
        sessionId, turnId,
        merged.map(({ observation }) => observation.kind),
        merged.map(({ observation }) => observation.id),
        merged.map(({ observation }) => observation.title),
        merged.map(({ observation }) => observation.projectId),
        merged.map(({ extent }) => extent.completeness),
        merged.map(({ extent }) => extent.unit),
        merged.map(({ extent }) => amountRead(extent.ranges)),
        merged.map(({ extent }) => extent.total),
        merged.map(({ extent }) => JSON.stringify(extent.ranges)),
        merged.map(({ extent }) => extent.version),
        merged.map(({ observation }) => observation.stampSource),
        merged.map(({ observation }) => observation.stampKey),
        merged.map(({ stamp }) => stamp),
        merged.map(({ observation }) => observation.tool),
      ],
    );
  });
}

interface RecordRow extends StoredRead {
  title: string | null;
  project_id: string | null;
  amount_read: string | null;
  stamp_key: string | null;
  tool: string;
  first_read_at: Date;
  last_read_at: Date;
  last_turn_id: string | null;
}

const STAMP_SOURCES = new Set<string>(Object.keys(STAMP_QUERIES));
const toEntry = (row: RecordRow): ReadRecordEntry => ({
  kind: row.item_kind,
  id: row.item_id,
  title: row.title,
  projectId: row.project_id,
  completeness: row.completeness,
  unit: row.unit,
  amountRead: row.amount_read === null ? null : Number(row.amount_read),
  total: row.total === null ? null : Number(row.total),
  ranges: row.ranges ?? [],
  version: row.version,
  stampSource: row.stamp_source !== null && STAMP_SOURCES.has(row.stamp_source) ? row.stamp_source as StampSource : null,
  stampKey: row.stamp_key,
  stamp: row.stamp,
  tool: row.tool,
  firstReadAt: new Date(row.first_read_at).toISOString(),
  lastReadAt: new Date(row.last_read_at).toISOString(),
  lastTurnId: row.last_turn_id,
});

/** Excluded-source ids, bare and prefixed, compared case-insensitively. */
const withheldIds = (sources: ReadonlyArray<{ id: string }>): string[] => [...new Set(sources.flatMap(({ id }) => {
  const full = String(id).trim().toLowerCase();
  const bare = full.replace(/^[a-z_-]+:/, '');
  return bare === full ? [full] : [full, bare];
}))];

export const READ_RECORD_PAGE = 50;
const READ_RECORD_MAX_PAGE = 500;

/**
 * The chat's read record, most recent first. Items the user has excluded from the chat are withheld; if the
 * exclusions cannot be loaded this throws rather than risk showing them.
 */
export async function loadReadRecord(db: Pool, sessionId: string, page: { limit?: number; offset?: number } = {}): Promise<{ rows: ReadRecordEntry[]; total: number }> {
  const withheld = withheldIds(await getExcludedSources(db, sessionId));
  const limit = Math.min(Math.max(Math.floor(page.limit ?? READ_RECORD_PAGE), 1), READ_RECORD_MAX_PAGE);
  const offset = Math.max(Math.floor(page.offset ?? 0), 0);
  const visible = `session_id = $1 AND NOT (lower(item_id) = ANY($2::text[]) OR lower(COALESCE(stamp_key, '')) = ANY($2::text[]))`;
  const { rows: found } = await db.query<RecordRow>(
    `SELECT item_kind, item_id, title, project_id, completeness, unit, amount_read, total, ranges, version, stamp_source, stamp_key, stamp,
            tool, first_read_at, last_read_at, last_turn_id
       FROM ai_chat_read_record WHERE ${visible}
      ORDER BY last_read_at DESC, item_kind, item_id LIMIT $3 OFFSET $4`,
    [sessionId, withheld, limit, offset],
  );
  const { rows: counted } = await db.query<{ total: string }>(
    `SELECT count(*)::text AS total FROM ai_chat_read_record WHERE ${visible}`, [sessionId, withheld]);
  return { rows: found.map(toEntry), total: Number(counted[0]?.total ?? 0) };
}

const FOUND_ENTRY_LIMIT = 200;

/**
 * The chat's read-record entries for particular items, matched by "kind:id" key or by title (ignoring case and runs
 * of whitespace), for checking a summary's read claims. Excluded items are withheld as in loadReadRecord, and this
 * throws when the exclusions cannot be loaded.
 */
export async function findReadRecordEntries(db: Pool, sessionId: string, items: { keys: readonly string[]; titles: readonly string[] }): Promise<ReadRecordEntry[]> {
  const keys = [...new Set(items.keys.filter((key) => key.includes(':')))];
  const titles = [...new Set(items.titles.map((title) => title.trim().replace(/\s+/g, ' ').toLowerCase()).filter((title) => title !== ''))];
  if (keys.length === 0 && titles.length === 0) return [];
  const withheld = withheldIds(await getExcludedSources(db, sessionId));
  const { rows } = await db.query<RecordRow>(
    `SELECT item_kind, item_id, title, project_id, completeness, unit, amount_read, total, ranges, version, stamp_source, stamp_key, stamp,
            tool, first_read_at, last_read_at, last_turn_id
       FROM ai_chat_read_record
      WHERE session_id = $1 AND NOT (lower(item_id) = ANY($2::text[]) OR lower(COALESCE(stamp_key, '')) = ANY($2::text[]))
        AND (item_kind || ':' || item_id = ANY($3::text[])
             OR lower(btrim(regexp_replace(COALESCE(title, ''), '[[:space:]]+', ' ', 'g'))) = ANY($4::text[]))
      ORDER BY last_read_at DESC, item_kind, item_id LIMIT $5`,
    [sessionId, withheld, keys, titles, FOUND_ENTRY_LIMIT],
  );
  return rows.map(toEntry);
}

/** Stored reads whose item has changed (or gone) since it was read. Items without a stamp source are never reported. */
export async function changedReadItems<T extends Pick<ReadRecordEntry, 'stampSource' | 'stampKey' | 'stamp'>>(db: Pool, entries: readonly T[]): Promise<T[]> {
  const stamped = entries.filter((entry) => entry.stampSource !== null && entry.stampKey !== null);
  if (stamped.length === 0) return [];
  const stamps = await currentStamps(db, stamped);
  return stamped.filter((entry) => stampOf(stamps, entry) !== entry.stamp);
}

export const READ_RECORD_TOOL_NAME = 'read_chat_read_record';
export const READ_RECORD_TOOL: LlmToolDefinition = {
  type: 'function',
  function: {
    name: READ_RECORD_TOOL_NAME,
    description: `List what has actually been read in this chat, from server records of reader results: each item, how much was read (full, partial, digest or preview), its version and whether it has changed since. Most recent first, ${READ_RECORD_PAGE} per page.`,
    parameters: {
      type: 'object', additionalProperties: false, required: [],
      properties: { offset: { type: 'integer', minimum: 0, description: 'Row offset; use nextOffset from the previous page.' } },
    },
  },
};

export async function executeReadRecordTool(db: Pool, args: Record<string, unknown>, access: {
  sessionId?: string | undefined; exclusionsFailed?: boolean | undefined;
  strictProjectId?: string | null | undefined; retrievalScope?: RetrievalScope | undefined;
}): Promise<unknown> {
  if (access.retrievalScope && Object.keys(access.retrievalScope.filter).length > 0) {
    throw new ValidationError('The read record cannot be listed under an enforced collection filter. Nothing was retrieved.');
  }
  if (access.exclusionsFailed || access.strictProjectId) {
    throw new ValidationError('The read record cannot be listed while source exclusions are unavailable or a workstream restriction applies. Nothing was retrieved.');
  }
  if (!access.sessionId) throw new ValidationError('The read record is only kept for a saved chat.');
  const offset = count(args['offset']) ?? 0;
  const { rows: entries, total } = await loadReadRecord(db, access.sessionId, { limit: READ_RECORD_PAGE, offset });
  const changed = new Set((await changedReadItems(db, entries)).map((entry) => `${entry.kind}:${entry.id}`));
  return {
    total,
    offset,
    nextOffset: offset + entries.length < total ? offset + entries.length : null,
    items: entries.map((entry) => ({
      kind: entry.kind,
      id: entry.id,
      ...(entry.title ? { title: entry.title } : {}),
      ...(entry.projectId ? { projectId: entry.projectId } : {}),
      completeness: entry.completeness,
      unit: entry.unit,
      amountRead: entry.amountRead,
      total: entry.total,
      ranges: entry.ranges,
      ...(entry.version ? { version: entry.version } : {}),
      tool: entry.tool,
      lastReadAt: entry.lastReadAt,
      ...(changed.has(`${entry.kind}:${entry.id}`) ? { changedSinceRead: true } : {}),
    })),
  };
}
