import type { DiagramDocument, DiagramNode } from '../types/diagram.js';
import { ValidationError } from '../types/errors.js';
import { buildDesignedDiagram, DIAGRAM_LOOKS, parseDiagramPlan, type DiagramLook } from './diagramDesigner.js';
import { diagramLook, styleExample } from './diagramReading.js';

/** Ariadne's plan limit: a bigger page is tidied a selection at a time. */
export const MAX_TIDY_SHAPES = 240;
const MIN_TIDY_SHAPES = 2;
/** Stands in for an empty label, which a plan does not allow on a card; the real label is put back afterwards. */
const BLANK = '\u200b';
/** Card shapes that share one size with their siblings; groups, text, lines and images keep their own. */
const SIZED_KINDS: ReadonlySet<DiagramNode['kind']> = new Set(['process', 'decision', 'hexagon', 'terminator', 'document']);

export interface TidyOptions {
  /** One of the user's looks; read from the shapes when omitted. */
  look?: DiagramLook | undefined;
  /** Give every shape the look's own size and appearance, not just a new position. */
  restyle?: boolean | undefined;
  /** Tidy only these shapes (and everything inside them); the rest of the page stays where it is. */
  nodeIds?: readonly string[] | undefined;
  /** Where the tidied shapes start; their current top-left corner when omitted. */
  origin?: { x: number; y: number } | undefined;
}

export const isDiagramLook = (v: unknown): v is DiagramLook => typeof v === 'string' && (DIAGRAM_LOOKS as readonly string[]).includes(v);

const corner = (nodes: readonly DiagramNode[]): { x: number; y: number } => ({ x: Math.min(...nodes.map(n => n.x)), y: Math.min(...nodes.map(n => n.y)) });

/**
 * Re-lays out a page (or part of it) with the same engine and rules Ariadne draws with: each sibling group is read as the
 * grid it is closest to, then rebuilt aligned, evenly spaced, with consistent sizes and cards that fill their panels.
 * Every shape and connector keeps its identity, text and links; connectors to shapes outside the tidied part re-route.
 */
export function tidyDiagram(page: DiagramDocument, options: TidyOptions = {}): DiagramDocument {
  const byId = new Map(page.nodes.map(n => [n.id, n]));
  const chosen = (options.nodeIds ?? []).filter(id => byId.has(id));
  const scope = new Set(chosen.length > 0 ? chosen : page.nodes.map(n => n.id));
  // Everything inside a chosen group moves with it.
  for (let grew = true; grew;) {
    grew = false;
    for (const n of page.nodes) if (n.parentId !== null && scope.has(n.parentId) && !scope.has(n.id)) { scope.add(n.id); grew = true; }
  }
  if (scope.size < MIN_TIDY_SHAPES) throw new ValidationError('Select at least two shapes, or a group with shapes in it, to tidy.');
  if (scope.size > MAX_TIDY_SHAPES) throw new ValidationError(`Tidy works on up to ${MAX_TIDY_SHAPES.toString()} shapes at a time. Select part of the page.`);
  const locked = page.nodes.find(n => scope.has(n.id) && n.locked === true);
  if (locked !== undefined) throw new ValidationError(`"${locked.label.trim() || 'A shape'}" is locked. Unlock it, or leave it out of the selection, to tidy.`);

  const inScope = page.nodes.filter(n => scope.has(n.id));
  const roots = new Map(inScope.filter(n => n.parentId === null || !scope.has(n.parentId)).map(n => [n.id, n.parentId]));
  // Cards of one kind side by side in the same group are made one size (the largest), so the tidied group is consistent.
  const sized = new Map<string, { width: number; height: number }>();
  for (const n of inScope) {
    if (!SIZED_KINDS.has(n.kind)) continue;
    const key = `${roots.has(n.id) ? '' : n.parentId ?? ''}|${n.kind}`;
    const size = sized.get(key);
    sized.set(key, { width: Math.max(size?.width ?? 0, n.width), height: Math.max(size?.height ?? 0, n.height) });
  }
  const sizeOf = (n: DiagramNode): DiagramNode => {
    if (!SIZED_KINDS.has(n.kind)) return n;
    const size = sized.get(`${roots.has(n.id) ? '' : n.parentId ?? ''}|${n.kind}`);
    return size === undefined ? n : { ...n, ...size };
  };
  const sub: DiagramDocument = {
    ...page,
    nodes: inScope.map(n => sizeOf(roots.has(n.id) ? { ...n, parentId: null } : n)),
    edges: page.edges.filter(e => scope.has(e.sourceId) && scope.has(e.targetId)),
  };
  const look = options.look ?? diagramLook(sub);
  const read = styleExample({ id: 'tidy', title: 'Tidy', project: null, revision: 0, document: sub, look, inScope: true });
  const planned = (read['nodes'] as Array<Record<string, unknown>>).map((n, i) => ({
    ...n, originalId: sub.nodes[i]!.id, label: typeof n['label'] === 'string' && n['label'].trim() !== '' ? n['label'] : BLANK,
  }));
  let built: DiagramDocument;
  try {
    const plan = parseDiagramPlan({ ...read, title: 'Tidy', description: '', look, redraw: options.restyle === true, modelledOn: [], legend: [], nodes: planned }, true);
    built = buildDesignedDiagram(plan, sub);
  } catch (err) {
    if (err instanceof ValidationError) throw new ValidationError(`This could not be tidied automatically: ${err.message.replace(/^Ariadne /, 'the layout ')}`);
    throw err;
  }

  const from = corner(built.nodes);
  const to = options.origin ?? corner(inScope);
  const dx = Math.round(to.x - from.x);
  const dy = Math.round(to.y - from.y);
  const tidied = new Map(built.nodes.map(n => {
    const before = byId.get(n.id)!;
    return [n.id, { ...n, label: before.label, x: n.x + dx, y: n.y + dy, parentId: roots.has(n.id) ? roots.get(n.id)! : n.parentId }];
  }));
  const routed = new Map(built.edges.map(e => [e.id, { ...e, waypoints: e.waypoints.map(p => ({ x: p.x + dx, y: p.y + dy })) }]));
  return {
    ...page,
    nodes: page.nodes.map(n => tidied.get(n.id) ?? n),
    // A connector the layout merged into a two-way one, or one leaving the tidied part, keeps its ends and re-routes.
    edges: page.edges.map(e => routed.get(e.id) ?? (scope.has(e.sourceId) || scope.has(e.targetId) ? { ...e, waypoints: [] } : e)),
  };
}
