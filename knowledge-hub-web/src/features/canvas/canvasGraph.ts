/**
 * features/canvas/canvasGraph.ts — pure canvas logic, no React:
 *   - connection types (presets, colours, direction)
 *   - applyOps: the same changes the server applies (so edits show instantly)
 *   - inverseOps: the changes that undo a batch
 *   - mindMapLayout: balance measured branches on either side of the centre
 */
import type { CanvasEdgeApi, CanvasFullApi, CanvasNodeApi, MapOp } from '../../services/api';
import { canvasCardTier } from './canvasStyle';

export type GraphState = Pick<CanvasFullApi, 'nodes' | 'edges'>;
export interface Point { x: number; y: number }
export interface Size { w: number; h: number }

// ── Connection types ──────────────────────────────────────────────────────────

/** `colour` is for dark surfaces (side panel); `sheet` is the same hue for the light canvas sheet. */
export interface LinkTypeStyle { colour: string; sheet: string; directed: boolean; dashed: boolean }

export const LINK_TYPES: Record<string, LinkTypeStyle> = {
  related:      { colour: '#8d8d8d', sheet: '#a8a8a8', directed: false, dashed: false },
  supports:     { colour: '#42be65', sheet: '#198038', directed: true,  dashed: false },
  contradicts:  { colour: '#fa4d56', sheet: '#da1e28', directed: true,  dashed: true },
  'depends on': { colour: '#f1c21b', sheet: '#b28600', directed: true,  dashed: false },
  'part of':    { colour: '#4589ff', sheet: '#0f62fe', directed: true,  dashed: false },
  'leads to':   { colour: '#be95ff', sheet: '#8a3ffc', directed: true,  dashed: false },
  'example of': { colour: '#3ddbd9', sheet: '#007d79', directed: true,  dashed: true },
};
export const DEFAULT_LINK_TYPE = 'related';
const CUSTOM_LINK_STYLE: LinkTypeStyle = { colour: '#ff7eb6', sheet: '#d02670', directed: true, dashed: false };

export function linkStyle(type: string): LinkTypeStyle {
  return LINK_TYPES[type] ?? CUSTOM_LINK_STYLE;
}

// ── Changes ───────────────────────────────────────────────────────────────────

function newNode(op: Extract<MapOp, { op: 'add' }>, canvasId: string): CanvasNodeApi {
  const placed = op.x !== undefined && op.y !== undefined;
  return {
    id: op.id, canvasId, nodeType: op.nodeType ?? (op.refType !== undefined ? 'hub_ref' : 'text'),
    refType: op.refType ?? null, refId: op.refId ?? null, label: op.label ?? '', body: op.body ?? null,
    url: op.url ?? null, tags: op.tags ?? null,
    cardType: op.cardType !== undefined && op.cardType !== '' ? op.cardType : null,
    footnote: op.footnote !== undefined && op.footnote.trim() !== '' ? op.footnote.trim() : null,
    style: op.style ?? null, branch: op.branch ?? null,
    collapsed: op.collapsed === true, x: op.x ?? 0, y: op.y ?? 0, placed, createdAt: new Date().toISOString(),
  };
}

function newEdge(id: string, sourceId: string, targetId: string, type: string | undefined, label: string | undefined, canvasId: string, branchChildId: string | null = null): CanvasEdgeApi {
  return {
    id, canvasId, sourceId, targetId, branchChildId, type: type !== undefined && type.trim() !== '' ? type.trim().toLowerCase() : DEFAULT_LINK_TYPE,
    label: label !== undefined && label.trim() !== '' ? label.trim() : null, createdAt: new Date().toISOString(),
  };
}

function applyOne(state: GraphState, op: MapOp, canvasId: string): GraphState {
  const { nodes, edges } = state;
  switch (op.op) {
    case 'add': {
      if (nodes.some((n) => n.id === op.id)) return state;
      const topicOrder = op.topicOrder ?? (nodes.at(-1)?.topicOrder ?? nodes.length) + 1;
      const added = { ...newNode(op, canvasId), topicOrder };
      const index = nodes.findIndex(n => (n.topicOrder ?? 0) > topicOrder);
      const next = { nodes: index < 0 ? [...nodes, added] : [...nodes.slice(0, index), added, ...nodes.slice(index)], edges };
      if (op.connectTo === undefined || !nodes.some((n) => n.id === op.connectTo?.nodeId)) return next;
      return { nodes: next.nodes, edges: [...edges, newEdge(op.connectTo.edgeId, op.connectTo.nodeId, op.id, op.connectTo.type, undefined, canvasId, op.id)] };
    }
    case 'update':
      return {
        nodes: nodes.map((n) => (n.id !== op.id ? n : {
          ...n,
          ...(op.label !== undefined && { label: op.label }),
          ...(op.body !== undefined && { body: op.body.trim() === '' ? null : op.body }),
          ...(op.cardType !== undefined && { cardType: op.cardType === '' ? null : op.cardType }),
          ...(op.footnote !== undefined && { footnote: op.footnote.trim() === '' ? null : op.footnote.trim() }),
          ...(op.collapsed !== undefined && { collapsed: op.collapsed }),
          ...(op.style !== undefined && { style: op.style }),
          ...(op.branch !== undefined && { branch: op.branch }),
        })),
        edges,
      };
    case 'order': {
      const byId = new Map(nodes.map(n => [n.id, n]));
      const ordered = new Set(op.ids);
      let index = 0;
      return { nodes: nodes.map((n, i) => {
        if (!ordered.has(n.id)) return n;
        const replacement = byId.get(op.ids[index++]!);
        if (!replacement) throw new Error('The sibling list changed. Reload the map.');
        return { ...replacement, topicOrder: n.topicOrder ?? i + 1 };
      }), edges };
    }
    case 'position':
      return { nodes: nodes.map((n) => (n.id === op.id ? { ...n, x: op.x, y: op.y, placed: true } : n)), edges };
    case 'delete':
      return { nodes: nodes.filter((n) => n.id !== op.id), edges: edges.filter((e) => e.sourceId !== op.id && e.targetId !== op.id) };
    case 'link':
      if (edges.some((e) => e.id === op.id) || op.sourceId === op.targetId) return state;
      return { nodes, edges: [...edges, newEdge(op.id, op.sourceId, op.targetId, op.type, op.label, canvasId, op.branchChildId)] };
    case 'reparent':
      if (op.previousParentId === null) {
        return { nodes, edges: [...edges, newEdge(op.edgeId, op.parentId, op.id, DEFAULT_LINK_TYPE, undefined, canvasId, op.id)] };
      }
      return { nodes, edges: edges.map(e => e.id !== op.edgeId ? e : {
        ...e, sourceId: e.sourceId === op.id ? op.id : op.parentId, targetId: e.targetId === op.id ? op.id : op.parentId,
      }) };
    case 'update_link':
      return {
        nodes,
        edges: edges.map((e) => (e.id !== op.id ? e : {
          ...e,
          ...(op.type !== undefined && { type: op.type.trim() === '' ? DEFAULT_LINK_TYPE : op.type.trim().toLowerCase() }),
          ...(op.label !== undefined && { label: op.label.trim() === '' ? null : op.label.trim() }),
        })),
      };
    case 'unlink':
      return { nodes, edges: edges.filter((e) => e.id !== op.id) };
  }
}

export function applyOps(state: GraphState, ops: MapOp[], canvasId: string): GraphState {
  return ops.reduce((s, op) => applyOne(s, op, canvasId), state);
}

function relinkOp(e: CanvasEdgeApi): MapOp {
  return { op: 'link', id: e.id, sourceId: e.sourceId, targetId: e.targetId, type: e.type,
    ...(e.branchChildId !== null && { branchChildId: e.branchChildId }), ...(e.label !== null && { label: e.label }) };
}

export function copyTopic(n: CanvasNodeApi, id: string): Extract<MapOp, { op: 'add' }> {
  return {
    op: 'add', id, label: n.label ?? '', nodeType: n.nodeType,
    ...(n.body !== null && { body: n.body }), ...(n.url !== null && { url: n.url }), ...(n.tags !== null && { tags: n.tags }),
    ...(n.cardType !== null && { cardType: n.cardType }), ...(n.footnote !== null && { footnote: n.footnote }), ...(n.collapsed && { collapsed: true }),
    ...(n.style && { style: n.style }), ...(n.branch && { branch: n.branch }),
    ...(n.refType !== null && n.refId !== null && { refType: n.refType, refId: n.refId }),
    ...(n.placed && { x: n.x, y: n.y }),
  };
}

/** The changes that undo `ops`, given the state before they were applied. */
export function inverseOps(before: GraphState, ops: MapOp[], canvasId: string): MapOp[] {
  const inverses: MapOp[][] = [];
  let state = before;
  for (const op of ops) {
    switch (op.op) {
      case 'add': inverses.push([{ op: 'delete', id: op.id }]); break;
      case 'update': {
        const n = state.nodes.find((x) => x.id === op.id);
        if (n !== undefined) {
          inverses.push([{
            op: 'update', id: n.id,
            ...(op.label !== undefined && { label: n.label ?? '' }),
            ...(op.body !== undefined && { body: n.body ?? '' }),
            ...(op.cardType !== undefined && { cardType: n.cardType ?? '' }),
            ...(op.footnote !== undefined && { footnote: n.footnote ?? '' }),
            ...(op.collapsed !== undefined && { collapsed: n.collapsed }),
            ...(op.style !== undefined && { style: n.style ?? null }),
            ...(op.branch !== undefined && { branch: n.branch ?? null }),
          }]);
        }
        break;
      }
      case 'order': {
        const ordered = new Set(op.ids);
        inverses.push([{ op: 'order', ids: state.nodes.filter(n => ordered.has(n.id)).map(n => n.id) }]);
        break;
      }
      case 'position': {
        const n = state.nodes.find((x) => x.id === op.id);
        if (n !== undefined) inverses.push([{ op: 'position', id: n.id, x: n.x, y: n.y }]);
        break;
      }
      case 'delete': {
        const n = state.nodes.find((x) => x.id === op.id);
        if (n !== undefined) {
          inverses.push([
            { ...copyTopic(n, n.id), ...(n.topicOrder !== undefined && { topicOrder: n.topicOrder }) },
            ...state.edges.filter((e) => e.sourceId === n.id || e.targetId === n.id).map(relinkOp),
          ]);
        }
        break;
      }
      case 'link': inverses.push([{ op: 'unlink', id: op.id }]); break;
      case 'reparent':
        inverses.push([op.previousParentId === null ? { op: 'unlink', id: op.edgeId }
          : { ...op, parentId: op.previousParentId, previousParentId: op.parentId }]);
        break;
      case 'update_link': {
        const e = state.edges.find((x) => x.id === op.id);
        if (e !== undefined) inverses.push([{ op: 'update_link', id: e.id, type: e.type, label: e.label ?? '' }]);
        break;
      }
      case 'unlink': {
        const e = state.edges.find((x) => x.id === op.id);
        if (e !== undefined) inverses.push([relinkOp(e)]);
        break;
      }
    }
    state = applyOne(state, op, canvasId);
  }
  return inverses.reverse().flat();
}

export function connectedIds(edges: CanvasEdgeApi[], id: string): string[] {
  return edges.flatMap((e) => (e.sourceId === id ? [e.targetId] : e.targetId === id ? [e.sourceId] : []));
}

export function branchMove(state: GraphState, id: string, parentId: string): MapOp | null {
  const root = state.nodes[0];
  if (!root || root.id === id || id === parentId) return null;
  const tree = cardTree(state.nodes, state.edges, root.id);
  if (!tree.depth.has(id) || !tree.depth.has(parentId)) return null;
  const edge = state.edges.find(e => e.branchChildId === id);
  const previousParentId = edge ? tree.parent.get(id) ?? null : null;
  if (previousParentId === parentId || descendants(tree, id).includes(parentId)) return null;
  return { op: 'reparent', id, parentId, previousParentId, edgeId: edge?.id ?? crypto.randomUUID() };
}

export function prepareBranchChanges(state: GraphState, ops: MapOp[]): MapOp[] {
  const expand = new Set(ops.flatMap(op => op.op === 'add' && op.connectTo ? [op.connectTo.nodeId] : op.op === 'reparent' ? [op.parentId] : []));
  return [...state.nodes.filter(n => n.collapsed && expand.has(n.id)).map(n => ({ op: 'update' as const, id: n.id, collapsed: false })), ...ops];
}

// ── Placement ─────────────────────────────────────────────────────────────────

export const CARD_W = 240;
export const CARD_H = 96;
export const IDEA_W = 190;
export const IDEA_H = 56;

export function estimateSize(node: Pick<CanvasNodeApi, 'refType'>, depth = 1): Size {
  return { w: canvasCardTier(depth).width, h: node.refType !== null ? CARD_H : IDEA_H };
}

export function branchPath(a: Point, as: Size, b: Point, bs: Size, endGap = 0, fromLine = false, toLine = false): { d: string; mid: Point } {
  const horizontal = Math.abs(b.x - a.x) >= (as.w + bs.w) / 2;
  if (horizontal) {
    const s = b.x > a.x ? 1 : -1;
    const x0 = a.x + (s * as.w) / 2;
    const x1 = b.x - s * (bs.w / 2 + endGap);
    const xm = (a.x + (s * as.w) / 2 + b.x - (s * bs.w) / 2) / 2;
    const y0 = a.y + (fromLine ? as.h / 2 : 0);
    const y1 = b.y + (toLine ? bs.h / 2 : 0);
    const mid = { x: xm, y: (y0 + y1) / 2 };
    return { d: `M${x0},${y0} C${xm},${y0} ${xm},${y1} ${x1},${y1}`, mid };
  }
  const s = b.y > a.y ? 1 : -1;
  const y0 = a.y + (s * as.h) / 2;
  const y1 = b.y - s * (bs.h / 2 + endGap);
  const ym = (a.y + (s * as.h) / 2 + b.y - (s * bs.h) / 2) / 2;
  const mid = { x: (a.x + b.x) / 2, y: ym };
  return { d: `M${a.x},${y0} C${a.x},${ym} ${b.x},${ym} ${b.x},${y1}`, mid };
}

const TREE_BRANCH_GAP = 88;
const TREE_CARD_GAP = 32;
export const BRANCH_COLOURS = ['#007d79', '#0f62fe', '#8a3ffc', '#d02670', '#198038', '#ba4e00', '#0072c3', '#9f1853'];

export interface CardTree {
  parent: Map<string, string>;
  children: Map<string, string[]>;
  depth: Map<string, number>;
  colour: Map<string, string>;
}

export function branchWidth(depth: number): number {
  return depth === 1 ? 4 : depth === 2 ? 2.75 : depth === 3 ? 2 : 1.5;
}

export function connectionStyle(edge: CanvasEdgeApi, tree: CardTree | null): LinkTypeStyle & { width: number } {
  const base = linkStyle(edge.type);
  const child = edge.branchChildId;
  if (!child || !tree) return { ...base, dashed: true, width: 1.5 };
  const depth = tree.depth.get(child) ?? 1;
  return { ...base, sheet: tree.colour.get(child) ?? base.sheet, width: branchWidth(depth) };
}

/** Only structural edges determine ancestry. Detached groups participate in layout without inventing connections. */
export function cardTree(nodes: CanvasNodeApi[], edges: CanvasEdgeApi[], rootId: string): CardTree {
  const parent = new Map<string, string>();
  const children = new Map(nodes.map(n => [n.id, [] as string[]]));
  const depth = new Map<string, number>([[rootId, 0]]);
  const colour = new Map<string, string>();
  const overrides = new Map(nodes.map(n => [n.id, n.branch?.colour]));
  const centreColour = overrides.get(rootId);
  if (centreColour) colour.set(rootId, centreColour);
  for (const e of edges) {
    const child = e.branchChildId;
    if (!child || child === rootId) continue;
    parent.set(child, child === e.sourceId ? e.targetId : e.sourceId);
  }
  for (const n of nodes) {
    if (n.id === rootId) continue;
    const p = parent.get(n.id) ?? rootId;
    parent.set(n.id, p);
    children.get(p)?.push(n.id);
  }
  const queue = [rootId];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!;
    for (const [index, child] of (children.get(id) ?? []).entries()) {
      depth.set(child, (depth.get(id) ?? 0) + 1);
      colour.set(child, overrides.get(child) ?? colour.get(id) ?? BRANCH_COLOURS[index % BRANCH_COLOURS.length]!);
      queue.push(child);
    }
  }
  return { parent, children, depth, colour };
}

/** Every card below `id` in the tree. */
export function descendants(tree: CardTree, id: string): string[] {
  const out: string[] = [];
  const walk = (at: string): void => { for (const k of tree.children.get(at) ?? []) { out.push(k); walk(k); } };
  walk(id);
  return out;
}

/** Cards hidden because a card above them is collapsed. */
export function hiddenCards(nodes: CanvasNodeApi[], tree: CardTree): Set<string> {
  const hidden = new Set<string>();
  for (const n of nodes) if (n.collapsed && tree.depth.get(n.id) !== 0) for (const d of descendants(tree, n.id)) hidden.add(d);
  return hidden;
}

export function branchBadge(n: CanvasNodeApi): string {
  const marker = n.branch?.marker;
  return [n.branch?.priority && `P${n.branch.priority}`, marker && { flag: 'Flag', question: 'Question', done: 'Done' }[marker]].filter(Boolean).join(' · ');
}

const FRAME_PADDING = 12;
const SUMMARY_LINE = 18;

function summaryLines(n: CanvasNodeApi, width: number): string[] {
  const text = n.branch?.summary?.trim();
  if (!text) return [];
  const lines: string[] = [];
  const limit = Math.max(1, Math.floor(width / 8));
  let line = '';
  for (const word of text.split(/\s+/)) {
    if (line && line.length + 1 + word.length > limit) { lines.push(line); line = ''; }
    line = line ? `${line} ${word}` : word;
    while (line.length > limit) { lines.push(line.slice(0, limit)); line = line.slice(limit); }
  }
  if (line) lines.push(line);
  return lines;
}

/** Measure whole subtrees first, then centre each parent on its stack of children. */
function branchLayout(nodes: CanvasNodeApi[], tree: CardTree, sizeOf: (n: CanvasNodeApi) => Size) {
  const sizes = new Map(nodes.map(n => [n.id, sizeOf(n)]));
  const extra = new Map(nodes.map(n => {
    const lines = summaryLines(n, sizes.get(n.id)!.w);
    return [n.id, { pad: n.branch?.boundary ? FRAME_PADDING : 0, footer: lines.length ? lines.length * SUMMARY_LINE + FRAME_PADDING : 0 }];
  }));
  const hidden = hiddenCards(nodes, tree);
  const kids = (id: string): string[] => (tree.children.get(id) ?? []).filter(k => !hidden.has(k));
  const spans = new Map<string, number>();
  const stack = (ids: string[]): number => ids.reduce((sum, id) => sum + span(id), 0) + Math.max(0, ids.length - 1) * TREE_CARD_GAP;
  function span(id: string): number {
    const { pad, footer } = extra.get(id)!;
    const height = spans.get(id) ?? (Math.max(sizes.get(id)!.h, stack(kids(id))) + 2 * pad + footer);
    spans.set(id, height);
    return height;
  }
  function place(parent: string, anchor: Point, ids: string[], side: number, result: Map<string, Point>): void {
    let y = anchor.y - stack(ids) / 2;
    for (const id of ids) {
      const x = anchor.x + side * (TREE_BRANCH_GAP + (sizes.get(parent)!.w + sizes.get(id)!.w) / 2);
      const point = { x, y: y + (span(id) - extra.get(id)!.footer) / 2 };
      result.set(id, point);
      place(id, point, kids(id), side, result);
      y += span(id) + TREE_CARD_GAP;
    }
  }
  return { kids, span, place };
}

export function mindMapLayout(nodes: CanvasNodeApi[], edges: CanvasEdgeApi[], sizeOf: (n: CanvasNodeApi) => Size): Map<string, Point> {
  const root = nodes[0];
  const result = new Map<string, Point>();
  if (!root) return result;
  const tree = cardTree(nodes, edges, root.id);
  const { kids, span, place } = branchLayout(nodes, tree, sizeOf);
  const branches = kids(root.id);
  // A contiguous split keeps sibling order meaningful even when the two sides differ in height.
  const total = branches.reduce((sum, id) => sum + span(id) + TREE_CARD_GAP, 0);
  let split = 0;
  let used = 0;
  for (const id of branches) {
    const next = used + span(id) + TREE_CARD_GAP;
    if (split && Math.abs(total - 2 * next) >= Math.abs(total - 2 * used)) break;
    used = next;
    split++;
  }
  result.set(root.id, { x: root.x, y: root.y });
  place(root.id, root, branches.slice(0, split), 1, result);
  place(root.id, root, branches.slice(split), -1, result);
  return result;
}

export function branchFrames(nodes: CanvasNodeApi[], tree: CardTree | null, sizeOf: (n: CanvasNodeApi) => Size) {
  const frames: { id: string; x: number; y: number; w: number; h: number; colour: string; boundary: boolean; lines: string[]; textY: number }[] = [];
  if (!tree) return frames;
  const visible = new Map(nodes.map(n => [n.id, n]));
  function bounds(node: CanvasNodeApi) {
    const size = sizeOf(node);
    let x = node.x - size.w / 2;
    let y = node.y - size.h / 2;
    let right = x + size.w;
    let bottom = y + size.h;
    for (const child of tree!.children.get(node.id) ?? []) {
      const n = visible.get(child);
      if (!n) continue;
      const b = bounds(n);
      x = Math.min(x, b.x); y = Math.min(y, b.y);
      right = Math.max(right, b.right); bottom = Math.max(bottom, b.bottom);
    }
    const lines = summaryLines(node, size.w);
    const textY = bottom + FRAME_PADDING;
    if (lines.length) bottom = textY + lines.length * SUMMARY_LINE;
    const boundary = node.branch?.boundary === true;
    if (boundary) { x -= FRAME_PADDING; y -= FRAME_PADDING; right += FRAME_PADDING; bottom += FRAME_PADDING; }
    if (boundary || lines.length) frames.push({ id: node.id, x, y, w: right - x, h: bottom - y, colour: tree!.colour.get(node.id) ?? '#007d79', boundary, lines, textY });
    return { x, y, right, bottom };
  }
  for (const n of nodes) if (!visible.has(tree.parent.get(n.id) ?? '')) bounds(n);
  return frames.reverse();
}

/** The canvas as Markdown (copy / export). */
export function canvasMarkdown(title: string, nodes: CanvasNodeApi[], edges: CanvasEdgeApi[]): string {
  const name = new Map(nodes.map((n) => [n.id, n.label ?? 'Untitled']));
  return [
    `# ${title}`, '', '## Cards',
    ...nodes.map((n) => `- **${n.label ?? 'Untitled'}**${n.body !== null && n.body.trim() !== '' ? ` — ${n.body}` : ''}`),
    '', '## Connections',
    ...(edges.length === 0 ? ['- none'] : edges.map((e) => `- ${name.get(e.sourceId) ?? '?'} → *${e.type}* → ${name.get(e.targetId) ?? '?'}${e.label !== null ? ` (${e.label})` : ''}`)),
  ].join('\n');
}
