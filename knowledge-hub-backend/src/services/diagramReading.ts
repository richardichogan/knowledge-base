import type { DiagramDocument, DiagramEdge, DiagramNode } from '../types/diagram.js';
import type { DiagramLook } from './diagramDesigner.js';

/**
 * Reading a saved diagram the way Ariadne composes one: which of the user's looks it uses, and the grid plan
 * (rows, columns, spans, panels, colours) that would draw it. Pure, so the editor's tidy can share it.
 */

const AGENTIC_STEPS = 3;
const PANEL_GROUPS = 3;
const PANEL_CONNECTOR_SHARE = 0.4;
/** Reading a saved diagram as a plan: edges this close share a row or column, and text this large is a title or a heading. */
const GRID_TOLERANCE = 40;
const BOUNDARY_SLACK = 4;
const TITLE_FONT = 30;
const HEADING_FONT = 20;
const HALF = 0.5;

export interface DiagramSource { id: string; title: string; project: string | null; revision: number; document: DiagramDocument }
const STROKE_COLOURS: Record<string, string> = {
  '#0f62fe': 'blue', '#78a9ff': 'blue', '#198038': 'green', '#24a148': 'green', '#6fdc8c': 'green',
  '#b28600': 'yellow', '#f1c21b': 'yellow', '#da1e28': 'red', '#fa4d56': 'red', '#ff8389': 'red', '#8a3ffc': 'purple', '#be95ff': 'purple',
};
const ROLE_HEADERS = ['human', 'agent', 'pipeline', 'system'];
const CARD_KINDS: readonly DiagramNode['kind'][] = ['process', 'document', 'hexagon', 'terminator'];
const GROUP_KINDS: readonly DiagramNode['kind'][] = ['container', 'swimlane'];
const EDGE_ROLES: Record<string, string> = { conditional_flow: 'conditional', supporting_flow: 'supporting', dependency: 'supporting', control: 'control' };

/** Which of the user's three looks a saved diagram uses, from what is in it. */
export function diagramLook(document: DiagramDocument): DiagramLook {
  const nodes = document.nodes;
  if (document.diagramType === 'ai-flow' || nodes.filter(n => n.flow?.stepType !== undefined).length >= AGENTIC_STEPS) return 'agentic';
  const groups = nodes.filter(n => n.kind === 'container').length;
  return groups >= PANEL_GROUPS && document.edges.length < nodes.length * PANEL_CONNECTOR_SHARE ? 'architecture' : 'process';
}

export interface DiagramExample extends DiagramSource {
  look: DiagramLook;
  /** False for a diagram outside this conversation's workstream boundary: its styling is shown, its words are not. */
  inScope: boolean;
}

/** The border colour a shape is drawn with, by name; the editor draws its earlier dark cards and its default cards in their own colours. */
function borderColour(n: DiagramNode): string {
  const stroke = n.stroke.toLowerCase();
  if (stroke === '#f4f4f4') return 'black';
  if (stroke === '#161616') return CARD_KINDS.includes(n.kind) && ['none', '#ffffff'].includes(n.fill.toLowerCase()) ? 'grey' : 'black';
  return STROKE_COLOURS[stroke] ?? 'grey';
}

/** The starts of the rows or columns a group of siblings sits in: edges closer than the tolerance share one. */
function trackStarts(values: number[]): number[] {
  const starts: number[] = [];
  for (const value of [...values].sort((a, b) => a - b)) {
    if (starts.length === 0 || value - starts[starts.length - 1]! > GRID_TOLERANCE) starts.push(value);
  }
  return starts;
}

/**
 * One of the user's exemplars as the plan that would draw it: the same rows, columns, spans, panels and colours she
 * submits, so she can follow how it is composed shape for shape. A box the user drew round other shapes is their panel.
 */
export function styleExample(item: DiagramExample): Record<string, unknown> {
  const { nodes, edges } = item.document;
  const ref = new Map(nodes.map((n, i) => [n.id, `s${i + 1}`]));
  const inside = (inner: DiagramNode, outer: DiagramNode): boolean => inner.id !== outer.id
    && inner.x >= outer.x - BOUNDARY_SLACK && inner.y >= outer.y - BOUNDARY_SLACK
    && inner.x + inner.width <= outer.x + outer.width + BOUNDARY_SLACK && inner.y + inner.height <= outer.y + outer.height + BOUNDARY_SLACK
    && inner.width * inner.height < outer.width * outer.height;
  // A box drawn behind other shapes without owning them still groups them.
  const holder = new Map<string, string | null>(nodes.map(n => {
    const around = nodes.filter(m => m.parentId === n.parentId && (m.kind === 'process' || GROUP_KINDS.includes(m.kind)) && inside(n, m))
      .sort((a, b) => a.width * a.height - b.width * b.height)[0];
    return [n.id, around?.id ?? n.parentId];
  }));
  const holds = new Set([...holder.values()].filter((id): id is string => id !== null));
  const byId = new Map(nodes.map(n => [n.id, n]));
  // Steps in a flow sit on shared centrelines whatever their size; panels are read by their edges, which is what makes one span another.
  const flow = item.look !== 'architecture';
  const laned = (id: string | null): boolean => id !== null && byId.get(id)?.kind === 'swimlane';
  const cells = new Map<string, { row: number; column: number; rowSpan: number; columnSpan: number }>();
  for (const parent of new Set(holder.values())) {
    const siblings = nodes.filter(n => holder.get(n.id) === parent);
    // Lanes share one time axis, so the columns of every lane beside this one are read together.
    const sharing = laned(parent) ? nodes.filter(n => laned(holder.get(n.id) ?? null) && holder.get(holder.get(n.id)!) === holder.get(parent!)) : siblings;
    const columns = trackStarts(sharing.map(n => flow ? n.x + n.width * HALF : n.x));
    const rows = trackStarts(siblings.map(n => flow ? n.y + n.height * HALF : n.y));
    const taken = new Set<string>();
    const covered = (cell: { row: number; column: number; rowSpan: number; columnSpan: number }): string[] => Array.from(
      { length: cell.rowSpan * cell.columnSpan }, (_, i) => `${cell.row + Math.floor(i / cell.columnSpan)}:${cell.column + i % cell.columnSpan}`);
    for (const n of siblings) {
      // Starts are in order, so the last one at or before an edge is found by counting.
      const track = (starts: number[], from: number, size: number): [number, number] => {
        const first = Math.max(0, starts.filter(start => start <= from).length - 1);
        return [first, Math.max(1, starts.filter(start => start < from + size - GRID_TOLERANCE).length - first)];
      };
      const [column, columnSpan] = flow ? track(columns, n.x + n.width * HALF, 0) : track(columns, n.x, n.width);
      const [row, rowSpan] = flow ? track(rows, n.y + n.height * HALF, 0) : track(rows, n.y, n.height);
      let cell = { row, column, rowSpan, columnSpan };
      // Shapes that overlap as drawn are read as one cell each, side by side.
      if (covered(cell).some(key => taken.has(key))) cell = { row, column, rowSpan: 1, columnSpan: 1 };
      while (covered(cell).some(key => taken.has(key))) cell = { ...cell, column: cell.column + 1 };
      for (const key of covered(cell)) taken.add(key);
      cells.set(n.id, cell);
    }
  }
  const role = (n: DiagramNode): string | undefined => {
    const header = n.header?.trim().toLowerCase();
    return header !== undefined && ROLE_HEADERS.includes(header) ? header : undefined;
  };
  const edgeRole = (e: DiagramEdge): string | undefined => e.flow !== undefined ? EDGE_ROLES[e.flow.edgeType] : e.dashed ? 'supporting' : undefined;
  return {
    id: item.id, look: item.look,
    ...(item.inScope ? { title: item.title } : {}),
    purpose: item.inScope
      ? 'Reference diagram metadata: composition, structure and visible text.'
      : 'Reference diagram metadata from another workstream: structure and style metadata only; visible text is withheld.',
    nodes: nodes.map(n => {
      const cell = cells.get(n.id)!;
      const colour = n.kind === 'decision' ? 'grey' : borderColour(n);
      return {
        key: ref.get(n.id), kind: holds.has(n.id) && !GROUP_KINDS.includes(n.kind) ? 'container' : n.kind,
        ...(item.inScope ? { label: n.label } : { labelChars: n.label.length }),
        parent: holder.get(n.id) === null ? null : ref.get(holder.get(n.id)!), row: cell.row, column: cell.column,
        ...(cell.rowSpan > 1 ? { rowSpan: cell.rowSpan } : {}), ...(cell.columnSpan > 1 ? { columnSpan: cell.columnSpan } : {}),
        ...(colour !== 'grey' ? { colour } : {}),
        ...(role(n) !== undefined ? { role: role(n) } : {}),
        ...(n.flow?.stepType !== undefined ? { stepType: n.flow.stepType } : {}),
        ...(typeof n.icon === 'string' ? { icon: n.icon } : {}),
        ...(n.calloutType !== undefined ? { callout: n.calloutType } : {}),
        ...(n.kind === 'text' && n.fontSize >= HEADING_FONT ? { textSize: n.fontSize >= TITLE_FONT ? 'title' : 'heading' } : {}),
        ...(n.description !== undefined && n.description.trim() !== '' ? { hasDescription: true } : {}),
      };
    }),
    edges: edges.map(e => ({
      from: ref.get(e.sourceId), to: ref.get(e.targetId),
      ...(e.label === '' ? {} : item.inScope ? { label: e.label } : { labelled: true }),
      ...(edgeRole(e) !== undefined ? { role: edgeRole(e) } : {}),
      ...(e.arrows === 'both' ? { twoWay: true } : {}),
    })),
    // What each border colour means in this diagram: the same kind of thing takes the same colour in a new one.
    legend: (item.document.legend?.entries ?? []).flatMap(entry => {
      const colour = entry.colour.toLowerCase() === '#161616' ? 'black' : STROKE_COLOURS[entry.colour.toLowerCase()];
      return colour === undefined || !entry.label.trim() ? [] : [{ colour, ...(item.inScope ? { label: entry.label } : {}) }];
    }),
    footnotes: item.document.footnotes?.length ?? 0,
  };
}
