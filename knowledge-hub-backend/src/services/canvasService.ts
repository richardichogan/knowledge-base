/**
 * services/canvasService.ts
 * Canvases (Think → Canvas): a network of cards joined by typed connections.
 *
 * Cards are either content (a Think note, Library document, meeting, post,
 * Discover article or Athena chat — ref_type/ref_id) or your own ideas (text).
 * Each card has an optional annotation (body). Positions (x, y) are saved once
 * a card is placed; unplaced cards are auto-arranged in the app. Connections
 * (canvas_edges) have a type (edge_type: related, supports, contradicts …, or
 * your own) and an optional label. canvas_notes pins a canvas to Think notes.
 *
 * A canvas is either a 'brainstorm' (everything above) or a 'diagram'
 * (canvases.canvas_type); diagram documents live in diagramService.ts.
 *
 * Tables: canvases, canvas_nodes, canvas_edges, canvas_notes
 */
import type { Pool, PoolClient } from 'pg';
import { getDb } from '../db/db.js';
import { upsertNode } from './nodeService.js';
import { canvasTypeMismatch, initDiagram } from './diagramService.js';
import type { CanvasType, DiagramDocument } from '../types/diagram.js';
import { ConflictError, NotFoundError, ValidationError } from '../types/errors.js';
import { queueAutoTag } from './autoTagging.js';

// ─── Types ────────────────────────────────────────────────────────────────────

export type NodeType = 'hub_ref' | 'text' | 'ai_output';
export type RefType  = 'discover_item' | 'spark' | 'note' | 'content_item' | 'ai_session';

export interface LinkedNote { id: string; title: string }

/** A Think note linked to one shape, connector or footnote of a diagram. */
export interface ElementNote { elementId: string; noteId: string; title: string }

/** The diagram element a note is linked to, for that note's Connections tab. */
export interface LinkedElement { elementId: string; label: string; footnote: number | null }

export interface CanvasSummary {
  id: string;
  title: string;
  description: string | null;
  project: string | null;
  /** Other projects or opportunities a diagram is also used in. */
  usedInProjectIds: string[];
  tagIds: string[];
  createdAt: string;
  updatedAt: string;
  linkedNotes: LinkedNote[];
  /** Brainstorm cards, or diagram nodes for a diagram canvas. */
  nodeCount: number;
  canvasType: CanvasType;
  parentCanvasId?: string | null;
  parentShapeLabel?: string | null;
  deletedAt?: string | null;
  /** Only when listing canvases for a note: diagram elements that note is linked to. */
  linkedElements?: LinkedElement[];
}

export interface CanvasCardStyle {
  fill?: string;
  stroke?: string;
  strokeStyle?: 'solid' | 'dashed' | 'dotted';
  strokeWidth?: number;
  textColor?: string;
  fontSize?: number;
}

export const BRANCH_PRIORITIES = [1, 2, 3] as const; // eslint-disable-line @typescript-eslint/no-magic-numbers
export const BRANCH_SUMMARY_LIMIT = 120;

export interface BranchDetails {
  boundary?: boolean;
  summary?: string;
  colour?: string;
  marker?: 'flag' | 'question' | 'done';
  priority?: typeof BRANCH_PRIORITIES[number];
}

export interface CanvasNode {
  topicOrder?: number;
  branch?: BranchDetails | null;
  id: string;
  canvasId: string;
  nodeType: NodeType;
  refType: RefType | null;
  refId: string | null;
  label: string | null;
  /** Your annotation on the card. */
  body: string | null;
  /** Brainstorm card type for idea cards (topic, idea, question …); null means the default. */
  cardType: CardType | null;
  /** Footnote text, numbered on the card. */
  footnote: string | null;
  /** True when the card's children are hidden. */
  collapsed: boolean;
  style?: CanvasCardStyle | null;
  url: string | null;
  tags: string[] | null;
  x: number;
  y: number;
  /** True once the card has a saved position. */
  placed: boolean;
  createdAt: string;
}

export interface CanvasEdge {
  id: string;
  canvasId: string;
  branchChildId: string | null;
  sourceId: string;
  targetId: string;
  /** Connection type, e.g. "supports". */
  type: string;
  label: string | null;
  createdAt: string;
}

export interface CanvasFull extends CanvasSummary {
  viewport: { x: number; y: number; zoom: number };
  brainstormSettings: BrainstormSettings;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  /** Diagram canvases: notes linked to individual shapes, connectors and footnotes. */
  elementNotes: ElementNote[];
}

const BRAINSTORM_GRID_SIZES = [5, 10, 20, 40] as const; // eslint-disable-line @typescript-eslint/no-magic-numbers

export interface BrainstormSettings {
  grid: boolean;
  snapToGrid: boolean;
  snapToShapes: boolean;
  gridSize: typeof BRAINSTORM_GRID_SIZES[number];
}

export function parseBrainstormSettings(value: unknown): BrainstormSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('Invalid brainstorm settings');
  const settings = value as Record<string, unknown>;
  const gridSize = BRAINSTORM_GRID_SIZES.find(size => size === settings['gridSize']);
  if (Object.keys(settings).some(key => !['grid', 'snapToGrid', 'snapToShapes', 'gridSize'].includes(key))
    || typeof settings['grid'] !== 'boolean' || typeof settings['snapToGrid'] !== 'boolean'
    || typeof settings['snapToShapes'] !== 'boolean'
    || gridSize === undefined) {
    throw new ValidationError('Invalid brainstorm settings');
  }
  return { grid: settings['grid'], snapToGrid: settings['snapToGrid'], snapToShapes: settings['snapToShapes'], gridSize };
}

export const CARD_TYPES = ['topic', 'subject', 'idea', 'question', 'option', 'pro', 'con', 'risk', 'action', 'decision'] as const;
export type CardType = typeof CARD_TYPES[number];
const CARD_TYPE_LABEL: Record<CardType, string> = {
  topic: 'topic', subject: 'subject', idea: 'idea', question: 'question', option: 'option', pro: 'pro', con: 'con', risk: 'risk', action: 'action', decision: 'decision',
};

/** One change to a canvas. Ids are client-generated UUIDs, so changes apply optimistically. */
export type MapOp =
  | { op: 'add'; id: string; label?: string; body?: string; nodeType?: NodeType; refType?: RefType; refId?: string; url?: string;
      /** e.g. ['Meeting'] — the card's kind, shown on the card. */
      tags?: string[]; cardType?: string; footnote?: string; collapsed?: boolean; style?: CanvasCardStyle | null; branch?: BranchDetails | null; topicOrder?: number;
      x?: number; y?: number; connectTo?: { nodeId: string; edgeId: string; type?: string } }
  /** An empty cardType or footnote clears it. */
  | { op: 'update'; id: string; label?: string; body?: string; cardType?: string; footnote?: string; collapsed?: boolean; style?: CanvasCardStyle | null; branch?: BranchDetails | null }
  | { op: 'order'; ids: string[] }
  | { op: 'position'; id: string; x: number; y: number }
  | { op: 'delete'; id: string }
  | { op: 'link'; id: string; sourceId: string; targetId: string; type?: string; label?: string; branchChildId?: string }
  | { op: 'reparent'; id: string; edgeId: string; previousParentId: string | null; parentId: string }
  | { op: 'update_link'; id: string; type?: string; label?: string }
  | { op: 'unlink'; id: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LABEL_MAX_CHARS = 500;
const TYPE_MAX_CHARS = 40;
const BODY_PREVIEW_CHARS = 200;
const GRAPH_TAG_LABELS = 10;
const MAX_CARD_TAGS = 5;
export const DEFAULT_LINK_TYPE = 'related';
// Heading levels for the summary note: title, then one heading per connection type.
const H1 = 1;
const H2 = 2;
const H3 = 3;

export class MapOpError extends Error {}

// ─── Row mappers ──────────────────────────────────────────────────────────────

// Note titles live inside the notes.content JSON wrapper; pulled out with a
// regex so a malformed row can't break the query.
const NOTE_TITLE_SQL = `COALESCE(NULLIF(substring(n.content from '"title"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"'), ''), 'Untitled')`;

function rowToSummary(r: Record<string, unknown>): CanvasSummary {
  return {
    id:          r['id'] as string,
    title:       r['title'] as string,
    description: (r['description'] as string | null) ?? null,
    project:     (r['project'] as string | null) ?? null,
    usedInProjectIds: Array.isArray(r['used_in_project_ids']) ? r['used_in_project_ids'] as string[] : [],
    tagIds: Array.isArray(r['tag_ids']) ? r['tag_ids'] as string[] : [],
    createdAt:   r['created_at'] as string,
    updatedAt:   r['updated_at'] as string,
    linkedNotes: (r['linked_notes'] as LinkedNote[] | null) ?? [],
    nodeCount:   Number(r['node_count'] ?? 0),
    canvasType:  r['canvas_type'] === 'diagram' ? 'diagram' : 'brainstorm',
    parentCanvasId: (r['parent_canvas_id'] as string | null) ?? null,
    parentShapeLabel: (r['parent_shape_label'] as string | null) ?? null,
    deletedAt: (r['deleted_at'] as string | null) ?? null,
  };
}

function rowToNode(r: Record<string, unknown>): CanvasNode {
  let tags: string[] | null = null;
  const rawTags = r['meta_tags'];
  if (typeof rawTags === 'string') {
    try { tags = JSON.parse(rawTags) as string[]; } catch { /* ignore */ }
  }
  return {
    id:        r['id'] as string,
    canvasId:  r['canvas_id'] as string,
    nodeType:  r['node_type'] as NodeType,
    refType:   (r['ref_type'] as RefType | null) ?? null,
    refId:     (r['ref_id'] as string | null) ?? null,
    label:     (r['label'] as string | null) ?? null,
    body:      (r['body'] as string | null) ?? null,
    cardType:  CARD_TYPES.includes(r['card_type'] as CardType) ? r['card_type'] as CardType : null,
    footnote:  (r['footnote'] as string | null) ?? null,
    collapsed: r['collapsed'] === true,
    ...(typeof r['topic_order'] === 'number' && { topicOrder: r['topic_order'] }),
    branch: cleanBranch(r['branch']),
    style: cleanCardStyle(r['style']),
    url:       (r['url'] as string | null) ?? null,
    tags,
    x:         Number(r['x'] ?? 0),
    y:         Number(r['y'] ?? 0),
    placed:    r['placed'] === true,
    createdAt: r['created_at'] as string,
  };
}

function rowToEdge(r: Record<string, unknown>): CanvasEdge {
  return {
    id:        r['id'] as string,
    canvasId:  r['canvas_id'] as string,
    sourceId:  r['source_id'] as string,
    targetId:  r['target_id'] as string,
    branchChildId: (r['branch_child_id'] as string | null) ?? null,
    type:      (r['edge_type'] as string | null) ?? DEFAULT_LINK_TYPE,
    label:     (r['label'] as string | null) ?? null,
    createdAt: r['created_at'] as string,
  };
}

const SUMMARY_SQL = `
  SELECT c.id, c.title, c.description, c.project, c.created_at, c.updated_at, c.canvas_type, c.deleted_at,
         COALESCE((SELECT json_agg(u.project_id ORDER BY u.project_id) FROM canvas_project_uses u WHERE u.canvas_id = c.id), '[]'::json) AS used_in_project_ids,
         COALESCE((SELECT json_agg(ct.tag_id::text ORDER BY ct.created_at) FROM canvas_tags ct WHERE ct.canvas_id = c.id), '[]'::json) AS tag_ids,
         (SELECT dd.canvas_id FROM diagram_drilldowns dd WHERE dd.child_canvas_id = c.id) AS parent_canvas_id,
         (SELECT element->>'label'
            FROM diagram_drilldowns dd JOIN canvas_diagrams d ON d.canvas_id = dd.canvas_id
            CROSS JOIN LATERAL jsonb_array_elements(d.document->'nodes') element
           WHERE dd.child_canvas_id = c.id AND element->>'id' = dd.node_id::text
           LIMIT 1) AS parent_shape_label,
         CASE WHEN c.canvas_type = 'diagram'
              THEN COALESCE((SELECT jsonb_array_length(d.document->'nodes') FROM canvas_diagrams d WHERE d.canvas_id = c.id), 0)
              ELSE (SELECT COUNT(*) FROM canvas_nodes x WHERE x.canvas_id = c.id)
         END AS node_count,
         COALESCE((
           SELECT json_agg(json_build_object('id', cn.note_id, 'title', ${NOTE_TITLE_SQL}) ORDER BY cn.created_at)
             FROM canvas_notes cn JOIN notes n ON n.id::text = cn.note_id AND n.status = 'active'
            WHERE cn.canvas_id = c.id
         ), '[]'::json) AS linked_notes
    FROM canvases c`;

async function noteTitle(db: Pool | PoolClient, noteId: string): Promise<{ title: string; projectId: string | null } | null> {
  const r = await db.query<{ content: string; project_id: string | null }>(
    `SELECT content, project_id FROM notes WHERE id::text = $1 AND status = 'active'`, [noteId]);
  const row = r.rows[0];
  if (row === undefined) return null;
  try {
    const wrapper = JSON.parse(row.content) as { title?: string };
    return { title: wrapper.title ?? 'Untitled', projectId: row.project_id };
  } catch {
    return { title: 'Untitled', projectId: row.project_id };
  }
}

// ─── Canvases ─────────────────────────────────────────────────────────────────

/**
 * Brainstorm-only operations (ops, outline / Athena context, card content,
 * suggestions, to-note, markdown) call this so a diagram canvas — whose
 * canvas_nodes are always empty — is refused with 409 CANVAS_TYPE_MISMATCH
 * rather than treated as an empty brainstorm.
 */
export function assertBrainstorm(map: Pick<CanvasSummary, 'canvasType'>): void {
  if (map.canvasType !== 'brainstorm') throw canvasTypeMismatch(map.canvasType);
}

export async function listCanvases(noteId?: string): Promise<CanvasSummary[]> {
  const db = getDb();
  if (noteId === undefined) {
    const res = await db.query<Record<string, unknown>>(`${SUMMARY_SQL} WHERE c.deleted_at IS NULL ORDER BY c.updated_at DESC`);
    return res.rows.map(rowToSummary);
  }
  const [res, elements] = await Promise.all([
    db.query<Record<string, unknown>>(
      `${SUMMARY_SQL} WHERE c.deleted_at IS NULL AND (
          EXISTS (SELECT 1 FROM canvas_notes l WHERE l.canvas_id = c.id AND l.note_id = $1)
          OR EXISTS (SELECT 1 FROM diagram_element_notes e WHERE e.canvas_id = c.id AND e.note_id = $1))
        ORDER BY c.updated_at DESC`,
      [noteId]),
    db.query<{ canvas_id: string; element_id: string; document: DiagramDocument | null }>(
      `SELECT e.canvas_id::text, e.element_id::text, d.document
         FROM diagram_element_notes e LEFT JOIN canvas_diagrams d ON d.canvas_id = e.canvas_id
        WHERE e.note_id = $1 ORDER BY e.created_at`,
      [noteId]),
  ]);
  const byCanvas = new Map<string, LinkedElement[]>();
  for (const row of elements.rows) {
    const element = describeElement(row.document, row.element_id);
    if (element === null) continue;
    byCanvas.set(row.canvas_id, [...(byCanvas.get(row.canvas_id) ?? []), element]);
  }
  return res.rows.map(rowToSummary).map((c) => {
    const linkedElements = byCanvas.get(c.id);
    return linkedElements === undefined ? c : { ...c, linkedElements };
  });
}

export async function listDeletedCanvases(): Promise<CanvasSummary[]> {
  const res = await getDb().query<Record<string, unknown>>(
    `${SUMMARY_SQL} WHERE c.deleted_at IS NOT NULL ORDER BY c.deleted_at DESC, c.id`);
  return res.rows.map(rowToSummary);
}

/** Label and footnote number for a node, edge or footnote id in a diagram document. */
export function describeElement(document: DiagramDocument | null, elementId: string): LinkedElement | null {
  if (document === null) return null;
  const footnotes = document.footnotes ?? [];
  const footnoteIndex = footnotes.findIndex((f) => f.id === elementId);
  const targetId = footnoteIndex >= 0 ? footnotes[footnoteIndex]!.targetId : elementId;
  const node = document.nodes.find((n) => n.id === targetId);
  const edge = node === undefined ? document.edges.find((e) => e.id === targetId) : undefined;
  if (node === undefined && edge === undefined) return null;
  const marker = footnoteIndex >= 0 ? footnoteIndex : footnotes.findIndex((f) => f.targetId === targetId);
  const raw = (node?.label ?? edge?.label ?? '').trim().replace(/\s+/g, ' ');
  const label = raw !== '' ? raw : node !== undefined ? `Untitled ${node.kind}` : 'Connector';
  return { elementId, label, footnote: marker >= 0 ? marker + 1 : null };
}

export interface CreateMapInput {
  title?: string;
  /** Label of the first card on a blank canvas. */
  rootLabel?: string;
  /** Pin the canvas to this note; the note is its first card. */
  noteId?: string;
  project?: string;
  /** Defaults to 'brainstorm'. A diagram starts empty (no first card). */
  canvasType?: CanvasType;
}

export async function createCanvas(input: CreateMapInput = {}): Promise<CanvasFull> {
  const db = getDb();
  const client = await db.connect();
  let canvasId = '';
  try {
    await client.query('BEGIN');
    const note = input.noteId !== undefined ? await noteTitle(client, input.noteId) : null;
    const canvasType: CanvasType = input.canvasType ?? 'brainstorm';
    const title = input.title ?? (canvasType === 'diagram' ? 'Untitled diagram' : note?.title ?? 'Untitled canvas');
    const res = await client.query<{ id: string }>(
      `INSERT INTO canvases (title, project, canvas_type) VALUES ($1, $2, $3) RETURNING id`,
      [title, input.project ?? note?.projectId ?? null, canvasType],
    );
    canvasId = res.rows[0]!.id;
    if (canvasType === 'diagram') await initDiagram(client, canvasId);
    else await client.query(
      `INSERT INTO canvas_nodes (canvas_id, node_type, ref_type, ref_id, label, x, y, placed, topic_order)
       VALUES ($1, $2, $3, $4, $5, 0, 0, TRUE, 1)`,
      note !== null && input.noteId !== undefined
        ? [canvasId, 'hub_ref', 'note', input.noteId, note.title]
        : [canvasId, 'text', null, null, input.rootLabel ?? title],
    );
    if (note !== null && input.noteId !== undefined) {
      await client.query(`INSERT INTO canvas_notes (canvas_id, note_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [canvasId, input.noteId]);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  scheduleGraphSync(canvasId);
  return (await getCanvas(canvasId))!;
}

export async function getCanvas(id: string): Promise<CanvasFull | null> {
  if (!UUID_RE.test(id)) return null;
  const db = getDb();
  const [canvasRes, nodesRes, edgesRes] = await Promise.all([
    db.query<Record<string, unknown>>(`${SUMMARY_SQL} WHERE c.id = $1 AND c.deleted_at IS NULL`, [id]),
    db.query<Record<string, unknown>>(`SELECT * FROM canvas_nodes WHERE canvas_id = $1 ORDER BY topic_order, created_at, id`, [id]),
    db.query<Record<string, unknown>>(`SELECT * FROM canvas_edges WHERE canvas_id = $1 ORDER BY created_at, id`, [id]),
  ]);
  const row = canvasRes.rows[0];
  if (row === undefined) return null;
  const vp = await db.query<{ viewport: { x: number; y: number; zoom: number } | null; brainstorm_settings: unknown }>(
    `SELECT viewport, brainstorm_settings FROM canvases WHERE id = $1 AND deleted_at IS NULL`, [id]);
  return {
    ...rowToSummary(row),
    viewport: vp.rows[0]?.viewport ?? { x: 0, y: 0, zoom: 1 },
    brainstormSettings: parseBrainstormSettings(vp.rows[0]?.brainstorm_settings),
    nodes: nodesRes.rows.map(rowToNode),
    edges: edgesRes.rows.map(rowToEdge),
    elementNotes: await listElementNotes(db, id),
  };
}

const MAX_METADATA_LINKS = 50;

interface ExpectedCanvasMetadata {
  title: string; description: string; project: string; usedInProjectIds: string[]; tagIds: string[];
}

function parseExpectedMetadata(value: unknown): ExpectedCanvasMetadata | undefined {
  if (value === undefined) return undefined;
  const strings = (items: unknown): items is string[] => Array.isArray(items) && items.length <= MAX_METADATA_LINKS && items.every(item => typeof item === 'string');
  if (typeof value !== 'object' || value === null
    || !('title' in value) || typeof value.title !== 'string'
    || !('description' in value) || typeof value.description !== 'string'
    || !('project' in value) || typeof value.project !== 'string'
    || !('usedInProjectIds' in value) || !strings(value.usedInProjectIds)
    || !('tagIds' in value) || !strings(value.tagIds)) throw new ValidationError('Invalid expected diagram properties');
  return { title: value.title, description: value.description, project: value.project,
    usedInProjectIds: value.usedInProjectIds, tagIds: value.tagIds };
}

export async function updateCanvas(
  id: string,
  patch: { title?: string; description?: string; project?: string | null; usedInProjectIds?: string[]; tagIds?: string[]; viewport?: object; brainstormSettings?: BrainstormSettings; expectedMetadata?: unknown },
): Promise<CanvasSummary | null> {
  const db = getDb();
  const expected = parseExpectedMetadata(patch.expectedMetadata);
  if (patch.tagIds !== undefined) {
    if (!Array.isArray(patch.tagIds) || patch.tagIds.length > MAX_METADATA_LINKS
      || patch.tagIds.some(value => typeof value !== 'string' || !/^[0-9a-f-]{36}$/i.test(value.trim()))) {
      throw new ValidationError('Tags must be a list of up to 50 tag ids');
    }
    const ids = [...new Set(patch.tagIds.map(value => value.trim().toLowerCase()))];
    const found = await db.query('SELECT id FROM tags WHERE id = ANY($1::uuid[])', [ids]);
    if (found.rows.length !== ids.length) throw new ValidationError('One or more selected tags no longer exist');
    patch = { ...patch, tagIds: ids };
  }
  if (patch.usedInProjectIds !== undefined) {
    if (!Array.isArray(patch.usedInProjectIds) || patch.usedInProjectIds.length > MAX_METADATA_LINKS
      || patch.usedInProjectIds.some(value => typeof value !== 'string' || value.trim() === '')) {
      throw new ValidationError('Used in must be a list of up to 50 workstreams');
    }
    const ids = [...new Set(patch.usedInProjectIds.map(value => value.trim()))];
    const found = await db.query('SELECT id FROM projects WHERE id = ANY($1::text[])', [ids]);
    if (found.rows.length !== ids.length) throw new ValidationError('One or more selected workstreams no longer exist');
    patch = { ...patch, usedInProjectIds: ids };
  }
  const sets: string[] = ['updated_at = NOW()'];
  const vals: unknown[] = [];
  let i = 1;
  if (patch.title       !== undefined) { sets.push(`title = $${i++}`);       vals.push(patch.title); }
  if (patch.description !== undefined) { sets.push(`description = $${i++}`); vals.push(patch.description); }
  if (patch.project     !== undefined) { sets.push(`project = $${i++}`);     vals.push(patch.project); }
  if (patch.viewport    !== undefined) { sets.push(`viewport = $${i++}`);    vals.push(JSON.stringify(patch.viewport)); }
  if (patch.brainstormSettings !== undefined) { sets.push(`brainstorm_settings = $${i++}`); vals.push(JSON.stringify(parseBrainstormSettings(patch.brainstormSettings))); }
  vals.push(id);
  const client = await db.connect();
  let saved: CanvasSummary | null = null;
  try {
    await client.query('BEGIN');
    const locked = await client.query<Record<string, unknown>>(`${SUMMARY_SQL} WHERE c.id = $1 AND c.deleted_at IS NULL FOR UPDATE OF c`, [id]);
    if (!locked.rows[0]) { await client.query('ROLLBACK'); return null; }
    const current = rowToSummary(locked.rows[0]);
    const sameSet = (left: string[], right: string[]): boolean => JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
    if (expected !== undefined) {
      if (patch.title !== undefined && current.title !== expected.title
        || patch.description !== undefined && (current.description ?? '') !== expected.description
        || patch.project !== undefined && (current.project ?? '') !== expected.project
        || patch.usedInProjectIds !== undefined && !sameSet(current.usedInProjectIds, expected.usedInProjectIds)
        || patch.tagIds !== undefined && !sameSet(current.tagIds, expected.tagIds)) {
        throw new ConflictError('Diagram properties changed elsewhere. Your draft was not saved over them.', 'CANVAS_METADATA_CONFLICT');
      }
    }
    await client.query(`UPDATE canvases SET ${sets.join(', ')} WHERE id = $${i} AND deleted_at IS NULL`, vals);
    if (patch.usedInProjectIds !== undefined || patch.project !== undefined) await saveUsedInProjects(client, id, patch.usedInProjectIds);
    if (patch.tagIds !== undefined) await saveCanvasTags(client, id, patch.tagIds);
    const summary = await client.query<Record<string, unknown>>(`${SUMMARY_SQL} WHERE c.id = $1`, [id]);
    saved = summary.rows[0] ? rowToSummary(summary.rows[0]) : null;
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
  if (patch.title !== undefined) scheduleGraphSync(id);
  if (saved?.canvasType === 'diagram' && (patch.title !== undefined || patch.description !== undefined)) {
    queueAutoTag(db, 'diagram', id);
  }
  return saved;
}

/** Replaces the "used in" list; the owning project is never repeated there. */
async function saveUsedInProjects(client: PoolClient, canvasId: string, ids: string[] | undefined): Promise<void> {
  if (ids !== undefined) {
    await client.query('DELETE FROM canvas_project_uses WHERE canvas_id = $1', [canvasId]);
    for (const projectId of ids) {
      await client.query('INSERT INTO canvas_project_uses (canvas_id, project_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [canvasId, projectId]);
    }
  }
  await client.query(`DELETE FROM canvas_project_uses u USING canvases c
    WHERE u.canvas_id = c.id AND c.id = $1 AND u.project_id = c.project`, [canvasId]);
}

/** Replaces the diagram's taxonomy tags. */
async function saveCanvasTags(client: PoolClient, canvasId: string, ids: string[]): Promise<void> {
  // Match notes: removing an automatic tag is a persistent rejection, not an invitation to reapply it.
  await client.query(
    `INSERT INTO tag_rejections (content_kind, content_id, tag_id)
     SELECT 'diagram', canvas_id::text, tag_id FROM canvas_tags
     WHERE canvas_id = $1 AND NOT (tag_id = ANY($2::uuid[]))
     ON CONFLICT DO NOTHING`, [canvasId, ids]);
  await client.query('DELETE FROM canvas_tags WHERE canvas_id = $1 AND NOT (tag_id = ANY($2::uuid[]))', [canvasId, ids]);
  if (ids.length > 0) {
    await client.query('DELETE FROM tag_rejections WHERE content_kind = $1 AND content_id = $2 AND tag_id = ANY($3::uuid[])', ['diagram', canvasId, ids]);
    await client.query('INSERT INTO canvas_tags (canvas_id, tag_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING', [canvasId, ids]);
  }
}

export async function deleteCanvas(id: string): Promise<void> {
  const client = await getDb().connect();
  try {
    await client.query('BEGIN');
    await client.query(`UPDATE canvases SET deleted_at = COALESCE(deleted_at, NOW()) WHERE id = $1`, [id]);
    await client.query(`DELETE FROM nodes WHERE ref_id = $1 AND ref_type = 'canvas'`, [id]);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

export async function restoreCanvas(id: string): Promise<{ canvas: CanvasSummary; restored: boolean } | null> {
  const db = getDb();
  const restored = await db.query<{ id: string }>(
    `UPDATE canvases SET deleted_at = NULL, updated_at = NOW()
      WHERE id = $1 AND deleted_at IS NOT NULL RETURNING id`, [id]);
  const summary = await db.query<Record<string, unknown>>(
    `${SUMMARY_SQL} WHERE c.id = $1 AND c.deleted_at IS NULL`, [id]);
  if (summary.rows[0] === undefined) return null;
  const didRestore = restored.rows[0] !== undefined;
  if (didRestore) scheduleGraphSync(id);
  return { canvas: rowToSummary(summary.rows[0]), restored: didRestore };
}

export async function permanentlyDeleteCanvas(id: string): Promise<boolean> {
  const client = await getDb().connect();
  try {
    await client.query('BEGIN');
    const removed = await client.query<{ id: string }>(
      `DELETE FROM canvases WHERE id = $1 AND deleted_at IS NOT NULL RETURNING id`, [id]);
    if (removed.rows[0] === undefined) {
      await client.query('ROLLBACK');
      return false;
    }
    await client.query(`DELETE FROM nodes WHERE ref_id = $1 AND ref_type = 'canvas'`, [id]);
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

// ─── Pinned notes ─────────────────────────────────────────────────────────────

export async function linkNote(canvasId: string, noteId: string): Promise<void> {
  const db = getDb();
  await db.query(`INSERT INTO canvas_notes (canvas_id, note_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [canvasId, noteId]);
  await db.query(`UPDATE canvases SET updated_at = NOW() WHERE id = $1`, [canvasId]);
  scheduleGraphSync(canvasId);
}

export async function unlinkNote(canvasId: string, noteId: string): Promise<void> {
  const db = getDb();
  await db.query(`DELETE FROM canvas_notes WHERE canvas_id = $1 AND note_id = $2`, [canvasId, noteId]);
  await db.query(`UPDATE canvases SET updated_at = NOW() WHERE id = $1`, [canvasId]);
  scheduleGraphSync(canvasId);
}

// ─── Diagram element notes ───────────────────────────────────────────────────

async function listElementNotes(db: Pool | PoolClient, canvasId: string): Promise<ElementNote[]> {
  const r = await db.query<{ element_id: string; note_id: string; title: string }>(
    `SELECT e.element_id::text, e.note_id, ${NOTE_TITLE_SQL} AS title
       FROM diagram_element_notes e JOIN notes n ON n.id::text = e.note_id AND n.status = 'active'
      WHERE e.canvas_id = $1 ORDER BY e.created_at`, [canvasId]);
  return r.rows.map((row) => ({ elementId: row.element_id, noteId: row.note_id, title: row.title }));
}

/** Links a Think note to one diagram element. 404 if the note isn't an active note. */
export async function linkElementNote(canvasId: string, elementId: string, noteId: string): Promise<void> {
  const db = getDb();
  if (!UUID_RE.test(elementId)) throw new ValidationError('elementId must be a UUID', { elementId: 'invalid' });
  if (await noteTitle(db, noteId) === null) throw new NotFoundError('Note');
  await db.query(
    `INSERT INTO diagram_element_notes (canvas_id, element_id, note_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [canvasId, elementId, noteId]);
  await db.query(`UPDATE canvases SET updated_at = NOW() WHERE id = $1`, [canvasId]);
}

export async function unlinkElementNote(canvasId: string, elementId: string, noteId: string): Promise<void> {
  if (!UUID_RE.test(elementId)) throw new ValidationError('elementId must be a UUID', { elementId: 'invalid' });
  const db = getDb();
  await db.query(`DELETE FROM diagram_element_notes WHERE canvas_id = $1 AND element_id = $2 AND note_id = $3`, [canvasId, elementId, noteId]);
  await db.query(`UPDATE canvases SET updated_at = NOW() WHERE id = $1`, [canvasId]);
}

// ─── Changes ──────────────────────────────────────────────────────────────────

function requireId(id: unknown, what: string): string {
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw new MapOpError(`${what}: invalid id`);
  return id;
}

function linkType(type: unknown): string {
  return typeof type === 'string' && type.trim() !== '' ? type.trim().toLowerCase().slice(0, TYPE_MAX_CHARS) : DEFAULT_LINK_TYPE;
}

function finite(n: unknown): number | null {
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

async function cardExists(client: PoolClient, canvasId: string, id: string): Promise<boolean> {
  const r = await client.query(`SELECT 1 FROM canvas_nodes WHERE canvas_id = $1 AND id = $2`, [canvasId, id]);
  return (r.rowCount ?? 0) > 0;
}

async function insertLink(client: PoolClient, canvasId: string, id: string, sourceId: string, targetId: string, type: unknown, label?: string, child: string | null = null): Promise<void> {
  if (sourceId === targetId) throw new MapOpError('link: a card can’t be connected to itself');
  if (!(await cardExists(client, canvasId, sourceId)) || !(await cardExists(client, canvasId, targetId))) {
    throw new MapOpError('link: card not found');
  }
  const cleanLabel = label !== undefined && label.trim() !== '' ? label.trim() : null;
  if (child !== null && child !== sourceId && child !== targetId) throw new MapOpError('The branch must connect to its child.');
  const inserted = await client.query(
    `INSERT INTO canvas_edges (id, canvas_id, source_id, target_id, edge_type, label, branch_child_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING`,
    [requireId(id, 'link'), canvasId, sourceId, targetId, linkType(type), cleanLabel, child],
  );
  if (child !== null && inserted.rowCount === 0) {
    const existing = await client.query(
      'SELECT 1 FROM canvas_edges WHERE canvas_id = $1 AND id = $2 AND source_id = $3 AND target_id = $4 AND branch_child_id = $5',
      [canvasId, id, sourceId, targetId, child]);
    if (!existing.rowCount) throw new MapOpError('This topic already has another parent. Reload the map and try again.');
  }
}

export function branchParents(edges: CanvasEdge[]): Map<string, string> {
  const parents = new Map<string, string>();
  for (const e of edges) {
    if (e.branchChildId !== null) parents.set(e.branchChildId, e.branchChildId === e.targetId ? e.sourceId : e.targetId);
  }
  return parents;
}

export function checkParent(parents: Map<string, string>, root: string | undefined, child: string, parent: string): void {
  if (child === root) throw new MapOpError('The central topic cannot have a parent.');
  const seen = new Set([child]);
  for (let at: string | undefined = parent; at !== undefined; at = parents.get(at)) {
    if (seen.has(at)) throw new MapOpError('A branch cannot move under itself or one of its descendants.');
    seen.add(at);
  }
}

async function moveBranch(client: PoolClient, canvasId: string, op: Extract<MapOp, { op: 'reparent' }>): Promise<void> {
  const child = requireId(op.id, 'branch');
  const parent = requireId(op.parentId, 'parent');
  const edgeId = requireId(op.edgeId, 'branch connection');
  if (op.previousParentId === null) {
    await insertLink(client, canvasId, edgeId, parent, child, DEFAULT_LINK_TYPE, undefined, child);
    return;
  }
  if (!(await cardExists(client, canvasId, parent))) throw new MapOpError('The new parent was removed.');
  const result = await client.query(
    `UPDATE canvas_edges SET source_id = CASE WHEN source_id = $1 THEN source_id ELSE $2::uuid END,
                             target_id = CASE WHEN target_id = $1 THEN target_id ELSE $2::uuid END
       WHERE canvas_id = $3 AND id = $4 AND branch_child_id = $1 AND $5 <> $1 AND $5 IN (source_id, target_id)`,
    [child, parent, canvasId, edgeId, requireId(op.previousParentId, 'previous parent')]);
  if (result.rowCount !== 1) throw new MapOpError('This branch has changed. Reload the map and try again.');
}

const FOOTNOTE_MAX_CHARS = 2000;
const MIN_CARD_STROKE = 0.5;
const MAX_CARD_STROKE = 6;
const MIN_CARD_FONT = 10;
const MAX_CARD_FONT = 36;

export function cleanBranch(value: unknown): BranchDetails | null {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new MapOpError('Invalid branch details.');
  const branch: BranchDetails = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (key === 'boundary' && typeof v === 'boolean') branch.boundary = v;
    else if (key === 'summary' && typeof v === 'string' && v.length <= BRANCH_SUMMARY_LIMIT) branch.summary = v.trim();
    else if (key === 'colour' && typeof v === 'string' && /^#[a-f0-9]{6}$/i.test(v)) branch.colour = v;
    else if (key === 'marker' && (v === 'flag' || v === 'question' || v === 'done')) branch.marker = v;
    else if (key === 'priority') {
      const priority = BRANCH_PRIORITIES.find(p => p === v);
      if (!priority) throw new MapOpError('Invalid branch priority.');
      branch.priority = priority;
    }
    else throw new MapOpError(`Invalid branch ${key}.`);
  }
  return Object.keys(branch).length ? branch : null;
}

function cleanCardStyle(value: unknown): CanvasCardStyle | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new MapOpError('card style: expected an object or null');
  const result: CanvasCardStyle = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    switch (key) {
      case 'fill':
      case 'stroke':
      case 'textColor':
        if (typeof entry !== 'string' || (!/^#[0-9a-f]{6}$/i.test(entry) && !(entry === 'none' && key !== 'textColor'))) {
          throw new MapOpError(`card style: invalid ${key}`);
        }
        result[key] = entry;
        break;
      case 'strokeStyle':
        if (entry !== 'solid' && entry !== 'dashed' && entry !== 'dotted') throw new MapOpError('card style: invalid border style');
        result.strokeStyle = entry;
        break;
      case 'strokeWidth':
        if (typeof entry !== 'number' || !Number.isFinite(entry) || entry < MIN_CARD_STROKE || entry > MAX_CARD_STROKE) throw new MapOpError('card style: border thickness must be between 0.5 and 6');
        result.strokeWidth = entry;
        break;
      case 'fontSize':
        if (typeof entry !== 'number' || !Number.isFinite(entry) || entry < MIN_CARD_FONT || entry > MAX_CARD_FONT) throw new MapOpError('card style: text size must be between 10 and 36');
        result.fontSize = entry;
        break;
      default: throw new MapOpError(`card style: unknown property ${key}`);
    }
  }
  return Object.keys(result).length > 0 ? result : null;
}

function cardType(value: unknown): CardType | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !CARD_TYPES.includes(value as CardType)) throw new MapOpError('card type: unknown type');
  return value as CardType;
}

function cleanFootnote(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  return value.trim().slice(0, FOOTNOTE_MAX_CHARS);
}

async function applyOne(client: PoolClient, canvasId: string, op: MapOp): Promise<void> {
  switch (op.op) {
    case 'add': {
      const id = requireId(op.id, 'add');
      if (op.topicOrder !== undefined && (!Number.isSafeInteger(op.topicOrder) || op.topicOrder < 1)) throw new MapOpError('Invalid topic order.');
      const x = finite(op.x);
      const y = finite(op.y);
      await client.query(
        `INSERT INTO canvas_nodes (id, canvas_id, node_type, ref_type, ref_id, label, body, url, x, y, placed, meta_tags, card_type, footnote, collapsed, style, branch, topic_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
           COALESCE($18::integer, (SELECT COALESCE(MAX(topic_order), 0) + 1 FROM canvas_nodes WHERE canvas_id = $2)))
         ON CONFLICT (id) DO NOTHING`,
        [id, canvasId, op.nodeType ?? (op.refType !== undefined ? 'hub_ref' : 'text'), op.refType ?? null, op.refId ?? null,
          (op.label ?? '').slice(0, LABEL_MAX_CHARS), op.body ?? null, op.url ?? null, x ?? 0, y ?? 0, x !== null && y !== null,
          Array.isArray(op.tags) ? JSON.stringify(op.tags.filter((t) => typeof t === 'string').slice(0, MAX_CARD_TAGS)) : null,
          cardType(op.cardType), cleanFootnote(op.footnote), op.collapsed === true, cleanCardStyle(op.style), cleanBranch(op.branch), op.topicOrder ?? null],
      );
      if (op.connectTo !== undefined) {
        await insertLink(client, canvasId, op.connectTo.edgeId, requireId(op.connectTo.nodeId, 'add connectTo'), id, op.connectTo.type, undefined, id);
      }
      return;
    }
    case 'update': {
      const sets: string[] = [];
      const vals: unknown[] = [];
      if (op.label !== undefined) { vals.push(op.label.slice(0, LABEL_MAX_CHARS)); sets.push(`label = $${vals.length.toString()}`); }
      if (op.body !== undefined) { vals.push(op.body.trim() === '' ? null : op.body); sets.push(`body = $${vals.length.toString()}`); }
      if (op.cardType !== undefined) { vals.push(cardType(op.cardType)); sets.push(`card_type = $${vals.length.toString()}`); }
      if (op.footnote !== undefined) { vals.push(cleanFootnote(op.footnote)); sets.push(`footnote = $${vals.length.toString()}`); }
      if (op.collapsed !== undefined) { vals.push(op.collapsed === true); sets.push(`collapsed = $${vals.length.toString()}`); }
      if (op.style !== undefined) { vals.push(cleanCardStyle(op.style)); sets.push(`style = $${vals.length.toString()}`); }
      if (op.branch !== undefined) { vals.push(cleanBranch(op.branch)); sets.push(`branch = $${vals.length.toString()}`); }
      if (sets.length === 0) return;
      vals.push(requireId(op.id, 'update'), canvasId);
      await client.query(`UPDATE canvas_nodes SET ${sets.join(', ')} WHERE id = $${(vals.length - 1).toString()} AND canvas_id = $${vals.length.toString()}`, vals);
      return;
    }
    case 'order': {
      if (!Array.isArray(op.ids) || !op.ids.length || new Set(op.ids).size !== op.ids.length) throw new MapOpError('Invalid topic order.');
      const ids = op.ids.map(id => requireId(id, 'order'));
      const result = await client.query(
        `WITH slots AS (
           SELECT topic_order, row_number() OVER (ORDER BY topic_order) AS ord
           FROM canvas_nodes WHERE canvas_id = $1 AND id = ANY($2::uuid[])
             AND id <> (SELECT id FROM canvas_nodes WHERE canvas_id = $1 ORDER BY topic_order, created_at, id LIMIT 1)
         )
         UPDATE canvas_nodes n SET topic_order = slots.topic_order
         FROM unnest($2::uuid[]) WITH ORDINALITY AS requested(id, ord) JOIN slots USING (ord)
         WHERE n.canvas_id = $1 AND n.id = requested.id`, [canvasId, ids]);
      if (result.rowCount !== ids.length) throw new MapOpError('Cannot reorder missing topics or the centre.');
      return;
    }
    case 'position': {
      const x = finite(op.x);
      const y = finite(op.y);
      if (x === null || y === null) throw new MapOpError('position: x and y must be numbers');
      await client.query(`UPDATE canvas_nodes SET x = $1, y = $2, placed = TRUE WHERE id = $3 AND canvas_id = $4`,
        [x, y, requireId(op.id, 'position'), canvasId]);
      return;
    }
    case 'delete':
      // Older maps may still carry the pre-graph cascading parent reference.
      await client.query(`UPDATE canvas_nodes SET parent_id = NULL WHERE parent_id = $1 AND canvas_id = $2`, [requireId(op.id, 'delete'), canvasId]);
      // Its connections go with it (canvas_edges cascade on the card).
      await client.query(`DELETE FROM canvas_nodes WHERE id = $1 AND canvas_id = $2`, [requireId(op.id, 'delete'), canvasId]);
      return;
    case 'link':
      await insertLink(client, canvasId, op.id, requireId(op.sourceId, 'link from'), requireId(op.targetId, 'link to'), op.type, op.label,
        op.branchChildId === undefined ? null : requireId(op.branchChildId, 'branch child'));
      return;
    case 'reparent':
      return moveBranch(client, canvasId, op);
    case 'update_link': {
      const sets: string[] = [];
      const vals: unknown[] = [];
      if (op.type !== undefined) { vals.push(linkType(op.type)); sets.push(`edge_type = $${vals.length.toString()}`); }
      if (op.label !== undefined) { vals.push(op.label.trim() === '' ? null : op.label); sets.push(`label = $${vals.length.toString()}`); }
      if (sets.length === 0) return;
      vals.push(requireId(op.id, 'update_link'), canvasId);
      await client.query(`UPDATE canvas_edges SET ${sets.join(', ')} WHERE id = $${(vals.length - 1).toString()} AND canvas_id = $${vals.length.toString()}`, vals);
      return;
    }
    case 'unlink':
      await client.query(`DELETE FROM canvas_edges WHERE id = $1 AND canvas_id = $2`, [requireId(op.id, 'unlink'), canvasId]);
      return;
    default:
      throw new MapOpError('unknown change');
  }
}

/** Applies changes in order, all-or-nothing. Returns the updated canvas. */
export async function applyOps(canvasId: string, ops: MapOp[], expectedUpdatedAt?: string): Promise<CanvasFull> {
  const db = getDb();
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const exists = await client.query<{ canvas_type: CanvasType; updated_at: Date }>(
      `SELECT canvas_type, updated_at FROM canvases WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [canvasId]);
    if (exists.rowCount === 0) throw new MapOpError('Canvas not found');
    if (exists.rows[0]!.canvas_type === 'diagram') throw canvasTypeMismatch('diagram');
    if (expectedUpdatedAt !== undefined && new Date(exists.rows[0]!.updated_at).toISOString() !== expectedUpdatedAt) {
      throw new MapOpError('The map changed after this proposal. Ask Athena to refresh it.');
    }
    for (const op of ops) await applyOne(client, canvasId, op);
    if (ops.some(op => op.op === 'reparent' || (op.op === 'link' && op.branchChildId !== undefined) || (op.op === 'add' && op.connectTo !== undefined))) {
      const root = await client.query<{ id: string }>('SELECT id FROM canvas_nodes WHERE canvas_id = $1 ORDER BY topic_order, created_at, id LIMIT 1', [canvasId]);
      const edges = await client.query('SELECT * FROM canvas_edges WHERE canvas_id = $1 AND branch_child_id IS NOT NULL', [canvasId]);
      const parents = branchParents(edges.rows.map(rowToEdge));
      for (const [child, parent] of parents) checkParent(parents, root.rows[0]?.id, child, parent);
    }
    await client.query(`UPDATE canvases SET updated_at = NOW() WHERE id = $1`, [canvasId]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  if (ops.some((o) => o.op === 'add' || o.op === 'delete' || (o.op === 'update' && o.label !== undefined))) scheduleGraphSync(canvasId);
  return (await getCanvas(canvasId))!;
}

// ─── Outline (Athena context, export, summary note) ──────────────────────────

const REF_LABEL: Record<RefType, string> = {
  note: 'Think note', content_item: 'document/meeting/post', spark: 'Spark', discover_item: 'Discover article', ai_session: 'Athena chat',
};

export function cardKind(node: Pick<CanvasNode, 'refType'> & Partial<Pick<CanvasNode, 'cardType'>>): string {
  if (node.refType !== null) return REF_LABEL[node.refType];
  return node.cardType !== undefined && node.cardType !== null ? CARD_TYPE_LABEL[node.cardType] : 'idea';
}

/**
 * The canvas as text: cards with short aliases (c1, c2 … in saved order)
 * that Athena uses to refer to them, then the connections. Returns the
 * alias → id map too.
 */
export function mapOutline(map: CanvasFull, selectedId?: string): { text: string; aliases: Map<string, string> } {
  assertBrainstorm(map);
  const aliases = new Map<string, string>();
  const idToAlias = new Map<string, string>();
  map.nodes.forEach((n, i) => {
    const alias = `c${(i + 1).toString()}`;
    aliases.set(alias, n.id);
    idToAlias.set(n.id, alias);
  });
  const pinned = new Set(map.linkedNotes.map((n) => n.id));
  const parents = branchParents(map.edges);
  const cards = map.nodes.map((n, i) => {
    const kind = cardKind(i === 0 && n.refType === null && n.cardType === null ? { ...n, cardType: 'topic' } : n);
    const parent = parents.get(n.id);
    const position = i === 0 ? 'centre' : parent ? `parent ${idToAlias.get(parent) ?? '?'}` : 'detached';
    const tags = [kind, position, n.collapsed ? 'children collapsed' : '', n.branch && JSON.stringify(n.branch), n.refType === 'note' && n.refId !== null && pinned.has(n.refId) ? 'pinned note' : ''].filter(Boolean).join(', ');
    const note = n.body !== null && n.body.trim() !== '' ? ` — note: ${n.body.replace(/\s+/g, ' ').slice(0, BODY_PREVIEW_CHARS)}` : '';
    const footnote = n.footnote !== null ? ` — footnote: ${n.footnote.replace(/\s+/g, ' ').slice(0, BODY_PREVIEW_CHARS)}` : '';
    return `- [${idToAlias.get(n.id) ?? '?'}] ${n.label ?? '(untitled)'} (${tags})${note}${footnote}${n.id === selectedId ? '  ← SELECTED' : ''} [id: ${n.id}]`;
  });
  const links = map.edges.map((e) =>
    `- ${idToAlias.get(e.sourceId) ?? '?'} —${e.type}→ ${idToAlias.get(e.targetId) ?? '?'}${e.label !== null ? ` ("${e.label}")` : ''} (${e.branchChildId === null ? 'cross-link' : 'branch'})`);
  const text = [
    `Canvas "${map.title}"${map.linkedNotes.length > 0 ? ` — pinned to notes: ${map.linkedNotes.map((n) => `"${n.title}"`).join(', ')}` : ''}`,
    'Cards (siblings in saved order):',
    ...cards,
    ...(links.length > 0 ? ['Connections:', ...links] : ['Connections: none yet']),
  ].join('\n');
  return { text, aliases };
}

type Inline = Array<{ type: 'text'; text: string; styles: Record<string, never> }>;
interface OutBlock { type: string; props?: Record<string, unknown>; content: Inline; children: OutBlock[] }
const inline = (t: string): Inline => [{ type: 'text', text: t, styles: {} }];

function connectionsOf(map: CanvasFull, id: string): Array<{ type: string; label: string | null; other: CanvasNode }> {
  return map.edges.flatMap((e) => {
    const otherId = e.sourceId === id ? e.targetId : e.targetId === id ? e.sourceId : null;
    const other = otherId !== null ? map.nodes.find((n) => n.id === otherId) : undefined;
    return other !== undefined ? [{ type: e.type, label: e.label, other }] : [];
  });
}

/**
 * A card and everything connected to it, as note blocks: the card's
 * annotation, then its connections grouped by type (with each card's kind and
 * annotation). `asSection` adds it to an existing note under a heading.
 */
export function cardSummaryBlocks(map: CanvasFull, nodeId: string, asSection: boolean): { title: string; blocks: OutBlock[] } {
  assertBrainstorm(map);
  const node = map.nodes.find((n) => n.id === nodeId);
  if (node === undefined) throw new MapOpError('Card not found');
  const title = node.label ?? 'Untitled';
  const blocks: OutBlock[] = [{ type: 'heading', props: { level: asSection ? H2 : H1 }, content: inline(title), children: [] }];
  if (node.body !== null && node.body.trim() !== '') blocks.push({ type: 'paragraph', content: inline(node.body), children: [] });
  const byType = new Map<string, ReturnType<typeof connectionsOf>>();
  for (const c of connectionsOf(map, node.id)) byType.set(c.type, [...(byType.get(c.type) ?? []), c]);
  for (const [type, conns] of byType) {
    blocks.push({ type: 'heading', props: { level: asSection ? H3 : H2 }, content: inline(type.charAt(0).toUpperCase() + type.slice(1)), children: [] });
    for (const c of conns) {
      const note = c.other.body !== null && c.other.body.trim() !== '' ? ` — ${c.other.body}` : '';
      blocks.push({
        type: 'bulletListItem',
        content: inline(`${c.other.label ?? 'Untitled'} (${cardKind(c.other)})${c.label !== null ? ` [${c.label}]` : ''}${note}`),
        children: [],
      });
    }
  }
  return { title, blocks };
}

/** The whole canvas as Markdown (export). */
export function mapMarkdown(map: CanvasFull): string {
  assertBrainstorm(map);
  const title = new Map(map.nodes.map((n) => [n.id, n.label ?? 'Untitled']));
  return [
    `# ${map.title}`,
    '',
    '## Cards',
    ...map.nodes.map((n) => `- **${n.label ?? 'Untitled'}** (${cardKind(n)})${n.body !== null && n.body.trim() !== '' ? ` — ${n.body}` : ''}`),
    '',
    '## Connections',
    ...(map.edges.length === 0 ? ['- none'] : map.edges.map((e) =>
      `- ${title.get(e.sourceId) ?? '?'} → *${e.type}* → ${title.get(e.targetId) ?? '?'}${e.label !== null ? ` (${e.label})` : ''}`)),
  ].join('\n');
}

// ─── Knowledge graph ──────────────────────────────────────────────────────────

const GRAPH_SYNC_DELAY_MS = 5_000;
const pendingGraphSync = new Map<string, ReturnType<typeof setTimeout>>();
const GRAPH_REF: Partial<Record<RefType, string>> = { note: 'note', content_item: 'document', spark: 'spark', discover_item: 'discover_item' };

/**
 * Mirrors a canvas into the knowledge graph: a 'canvas' node with 'on_map'
 * edges to its pinned notes and to every item placed on it. Debounced.
 */
function scheduleGraphSync(canvasId: string): void {
  const existing = pendingGraphSync.get(canvasId);
  if (existing !== undefined) clearTimeout(existing);
  pendingGraphSync.set(canvasId, setTimeout(() => {
    pendingGraphSync.delete(canvasId);
    void syncMapToGraph(canvasId).catch((err: unknown) => {
      console.error('[canvas] graph sync failed:', err instanceof Error ? err.message : String(err));
    });
  }, GRAPH_SYNC_DELAY_MS));
}

async function syncMapToGraph(canvasId: string): Promise<void> {
  const db = getDb();
  const map = await getCanvas(canvasId);
  if (map === null) return;
  const labels = map.nodes.map((n) => n.label ?? '').filter((l) => l !== '');
  const graphId = await upsertNode(db, canvasId, 'canvas', map.title, labels.slice(0, GRAPH_TAG_LABELS));
  const refs = new Set<string>(); // `${graphRefType}:${refId}`
  for (const n of map.linkedNotes) refs.add(`note:${n.id}`);
  for (const n of map.nodes) {
    const g = n.refType !== null ? GRAPH_REF[n.refType] : undefined;
    if (g !== undefined && n.refId !== null) refs.add(`${g}:${n.refId}`);
  }
  await db.query(`DELETE FROM edges WHERE source_node_id = $1 AND edge_type = 'on_map'`, [graphId]);
  for (const key of refs) {
    const [refType, ...rest] = key.split(':');
    const target = await db.query<{ id: string }>(`SELECT id FROM nodes WHERE ref_id = $1 AND ref_type = $2`, [rest.join(':'), refType]);
    const targetId = target.rows[0]?.id;
    if (targetId === undefined) continue;
    await db.query(
      `INSERT INTO edges (source_node_id, target_node_id, edge_type, confidence, metadata)
       VALUES ($1, $2, 'on_map', 1, $3) ON CONFLICT DO NOTHING`,
      [graphId, targetId, JSON.stringify({ mapTitle: map.title })],
    );
  }
}
