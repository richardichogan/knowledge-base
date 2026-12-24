/**
 * services/diagramLibrary.ts — reusable diagram content.
 *  - Icons: the Microsoft icon catalogue in src/diagramIcons (also served to the web app).
 *  - Saved shapes and templates (diagram_library_items), each with its own copy of its images.
 *  - Exemplar templates: diagrams the owner tagged Exemplar, read live (first page only).
 * Inserting copies images into the target diagram and gives everything fresh ids.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Pool } from 'pg';
import { getDb } from '../db/db.js';
import { NotFoundError, ValidationError } from '../types/errors.js';
import { emptyDiagram, type DiagramDocument, type DiagramNode } from '../types/diagram.js';
import { firstPageId, singlePage } from './diagramPages.js';
import { uploadAsset } from './diagramService.js';
import { validateDiagramDocument } from './diagramValidation.js';

const ICON_DIR = new URL('../diagramIcons/', import.meta.url);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ICON_ID_RE = /^[a-z0-9-]+$/;
const EXEMPLAR_PREFIX = 'exemplar:';
export const MAX_LIBRARY_ITEMS = 500;
const MAX_NAME_CHARS = 120;
const MAX_DESCRIPTION_CHARS = 2000;

export type LibraryKind = 'shape' | 'template';
export interface DiagramIcon { id: string; name: string; family: string; category: string; keywords?: string[] }
export interface LibraryItemSummary {
  id: string; kind: LibraryKind; name: string; description: string; source: 'saved' | 'exemplar';
  shapes: number; connectors: number; updatedAt: string;
}
export interface LibraryItem extends LibraryItemSummary { document: DiagramDocument }

export function withoutDocument(item: LibraryItem): LibraryItemSummary {
  return {
    id: item.id, kind: item.kind, name: item.name, description: item.description, source: item.source,
    shapes: item.shapes, connectors: item.connectors, updatedAt: item.updatedAt,
  };
}

const DEFAULT_ICON_RESULTS = 20;
const CLOSEST_ICONS = 3;
/** Icon search ranking: exact name, name prefix, name contains, other text. */
const RANK = { exact: 0, prefix: 1, contains: 2, other: 3 } as const;

// ── Icons ────────────────────────────────────────────────────────────────────

let icons: Promise<DiagramIcon[]> | null = null;

export function listIcons(): Promise<DiagramIcon[]> {
  icons ??= (async (): Promise<DiagramIcon[]> => {
    const rows = JSON.parse(await readFile(new URL('catalog.json', ICON_DIR), 'utf8')) as Array<{
      name: string; family: string; category?: string; path: string; keywords?: string[];
    }>;
    return rows.map(r => ({
      id: r.path.replace(/^\/diagram-icons\//, '').replace(/\.svg$/, ''), name: r.name, family: r.family,
      category: r.category ?? '', ...(r.keywords !== undefined ? { keywords: r.keywords } : {}),
    }));
  })();
  icons.catch(() => { icons = null; });
  return icons;
}

const iconText = (i: DiagramIcon): string => [i.name, i.family, i.category, ...(i.keywords ?? [])].join(' ').toLowerCase();

/** Icons whose name, family, category or keywords contain every word of the query, best name matches first. */
export async function searchIcons(query: string, limit = DEFAULT_ICON_RESULTS): Promise<DiagramIcon[]> {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const all = await listIcons();
  if (words.length === 0) return all.slice(0, limit);
  const q = query.trim().toLowerCase();
  const score = (i: DiagramIcon): number => {
    const name = i.name.toLowerCase();
    return name === q ? RANK.exact : name.startsWith(q) ? RANK.prefix : name.includes(q) ? RANK.contains : RANK.other;
  };
  return all.filter(i => { const text = iconText(i); return words.every(w => text.includes(w)); })
    .sort((a, b) => score(a) - score(b) || a.name.length - b.name.length)
    .slice(0, limit);
}

/** An icon by id or exact name (case-insensitive); a problem string when not found. */
export async function findIcon(ref: string): Promise<DiagramIcon | string> {
  const all = await listIcons();
  const r = ref.trim().toLowerCase();
  const found = all.find(i => i.id === r) ?? all.find(i => i.name.toLowerCase() === r);
  if (found !== undefined) return found;
  const close = (await searchIcons(ref, CLOSEST_ICONS)).map(i => `${i.name} (${i.id})`);
  return `Icon "${ref}" not found.${close.length > 0 ? ` Closest: ${close.join(', ')}.` : ' Use search_diagram_library to find one.'}`;
}

/** Uploads an icon into a diagram (identical bytes reuse the existing asset) and returns the asset id. */
export async function iconAsset(canvasId: string, icon: DiagramIcon): Promise<string> {
  if (!ICON_ID_RE.test(icon.id)) throw new NotFoundError('Icon');
  const bytes = await readFile(new URL(`${icon.id}.svg`, ICON_DIR));
  const { asset } = await uploadAsset(canvasId, bytes, 'image/svg+xml', `${icon.name}.svg`.slice(0, MAX_NAME_CHARS));
  return asset.id;
}

// ── Saved shapes and templates ───────────────────────────────────────────────

interface ItemRow { id: string; kind: LibraryKind; name: string; description: string; document: DiagramDocument; updated_at: Date | string }

/** The first page as a standalone single-page document. */
const firstPage = (doc: DiagramDocument): DiagramDocument => singlePage(doc, firstPageId(doc) ?? '');

const summary = (id: string, kind: LibraryKind, name: string, description: string, source: 'saved' | 'exemplar', doc: DiagramDocument, updated: Date | string): LibraryItem => ({
  id, kind, name, description, source, shapes: doc.nodes.length, connectors: doc.edges.length,
  updatedAt: new Date(updated).toISOString(), document: doc,
});

async function exemplars(db: Pool, canvasId?: string): Promise<LibraryItem[]> {
  const r = await db.query<{ id: string; title: string; document: DiagramDocument; updated_at: Date }>(
    `SELECT c.id::text, c.title, d.document, c.updated_at
     FROM canvases c
     JOIN canvas_tags ct ON ct.canvas_id = c.id AND ct.source = 'user'
     JOIN tags t ON t.id = ct.tag_id AND t.slug = 'exemplar'
     JOIN canvas_diagrams d ON d.canvas_id = c.id
     WHERE c.deleted_at IS NULL AND c.canvas_type = 'diagram' AND ($1::uuid IS NULL OR c.id = $1::uuid)
     ORDER BY c.title`, [canvasId ?? null]);
  return r.rows.map(row => summary(`${EXEMPLAR_PREFIX}${row.id}`, 'template', row.title,
    'One of your exemplar diagrams.', 'exemplar', firstPage(row.document), row.updated_at));
}

/** Saved items and exemplar templates, optionally filtered by kind and by words in the name or description. */
export async function listLibraryItems(opts: { kind?: LibraryKind | undefined; query?: string | undefined } = {}, db: Pool = getDb()): Promise<LibraryItem[]> {
  const r = await db.query<ItemRow>(
    `SELECT id::text, kind, name, description, document, updated_at FROM diagram_library_items
     WHERE ($1::text IS NULL OR kind = $1) ORDER BY updated_at DESC LIMIT ${MAX_LIBRARY_ITEMS.toString()}`, [opts.kind ?? null]);
  const saved = r.rows.map(row => summary(row.id, row.kind, row.name, row.description, 'saved', row.document, row.updated_at));
  const items = opts.kind === 'shape' ? saved : [...saved, ...await exemplars(db)];
  const words = (opts.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return words.length === 0 ? items : items.filter(i => words.every(w => `${i.name} ${i.description}`.toLowerCase().includes(w)));
}

/** By id, exemplar id, or exact name (case-insensitive) when unambiguous. */
export async function getLibraryItem(ref: string, db: Pool = getDb()): Promise<LibraryItem> {
  const r = ref.trim();
  if (r.startsWith(EXEMPLAR_PREFIX)) {
    const id = r.slice(EXEMPLAR_PREFIX.length);
    const found = UUID_RE.test(id) ? (await exemplars(db, id))[0] : undefined;
    if (found === undefined) throw new NotFoundError('Exemplar template');
    return found;
  }
  if (UUID_RE.test(r)) {
    const row = (await db.query<ItemRow>(
      `SELECT id::text, kind, name, description, document, updated_at FROM diagram_library_items WHERE id = $1`, [r])).rows[0];
    if (row === undefined) throw new NotFoundError('Library item');
    return summary(row.id, row.kind, row.name, row.description, 'saved', row.document, row.updated_at);
  }
  const named = (await listLibraryItems({}, db)).filter(i => i.name.trim().toLowerCase() === r.toLowerCase());
  if (named.length === 1) return named[0]!;
  if (named.length > 1) throw new ValidationError(`More than one library item is called "${r}"; use its id.`, { item: 'ambiguous' });
  throw new NotFoundError('Library item');
}

function text(v: unknown, field: string, max: number, required: boolean): string {
  if (v === undefined && !required) return '';
  if (typeof v !== 'string') throw new ValidationError(`${field} must be text`, { [field]: 'invalid' });
  // eslint-disable-next-line no-control-regex
  const t = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if ((required && t === '') || t.length > max) throw new ValidationError(`${field} must be ${required ? '1' : '0'}-${max.toString()} characters`, { [field]: 'invalid length' });
  return t;
}

/** One page, without pages, layers or locks; a shape is moved so its top-left is at the origin. */
function libraryDocument(doc: DiagramDocument, kind: LibraryKind): DiagramDocument {
  const page = firstPage(doc);
  const nodes = page.nodes.map(n => { const copy = { ...n }; delete copy.locked; return copy; });
  if (kind === 'template' || nodes.length === 0) return { ...page, nodes };
  const minX = Math.min(...nodes.map(n => n.x));
  const minY = Math.min(...nodes.map(n => n.y));
  return {
    ...emptyDiagram(), nodes: nodes.map(n => ({ ...n, x: n.x - minX, y: n.y - minY })),
    edges: page.edges.map(e => ({ ...e, waypoints: e.waypoints.map(p => ({ x: p.x - minX, y: p.y - minY })) })),
    ...(page.footnotes !== undefined ? { footnotes: page.footnotes } : {}),
  };
}

/** Saves shapes or a page from a diagram as a library item, copying the images it uses. */
export async function saveLibraryItem(body: unknown, db: Pool = getDb()): Promise<LibraryItemSummary> {
  const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const kind = b['kind'];
  if (kind !== 'shape' && kind !== 'template') throw new ValidationError('kind must be shape or template', { kind: 'invalid' });
  const name = text(b['name'], 'name', MAX_NAME_CHARS, true);
  const description = text(b['description'], 'description', MAX_DESCRIPTION_CHARS, false);
  const canvasId = typeof b['canvasId'] === 'string' && UUID_RE.test(b['canvasId']) ? b['canvasId'] : null;
  if (canvasId === null) throw new ValidationError('canvasId must be a diagram id', { canvasId: 'invalid' });
  const assets = await db.query<{ id: string }>(`SELECT id::text FROM canvas_diagram_assets WHERE canvas_id = $1`, [canvasId]);
  const document = libraryDocument(validateDiagramDocument(b['document'], new Set(assets.rows.map(a => a.id))), kind);
  if (document.nodes.length === 0) throw new ValidationError('There is nothing to save', { document: 'empty' });
  const count = await db.query<{ n: string }>(`SELECT COUNT(*) AS n FROM diagram_library_items`);
  if (Number(count.rows[0]?.n ?? 0) >= MAX_LIBRARY_ITEMS) throw new ValidationError(`The library holds up to ${MAX_LIBRARY_ITEMS.toString()} items; delete some first.`, { library: 'full' });
  const used = [...new Set(document.nodes.flatMap(n => n.assetId !== null ? [n.assetId] : []))];
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const row = (await client.query<ItemRow>(
      `INSERT INTO diagram_library_items (kind, name, description, document) VALUES ($1, $2, $3, $4)
       RETURNING id::text, kind, name, description, document, updated_at`, [kind, name, description, JSON.stringify(document)])).rows[0]!;
    if (used.length > 0) {
      await client.query(
        `INSERT INTO diagram_library_assets (item_id, asset_id, name, content_type, data)
         SELECT $1, id, name, content_type, data FROM canvas_diagram_assets WHERE canvas_id = $2 AND id = ANY($3::uuid[])`,
        [row.id, canvasId, used]);
    }
    await client.query('COMMIT');
    return withoutDocument(summary(row.id, row.kind, row.name, row.description, 'saved', row.document, row.updated_at));
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally { client.release(); }
}

export async function updateLibraryItem(id: string, body: unknown, db: Pool = getDb()): Promise<LibraryItemSummary> {
  if (!UUID_RE.test(id)) throw new NotFoundError('Library item');
  const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const name = b['name'] === undefined ? null : text(b['name'], 'name', MAX_NAME_CHARS, true);
  const description = b['description'] === undefined ? null : text(b['description'], 'description', MAX_DESCRIPTION_CHARS, false);
  const row = (await db.query<ItemRow>(
    `UPDATE diagram_library_items SET name = COALESCE($2, name), description = COALESCE($3, description), updated_at = NOW()
     WHERE id = $1 RETURNING id::text, kind, name, description, document, updated_at`, [id, name, description])).rows[0];
  if (row === undefined) throw new NotFoundError('Library item');
  return withoutDocument(summary(row.id, row.kind, row.name, row.description, 'saved', row.document, row.updated_at));
}

export async function deleteLibraryItem(id: string, db: Pool = getDb()): Promise<void> {
  if (!UUID_RE.test(id)) throw new NotFoundError('Library item');
  const r = await db.query(`DELETE FROM diagram_library_items WHERE id = $1`, [id]);
  if (r.rowCount === 0) throw new NotFoundError('Library item');
}

/** Gives every shape, connector and footnote a fresh id, keeping the links between them. */
export function freshIds(doc: DiagramDocument): DiagramDocument {
  const ids = new Map<string, string>();
  const id = (old: string): string => { let v = ids.get(old); if (v === undefined) { v = randomUUID(); ids.set(old, v); } return v; };
  const nodes: DiagramNode[] = doc.nodes.map(n => ({ ...n, id: id(n.id), parentId: n.parentId === null ? null : id(n.parentId) }));
  const edges = doc.edges.map(e => ({ ...e, id: id(e.id), sourceId: id(e.sourceId), targetId: id(e.targetId) }));
  const footnotes = doc.footnotes?.filter(f => ids.has(f.targetId)).map(f => ({ ...f, id: randomUUID(), targetId: ids.get(f.targetId)! }));
  return { ...doc, nodes, edges, ...(footnotes !== undefined ? { footnotes } : {}) };
}

/** A library item's content ready to add to a diagram: images copied into it and fresh ids. */
export async function instantiateLibraryItem(canvasId: string, ref: string, db: Pool = getDb()): Promise<{ item: LibraryItemSummary; document: DiagramDocument }> {
  const item = await getLibraryItem(ref, db);
  const used = [...new Set(item.document.nodes.flatMap(n => n.assetId !== null ? [n.assetId] : []))];
  const remap = new Map<string, string>();
  if (used.length > 0) {
    const rows = item.source === 'exemplar'
      ? (await db.query<{ asset_id: string; name: string; content_type: string; data: Buffer }>(
        `SELECT id::text AS asset_id, name, content_type, data FROM canvas_diagram_assets WHERE canvas_id = $1 AND id = ANY($2::uuid[])`,
        [item.id.slice(EXEMPLAR_PREFIX.length), used])).rows
      : (await db.query<{ asset_id: string; name: string; content_type: string; data: Buffer }>(
        `SELECT asset_id::text, name, content_type, data FROM diagram_library_assets WHERE item_id = $1 AND asset_id = ANY($2::uuid[])`,
        [item.id, used])).rows;
    for (const row of rows) {
      const { asset } = await uploadAsset(canvasId, row.data, row.content_type, row.name);
      remap.set(row.asset_id, asset.id);
    }
  }
  // Shapes whose image is missing keep their place as an empty image frame rather than failing the insert.
  const nodes = item.document.nodes.map(n => (n.assetId === null ? n : { ...n, assetId: remap.get(n.assetId) ?? null }));
  return { item: withoutDocument(item), document: freshIds({ ...item.document, nodes }) };
}
