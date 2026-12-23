import { randomUUID } from 'node:crypto';
import type { LlmToolDefinition } from '../ai/foundryClient.js';
import {
  AI_FLOW_STEP_KINDS, AI_FLOW_STEP_TYPES, DIAGRAM_CALLOUT_TYPES, DIAGRAM_ICON_KINDS, DIAGRAM_ICON_NAMES, emptyDiagram,
  type AiFlowEdgeType, type AiFlowStepType, type DiagramCalloutType, type DiagramDocument, type DiagramEdge, type DiagramFootnote, type DiagramIconName,
  type DiagramKind, type DiagramNode, type DiagramPoint, type DiagramPort,
} from '../types/diagram.js';
import { ValidationError } from '../types/errors.js';
import { EDGE_STYLES, STEP_STYLES } from './aiFlow.js';
import { validateDiagramDocument } from './diagramValidation.js';

const KINDS = ['process', 'decision', 'hexagon', 'terminator', 'document', 'text', 'container', 'swimlane', 'image', 'arrow', 'line'] as const;
/** Shapes that may carry no words: a group without a heading, a divider, a block arrow, a picture. */
const UNLABELLED_KINDS: ReadonlyArray<typeof KINDS[number]> = ['container', 'image', 'arrow', 'line'];

/**
 * The three looks the user's own diagrams use. Sizes, spacing and colours below are measured from them, so a new
 * diagram sits beside the user's without looking foreign.
 *  - process: small white cards with a role header, yellow decisions, lavender sections, lanes that share one time axis.
 *  - agentic: flat role-coloured steps carrying their step type.
 *  - architecture: panels of cards whose border colour carries the meaning. Panels line up edge to edge, nest as deep
 *    as the subject does, and their cards fill them.
 */
export const DIAGRAM_LOOKS = ['process', 'agentic', 'architecture'] as const;
export type DiagramLook = typeof DIAGRAM_LOOKS[number];
export const LOOK_NAMES: Record<DiagramLook, string> = { process: 'process cards', agentic: 'agentic steps', architecture: 'architecture panels' };

interface LookStyle {
  font: number; containerFont: number; cardWidth: number; cardHeight: number; decisionWidth: number; decisionHeight: number;
  /** Gaps between top-level shapes, and between shapes inside a group. */
  gapX: number; gapY: number; innerGapX: number; innerGapY: number; routePad: number;
}
const LOOK_STYLES: Record<DiagramLook, LookStyle> = {
  process: { font: 14, containerFont: 14, cardWidth: 140, cardHeight: 64, decisionWidth: 120, decisionHeight: 80, gapX: 80, gapY: 40, innerGapX: 60, innerGapY: 40, routePad: 12 },
  agentic: { font: 14, containerFont: 14, cardWidth: 170, cardHeight: 72, decisionWidth: 150, decisionHeight: 96, gapX: 110, gapY: 56, innerGapX: 80, innerGapY: 48, routePad: 12 },
  architecture: { font: 16, containerFont: 18, cardWidth: 140, cardHeight: 64, decisionWidth: 120, decisionHeight: 80, gapX: 60, gapY: 60, innerGapX: 20, innerGapY: 20, routePad: 6 },
};

/** Border colour carries the meaning. Fills stay neutral: the editor repaints tinted fills as saturated blocks. */
const BORDERS = { grey: '#e0e0e0', black: '#161616', blue: '#0f62fe', green: '#198038', yellow: '#b28600', red: '#da1e28', purple: '#8a3ffc' } as const;
type Colour = keyof typeof BORDERS;
const COLOUR_NAMES = Object.keys(BORDERS) as Colour[];
const ROLE_HEADERS = { human: 'Human', agent: 'Agent', pipeline: 'Pipeline', system: 'System' } as const;
type Role = keyof typeof ROLE_HEADERS;
const ROLE_NAMES = Object.keys(ROLE_HEADERS) as Role[];
const TEXT_SIZES = { body: 0, heading: 24, title: 36 } as const;
type TextSize = keyof typeof TEXT_SIZES;
const TEXT_SIZE_NAMES = Object.keys(TEXT_SIZES) as TextSize[];
const EDGE_ROLES = ['primary', 'conditional', 'supporting', 'feedback', 'control'] as const;
type EdgeRole = typeof EDGE_ROLES[number];
const EDGE_ROLE_STYLES: Record<EdgeRole, { stroke: string; dashed: boolean; flow: AiFlowEdgeType }> = {
  primary: { stroke: '#525252', dashed: false, flow: 'primary_flow' },
  conditional: { stroke: '#525252', dashed: false, flow: 'conditional_flow' },
  supporting: { stroke: '#8d8d8d', dashed: true, flow: 'supporting_flow' },
  feedback: { stroke: '#8d8d8d', dashed: true, flow: 'supporting_flow' },
  control: { stroke: '#da1e28', dashed: true, flow: 'control' },
};

const INK = '#161616';
const MAX_NODES = 240;
const MAX_EDGES = 300;
const MAX_DEPTH = 6;
const MAX_GRID = 40;
const MAX_PLAN_TEXT = 2000;
const MAX_EDGE_LABEL = 500;
const MAX_TITLE = 300;
export const MAX_NOTES = 600;
const MAX_LEGEND_LABEL = 120;
const MAX_MODELS = 6;
const HALF = 0.5;
const BOTH_SIDES = 2;
/** Average glyph width and line height as a share of the font size: the editor's own estimate (IBM Plex Sans). */
const CHAR_RATIO = 0.56;
const LINE_RATIO = 1.25;
/** Advance widths of IBM Plex Sans SemiBold for printable ASCII from space to tilde, per 1000 em: the font the editor measures role-card text in. */
const GLYPHS = ('236 309 471 656 600 960 713 260 337 337 556 600 298 402 298 437 600 600 600 600 600 600 600 600 600 600 318 318 600 600 600 493 899 '
  + '672 663 642 689 600 577 712 719 423 545 678 521 816 719 712 641 712 664 611 580 690 638 949 655 632 599 329 437 329 600 559 600 '
  + '559 600 513 600 558 350 545 588 276 276 562 294 888 588 563 600 600 393 499 374 588 524 819 544 524 502 363 376 363 600').split(' ').map(Number);
const GLYPH_SPACE = 32;
const GLYPH_OTHER = 600;
const EM = 1000;
const CARD_PAD_X = 8;
const CARD_PAD_Y = 8;
const CARD_STEP = 10;
/** The role icon tile (as large as the card allows), the gap beside it, and the small role label above the text. */
const ROLE_TILE = 28;
const ROLE_TILE_WIDTH_SHARE = 0.22;
const ROLE_TILE_HEIGHT_SHARE = 0.35;
const ROLE_GAP = 4;
const ROLE_LABEL = 13;
const DECISION_TEXT_WIDTH = 96;
const DECISION_TEXT_SHARE = 0.6;
const DECISION_HEIGHT_SHARE = 0.45;
const TEXT_WIDTHS: Record<TextSize, number> = { body: 220, heading: 600, title: 900 };
/** A note with body text reads as a paragraph block. */
const TEXT_BLOCK_WIDTH = 360;
const TEXT_PAD = 8;
const CALLOUT_MIN_WIDTH = 220;
const CALLOUT_PAD_X = 28;
const CALLOUT_PAD_Y = 22;
const CONTAINER_PAD = 20;
const CONTAINER_TOP = 60;
/** How many times wider than tall he draws a card that fills its panel. */
const CARD_PROPORTION = 2.8;
/** A band of panels is one row of them, each stacking its cards no deeper than this. */
const PANEL_ROW_DEPTH = 3;
const PANEL_ROW_FEWEST = 3;
const PANEL_ROW_MOST = 10;
/** The width, in cards, of a panel in that row which has nothing in it yet. */
const EMPTY_PANEL_CARDS = 2;
const CONTAINER_HEADER = 28;
const CONTAINER_HEADER_PAD = 12;
const PANEL_BORDER = 3;
const SWIMLANE_HEADER = 32;
const SWIMLANE_PAD = 16;
/** A connector from a shape back to itself loops clear of it; each further loop sits a little further out. */
const LOOP_CLEARANCE = 48;
const LOOP_STEP = 24;
/** A short label on a branch from a decision (Yes, No) that turns a corner sits on its first leg, at least this far from the decision, not at the line's middle. */
const BRANCH_LABEL_CHARS = 12;
const BRANCH_LABEL_REACH = 36;
/**
 * What a pair of ports costs a connector, heaviest first: a line drawn on top of another; a port one connector enters and another
 * leaves, which his diagrams never have; two branches of one shape crossing; a port another connector already leaves by; and a line
 * the editor would draw through a shape or along the border of a box, which needs fixed bends. The pair's place in its list settles the rest.
 */
const LINE_COVERED = 100000;
const PORT_CLASH = 10000;
const BRANCH_CROSSING = 1000;
const PORT_SHARED = 100;
const ROUTE_BLOCKED = 10;
/** Connectors that choose their ports together do so this many at a time. */
const JOINT_BRANCHES = 4;
/** The editor leaves a shape on a short stub before it turns, and labels its connectors in 12px pills. */
const STUB = 20;
const EDGE_LABEL_WIDTH = 160;
const EDGE_LABEL_FONT = 12;
const EDGE_LABEL_LINES = 3;
const EDGE_LABEL_ROOM = 24;
const BEND_COST = 40;
const EPS = 1e-6;
/** The editor's own scoring of a candidate line: a little per point, a lot for running back through a shape it joins or against a port. */
const ROUTE_POINT_COST = 4;
const ROUTE_THROUGH_COST = 10000;
const ROUTE_BACKWARDS_COST = 5000;

interface PlannedNode {
  key: string;
  originalId: string | null;
  kind: typeof KINDS[number];
  label: string;
  description: string;
  parent: string | null;
  row: number;
  column: number;
  rowSpan: number;
  columnSpan: number;
  colour: Colour;
  role: Role | null;
  stepType: AiFlowStepType | null;
  icon: DiagramIconName | null;
  callout: DiagramCalloutType | null;
  textSize: TextSize;
  footnote: boolean;
}
interface PlannedEdge {
  from: string;
  to: string;
  label: string;
  role: EdgeRole;
  twoWay: boolean;
}
export interface DiagramPlan {
  title: string;
  description: string;
  /** What the user must be told about the drawing, such as what could not be read in a reference image. */
  notes: string;
  look: DiagramLook;
  /** The whole source diagram is being redrawn, so its shapes take the look's appearance and size instead of their own. */
  redraw: boolean;
  /** Ids of the supplied examples this diagram was modelled on. */
  modelledOn: string[];
  nodes: PlannedNode[];
  edges: PlannedEdge[];
  legend: Array<{ colour: Colour; label: string }>;
}

export const DIAGRAM_PLAN_TOOL: LlmToolDefinition = {
  type: 'function',
  function: {
    name: 'submit_diagram_plan',
    description: 'Submit the complete editable diagram, including its look and spatial grouping. This does not save anything.',
    parameters: {
      type: 'object', additionalProperties: false,
      properties: {
        title: { type: 'string' }, description: { type: 'string' },
        notes: { type: 'string', description: 'Additional notes about the diagram.' },
        look: { type: 'string', enum: [...DIAGRAM_LOOKS], description: 'Diagram rendering style.' },
        redraw: { type: 'boolean', description: 'True when the whole source diagram is redrawn or restyled: retained shapes take the new appearance and size. False or omitted for a targeted edit.' },
        modelledOn: { type: 'array', maxItems: MAX_MODELS, items: { type: 'string' }, description: 'Identifiers of supplied examples.' },
        nodes: {
          type: 'array', maxItems: MAX_NODES,
          items: {
            type: 'object', additionalProperties: false,
            properties: {
              key: { type: 'string' },
              kind: { type: 'string', enum: [...KINDS] },
              label: { type: 'string', description: 'Visible text on the shape.' },
              parent: { type: ['string', 'null'], description: 'Container or swimlane key, or null for a top-level shape.' },
              row: { type: 'integer', minimum: 0, maximum: MAX_GRID },
              column: { type: 'integer', minimum: 0, maximum: MAX_GRID },
              rowSpan: { type: 'integer', minimum: 1, maximum: MAX_GRID + 1, description: 'Number of sibling grid rows covered; defaults to 1.' },
              columnSpan: { type: 'integer', minimum: 1, maximum: MAX_GRID + 1, description: 'Number of sibling grid columns covered; defaults to 1.' },
              originalId: { type: ['string', 'null'], description: 'Exact existing shape UUID to retain its metadata, appearance and links. Omit or null for a new shape.' },
              description: { type: 'string', description: 'Shape description. Body text shapes render it below the label and support bold and line breaks.' },
              colour: { type: 'string', enum: COLOUR_NAMES, description: 'Shape border colour; defaults to grey. Architecture shapes inherit their panel colour when grey.' },
              role: { type: ['string', 'null'], enum: [...ROLE_NAMES, null], description: 'Optional role header for supported non-decision shapes; ignored when stepType is set.' },
              stepType: { type: ['string', 'null'], enum: [...AI_FLOW_STEP_TYPES, null], description: 'Agentic step type; sets the step appearance.' },
              icon: { type: ['string', 'null'], enum: [...DIAGRAM_ICON_NAMES, null], description: 'Optional icon for supported non-decision shapes.' },
              callout: { type: ['string', 'null'], enum: [...DIAGRAM_CALLOUT_TYPES, null], description: 'Optional callout type for text shapes.' },
              textSize: { type: 'string', enum: TEXT_SIZE_NAMES, description: 'Text shape size; defaults to body.' },
              footnote: { type: 'boolean', description: 'Display the description as a numbered footnote.' },
            },
            required: ['key', 'kind', 'label', 'parent', 'row', 'column'],
          },
        },
        edges: {
          type: 'array', maxItems: MAX_EDGES,
          items: {
            type: 'object', additionalProperties: false,
            properties: {
              from: { type: 'string' }, to: { type: 'string' },
              label: { type: 'string', description: 'Visible connector label.' },
              role: { type: 'string', enum: [...EDGE_ROLES], description: 'Connector role; defaults to primary. Supporting, feedback and control connectors are dashed.' },
              twoWay: { type: 'boolean', description: 'Whether the connector has an arrowhead at both ends.' },
            },
            required: ['from', 'to'],
          },
        },
        legend: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false,
            properties: { colour: { type: 'string', enum: COLOUR_NAMES }, label: { type: 'string' } },
            required: ['colour', 'label'],
          },
        },
      },
      required: ['title', 'description', 'look', 'modelledOn', 'nodes', 'edges', 'legend'],
    },
  },
};

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('Ariadne returned an invalid object.');
  return value as Record<string, unknown>;
}
function text(value: unknown, max = MAX_PLAN_TEXT): string {
  if (typeof value !== 'string' || value.length > max) throw new ValidationError('Ariadne returned missing or oversized text.');
  return value;
}
function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new ValidationError('Ariadne returned an invalid or oversized list.');
  return value;
}
function choice<T extends string>(value: unknown, choices: readonly T[]): T {
  if (typeof value !== 'string' || !choices.includes(value as T)) throw new ValidationError('Ariadne returned an unsupported shape, colour or connector role.');
  return value as T;
}
/** A presentation detail the plan may leave out or get wrong for the shape: it is dropped, never a reason to fail the drawing. */
function optional<T extends string>(value: unknown, choices: readonly T[]): T | null {
  return typeof value === 'string' && choices.includes(value as T) ? value as T : null;
}
/** Text the plan may leave out. */
const blank = (value: unknown, max = MAX_PLAN_TEXT): string => value === undefined || value === null ? '' : text(value, max);

/**
 * Reads the plan Ariadne submitted. `settle` is for a plan she has already been asked to correct: two siblings in one
 * cell are then moved apart rather than refused, so a slip in the grid never costs the whole drawing.
 */
export function parseDiagramPlan(value: unknown, settle = false): DiagramPlan {
  const raw = object(value);
  const look = optional(raw['look'], DIAGRAM_LOOKS) ?? 'process';
  const planned = list(raw['nodes'], MAX_NODES).map(item => {
    const n = object(item);
    const position = (name: string): number => {
      const v = n[name];
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > MAX_GRID) throw new ValidationError('Ariadne returned an invalid grid position.');
      return v;
    };
    // A span that is missing, malformed or runs off the grid is one cell.
    const span = (name: string, start: number): number => {
      const v = n[name];
      return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? Math.min(v, MAX_GRID + 1 - start) : 1;
    };
    const kind = choice(n['kind'], KINDS);
    const step = (DIAGRAM_ICON_KINDS as readonly string[]).includes(kind);
    const stepType = look === 'agentic' && (AI_FLOW_STEP_KINDS as readonly string[]).includes(kind) ? optional(n['stepType'], AI_FLOW_STEP_TYPES) : null;
    const row = position('row'); const column = position('column');
    return {
      key: text(n['key']), originalId: n['originalId'] === undefined || n['originalId'] === null ? null : text(n['originalId']),
      kind, label: text(n['label']).trim(), description: blank(n['description']),
      parent: n['parent'] === undefined || n['parent'] === null ? null : text(n['parent']),
      row, column, rowSpan: span('rowSpan', row), columnSpan: span('columnSpan', column), colour: optional(n['colour'], COLOUR_NAMES) ?? 'grey',
      // The step type already names the role in the agentic look, and his decisions carry no role.
      role: step && kind !== 'decision' && stepType === null ? optional(n['role'], ROLE_NAMES) : null,
      stepType,
      icon: step && kind !== 'decision' ? optional(n['icon'], DIAGRAM_ICON_NAMES) : null,
      callout: kind === 'text' ? optional(n['callout'], DIAGRAM_CALLOUT_TYPES) : null,
      textSize: kind === 'text' ? optional(n['textSize'], TEXT_SIZE_NAMES) ?? 'body' : 'body',
      footnote: n['footnote'] === true,
    };
  });
  // A box with no heading of its own, drawn round everything in a panel, is that panel: its contents move up into it.
  const lifted = new Map<string, string>();
  for (;;) {
    const frame = planned.find(n => n.kind === 'container' && !n.label && n.parent !== null && !lifted.has(n.key)
      && !planned.some(o => o !== n && o.parent === n.parent && !lifted.has(o.key)));
    if (!frame) break;
    lifted.set(frame.key, frame.parent!);
    for (const n of planned) if (n.parent === frame.key) n.parent = frame.parent;
  }
  const nodes = planned.filter(n => !lifted.has(n.key));
  const settled = (key: string): string => { let at = key; while (lifted.has(at)) at = lifted.get(at)!; return at; };
  if (!nodes.length || nodes.some(n => !n.key.trim() || (!n.label && !UNLABELLED_KINDS.includes(n.kind))) || new Set(nodes.map(n => n.key)).size !== nodes.length) {
    throw new ValidationError('Ariadne must supply nonempty shapes with unique keys.');
  }
  const byKey = new Map(nodes.map(n => [n.key, n]));
  const slots = new Set<string>();
  const originals = new Set<string>();
  const cells = (n: PlannedNode): string[] => Array.from({ length: n.rowSpan * n.columnSpan },
    (_, i) => JSON.stringify([n.parent, n.row + Math.floor(i / n.columnSpan), n.column + i % n.columnSpan]));
  for (const n of nodes) {
    if (cells(n).some(cell => slots.has(cell))) {
      if (!settle) throw new ValidationError(`Ariadne put two sibling shapes in the same grid cell: ${n.label}.`);
      // Keep the shape in its row, one cell wide, in the first free column from where it was put.
      n.rowSpan = 1; n.columnSpan = 1;
      while (n.column < MAX_GRID && cells(n).some(cell => slots.has(cell))) n.column++;
    }
    for (const cell of cells(n)) slots.add(cell);
    if (n.originalId && originals.has(n.originalId)) throw new ValidationError('Ariadne reused an original shape more than once.');
    if (n.originalId) originals.add(n.originalId);
    const seen = new Set([n.key]);
    let parent = n.parent;
    while (parent !== null) {
      const p = byKey.get(parent);
      if (!p || !['container', 'swimlane'].includes(p.kind) || seen.has(parent) || seen.size > MAX_DEPTH) {
        throw new ValidationError('Ariadne returned a missing, cyclic or excessively nested container.');
      }
      seen.add(parent);
      parent = p.parent;
    }
  }
  const drawn: PlannedEdge[] = [];
  for (const item of list(raw['edges'], MAX_EDGES)) {
    const e = object(item);
    const from = settled(text(e['from']));
    const to = settled(text(e['to']));
    if (!byKey.has(from) || !byKey.has(to)) throw new ValidationError('Ariadne returned a connector to a missing shape.');
    // A connector between a lifted box and the panel it became joins nothing.
    if (from === to && e['from'] !== e['to']) continue;
    const edge: PlannedEdge = { from, to, label: blank(e['label'], MAX_EDGE_LABEL).trim(), role: optional(e['role'], EDGE_ROLES) ?? 'primary', twoWay: e['twoWay'] === true };
    // His two-way relationships are one connector with a head at each end: the same connector given twice, or once in each direction, is drawn once.
    const twin = drawn.find(d => d.label === edge.label && d.role === edge.role && ((d.from === from && d.to === to) || (d.from === to && d.to === from && from !== to)));
    if (twin === undefined) drawn.push(edge);
    else if (twin.from !== from || edge.twoWay) twin.twoWay = true;
  }
  const title = text(raw['title'], MAX_TITLE).trim();
  if (!title) throw new ValidationError('Ariadne must supply a diagram title.');
  return {
    title, description: blank(raw['description']), look, redraw: raw['redraw'] === true,
    notes: typeof raw['notes'] === 'string' ? raw['notes'].replace(/\s+/g, ' ').trim().slice(0, MAX_NOTES) : '',
    modelledOn: Array.isArray(raw['modelledOn']) ? [...new Set(raw['modelledOn'].filter((id): id is string => typeof id === 'string'))].slice(0, MAX_MODELS) : [],
    nodes, edges: drawn,
    legend: (Array.isArray(raw['legend']) ? raw['legend'] : []).slice(0, COLOUR_NAMES.length).flatMap(item => {
      const e = item && typeof item === 'object' ? item as Record<string, unknown> : {};
      const colour = optional(e['colour'], COLOUR_NAMES);
      return colour !== null && typeof e['label'] === 'string' && e['label'].trim() ? [{ colour, label: e['label'].trim().slice(0, MAX_LEGEND_LABEL) }] : [];
    }),
  };
}

interface Rect { x: number; y: number; width: number; height: number }
function crosses(a: DiagramPoint, b: DiagramPoint, r: Rect): boolean {
  return Math.abs(a.x - b.x) < EPS
    ? a.x > r.x && a.x < r.x + r.width && Math.max(a.y, b.y) > r.y && Math.min(a.y, b.y) < r.y + r.height
    : a.y > r.y && a.y < r.y + r.height && Math.max(a.x, b.x) > r.x && Math.min(a.x, b.x) < r.x + r.width;
}
const blocked = (points: DiagramPoint[], obstacles: Rect[]): boolean => points.some((p, i) => i > 0 && obstacles.some(r => crosses(points[i - 1]!, p, r)));
/** The runs of a line as rectangles with no thickness: a second line is blocked by them exactly where the two lines cross. */
const runs = (line: DiagramPoint[]): Rect[] => line.slice(1).map((p, i) => ({
  x: Math.min(p.x, line[i]!.x), y: Math.min(p.y, line[i]!.y), width: Math.abs(p.x - line[i]!.x), height: Math.abs(p.y - line[i]!.y),
}));
function port(node: Rect, side: DiagramPort): DiagramPoint {
  return {
    x: node.x + (side === 'left' ? 0 : side === 'right' ? node.width : node.width * HALF),
    y: node.y + (side === 'top' ? 0 : side === 'bottom' ? node.height : node.height * HALF),
  };
}
const OUTWARD: Record<DiagramPort, DiagramPoint> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };
const SIDES = Object.keys(OUTWARD) as DiagramPort[];
const stub = (p: DiagramPoint, side: DiagramPort): DiagramPoint => ({ x: p.x + OUTWARD[side].x * STUB, y: p.y + OUTWARD[side].y * STUB });

function simplify(points: DiagramPoint[]): DiagramPoint[] {
  const out: DiagramPoint[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < EPS && Math.abs(last.y - p.y) < EPS) continue;
    const prev = out[out.length - BOTH_SIDES];
    if (last && prev) {
      const cross = (last.x - prev.x) * (p.y - last.y) - (last.y - prev.y) * (p.x - last.x);
      const dot = (last.x - prev.x) * (p.x - last.x) + (last.y - prev.y) * (p.y - last.y);
      if (Math.abs(cross) < EPS && dot >= 0) { out[out.length - 1] = p; continue; }
    }
    out.push({ x: p.x, y: p.y });
  }
  return out;
}

/**
 * The line the editor itself draws for a connector saved without bends (orthogonalRoute in diagramGeometry.ts).
 * It avoids only the two shapes it joins, so it is checked against everything else before a connector is left to it.
 */
function editorRoute(s: DiagramPoint, sPort: DiagramPort, sRect: Rect, t: DiagramPoint, tPort: DiagramPort, tRect: Rect): DiagramPoint[] {
  const a = stub(s, sPort); const b = stub(t, tPort);
  const hits = (p: DiagramPoint, q: DiagramPoint, r: Rect): boolean => r.width > BOTH_SIDES && r.height > BOTH_SIDES
    && Math.max(p.x, q.x) > r.x + 1 && Math.min(p.x, q.x) < r.x + r.width - 1 && Math.max(p.y, q.y) > r.y + 1 && Math.min(p.y, q.y) < r.y + r.height - 1;
  const left = Math.min(sRect.x, tRect.x); const top = Math.min(sRect.y, tRect.y);
  const right = Math.max(sRect.x + sRect.width, tRect.x + tRect.width); const bottom = Math.max(sRect.y + sRect.height, tRect.y + tRect.height);
  const xs = [(a.x + b.x) * HALF, Math.max(a.x, b.x), Math.min(a.x, b.x), left - STUB, right + STUB];
  const ys = [(a.y + b.y) * HALF, Math.max(a.y, b.y), Math.min(a.y, b.y), top - STUB, bottom + STUB];
  const candidates: DiagramPoint[][] = [
    [a, { x: b.x, y: a.y }, b], [a, { x: a.x, y: b.y }, b],
    ...xs.map(x => [a, { x, y: a.y }, { x, y: b.y }, b]),
    ...ys.map(y => [a, { x: a.x, y }, { x: b.x, y }, b]),
  ];
  let best = candidates[0]!; let bestScore = Infinity;
  for (const c of candidates) {
    const full = simplify([s, ...c, t]);
    let score = full.length * ROUTE_POINT_COST;
    for (let i = 1; i < full.length; i++) {
      const p = full[i - 1]!; const q = full[i]!;
      score += Math.hypot(q.x - p.x, q.y - p.y);
      if (i > 1 && hits(p, q, sRect)) score += ROUTE_THROUGH_COST;
      if (i < full.length - 1 && hits(p, q, tRect)) score += ROUTE_THROUGH_COST;
    }
    const first = full[1]; const lastInner = full[full.length - BOTH_SIDES];
    if (first && (first.x - s.x) * OUTWARD[sPort].x + (first.y - s.y) * OUTWARD[sPort].y < -EPS) score += ROUTE_BACKWARDS_COST;
    if (lastInner && (lastInner.x - t.x) * OUTWARD[tPort].x + (lastInner.y - t.y) * OUTWARD[tPort].y < -EPS) score += ROUTE_BACKWARDS_COST;
    if (score < bestScore) { bestScore = score; best = full; }
  }
  return best;
}

/** The line the editor draws through fixed bends: out on a stub, an elbow to each bend in turn, and in on a stub (orthogonalRoute again). */
function bentRoute(s: DiagramPoint, sPort: DiagramPort, t: DiagramPoint, tPort: DiagramPort, waypoints: DiagramPoint[]): DiagramPoint[] {
  const points = [s, stub(s, sPort)];
  let level = OUTWARD[sPort].y === 0;
  for (const next of [...waypoints, stub(t, tPort)]) {
    const last = points[points.length - 1]!;
    if (Math.abs(last.x - next.x) >= EPS && Math.abs(last.y - next.y) >= EPS) points.push(level ? { x: next.x, y: last.y } : { x: last.x, y: next.y });
    points.push(next);
    level = Math.abs(next.y - points[points.length - BOTH_SIDES]!.y) < EPS;
  }
  return simplify([...points, t]);
}

/**
 * For each run of a line that lies on the border of one of the boxes, the fixed point that would move that run `pad` outside the box.
 * The editor turns a line a stub's length short of a shape, which is exactly where the border of the box round that shape is.
 */
function offBorders(route: DiagramPoint[], boxes: Rect[], pad: number): DiagramPoint[] {
  return route.slice(1).flatMap((q, i) => boxes.flatMap(r => SIDES.flatMap(side => {
    const p = route[i]!; const at = port(r, side); const out = OUTWARD[side];
    if (out.y === 0) {
      const along = Math.abs(p.x - q.x) < EPS && Math.abs(p.x - at.x) < 1 && Math.max(p.y, q.y) > r.y && Math.min(p.y, q.y) < r.y + r.height;
      return along ? [{ x: at.x + out.x * pad, y: (p.y + q.y) * HALF }] : [];
    }
    const along = Math.abs(p.y - q.y) < EPS && Math.abs(p.y - at.y) < 1 && Math.max(p.x, q.x) > r.x && Math.min(p.x, q.x) < r.x + r.width;
    return along ? [{ x: (p.x + q.x) * HALF, y: at.y + out.y * pad }] : [];
  })));
}

/** The shortest rectilinear path round the obstacles with the fewest bends, or null when the two points are walled off. */
function detour(a: DiagramPoint, b: DiagramPoint, obstacles: Rect[]): DiagramPoint[] | null {
  const xs = [...new Set([a.x, b.x, ...obstacles.flatMap(r => [r.x, r.x + r.width])])].sort((p, q) => p - q);
  const ys = [...new Set([a.y, b.y, ...obstacles.flatMap(r => [r.y, r.y + r.height])])].sort((p, q) => p - q);
  const w = xs.length; const h = ys.length;
  // across[y][x]: the step from xs[x] to xs[x+1] along ys[y] passes through a shape; down likewise.
  const across = new Uint8Array(w * h); const down = new Uint8Array(w * h);
  for (const r of obstacles) {
    const x0 = xs.indexOf(r.x); const x1 = xs.indexOf(r.x + r.width); const y0 = ys.indexOf(r.y); const y1 = ys.indexOf(r.y + r.height);
    for (let y = y0 + 1; y < y1; y++) for (let x = x0; x < x1; x++) across[y * w + x] = 1;
    for (let x = x0 + 1; x < x1; x++) for (let y = y0; y < y1; y++) down[y * w + x] = 1;
  }
  const start = ys.indexOf(a.y) * w + xs.indexOf(a.x); const end = ys.indexOf(b.y) * w + xs.indexOf(b.x);
  // State: grid point and whether it was reached along a row (0) or a column (1).
  const cost = new Float64Array(w * h * BOTH_SIDES).fill(Infinity); const from = new Int32Array(w * h * BOTH_SIDES).fill(-1);
  const heap: Array<[number, number]> = [];
  const push = (c: number, state: number): void => {
    heap.push([c, state]);
    for (let i = heap.length - 1; i > 0;) { const up = (i - 1) >> 1; if (heap[up]![0] <= heap[i]![0]) break; [heap[up], heap[i]] = [heap[i]!, heap[up]!]; i = up; }
  };
  const pop = (): [number, number] => {
    const first = heap[0]!; const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        const l = i * BOTH_SIDES + 1; const r = l + 1; let m = i;
        if (l < heap.length && heap[l]![0] < heap[m]![0]) m = l;
        if (r < heap.length && heap[r]![0] < heap[m]![0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i]!, heap[m]!]; i = m;
      }
    }
    return first;
  };
  for (const axis of [0, 1]) { cost[start * BOTH_SIDES + axis] = 0; push(0, start * BOTH_SIDES + axis); }
  let found = -1;
  while (heap.length) {
    const [c, state] = pop();
    if (c > cost[state]!) continue;
    const at = state >> 1; const axis = state & 1;
    if (at === end) { found = state; break; }
    const x = at % w; const y = (at - x) / w;
    const moves: Array<[number, number, boolean]> = [
      [x + 1, y, x + 1 < w && !across[y * w + x]], [x - 1, y, x > 0 && !across[y * w + x - 1]],
      [x, y + 1, y + 1 < h && !down[y * w + x]], [x, y - 1, y > 0 && !down[(y - 1) * w + x]],
    ];
    moves.forEach(([nx, ny, open], i) => {
      if (!open) return;
      const nextAxis = i < BOTH_SIDES ? 0 : 1;
      const next = (ny * w + nx) * BOTH_SIDES + nextAxis;
      const total = c + Math.abs(xs[nx]! - xs[x]!) + Math.abs(ys[ny]! - ys[y]!) + (nextAxis === axis ? 0 : BEND_COST);
      if (total < cost[next]!) { cost[next] = total; from[next] = state; push(total, next); }
    });
  }
  if (found < 0) return null;
  const path: DiagramPoint[] = [];
  for (let state = found; state >= 0; state = from[state]!) { const at = state >> 1; path.unshift({ x: xs[at % w]!, y: ys[Math.floor(at / w)]! }); }
  return simplify(path);
}

/**
 * How far to move a label from the middle of its line, where the editor puts it, back onto the line's first leg:
 * half way along that leg, or `reach` from the start where the leg is short, and never past the middle.
 */
function towardsStart(line: DiagramPoint[], reach: number): DiagramPoint {
  const legs = line.slice(1).map((p, i) => Math.hypot(p.x - line[i]!.x, p.y - line[i]!.y));
  const total = legs.reduce((a, b) => a + b, 0);
  const at = (distance: number): DiagramPoint => {
    let left = distance;
    for (let i = 0; i < legs.length; i++) {
      if (left <= legs[i]! || i === legs.length - 1) {
        const share = legs[i]! === 0 ? 0 : Math.min(1, left / legs[i]!);
        return { x: line[i]!.x + (line[i + 1]!.x - line[i]!.x) * share, y: line[i]!.y + (line[i + 1]!.y - line[i]!.y) * share };
      }
      left -= legs[i]!;
    }
    return line[0]!;
  };
  const middle = at(total * HALF); const near = at(Math.min(Math.max(reach, (legs[0] ?? 0) * HALF), total * HALF));
  return { x: Math.round(near.x - middle.x), y: Math.round(near.y - middle.y) };
}

/** The lines the editor wraps text to when it has no canvas to measure with (wrapText in diagramGeometry.ts). */
function wrap(source: string, maxWidth: number, font: number): string[] {
  const perLine = Math.max(1, Math.floor(maxWidth / (font * CHAR_RATIO)));
  const lines: string[] = [];
  for (const paragraph of source.replace(/\*+/g, '').split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(''); continue; }
    let line = '';
    for (let word of words) {
      while (word.length > perLine) {
        if (line) { lines.push(line); line = ''; }
        lines.push(word.slice(0, perLine));
        word = word.slice(perLine);
      }
      const candidate = line ? `${line} ${word}` : word;
      if (candidate.length <= perLine) line = candidate;
      else { lines.push(line); line = word; }
    }
    if (line) lines.push(line);
  }
  return lines;
}

/** The width a label needs up to `maxWidth`, and the lines it then wraps to. */
function measure(label: string, font: number, maxWidth: number): { width: number; lines: number } {
  const glyph = font * CHAR_RATIO;
  const rows = label.split('\n');
  const width = Math.min(maxWidth, Math.ceil(Math.max(...rows.map(row => row.length)) * glyph));
  return { width, lines: rows.reduce((sum, row) => sum + Math.max(1, Math.ceil(row.length * glyph / Math.max(1, width))), 0) };
}

const textWidth = (value: string, font: number): number => [...value].reduce((sum, ch) => sum + (GLYPHS[ch.charCodeAt(0) - GLYPH_SPACE] ?? GLYPH_OTHER), 0) * font / EM;
/** The lines the editor wraps a role card's text to: it measures those in the font itself (wrapText with a canvas). */
function wrapMeasured(source: string, maxWidth: number, font: number): string[] {
  const lines: string[] = [];
  for (const paragraph of source.replace(/\*+/g, '').split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(''); continue; }
    let line = '';
    for (let word of words) {
      if (line && textWidth(`${line} ${word}`, font) > maxWidth) { lines.push(line); line = ''; }
      while (word.length > 1 && textWidth(word, font) > maxWidth) {
        let count = word.length - 1;
        while (count > 1 && textWidth(word.slice(0, count), font) > maxWidth) count--;
        lines.push(word.slice(0, count));
        word = word.slice(count);
      }
      line = line ? `${line} ${word}` : word;
    }
    if (line) lines.push(line);
  }
  return lines;
}

interface Size { width: number; height: number }
/** A plain card. The editor wraps its text by estimate, 8px in from each side, and gives it all but 8px of the height. */
function plainCard(label: string, font: number, base: Size): Size {
  const longest = Math.max(...label.split(/\s+/).map(word => word.length)) * font * CHAR_RATIO;
  const room = base.width - CARD_PAD_X * BOTH_SIDES;
  // A card grows only for a word the editor would otherwise break, or a line it would otherwise cut off.
  const width = longest <= room ? base.width : Math.ceil((base.width + longest - room) / CARD_STEP) * CARD_STEP;
  return { width, height: Math.max(base.height, Math.ceil(wrap(label, width - CARD_PAD_X * BOTH_SIDES, font).length * font * LINE_RATIO) + CARD_PAD_Y) };
}
/** A card with a role tile or header, laid out as the editor's role badge is: tile, small role label, then the measured text. */
function roleCard(label: string, font: number, base: Size, tile: boolean, headed: boolean): Size {
  const room = (width: number, height: number): number => width - CARD_PAD_X * BOTH_SIDES
    - (tile ? Math.min(ROLE_TILE, width * ROLE_TILE_WIDTH_SHARE, height * ROLE_TILE_HEIGHT_SHARE) + ROLE_GAP : 0);
  const longest = Math.max(...label.split(/\s+/).map(word => textWidth(word, font)));
  const spare = room(base.width, base.height);
  const width = longest <= spare ? base.width : Math.ceil((base.width + longest - spare) / CARD_STEP) * CARD_STEP;
  const tall = (lines: number): number => Math.ceil(CARD_PAD_Y * BOTH_SIDES + (headed ? ROLE_LABEL : 0) + font + (lines - 1) * font * LINE_RATIO);
  const height = Math.max(base.height, tall(wrapMeasured(label, room(width, base.height), font).length));
  // A taller card has a larger tile, and so a narrower column of text.
  return { width, height: Math.max(height, tall(wrapMeasured(label, room(width, height), font).length)) };
}

type Appearance = Pick<DiagramNode, 'kind' | 'fill' | 'stroke' | 'textColor' | 'fontSize' | 'width' | 'height'>
  & Partial<Pick<DiagramNode, 'header' | 'icon' | 'flow' | 'calloutType' | 'textAlign' | 'textVerticalAlign' | 'strokeWidth'>>;

/**
 * How a new shape looks in this diagram's look: the sizes, borders and role tiles the user's own diagrams use.
 * `colour` is the shape's own, or its panel's when it has none; `nested` is true inside another panel.
 */
function appearance(spec: PlannedNode, look: DiagramLook, colour: Colour, nested: boolean): Appearance {
  const style = LOOK_STYLES[look];
  const architecture = look === 'architecture';
  const border = BORDERS[colour];
  if (spec.kind === 'text') {
    const fontSize = TEXT_SIZES[spec.textSize] || style.font;
    const callout = spec.callout !== null;
    const body = spec.description.trim();
    const block = spec.textSize === 'body' && !callout && body !== '';
    const size = measure(spec.label, fontSize, block ? TEXT_BLOCK_WIDTH : TEXT_WIDTHS[spec.textSize]);
    // The editor draws the bold label, a blank line, then the description: a paragraph block is sized for all of it.
    const lines = block ? wrap(spec.label, TEXT_BLOCK_WIDTH, fontSize).length + 1 + wrap(body, TEXT_BLOCK_WIDTH, fontSize).length : size.lines;
    return {
      kind: 'text', fill: 'none', stroke: 'none', textColor: INK, fontSize, textAlign: 'left', ...(block ? { textVerticalAlign: 'top' as const } : {}),
      width: callout ? Math.max(CALLOUT_MIN_WIDTH, size.width + CALLOUT_PAD_X * BOTH_SIDES) : (block ? TEXT_BLOCK_WIDTH : size.width) + TEXT_PAD * BOTH_SIDES,
      height: Math.ceil(lines * fontSize * LINE_RATIO) + (callout ? CALLOUT_PAD_Y : TEXT_PAD) * BOTH_SIDES,
      ...(spec.callout !== null ? { calloutType: spec.callout } : {}),
    };
  }
  if (spec.kind === 'container' || spec.kind === 'swimlane') {
    const fontSize = style.containerFont;
    const size = measure(spec.label, fontSize, TEXT_WIDTHS.heading);
    const frame = { kind: spec.kind, textColor: INK, fontSize, width: size.width + CONTAINER_PAD * BOTH_SIDES, height: Math.ceil(size.lines * fontSize * LINE_RATIO) + CONTAINER_HEADER_PAD };
    if (spec.kind === 'swimlane') return { ...frame, fill: 'none', stroke: '#525252' };
    // His panels: a neutral fill, the meaning on a heavy border, the title centred.
    if (architecture) return { ...frame, fill: '#f4f4f4', stroke: colour === 'grey' ? '#c6c6c6' : border, textAlign: 'center', ...(colour !== 'grey' && !nested ? { strokeWidth: PANEL_BORDER } : {}) };
    return { ...frame, ...(colour === 'grey' || colour === 'purple' ? { fill: '#f7f4ff', stroke: '#e8daff' }
      : colour === 'yellow' ? { fill: '#fffbeb', stroke: '#f1c21b' } : { fill: '#ffffff', stroke: border }) };
  }
  if (spec.kind === 'image' || spec.kind === 'arrow' || spec.kind === 'line') {
    return { kind: spec.kind, fill: 'none', stroke: colour === 'grey' ? '#525252' : border, textColor: INK, fontSize: style.font, width: style.cardWidth, height: style.cardHeight };
  }
  const step = spec.stepType === null ? undefined : STEP_STYLES[spec.stepType];
  const kind: DiagramKind = step?.kind ?? spec.kind;
  const tile = spec.role !== null || spec.icon !== null || step !== undefined;
  const headed = spec.role !== null || step !== undefined;
  const role = {
    ...(spec.role !== null ? { header: ROLE_HEADERS[spec.role] } : {}),
    ...(spec.icon !== null ? { icon: spec.icon } : {}),
    ...(spec.stepType !== null ? { flow: { stepType: spec.stepType } } : {}),
  };
  if (kind === 'decision') {
    const size = measure(spec.label, style.font, DECISION_TEXT_WIDTH);
    const gate = colour === 'red' || spec.stepType === 'decision_gate';
    return {
      kind, textColor: INK, fontSize: style.font, ...role,
      ...(step !== undefined ? { fill: step.fill, stroke: step.stroke } : gate ? { fill: '#fff1f1', stroke: '#da1e28' } : { fill: '#fffbeb', stroke: '#f1c21b' }),
      width: Math.max(step?.width ?? style.decisionWidth, Math.ceil(size.width / DECISION_TEXT_SHARE)),
      height: Math.max(step?.height ?? style.decisionHeight, Math.ceil(size.lines * style.font * LINE_RATIO / DECISION_HEIGHT_SHARE)),
    };
  }
  const base = { width: step?.width ?? style.cardWidth, height: step?.height ?? style.cardHeight };
  const size = tile || headed ? roleCard(spec.label, style.font, base, tile, headed) : plainCard(spec.label, style.font, base);
  // The editor repaints a #ffffff card with a black border as its default grey-bordered card; the short form keeps a deliberate black border.
  const colours = step !== undefined ? { fill: step.fill, stroke: step.stroke, textColor: INK }
    : { fill: colour === 'black' ? '#fff' : '#ffffff', stroke: border, textColor: INK };
  return { kind, fontSize: style.font, ...role, ...colours, ...size };
}

/**
 * The owner's layout rules for the outermost grid of an architecture diagram, applied before anything is measured: bands run
 * the whole width, a flow reads one way, and the columns between the bands start and end on the same lines.
 */
function squareUp(plan: DiagramPlan): void {
  const top = plan.nodes.filter(n => n.parent === null);
  const shapes = top.filter(n => !(n.kind === 'text' && n.textSize !== 'body'));
  if (shapes.length === 0) return;
  const left = Math.min(...shapes.map(n => n.column));
  const width = Math.max(...shapes.map(n => n.column + n.columnSpan)) - left;
  // A band starts at the left edge and runs at least half the way across.
  const bands = new Set(shapes.filter(n => n.kind === 'container' && n.rowSpan === 1 && n.column === left && n.columnSpan > 1 && n.columnSpan * BOTH_SIDES >= width));
  const banded = new Set([...bands].map(n => n.row));

  // A panel at the side stops where the bands start, so they can pass under or over it.
  for (const side of shapes.filter(n => !bands.has(n) && n.rowSpan > 1)) {
    const free: number[][] = [];
    for (let row = side.row; row < side.row + side.rowSpan; row++) {
      if (banded.has(row)) continue;
      const run = free.at(-1);
      if (run && run.at(-1) === row - 1) run.push(row); else free.push([row]);
    }
    const longest = free.sort((a, b) => b.length - a.length)[0];
    if (longest) { side.row = longest[0]!; side.rowSpan = longest.length; }
  }

  // In a flow that reads across, a step is not tucked under the step before it. Panels stacked between the same two
  // neighbours are peers of one stage and stay stacked.
  const root = (key: string): PlannedNode | undefined => {
    let at = plan.nodes.find(n => n.key === key);
    while (at && at.parent !== null) at = plan.nodes.find(n => n.key === at!.parent);
    return at;
  };
  const links = plan.edges.flatMap(edge => {
    const from = root(edge.from); const to = root(edge.to);
    return from && to && from !== to ? [{ from, to }] : [];
  });
  const near = (node: PlannedNode): Set<PlannedNode> => new Set(links.flatMap(l => l.from === node ? [l.to] : l.to === node ? [l.from] : []));
  const inline = (a: PlannedNode, b: PlannedNode): boolean => a.column < b.column + b.columnSpan && b.column < a.column + a.columnSpan;
  if (links.filter(l => !inline(l.from, l.to)).length > links.filter(l => inline(l.from, l.to)).length) {
    for (const { from, to } of links) {
      if (bands.has(from) || bands.has(to) || from.kind !== 'container' || to.kind !== 'container') continue;
      if (from.column !== to.column || from.columnSpan > 1 || to.columnSpan > 1) continue;
      const shared = [...near(from)].filter(n => near(to).has(n)).length;
      if (shared >= BOTH_SIDES) continue;
      const column = from.column;
      for (const n of top) {
        if (n.column > column) n.column++;
        else if (n.columnSpan > 1 && n.column + n.columnSpan > column) n.columnSpan++;
      }
      to.column = column + 1;
    }
  }

  // Between two bands every column starts and ends on the same lines.
  const clear = (node: PlannedNode, row: number): boolean => !banded.has(row) && !top.some(o => o !== node && inline(o, node) && o.row <= row && row < o.row + o.rowSpan);
  const open = shapes.filter(n => !bands.has(n));
  const rows = open.flatMap(n => Array.from({ length: n.rowSpan }, (_, i) => n.row + i));
  const section = (row: number): [number, number] => {
    let low = row; let high = row;
    while (rows.includes(low - 1) && !banded.has(low - 1)) low--;
    while (rows.includes(high + 1) && !banded.has(high + 1)) high++;
    return [low, high];
  };
  for (const node of open.filter(n => n.kind === 'container').sort((a, b) => a.row - b.row)) {
    const [low, high] = section(node.row);
    while (node.row + node.rowSpan <= high && clear(node, node.row + node.rowSpan)) node.rowSpan++;
    while (node.row > low && clear(node, node.row - 1)) { node.row--; node.rowSpan++; }
  }
}

/** One axis of a sibling grid: the rows or columns in use, their sizes, and the space after each. */
interface Tracks { index: number[]; size: number[]; gap: number[] }
const offset = (t: Tracks, to: number): number => t.size.slice(0, to).reduce((sum, size, i) => sum + (size > 0 ? size + t.gap[i]! : 0), 0);
function extent(t: Tracks, from = 0, to = t.size.length - 1): number {
  let total = 0; let pending = 0;
  for (let i = from; i <= to; i++) { if (t.size[i]! === 0) continue; total += pending + t.size[i]!; pending = t.gap[i]!; }
  return total;
}
/** Shares a shortfall across the tracks a shape covers, so a band lines up with the columns under it. Each grows alike and the gaps stay equal. */
function widen(t: Tracks, from: number, to: number, target: number): void {
  const count = to - from + 1;
  const short = target - t.size.slice(from, to + 1).reduce((a, b) => a + b, 0) - t.gap.slice(from, to).reduce((a, b) => a + b, 0);
  if (short <= 0) return;
  // Rounded up: a pixel given to one track and not another puts the middle of the stack off centre and kinks a straight connector.
  const each = Math.ceil(short / count);
  for (let i = from; i <= to; i++) t.size[i]! += each;
}

interface Inset { left: number; top: number; right: number; bottom: number }
interface Frame { columns: Tracks; rows: Tracks; inset: Inset; /** Space above the first row, and the full height, where a stage box reaches past its row. */ lead: number; height: number; soft: Set<string> }
const CARD_KINDS: readonly DiagramKind[] = ['process', 'document', 'hexagon', 'terminator'];
const edgeLabel = (label: string): { width: number; height: number } => {
  const lines = wrap(label.trim(), EDGE_LABEL_WIDTH, EDGE_LABEL_FONT).slice(0, EDGE_LABEL_LINES);
  return { width: Math.ceil(Math.max(...lines.map(line => line.length), 0) * EDGE_LABEL_FONT * CHAR_RATIO) + EDGE_LABEL_ROOM, height: Math.ceil(lines.length * EDGE_LABEL_FONT * LINE_RATIO) + EDGE_LABEL_ROOM };
};

export function buildDesignedDiagram(plan: DiagramPlan, original = emptyDiagram()): DiagramDocument {
  const style = LOOK_STYLES[plan.look];
  const architecture = plan.look === 'architecture';
  const specs = new Map(plan.nodes.map(n => [n.key, n]));
  const byKey = new Map<string, DiagramNode>();
  /** Shapes the user drew keep their size; everything else is sized by the layout. */
  const kept = new Set<string>();
  const ids = new Set<string>();
  // A panel's colour carries to the cards and panels inside it that have none of their own.
  const colourOf = (spec: PlannedNode): Colour => {
    for (let at: PlannedNode | undefined = spec; at; at = at.parent === null ? undefined : specs.get(at.parent)) {
      if (at.colour !== 'grey') return at.colour;
      if (!architecture) break;
    }
    return 'grey';
  };
  if (architecture) {
    // In a row of panels a lone card is drawn as a panel too, so everything in the row is one height.
    for (const spec of plan.nodes) {
      if (spec.kind !== 'process' || spec.parent === null || spec.role !== null || spec.icon !== null || spec.stepType !== null || (spec.originalId !== null && !plan.redraw)) continue;
      const siblings = plan.nodes.filter(n => n !== spec && n.parent === spec.parent);
      if (siblings.length > 1 && siblings.every(n => n.kind === 'container') && siblings.some(n => n.row < spec.row + spec.rowSpan && spec.row < n.row + n.rowSpan)) spec.kind = 'container';
    }
  }
  for (const spec of plan.nodes) {
    const existing = spec.originalId === null ? undefined : original.nodes.find(n => n.id === spec.originalId);
    if (spec.originalId && !existing) throw new ValidationError('Ariadne referenced a shape outside the source diagram.');
    if (spec.kind === 'image' && existing?.kind !== 'image') throw new ValidationError('Ariadne can preserve source images, not invent new image assets.');
    // A redraw restyles the shape, but the role, icon and callout it already carries are content and stay.
    const styled: PlannedNode = plan.redraw && existing !== undefined ? {
      ...spec, icon: spec.icon ?? existing.icon ?? null, callout: spec.callout ?? existing.calloutType ?? null,
      role: spec.role ?? ROLE_NAMES.find(role => ROLE_HEADERS[role] === existing.header) ?? null,
    } : spec;
    const fresh = appearance(styled, plan.look, colourOf(spec), spec.parent !== null);
    // A card a redraw opens into a panel now shows its old list as cards, so the list does not stay behind as its description.
    const opened = plan.redraw && fresh.kind === 'container' && existing?.kind !== 'container';
    const description = spec.description.trim() !== '' || opened ? spec.description : existing?.description;
    let node: DiagramNode;
    if (existing !== undefined && existing.kind === fresh.kind && (!plan.redraw || existing.kind === 'image')) {
      // A shape the user already drew keeps its own look and size; only what the plan explicitly sets on it changes.
      const restyle = spec.colour !== 'grey' || spec.role !== null || spec.icon !== null || spec.stepType !== null || spec.callout !== null;
      const relabelled = existing.label !== spec.label;
      node = {
        ...existing, ...(restyle ? { fill: fresh.fill, stroke: fresh.stroke, ...(fresh.header !== undefined ? { header: fresh.header } : {}),
          ...(fresh.icon !== undefined ? { icon: fresh.icon } : {}), ...(fresh.calloutType !== undefined ? { calloutType: fresh.calloutType } : {}),
          ...(fresh.flow !== undefined ? { flow: { ...existing.flow, ...fresh.flow } } : {}) } : {}),
        label: spec.label, x: 0, y: 0, parentId: null,
        width: relabelled && spec.kind !== 'image' ? Math.max(existing.width, fresh.width) : existing.width,
        height: relabelled && spec.kind !== 'image' ? Math.max(existing.height, fresh.height) : existing.height,
      };
      kept.add(spec.key);
    } else {
      const carried: Partial<DiagramNode> = { ...existing };
      delete carried.textAlign; delete carried.textVerticalAlign; delete carried.strokeWidth;
      node = { ...carried, id: existing?.id ?? randomUUID(), label: spec.label, x: 0, y: 0, parentId: null, assetId: existing?.assetId ?? null, ...fresh };
    }
    if (description !== undefined && description.trim() !== '') node.description = description;
    else delete node.description;
    byKey.set(spec.key, node);
    ids.add(node.id);
  }

  if (architecture) squareUp(plan);
  // A band (a panel running over several columns) takes any columns still free beside it, so bands line up however the plan counted them.
  if (architecture) for (const band of plan.nodes.filter(n => n.kind === 'container' && n.columnSpan > 1)) {
    const siblings = plan.nodes.filter(n => n.parent === band.parent);
    const first = Math.min(...siblings.map(n => n.column)); const end = Math.max(...siblings.map(n => n.column + n.columnSpan));
    const free = (column: number): boolean => !siblings.some(o => o !== band && o.column <= column && column < o.column + o.columnSpan
      && o.row < band.row + band.rowSpan && band.row < o.row + o.rowSpan);
    while (band.column + band.columnSpan < end && free(band.column + band.columnSpan)) band.columnSpan++;
    while (band.column > first && free(band.column - 1)) { band.column--; band.columnSpan++; }
  }

  const group = (spec: PlannedNode): boolean => spec.kind === 'container' || spec.kind === 'swimlane';
  // A title or heading runs across the columns beside it; it must not stretch the one it starts in.
  const loose = (spec: PlannedNode): boolean => spec.kind === 'text' && spec.textSize !== 'body';
  const card = (spec: PlannedNode): boolean => CARD_KINDS.includes(byKey.get(spec.key)!.kind);
  /** The child of `parent` that holds this shape, or undefined when it sits elsewhere. */
  const under = (key: string, parent: string | null): string | undefined => {
    for (let at = specs.get(key); at; at = at.parent === null ? undefined : specs.get(at.parent)) if (at.parent === parent) return at.key;
    return undefined;
  };
  const frames = new Map<string | null, Frame>();
  const floors = new Map<string, number>();
  /** The space a sibling group's contents need, including a title or heading that overhangs its columns. */
  const needs = (parent: string | null): { width: number; height: number } => {
    const frame = frames.get(parent)!;
    const overhang = plan.nodes.filter(n => n.parent === parent && loose(n))
      .map(n => offset(frame.columns, frame.columns.index.indexOf(n.column)) + byKey.get(n.key)!.width);
    return { width: Math.max(extent(frame.columns), ...overhang), height: frame.height };
  };
  /** Sizes a sibling group bottom-up. */
  const size = (parent: string | null): void => {
    const children = plan.nodes.filter(n => n.parent === parent);
    const lane = parent !== null && specs.get(parent)!.kind === 'swimlane';
    const inset: Inset = parent === null ? { left: 0, top: 0, right: 0, bottom: 0 }
      : lane ? { left: SWIMLANE_HEADER + SWIMLANE_PAD, top: SWIMLANE_PAD, right: SWIMLANE_PAD, bottom: SWIMLANE_PAD }
        : { left: CONTAINER_PAD, top: CONTAINER_TOP, right: CONTAINER_PAD, bottom: CONTAINER_PAD };
    for (const spec of children) if (group(spec)) size(spec.key);
    // Among cards only, one that spans columns keeps the common size, unless it is a bar across the whole group on its own row.
    if (architecture && parent !== null && children.every(card)) {
      const first = Math.min(...children.map(n => n.column)); const end = Math.max(...children.map(n => n.column + n.columnSpan));
      for (const spec of children.filter(n => n.columnSpan > 1)) {
        const bar = spec.column === first && spec.column + spec.columnSpan === end && !children.some(o => o !== spec && o.row < spec.row + spec.rowSpan && spec.row < o.row + o.rowSpan);
        if (!bar) spec.columnSpan = 1;
      }
    }
    // Lanes share one time axis: a step sits under the step in the lane above that happens at the same point.
    const lanes = children.filter(n => n.kind === 'swimlane').map(n => frames.get(n.key)!.columns);
    if (lanes.length > 1) {
      const index = [...new Set(lanes.flatMap(t => t.index))].sort((a, b) => a - b);
      const widest = (column: number, values: (t: Tracks) => number[]): number => Math.max(...lanes.map(t => values(t)[t.index.indexOf(column)] ?? 0));
      const shared = { index, size: index.map(c => widest(c, t => t.size)), gap: index.map(c => widest(c, t => t.gap)) };
      for (const t of lanes) { t.index = [...shared.index]; t.size = [...shared.size]; t.gap = [...shared.gap]; }
    }
    for (const spec of children) {
      if (!group(spec)) continue;
      const node = byKey.get(spec.key)!;
      const content = needs(spec.key);
      const inner = frames.get(spec.key)!.inset;
      const swim = node.kind === 'swimlane';
      // A long title wraps inside a narrow panel, as the editor draws it, rather than making the panel wider than its cards.
      const glyph = node.fontSize * CHAR_RATIO;
      const word = Math.ceil(Math.max(...node.label.split(/\s+/).map(part => part.length)) * glyph);
      const least = Math.max(word, Math.min(Math.ceil(node.label.length * glyph), style.cardWidth)) + CONTAINER_PAD * BOTH_SIDES;
      node.width = Math.max(swim ? 0 : least, content.width + inner.left + inner.right, floors.get(spec.key) ?? 0);
      const lines = wrap(node.label, node.width - CONTAINER_PAD, node.fontSize).length;
      const header = Math.max(CONTAINER_HEADER, Math.ceil(node.fontSize + (lines - 1) * node.fontSize * LINE_RATIO) + CONTAINER_HEADER_PAD);
      if (!swim) inner.top = Math.max(node.label ? CONTAINER_TOP : 0, header + CONTAINER_PAD);
      node.height = Math.max(swim ? style.cardHeight + SWIMLANE_PAD * BOTH_SIDES : header, content.height + inner.top + inner.bottom);
    }
    const gapX = parent === null ? style.gapX : style.innerGapX;
    const gapY = parent === null ? style.gapY : style.innerGapY;
    // A stage box with nothing above or below it in its columns sits centred on its row's line and may reach past the row,
    // so a branch under a decision stays close to the decision instead of being pushed below the tallest stage.
    const soft = (n: PlannedNode): boolean => !architecture && n.kind === 'container' && n.rowSpan === 1 && !children.some(o => o !== n
      && (o.row + o.rowSpan <= n.row || o.row > n.row) && o.column < n.column + n.columnSpan && n.column < o.column + o.columnSpan);
    // A title or heading takes its own height but never stretches the column it starts in.
    const sized = (across: boolean): PlannedNode[] => across ? children.filter(n => !loose(n)) : children.filter(n => !soft(n));
    const tracks = (start: (n: PlannedNode) => number, span: (n: PlannedNode) => number, measured: (n: DiagramNode) => number, gap: number, across: boolean): Tracks => {
      const index = [...new Set(children.flatMap(n => Array.from({ length: span(n) }, (_, i) => start(n) + i)))].sort((a, b) => a - b);
      const t: Tracks = { index, size: index.map(() => 0), gap: index.map(() => gap) };
      for (const n of sized(across).filter(n => span(n) === 1)) { const i = index.indexOf(start(n)); t.size[i] = Math.max(t.size[i]!, measured(byKey.get(n.key)!)); }
      return t;
    };
    /** A shape over several tracks widens them. Run once the gaps are settled, or the tracks grow for space the gaps already give. */
    const reach = (t: Tracks, start: (n: PlannedNode) => number, span: (n: PlannedNode) => number, measured: (n: DiagramNode) => number, across: boolean): void => {
      for (const n of sized(across).filter(n => span(n) > 1).sort((a, b) => span(a) - span(b))) widen(t, t.index.indexOf(start(n)), t.index.indexOf(start(n) + span(n) - 1), measured(byKey.get(n.key)!));
    };
    const columns = tracks(n => n.column, n => n.columnSpan, n => n.width, gapX, true);
    // A shape that needs more height than the rows it was given takes the free rows beneath it, rather than stretching the panels stacked beside it.
    const bare = tracks(n => n.row, n => n.rowSpan, n => n.height, gapY, false);
    for (const n of children.filter(n => n.rowSpan > 1)) {
      const free = (row: number): boolean => !children.some(o => o !== n && o.row <= row && row < o.row + o.rowSpan
        && o.column < n.column + n.columnSpan && n.column < o.column + o.columnSpan);
      const first = bare.index.indexOf(n.row);
      let last = bare.index.indexOf(n.row + n.rowSpan - 1);
      while (byKey.get(n.key)!.height > extent(bare, first, last) && last + 1 < bare.index.length && free(bare.index[last + 1]!)) {
        last++;
        n.rowSpan = bare.index[last]! - n.row + 1;
      }
    }
    const rows = tracks(n => n.row, n => n.rowSpan, n => n.height, gapY, false);
    // A labelled connector between neighbours needs room for its label.
    for (const edge of plan.edges) {
      if (!edge.label.trim()) continue;
      const a = under(edge.from, parent); const b = under(edge.to, parent);
      if (a === undefined || b === undefined || a === b) continue;
      const [first, second] = [specs.get(a)!, specs.get(b)!];
      const room = edgeLabel(edge.label);
      const between = (t: Tracks, start: (n: PlannedNode) => number, span: (n: PlannedNode) => number, need: number): boolean => {
        const [low, high] = start(first) <= start(second) ? [first, second] : [second, first];
        const last = t.index.indexOf(start(low) + span(low) - 1);
        if (start(low) + span(low) > start(high)) return false;
        t.gap[last] = Math.max(t.gap[last]!, need);
        return true;
      };
      if (!between(columns, n => n.column, n => n.columnSpan, room.width + STUB * BOTH_SIDES)) between(rows, n => n.row, n => n.rowSpan, room.height + STUB * BOTH_SIDES);
    }
    // Spacing is equal: the widest gap anything needs is every gap in the group, across and down alike in an architecture diagram.
    const across = Math.max(0, ...columns.gap); const down = Math.max(0, ...rows.gap);
    columns.gap = columns.gap.map(() => architecture ? Math.max(across, down) : across);
    rows.gap = rows.gap.map(() => architecture ? Math.max(across, down) : down);
    // Lanes sit flush against each other, as he draws them.
    rows.index.slice(0, -1).forEach((row, i) => {
      const touching = children.filter(n => n.row + n.rowSpan - 1 === row || n.row === rows.index[i + 1]);
      if (touching.every(n => n.kind === 'swimlane')) rows.gap[i] = 0;
    });
    reach(columns, n => n.column, n => n.columnSpan, n => n.width, true);
    reach(rows, n => n.row, n => n.rowSpan, n => n.height, false);
    // Cards in a panel are one size, as he draws them; so are panels stacked in a grid inside another.
    const grid = children.every(group) && rows.index.length > 1 && columns.index.length > 1;
    if (architecture && parent !== null && children.length > 0 && (children.every(card) || grid)) {
      const width = Math.max(...columns.size); const height = Math.max(...rows.size);
      columns.size = columns.size.map(v => v > 0 ? width : 0); rows.size = rows.size.map(v => v > 0 ? height : 0);
    }
    const middle = (n: PlannedNode): number => { const i = rows.index.indexOf(n.row); return offset(rows, i) + rows.size[i]! * HALF; };
    const stages = children.filter(soft);
    const lead = Math.max(0, ...stages.map(n => Math.ceil(byKey.get(n.key)!.height * HALF - middle(n))));
    const height = lead + Math.max(extent(rows), ...stages.map(n => Math.ceil(middle(n) + byKey.get(n.key)!.height * HALF)));
    frames.set(parent, { columns, rows, inset, lead, height, soft: new Set(stages.map(n => n.key)) });
  };
  /** Places a sibling group top-down in the space it was finally given, which may be more than it asked for. */
  const place = (parent: string | null, x: number, y: number, width: number, height: number): void => {
    const frame = frames.get(parent)!;
    const fill = (t: Tracks, space: number): Tracks => {
      const grown: Tracks = { index: t.index, size: [...t.size], gap: t.gap };
      const used = grown.size.flatMap((v, i) => v > 0 ? [i] : []);
      const spare = Math.floor(space - extent(t));
      if (spare > 0 && used.length > 0) used.forEach((i, at) => { grown.size[i]! += Math.floor(spare / used.length) + (at < spare % used.length ? 1 : 0); });
      return grown;
    };
    const children = plan.nodes.filter(n => n.parent === parent);
    // Placing does not stretch cards (scaleCards sizes them). In an outer panel they are spread evenly both ways; in a panel
    // inside another they stay a tight group, centred across it and read from the top.
    const tight = architecture && parent !== null && children.length > 0 && children.every(card);
    const spread = tight && specs.get(parent)!.parent === null;
    const even = (t: Tracks, space: number): { tracks: Tracks; before: number } => {
      const used = t.size.flatMap((v, i) => v > 0 ? [i] : []);
      const share = Math.max(0, Math.floor((space - extent(t)) / (used.length + 1)));
      const tracks = { index: t.index, size: t.size, gap: t.gap.map(gap => gap + share) };
      // Centred, so the margins match however the pixels divide.
      return { tracks, before: Math.max(0, Math.floor((space - extent(tracks)) * HALF)) };
    };
    const across = spread ? even(frame.columns, width) : undefined;
    const down = spread ? even(frame.rows, height) : undefined;
    const columns = across?.tracks ?? (tight ? frame.columns : fill(frame.columns, width));
    if (across) x += across.before;
    else if (tight) x += Math.max(0, Math.floor((width - extent(columns)) * HALF));
    if (down) y += down.before;
    // Elsewhere things spread down a panel only when it runs beside a stack of siblings. Paragraphs always read from the top.
    const rows = down?.tracks ?? (!tight && parent !== null && specs.get(parent)!.rowSpan > 1 && !children.every(n => n.kind === 'text') ? fill(frame.rows, height) : frame.rows);
    const nested = children.some(group);
    for (const spec of children) {
      const node = byKey.get(spec.key)!;
      const col = columns.index.indexOf(spec.column); const row = rows.index.indexOf(spec.row);
      const area = {
        x: x + offset(columns, col), y: y + frame.lead + offset(rows, row),
        width: extent(columns, col, columns.index.indexOf(spec.column + spec.columnSpan - 1)), height: extent(rows, row, rows.index.indexOf(spec.row + spec.rowSpan - 1)),
      };
      // Panels and lanes take their whole cell so edges line up; steps keep their size on a shared centreline.
      // In a tight group the cell is the one card size; elsewhere a card is a bar only across columns or between the panels stacked with it.
      const fills = !kept.has(spec.key) && (node.kind === 'swimlane' || (architecture && node.kind === 'container'));
      const fitted = !kept.has(spec.key) && architecture && parent !== null && card(spec);
      if (fills || (fitted && (tight || spec.columnSpan > 1 || nested))) node.width = Math.max(node.width, area.width);
      if (fills || (fitted && (tight || spec.rowSpan > 1))) node.height = Math.max(node.height, area.height);
      const centred = !group(spec) && node.kind !== 'text';
      node.x = Math.round(area.x + (centred ? (area.width - node.width) * HALF : 0));
      node.y = Math.round(area.y + (centred || frame.soft.has(spec.key) ? (area.height - node.height) * HALF : 0));
      node.parentId = parent === null ? null : byKey.get(parent)!.id;
      if (group(spec)) {
        const inner = frames.get(spec.key)!.inset;
        place(spec.key, node.x + inner.left, node.y + inner.top, node.width - inner.left - inner.right, node.height - inner.top - inner.bottom);
      }
    }
  };
  // A pillar (a panel of cards running down beside others) is a single column, as he draws them.
  if (architecture) for (const pillar of plan.nodes.filter(n => n.parent === null && n.kind === 'container' && n.rowSpan > 1)) {
    const inside = plan.nodes.filter(n => n.parent === pillar.key);
    if (inside.every(card)) inside.sort((a, b) => a.row - b.row || a.column - b.column).forEach((spec, row) => Object.assign(spec, { row, column: 0, rowSpan: 1, columnSpan: 1 }));
  }
  // A band of panels is one row, as he draws a foundation, rather than a grid with small cards floating in wide panels.
  const panelRows: { band: PlannedNode; panels: { spec: PlannedNode; across: number; empty: boolean }[] }[] = [];
  if (architecture) for (const band of plan.nodes.filter(n => n.parent === null && n.kind === 'container' && n.rowSpan === 1 && n.columnSpan > 1)) {
    const inside = plan.nodes.filter(n => n.parent === band.key);
    if (inside.length < PANEL_ROW_FEWEST || inside.length > PANEL_ROW_MOST) continue;
    const cardsOf = (panel: PlannedNode): PlannedNode[] => plan.nodes.filter(n => n.parent === panel.key);
    if (!inside.every(panel => panel.kind === 'container' && !kept.has(panel.key) && cardsOf(panel).every(n => card(n) && !kept.has(n.key)))) continue;
    const order = (a: PlannedNode, b: PlannedNode): number => a.row - b.row || a.column - b.column;
    const panels = inside.sort(order).map((spec, column) => {
      const cards = cardsOf(spec).sort(order);
      const across = Math.ceil(cards.length / PANEL_ROW_DEPTH);
      cards.forEach((n, i) => Object.assign(n, { row: Math.floor(i / across), column: i % across, rowSpan: 1, columnSpan: 1 }));
      Object.assign(spec, { row: 0, column, rowSpan: 1, columnSpan: 1 });
      return { spec, across: across || EMPTY_PANEL_CARDS, empty: cards.length === 0 };
    });
    panelRows.push({ band, panels });
  }
  // Sizes are consistent: the cards she draws are one size across the whole diagram, not only within a panel.
  if (architecture) {
    const cards = plan.nodes.filter(n => card(n) && !kept.has(n.key)).map(n => byKey.get(n.key)!);
    const width = Math.max(0, ...cards.map(n => n.width)); const height = Math.max(0, ...cards.map(n => n.height));
    for (const node of cards) Object.assign(node, { width, height });
  }
  const arrange = (): void => {
    size(null);
    place(null, style.gapX, style.gapY, extent(frames.get(null)!.columns), needs(null).height);
  };
  /**
   * Cards grow to fill the panel that holds them, as he draws them. Panels of one sort (the bands, the pillars, a stack)
   * share a card height and each fills its own width. Panels inside one panel share both, so neighbours look alike.
   */
  const scaleCards = (): void => {
    const sorts = new Map<string, { width: number; height: number; band: boolean; panels: { width: number; cards: DiagramNode[] }[] }>();
    for (const panel of plan.nodes.filter(n => n.kind === 'container')) {
      const inside = plan.nodes.filter(n => n.parent === panel.key);
      if (inside.length === 0 || !inside.every(n => card(n) && !kept.has(n.key))) continue;
      const node = byKey.get(panel.key)!;
      const { columns, rows, inset } = frames.get(panel.key)!;
      const fit = (tracks: Tracks, space: number): number => {
        const count = tracks.size.filter(v => v > 0).length;
        return Math.floor((space - (count - 1) * Math.max(0, ...tracks.gap)) / count);
      };
      const band = panel.parent === null && panel.rowSpan === 1 && panel.columnSpan > 1;
      const sort = panel.parent !== null ? `in ${panel.parent}` : band ? 'band' : panel.rowSpan > 1 ? 'pillar' : `stack ${panel.column}`;
      const found = sorts.get(sort) ?? { width: Infinity, height: Infinity, band, panels: [] };
      const width = fit(columns, node.width - inset.left - inset.right);
      found.width = Math.min(found.width, width);
      found.height = Math.min(found.height, fit(rows, node.height - inset.top - inset.bottom));
      found.panels.push({ width, cards: inside.filter(n => n.columnSpan === 1 && n.rowSpan === 1).map(n => byKey.get(n.key)!) });
      sorts.set(sort, found);
    }
    // In a row of panels one card width fills the band, whatever each panel holds.
    for (const { band, panels } of panelRows) {
      const { inset, columns } = frames.get(band.key)!;
      const gap = style.innerGapX;
      const fixed = panels.reduce((sum, p) => sum + CONTAINER_PAD * BOTH_SIDES + (p.across - 1) * gap, (panels.length - 1) * Math.max(0, ...columns.gap));
      const width = Math.floor((byKey.get(band.key)!.width - inset.left - inset.right - fixed) / panels.reduce((sum, p) => sum + p.across, 0));
      sorts.delete(`in ${band.key}`);
      for (const { spec, across, empty } of panels) {
        if (empty) floors.set(spec.key, across * width + (across - 1) * gap + CONTAINER_PAD * BOTH_SIDES);
        for (const n of plan.nodes.filter(o => o.parent === spec.key)) byKey.get(n.key)!.width = Math.max(byKey.get(n.key)!.width, width);
      }
    }
    for (const [sort, { width: shared, height, band, panels }] of sorts) {
      // A band is as tall as its cards, so only their width decides how tall they are.
      const tall = Math.round(shared / CARD_PROPORTION);
      for (const { width, cards } of panels) for (const node of cards) Object.assign(node, {
        width: Math.max(node.width, sort.startsWith('in ') ? shared : width), height: Math.max(node.height, band ? tall : Math.min(height, tall)),
      });
    }
  };
  arrange();
  if (architecture) {
    scaleCards();
    arrange();
  }

  const ancestors = (node: DiagramNode): Set<string> => {
    const found = new Set<string>();
    while (node.parentId) {
      found.add(node.parentId);
      node = [...byKey.values()].find(n => n.id === node.parentId)!;
    }
    return found;
  };
  let loops = 0;
  const nodes = [...byKey.values()];
  const agentic = plan.look === 'agentic';
  type Pair = [DiagramPort, DiagramPort];
  const padded = (shapes: DiagramNode[], pad: number): Rect[] => shapes.map(n => ({ x: n.x - pad, y: n.y - pad, width: n.width + pad * BOTH_SIDES, height: n.height + pad * BOTH_SIDES }));
  // The pairs of ports a connector may take, best first. Shapes side by side join at their facing sides, or failing that under
  // or over the two of them; stacked shapes top to bottom, or failing that round one side. Shapes that are neither take one bend
  // or an S, leaving the way the connector mostly runs. A two-way connector keeps the order his panels are joined in.
  const wires = plan.edges.map(spec => {
    const source = byKey.get(spec.from)!; const target = byKey.get(spec.to)!;
    const excluded = new Set([source.id, target.id, ...ancestors(source), ...ancestors(target)]);
    // A lane is a band the flow crosses, not a box to go round: only the shapes in it are in the way.
    const others = nodes.filter(n => !excluded.has(n.id) && n.kind !== 'swimlane');
    const obstacles = padded(others, style.routePad);
    const boxes = nodes.filter(n => excluded.has(n.id) && n !== source && n !== target);
    const overlapX = Math.min(source.x + source.width, target.x + target.width) - Math.max(source.x, target.x);
    const overlapY = Math.min(source.y + source.height, target.y + target.height) - Math.max(source.y, target.y);
    const dx = target.x + target.width * HALF - source.x - source.width * HALF;
    const dy = target.y + target.height * HALF - source.y - source.height * HALF;
    const across: Pair = dx >= 0 ? ['right', 'left'] : ['left', 'right'];
    const down: Pair = dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom'];
    const bySide: Pair = [across[0], down[1]]; const byEnd: Pair = [down[0], across[1]];
    const loop = source.id === target.id;
    const diagonal = !loop && overlapX <= 0 && overlapY <= 0;
    const horizontal = Math.abs(target.x - source.x) >= Math.abs(target.y - source.y);
    const forward = horizontal ? target.x >= source.x : target.y >= source.y;
    // Panels beside each other join at their facing sides and stacked ones top to bottom, however tall or wide either is.
    const beside = overlapY > 0 && overlapX <= 0;
    const stacked = overlapX > 0 && overlapY <= 0;
    const architecturePorts: Pair = spec.role === 'feedback' ? ['top', 'top']
      : beside ? across : stacked ? down
        : horizontal ? (forward ? ['right', 'left'] : ['left', 'right']) : (forward ? ['bottom', 'top'] : ['top', 'bottom']);
    const options: Pair[] = loop ? [['right', 'top']] : architecture ? [architecturePorts]
      : diagonal ? (spec.twoWay || Math.abs(dx) >= Math.abs(dy) ? [bySide, byEnd, across, down] : [byEnd, bySide, down, across])
        : overlapX <= 0 ? [across, ['bottom', 'bottom'], ['top', 'top']]
          : overlapY <= 0 ? [down, ['left', 'left'], ['right', 'right']]
            : [Math.abs(dx) >= Math.abs(dy) ? across : down];
    // The line the editor would draw for each pair, and whether it would cross a shape or lie on the border of a box an end sits in.
    const unbent = options.map(([out, into]) => editorRoute(port(source, out), out, source, port(target, into), into, target));
    const tight = unbent.map(route => blocked(route, obstacles) || offBorders(route, boxes, 0).length > 0);
    return { spec, source, target, others, obstacles, boxes, loop, diagonal, options, unbent, tight };
  });
  interface Laid { waypoints: DiagramPoint[]; route: DiagramPoint[]; runs: Rect[] }
  const laid = new Map<string, Laid>();
  /** The line a connector takes between one of its pairs of ports. */
  const lay = (index: number, rank: number): Laid => {
    const known = laid.get(`${index}:${rank}`);
    if (known !== undefined) return known;
    const { source, target, others, obstacles, boxes, loop, options, unbent, tight } = wires[index]!;
    const [sourcePort, targetPort] = options[rank]!;
    const s = port(source, sourcePort); const t = port(target, targetPort);
    const a = stub(s, sourcePort); const b = stub(t, targetPort);
    const own = unbent[rank]!;
    let waypoints: DiagramPoint[] = [];
    // The user's connectors carry fixed bends only where they must; the editor draws the rest and keeps them tidy when shapes move.
    if (tight[rank]! && !loop && blocked(own, obstacles)) {
      // Round the shapes in the way: a stub's distance from them where there is room, closer where there is not; no bends when walled off, leaving the line to the editor.
      for (const pad of [STUB, style.routePad]) {
        const path = detour(a, b, [...padded(others, pad), source, target]);
        if (path === null) continue;
        // A clear straight run still needs one fixed point, or the editor would go back to the line that crossed a shape.
        const stops = path.length > BOTH_SIDES ? path.slice(1, -1) : [{ x: (a.x + b.x) * HALF, y: (a.y + b.y) * HALF }];
        if (!blocked(bentRoute(s, sourcePort, t, targetPort, stops), [...obstacles, source, target])) {
          waypoints = stops;
          break;
        }
      }
    } else if (tight[rank]! && !loop) {
      // Off the border of the box: one fixed point that moves the run outside it without adding a bend, again a stub's distance where there is room.
      waypoints = [STUB, style.routePad].flatMap(pad => offBorders(own, boxes, pad)).filter(stop => {
        const moved = bentRoute(s, sourcePort, t, targetPort, [stop]);
        return moved.length <= own.length && !blocked(moved, obstacles) && offBorders(moved, boxes, 0).length === 0;
      }).slice(0, 1);
    }
    // A connector that turns between two facing sides turns half way, so its run is evenly spaced between them.
    const out = OUTWARD[sourcePort]; const into = OUTWARD[targetPort];
    if (architecture && !loop && waypoints.length === 0 && out.x + into.x === 0 && out.y + into.y === 0
      && (t.x - s.x) * out.x + (t.y - s.y) * out.y > 0 && Math.abs((t.x - s.x) * out.y - (t.y - s.y) * out.x) > 1) {
      const half: DiagramPoint = { x: (s.x + t.x) * HALF, y: (s.y + t.y) * HALF };
      const stops = out.y === 0 ? [{ x: half.x, y: s.y }, { x: half.x, y: t.y }] : [{ x: s.x, y: half.y }, { x: t.x, y: half.y }];
      const middle = bentRoute(s, sourcePort, t, targetPort, stops);
      if (!blocked(middle, obstacles) && offBorders(middle, boxes, 0).length === 0) waypoints = stops;
    }
    const route = waypoints.length > 0 ? bentRoute(s, sourcePort, t, targetPort, waypoints) : own;
    const found = { waypoints, route, runs: runs(route) };
    laid.set(`${index}:${rank}`, found);
    return found;
  };
  /** How many connectors so far leave by each port, enter by it, or run between each pair of ports: counted, so that a choice can be tried and taken back. */
  const used = new Map<string, number>();
  const ends = (index: number, rank: number): { exit: string; entry: string; both: string } => {
    const { source, target, options } = wires[index]!;
    const [out, into] = options[rank]!;
    const exit = `${source.id}:${out}`; const entry = `${target.id}:${into}`;
    return { exit, entry, both: [exit, entry].sort().join() };
  };
  const mark = (index: number, rank: number, by: number): void => {
    const { spec, loop } = wires[index]!;
    const { exit, entry, both } = ends(index, rank);
    // A two-way connector has no direction and a loop joins nothing else: neither makes a port a way in or a way out.
    for (const key of [`leaves ${exit}`, `joins ${both}`, ...(spec.twoWay || loop ? [] : [`out ${exit}`, `in ${entry}`])]) used.set(key, (used.get(key) ?? 0) + by);
  };
  const cost = (index: number, rank: number): number => {
    const { spec, diagonal, tight } = wires[index]!;
    const { exit, entry, both } = ends(index, rank);
    const taken = (key: string): number => (used.get(key) ?? 0) > 0 ? 1 : 0;
    // Facing shapes may share the port they naturally leave by, as a fork does; every other pair is there to find a free port.
    const shared = rank > 0 || diagonal ? taken(`leaves ${exit}`) * PORT_SHARED : 0;
    const either = rank + taken(`joins ${both}`) * LINE_COVERED + shared;
    // A two-way connector stays where his panels are joined: only another line in its place moves it.
    return spec.twoWay ? either : either + (taken(`in ${exit}`) + taken(`out ${entry}`)) * PORT_CLASH + (tight[rank]! ? ROUTE_BLOCKED : 0);
  };
  const chosen = new Map<number, number>();
  const settle = (index: number, rank: number): void => { chosen.set(index, rank); mark(index, rank, 1); };
  const cheapest = (index: number): number => wires[index]!.options.reduce((best, _, rank) => cost(index, rank) < cost(index, best) ? rank : best, 0);
  /**
   * Settles connectors that choose together. Each takes its cheapest pair in turn; where that leaves a crossing or worse,
   * they take the set of pairs that costs least between them instead. `others` are the lines theirs should not cross.
   */
  const choose = (group: number[], others: Rect[][]): void => {
    const weigh = (ranks: number[]): number => {
      const drawn = [...others];
      let total = 0;
      group.forEach((index, at) => {
        const own = lay(index, ranks[at]!);
        total += cost(index, ranks[at]!) + drawn.filter(other => blocked(own.route, other)).length * BRANCH_CROSSING;
        drawn.push(own.runs);
        mark(index, ranks[at]!, 1);
      });
      group.forEach((index, at) => mark(index, ranks[at]!, -1));
      return total;
    };
    let pick = group.map(index => { const rank = cheapest(index); mark(index, rank, 1); return rank; });
    group.forEach((index, at) => mark(index, pick[at]!, -1));
    let least = weigh(pick);
    const sets = least < BRANCH_CROSSING ? 0 : group.reduce((count, index) => count * wires[index]!.options.length, 1);
    for (let set = 0; set < sets; set++) {
      // The first connector's pair changes slowest, so of two sets that cost the same the earlier connector keeps its better pair.
      const ranks: number[] = [];
      group.reduceRight((rest, index, at) => { const size = wires[index]!.options.length; ranks[at] = rest % size; return Math.floor(rest / size); }, set);
      const total = weigh(ranks);
      if (total < least) { least = total; pick = ranks; }
    }
    group.forEach((index, at) => settle(index, pick[at]!));
  };
  // Facing shapes whose facing ports are free and clear take them first, in the order the plan gives them: the main path runs straight.
  const order = wires.map((_, index) => index).sort((a, b) => Number(wires[a]!.spec.role === 'feedback') - Number(wires[b]!.spec.role === 'feedback'));
  for (const feedback of [false, true]) {
    const phase = order.filter(index => (wires[index]!.spec.role === 'feedback') === feedback);
    let displaced: number[] = [];
    phase.forEach(index => {
      const wire = wires[index]!;
      if (wire.diagonal) return;
      if (wire.options.length === 1 || cost(index, 0) < ROUTE_BLOCKED) settle(index, 0);
      else displaced.push(index);
    });
    // Branches leaving one shape choose together so they do not cross.
    let waiting = phase.filter(index => wires[index]!.diagonal);
    while (waiting.length > 0) {
      const { source } = wires[waiting[0]!]!;
      const group = waiting.filter(index => wires[index]!.source === source).slice(0, JOINT_BRANCHES);
      waiting = waiting.filter(index => !group.includes(index));
      choose(group, [...chosen].filter(([index]) => wires[index]!.source === source && !wires[index]!.loop).map(([index, rank]) => lay(index, rank).runs));
    }
    // Returns and skips go under, over or round by a side that is still free.
    while (displaced.length > 0) {
      const pair = [wires[displaced[0]!]!.source, wires[displaced[0]!]!.target];
      const group = displaced.filter(index => pair.includes(wires[index]!.source) && pair.includes(wires[index]!.target)).slice(0, JOINT_BRANCHES);
      displaced = displaced.filter(index => !group.includes(index));
      choose(group, []);
    }
  }
  const edges = plan.edges.map((spec, index): DiagramEdge => {
    const { source, target, loop, options } = wires[index]!;
    const [sourcePort, targetPort] = options[chosen.get(index)!]!;
    const laidOut = lay(index, chosen.get(index)!);
    const route = laidOut.route;
    let waypoints = laidOut.waypoints;
    if (loop) {
      const a = stub(port(source, sourcePort), sourcePort); const b = stub(port(target, targetPort), targetPort);
      const corner = { x: a.x + LOOP_CLEARANCE - STUB, y: source.y - LOOP_CLEARANCE - loops++ * LOOP_STEP };
      waypoints = [{ x: corner.x, y: a.y }, corner, { x: b.x, y: corner.y }];
    }
    // Yes and No on a branch that turns a corner sit on its first leg, as he places them; on a straight branch they stay at the middle, where the editor puts them.
    // Two shapes whose centres are a rounding apart are still joined by a straight line.
    const spans = (along: (p: DiagramPoint) => number): boolean => Math.max(...route.map(along)) - Math.min(...route.map(along)) > 1;
    const branch = source.kind === 'decision' && !loop && spec.label !== '' && spec.label.length <= BRANCH_LABEL_CHARS && spans(p => p.x) && spans(p => p.y);
    const labelOffset = branch ? towardsStart(route, BRANCH_LABEL_REACH) : undefined;
    const previous = original.edges.find(e => e.sourceId === source.id && e.targetId === target.id && e.label === spec.label);
    const role = EDGE_ROLE_STYLES[spec.role];
    const stepEdge = agentic && source.flow !== undefined && target.flow !== undefined;
    const line = stepEdge ? EDGE_STYLES[role.flow] : role;
    return {
      ...previous, id: previous?.id ?? randomUUID(), sourceId: source.id, targetId: target.id, sourcePort, targetPort,
      route: 'orthogonal', waypoints, label: spec.label,
      stroke: line.stroke, dashed: line.dashed, arrows: spec.twoWay ? 'both' : 'end',
      ...(stepEdge ? { flow: { ...previous?.flow, edgeType: role.flow } } : {}),
      ...(labelOffset !== undefined ? { labelOffset } : previous ? { labelOffset: { x: 0, y: 0 } } : {}),
    };
  });
  const retained = (original.footnotes ?? []).filter(f => ids.has(f.targetId) || edges.some(e => e.id === f.targetId));
  const noted = new Set(retained.map(f => f.targetId));
  const footnotes: DiagramFootnote[] = [...retained, ...plan.nodes.flatMap(spec => {
    const node = byKey.get(spec.key)!;
    return spec.footnote && node.description !== undefined && !noted.has(node.id)
      ? [{ id: randomUUID(), targetId: node.id, source: 'description' as const }] : [];
  })];
  const diagramType = agentic ? 'ai-flow' as const : original.diagramType;
  const document: DiagramDocument = {
    ...emptyDiagram(), ...(diagramType ? { diagramType } : {}),
    nodes, edges,
    ...(footnotes.length > 0 || original.footnotes ? { footnotes } : {}),
    // The key is recorded, and kept hidden as it is in his own diagrams.
    legend: { visible: false, position: 'bottom-left', entries: plan.legend.map(e => ({ colour: BORDERS[e.colour], label: e.label })) },
  };
  return validateDiagramDocument(document, new Set(original.nodes.flatMap(n => n.assetId ? [n.assetId] : [])));
}
