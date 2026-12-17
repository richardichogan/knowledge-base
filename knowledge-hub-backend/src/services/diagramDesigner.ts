import { randomUUID } from 'node:crypto';
import type { LlmToolDefinition } from '../ai/foundryClient.js';
import {
  AI_FLOW_STEP_KINDS, AI_FLOW_STEP_TYPES, DIAGRAM_CALLOUT_TYPES, DIAGRAM_ICON_KINDS, DIAGRAM_ICON_NAMES, emptyDiagram,
  type AiFlowEdgeType, type AiFlowStepType, type DiagramCalloutType, type DiagramDocument, type DiagramFootnote, type DiagramIconName,
  type DiagramKind, type DiagramNode, type DiagramPoint, type DiagramPort,
} from '../types/diagram.js';
import { ValidationError } from '../types/errors.js';
import { EDGE_STYLES, STEP_STYLES } from './aiFlow.js';
import { validateDiagramDocument } from './diagramValidation.js';

const KINDS = ['process', 'decision', 'hexagon', 'terminator', 'document', 'text', 'container', 'swimlane', 'image', 'arrow', 'line'] as const;

/**
 * The three looks the user's own diagrams use. Sizes, spacing and colours below are measured from them, so a new
 * diagram sits beside the user's without looking foreign.
 *  - process: small white cards with a role header, yellow decisions, lavender sections (e.g. claims intake, SDLC).
 *  - agentic: flat role-coloured steps carrying their step type (e.g. leave requests, claims).
 *  - architecture: grouped panels of cards whose border colour carries the meaning (Build & Run Model, Reference Architecture).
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
  architecture: { font: 16, containerFont: 18, cardWidth: 140, cardHeight: 64, decisionWidth: 120, decisionHeight: 80, gapX: 60, gapY: 48, innerGapX: 20, innerGapY: 16, routePad: 6 },
};

/** Border colour carries the meaning. Fills stay neutral: the editor repaints tinted fills as saturated blocks. */
const BORDERS = { grey: '#e0e0e0', blue: '#0f62fe', green: '#198038', yellow: '#b28600', red: '#da1e28', purple: '#8a3ffc' } as const;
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
const MAX_NODES = 80;
const MAX_EDGES = 160;
const MAX_DEPTH = 6;
const MAX_GRID = 20;
const MAX_PLAN_TEXT = 2000;
const MAX_EDGE_LABEL = 500;
const MAX_TITLE = 300;
const MAX_LEGEND_LABEL = 120;
const MAX_MODELS = 6;
const HALF = 0.5;
const BOTH_SIDES = 2;
/** Average glyph width and line height as a share of the font size (IBM Plex Sans). */
const CHAR_RATIO = 0.56;
const LINE_RATIO = 1.25;
const CARD_PAD_X = 8;
const CARD_PAD_Y = 8;
const CARD_TEXT_WIDTH = 92;
const DECISION_TEXT_WIDTH = 96;
/** Room for the role icon tile and the small role label above the text. */
const ROLE_TILE = 32;
const ROLE_LABEL = 13;
const DECISION_TEXT_SHARE = 0.6;
const DECISION_HEIGHT_SHARE = 0.45;
const TEXT_WIDTHS: Record<TextSize, number> = { body: 220, heading: 600, title: 900 };
const TEXT_PAD = 8;
const CALLOUT_MIN_WIDTH = 220;
const CALLOUT_PAD_X = 28;
const CALLOUT_PAD_Y = 22;
const CONTAINER_PAD = 20;
const CONTAINER_TOP = 60;
const CONTAINER_HEADER = 28;
const CONTAINER_HEADER_PAD = 12;
const SWIMLANE_HEADER = 32;
const SWIMLANE_PAD = 16;
const FEEDBACK_CLEARANCE = 48;
const FEEDBACK_STEP = 24;

interface PlannedNode {
  key: string;
  originalId: string | null;
  kind: typeof KINDS[number];
  label: string;
  description: string;
  parent: string | null;
  row: number;
  column: number;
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
}
export interface DiagramPlan {
  title: string;
  description: string;
  look: DiagramLook;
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
        look: { type: 'string', enum: [...DIAGRAM_LOOKS], description: 'process: a business process as small white cards with role headers. agentic: agents, their roles and controls as role-coloured steps. architecture: a platform, architecture or operating model as grouped panels with meaning on the border colour.' },
        modelledOn: { type: 'array', maxItems: MAX_MODELS, items: { type: 'string' }, description: 'Ids of the supplied examples whose look and composition you followed.' },
        nodes: {
          type: 'array', maxItems: MAX_NODES,
          items: {
            type: 'object', additionalProperties: false,
            properties: {
              key: { type: 'string' },
              originalId: { type: ['string', 'null'], description: 'Exact existing shape UUID to retain its metadata, appearance and links; null for a new shape.' },
              kind: { type: 'string', enum: [...KINDS] },
              label: { type: 'string', description: 'The visible text: a few words, as in the examples. Use line breaks sparingly.' },
              description: { type: 'string', description: 'Empty unless there is detail the label cannot carry. Most shapes in the examples have none.' },
              parent: { type: ['string', 'null'], description: 'Container or swimlane key, or null for a top-level shape.' },
              row: { type: 'integer', minimum: 0, maximum: MAX_GRID },
              column: { type: 'integer', minimum: 0, maximum: MAX_GRID },
              colour: { type: 'string', enum: COLOUR_NAMES, description: 'Border colour, when colour carries a meaning named in the legend. grey for an ordinary shape, and to leave an existing shape as it is.' },
              role: { type: ['string', 'null'], enum: [...ROLE_NAMES, null], description: 'Role header on a step: who or what does it. null for none, and always null in the agentic look.' },
              stepType: { type: ['string', 'null'], enum: [...AI_FLOW_STEP_TYPES, null], description: 'Agentic look only: the step type, which sets the role tile and colour. null otherwise.' },
              icon: { type: ['string', 'null'], enum: [...DIAGRAM_ICON_NAMES, null], description: 'null in almost every case: the role header or step type already brings its own icon. Set one only on a step with no role that names a specific kind of system or artefact.' },
              callout: { type: ['string', 'null'], enum: [...DIAGRAM_CALLOUT_TYPES, null], description: 'Text shapes only: makes it a typed note (assumption, question, action, risk, issue, decision). null for a plain heading or caption.' },
              textSize: { type: 'string', enum: TEXT_SIZE_NAMES, description: 'Text shapes only: title for the single diagram title, heading for a section heading, body otherwise.' },
              footnote: { type: 'boolean', description: 'Show the description as a numbered footnote. Only for a point the reader must not miss.' },
            },
            required: ['key', 'originalId', 'kind', 'label', 'description', 'parent', 'row', 'column', 'colour', 'role', 'stepType', 'icon', 'callout', 'textSize', 'footnote'],
          },
        },
        edges: {
          type: 'array', maxItems: MAX_EDGES,
          items: {
            type: 'object', additionalProperties: false,
            properties: {
              from: { type: 'string' }, to: { type: 'string' },
              label: { type: 'string', description: 'Empty unless the reader needs it, such as Yes and No on a decision.' },
              role: { type: 'string', enum: [...EDGE_ROLES], description: 'primary: the main path (solid). conditional: a branch from a decision (solid). supporting and feedback: secondary or return paths (dashed). control: a governance or authorisation boundary (red, dashed).' },
            },
            required: ['from', 'to', 'label', 'role'],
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

export function parseDiagramPlan(value: unknown): DiagramPlan {
  const raw = object(value);
  const look = optional(raw['look'], DIAGRAM_LOOKS) ?? 'process';
  const nodes = list(raw['nodes'], MAX_NODES).map(item => {
    const n = object(item);
    const position = (name: string): number => {
      const v = n[name];
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > MAX_GRID) throw new ValidationError('Ariadne returned an invalid grid position.');
      return v;
    };
    const kind = choice(n['kind'], KINDS);
    const step = (DIAGRAM_ICON_KINDS as readonly string[]).includes(kind);
    const stepType = look === 'agentic' && (AI_FLOW_STEP_KINDS as readonly string[]).includes(kind) ? optional(n['stepType'], AI_FLOW_STEP_TYPES) : null;
    return {
      key: text(n['key']), originalId: n['originalId'] === null ? null : text(n['originalId']),
      kind, label: text(n['label']), description: text(n['description']),
      parent: n['parent'] === null ? null : text(n['parent']),
      row: position('row'), column: position('column'), colour: choice(n['colour'], COLOUR_NAMES),
      // The step type already names the role in the agentic look.
      role: step && stepType === null ? optional(n['role'], ROLE_NAMES) : null,
      stepType,
      icon: step && kind !== 'decision' ? optional(n['icon'], DIAGRAM_ICON_NAMES) : null,
      callout: kind === 'text' ? optional(n['callout'], DIAGRAM_CALLOUT_TYPES) : null,
      textSize: kind === 'text' ? optional(n['textSize'], TEXT_SIZE_NAMES) ?? 'body' : 'body',
      footnote: n['footnote'] === true,
    };
  });
  if (!nodes.length || nodes.some(n => !n.key.trim() || !n.label.trim()) || new Set(nodes.map(n => n.key)).size !== nodes.length) {
    throw new ValidationError('Ariadne must supply nonempty shapes with unique keys.');
  }
  const byKey = new Map(nodes.map(n => [n.key, n]));
  const slots = new Set<string>();
  const originals = new Set<string>();
  for (const n of nodes) {
    const slot = JSON.stringify([n.parent, n.row, n.column]);
    if (slots.has(slot)) throw new ValidationError(`Ariadne put two sibling shapes in the same grid cell: ${n.label}.`);
    slots.add(slot);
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
  const edges = list(raw['edges'], MAX_EDGES).map(item => {
    const e = object(item);
    const from = text(e['from']);
    const to = text(e['to']);
    if (!byKey.has(from) || !byKey.has(to)) throw new ValidationError('Ariadne returned a connector to a missing shape.');
    return { from, to, label: text(e['label'], MAX_EDGE_LABEL), role: choice(e['role'], EDGE_ROLES) };
  });
  const title = text(raw['title'], MAX_TITLE).trim();
  if (!title) throw new ValidationError('Ariadne must supply a diagram title.');
  return {
    title, description: text(raw['description']), look,
    modelledOn: Array.isArray(raw['modelledOn']) ? [...new Set(raw['modelledOn'].filter((id): id is string => typeof id === 'string'))].slice(0, MAX_MODELS) : [],
    nodes, edges,
    legend: list(raw['legend'], COLOUR_NAMES.length).map(item => {
      const e = object(item);
      return { colour: choice(e['colour'], COLOUR_NAMES), label: text(e['label'], MAX_LEGEND_LABEL) };
    }),
  };
}

interface Rect { x: number; y: number; width: number; height: number }
function crosses(a: DiagramPoint, b: DiagramPoint, r: Rect): boolean {
  return a.x === b.x
    ? a.x > r.x && a.x < r.x + r.width && Math.max(a.y, b.y) > r.y && Math.min(a.y, b.y) < r.y + r.height
    : a.y > r.y && a.y < r.y + r.height && Math.max(a.x, b.x) > r.x && Math.min(a.x, b.x) < r.x + r.width;
}
function port(node: DiagramNode, side: DiagramPort): DiagramPoint {
  return {
    x: node.x + (side === 'left' ? 0 : side === 'right' ? node.width : node.width * HALF),
    y: node.y + (side === 'top' ? 0 : side === 'bottom' ? node.height : node.height * HALF),
  };
}

/** Search a rectilinear visibility grid only when simple doglegs intersect shapes. */
function route(a: DiagramPoint, b: DiagramPoint, obstacles: Rect[]): DiagramPoint[] {
  return routed(a, b, obstacles).points;
}

/** `direct` is true when a plain dogleg crosses nothing, so no fixed bends are needed. */
function routed(a: DiagramPoint, b: DiagramPoint, obstacles: Rect[]): { points: DiagramPoint[]; direct: boolean } {
  const clear = (points: DiagramPoint[]): boolean => points.every((p, i) => i === 0 || !obstacles.some(r => crosses(points[i - 1]!, p, r)));
  const middleX = (a.x + b.x) * HALF;
  const middleY = (a.y + b.y) * HALF;
  const simple = [
    [a, { x: middleX, y: a.y }, { x: middleX, y: b.y }, b],
    [a, { x: a.x, y: middleY }, { x: b.x, y: middleY }, b],
    [a, { x: b.x, y: a.y }, b], [a, { x: a.x, y: b.y }, b],
  ].find(clear);
  if (simple) return { points: simple, direct: true };
  const xs = [...new Set([a.x, b.x, ...obstacles.flatMap(r => [r.x, r.x + r.width])])].sort((x, y) => x - y);
  const ys = [...new Set([a.y, b.y, ...obstacles.flatMap(r => [r.y, r.y + r.height])])].sort((x, y) => x - y);
  const index = (x: number, y: number): number => y * xs.length + x;
  const point = (i: number): DiagramPoint => ({ x: xs[i % xs.length]!, y: ys[Math.floor(i / xs.length)]! });
  const start = index(xs.indexOf(a.x), ys.indexOf(a.y));
  const end = index(xs.indexOf(b.x), ys.indexOf(b.y));
  const previous = new Map<number, number>([[start, -1]]);
  const queue = [start];
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const current = queue[cursor]!;
    if (current === end) break;
    const x = current % xs.length;
    const y = Math.floor(current / xs.length);
    for (const [nx, ny] of [[x + 1, y], [x, y + 1], [x - 1, y], [x, y - 1]]) {
      if (nx! < 0 || nx! >= xs.length || ny! < 0 || ny! >= ys.length) continue;
      const next = index(nx!, ny!);
      if (previous.has(next) || !clear([point(current), point(next)])) continue;
      previous.set(next, current);
      queue.push(next);
    }
  }
  if (!previous.has(end)) throw new ValidationError('Ariadne could not route a connector without crossing a shape. More separation is needed.');
  const path: DiagramPoint[] = [];
  for (let at = end; at !== -1; at = previous.get(at)!) path.unshift(point(at));
  return { direct: false, points: path.filter((p, i) => i === 0 || i === path.length - 1
    || !((path[i - 1]!.x === p.x && path[i + 1]!.x === p.x) || (path[i - 1]!.y === p.y && path[i + 1]!.y === p.y))) };
}

/** The width a label needs up to `maxWidth`, and the lines it then wraps to. */
function measure(label: string, font: number, maxWidth: number): { width: number; lines: number } {
  const glyph = font * CHAR_RATIO;
  const rows = label.split('\n');
  const width = Math.min(maxWidth, Math.ceil(Math.max(...rows.map(row => row.length)) * glyph));
  return { width, lines: rows.reduce((sum, row) => sum + Math.max(1, Math.ceil(row.length * glyph / Math.max(1, width))), 0) };
}

type Appearance = Pick<DiagramNode, 'kind' | 'fill' | 'stroke' | 'textColor' | 'fontSize' | 'width' | 'height'>
  & Partial<Pick<DiagramNode, 'header' | 'icon' | 'flow' | 'calloutType' | 'textAlign'>>;

/** How a new shape looks in this diagram's look: the sizes, borders and role tiles the user's own diagrams use. */
function appearance(spec: PlannedNode, look: DiagramLook): Appearance {
  const style = LOOK_STYLES[look];
  const border = BORDERS[spec.colour];
  if (spec.kind === 'text') {
    const fontSize = TEXT_SIZES[spec.textSize] || style.font;
    const size = measure(spec.label, fontSize, TEXT_WIDTHS[spec.textSize]);
    const callout = spec.callout !== null;
    return {
      kind: 'text', fill: 'none', stroke: 'none', textColor: INK, fontSize, textAlign: 'left',
      width: callout ? Math.max(CALLOUT_MIN_WIDTH, size.width + CALLOUT_PAD_X * BOTH_SIDES) : size.width + TEXT_PAD * BOTH_SIDES,
      height: Math.ceil(size.lines * fontSize * LINE_RATIO) + (callout ? CALLOUT_PAD_Y : TEXT_PAD) * BOTH_SIDES,
      ...(spec.callout !== null ? { calloutType: spec.callout } : {}),
    };
  }
  if (spec.kind === 'container' || spec.kind === 'swimlane') {
    const fontSize = style.containerFont;
    const size = measure(spec.label, fontSize, TEXT_WIDTHS.heading);
    const section = look !== 'architecture' && (spec.colour === 'grey' || spec.colour === 'purple');
    return {
      kind: spec.kind, textColor: INK, fontSize,
      width: size.width + CONTAINER_PAD * BOTH_SIDES, height: Math.ceil(size.lines * fontSize * LINE_RATIO) + CONTAINER_HEADER_PAD,
      ...(spec.kind === 'swimlane' ? { fill: 'none', stroke: '#525252' }
        : section ? { fill: '#f7f4ff', stroke: '#e8daff' }
          : spec.colour === 'yellow' && look !== 'architecture' ? { fill: '#fffbeb', stroke: '#f1c21b' }
            : { fill: look === 'architecture' ? '#f4f4f4' : '#ffffff', stroke: spec.colour === 'grey' ? '#c6c6c6' : border }),
    };
  }
  if (spec.kind === 'image' || spec.kind === 'arrow' || spec.kind === 'line') {
    return { kind: spec.kind, fill: 'none', stroke: spec.colour === 'grey' ? '#525252' : border, textColor: INK, fontSize: style.font, width: style.cardWidth, height: style.cardHeight };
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
    const gate = spec.colour === 'red' || spec.stepType === 'decision_gate';
    return {
      kind, textColor: INK, fontSize: style.font, ...role,
      ...(step !== undefined ? { fill: step.fill, stroke: step.stroke } : gate ? { fill: '#fff1f1', stroke: '#da1e28' } : { fill: '#fffbeb', stroke: '#f1c21b' }),
      width: Math.max(step?.width ?? style.decisionWidth, Math.ceil(size.width / DECISION_TEXT_SHARE)),
      height: Math.max(step?.height ?? style.decisionHeight, Math.ceil(size.lines * style.font * LINE_RATIO / DECISION_HEIGHT_SHARE)),
    };
  }
  const size = measure(spec.label, style.font, CARD_TEXT_WIDTH);
  return {
    kind, textColor: INK, fontSize: style.font, ...role,
    ...(step !== undefined ? { fill: step.fill, stroke: step.stroke } : { fill: '#ffffff', stroke: border }),
    width: Math.max(step?.width ?? style.cardWidth, size.width + CARD_PAD_X * BOTH_SIDES + (tile ? ROLE_TILE : 0)),
    height: Math.max(step?.height ?? style.cardHeight, Math.ceil(size.lines * style.font * LINE_RATIO) + CARD_PAD_Y * BOTH_SIDES + (headed ? ROLE_LABEL : 0)),
  };
}

export function buildDesignedDiagram(plan: DiagramPlan, original = emptyDiagram()): DiagramDocument {
  const style = LOOK_STYLES[plan.look];
  const byKey = new Map<string, DiagramNode>();
  const insets = new Map<string, { left: number; top: number; right: number; bottom: number }>();
  const ids = new Set<string>();
  for (const spec of plan.nodes) {
    const existing = spec.originalId === null ? undefined : original.nodes.find(n => n.id === spec.originalId);
    if (spec.originalId && !existing) throw new ValidationError('Ariadne referenced a shape outside the source diagram.');
    if (spec.kind === 'image' && existing?.kind !== 'image') throw new ValidationError('Ariadne can preserve source images, not invent new image assets.');
    const fresh = appearance(spec, plan.look);
    const description = spec.description.trim() !== '' ? spec.description : existing?.description;
    let node: DiagramNode;
    if (existing !== undefined && existing.kind === fresh.kind) {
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
    } else {
      node = { id: existing?.id ?? randomUUID(), label: spec.label, x: 0, y: 0, parentId: null, assetId: null, ...fresh };
    }
    if (description !== undefined && description.trim() !== '') node.description = description;
    else delete node.description;
    byKey.set(spec.key, node);
    ids.add(node.id);
  }
  const arrange = (parent: string | null, x: number, y: number): { width: number; height: number } => {
    const children = plan.nodes.filter(n => n.parent === parent);
    if (!children.length) return { width: 0, height: 0 };
    for (const spec of children) {
      const node = byKey.get(spec.key)!;
      if (node.kind !== 'container' && node.kind !== 'swimlane') continue;
      const content = arrange(spec.key, 0, 0);
      const lane = node.kind === 'swimlane';
      const title = measure(node.label, node.fontSize, Math.max(content.width, TEXT_WIDTHS.body));
      const header = Math.max(CONTAINER_HEADER, Math.ceil(title.lines * node.fontSize * LINE_RATIO) + CONTAINER_HEADER_PAD);
      const inset = lane
        ? { left: SWIMLANE_HEADER + SWIMLANE_PAD, top: SWIMLANE_PAD, right: SWIMLANE_PAD, bottom: SWIMLANE_PAD }
        : { left: CONTAINER_PAD, top: Math.max(CONTAINER_TOP, header + CONTAINER_PAD), right: CONTAINER_PAD, bottom: CONTAINER_PAD };
      insets.set(spec.key, inset);
      node.width = Math.max(lane ? 0 : title.width + CONTAINER_PAD * BOTH_SIDES, content.width + inset.left + inset.right);
      node.height = Math.max(lane ? style.cardHeight + SWIMLANE_PAD * BOTH_SIDES : header, content.height + inset.top + inset.bottom);
    }
    const gapX = parent === null ? style.gapX : style.innerGapX;
    const gapY = parent === null ? style.gapY : style.innerGapY;
    const columns = [...new Set(children.map(n => n.column))].sort((a, b) => a - b);
    const rows = [...new Set(children.map(n => n.row))].sort((a, b) => a - b);
    // A title or heading runs across the columns beside it; it must not stretch the one it starts in.
    const spans = (n: PlannedNode): boolean => n.kind === 'text' && n.textSize !== 'body';
    const widths = columns.map(col => Math.max(0, ...children.filter(n => n.column === col && !spans(n)).map(n => byKey.get(n.key)!.width)));
    const heights = rows.map(row => Math.max(...children.filter(n => n.row === row).map(n => byKey.get(n.key)!.height)));
    const shift = (key: string, dx: number, dy: number): void => {
      const node = byKey.get(key)!; node.x += dx; node.y += dy;
      for (const child of plan.nodes.filter(n => n.parent === key)) shift(child.key, dx, dy);
    };
    for (const spec of children) {
      const node = byKey.get(spec.key)!;
      const col = columns.indexOf(spec.column);
      const row = rows.indexOf(spec.row);
      // Steps in a row share a centreline; panels and notes align to the top-left of their cell.
      const centred = node.kind !== 'container' && node.kind !== 'swimlane' && node.kind !== 'text';
      const left = x + widths.slice(0, col).reduce((sum, v) => sum + (v === 0 ? 0 : v + gapX), 0) + (centred ? (widths[col]! - node.width) * HALF : 0);
      const top = y + heights.slice(0, row).reduce((sum, v) => sum + v + gapY, 0) + (centred ? (heights[row]! - node.height) * HALF : 0);
      shift(spec.key, Math.round(left) - node.x, Math.round(top) - node.y);
      // Children were laid out relative to the group's origin before its size was known.
      const inset = insets.get(spec.key);
      if (inset) for (const child of plan.nodes.filter(n => n.parent === spec.key)) shift(child.key, inset.left, inset.top);
      node.parentId = parent === null ? null : byKey.get(parent)!.id;
    }
    const used = widths.filter(v => v > 0);
    return { width: Math.max(used.reduce((a, b) => a + b, 0) + Math.max(0, used.length - 1) * gapX, ...children.filter(spans).map(n => byKey.get(n.key)!.width)),
      height: heights.reduce((a, b) => a + b, 0) + (rows.length - 1) * gapY };
  };
  arrange(null, style.gapX, style.gapY);
  const ancestors = (node: DiagramNode): Set<string> => {
    const found = new Set<string>();
    while (node.parentId) {
      found.add(node.parentId);
      node = [...byKey.values()].find(n => n.id === node.parentId)!;
    }
    return found;
  };
  let feedback = 0;
  const nodes = [...byKey.values()];
  const agentic = plan.look === 'agentic';
  const edges = plan.edges.map(spec => {
    const source = byKey.get(spec.from)!; const target = byKey.get(spec.to)!;
    const horizontal = Math.abs(target.x - source.x) >= Math.abs(target.y - source.y);
    const forward = horizontal ? target.x >= source.x : target.y >= source.y;
    const sourcePort: DiagramPort = source.id === target.id ? 'right' : spec.role === 'feedback' ? 'top' : horizontal ? forward ? 'right' : 'left' : forward ? 'bottom' : 'top';
    const targetPort: DiagramPort = spec.role === 'feedback' ? 'top' : horizontal ? forward ? 'left' : 'right' : forward ? 'top' : 'bottom';
    const a = port(source, sourcePort); const b = port(target, targetPort);
    const excluded = new Set([source.id, target.id, ...ancestors(source), ...ancestors(target)]);
    const obstacles = nodes.filter(n => !excluded.has(n.id)).map(n => ({
      x: n.x - style.routePad, y: n.y - style.routePad, width: n.width + style.routePad * BOTH_SIDES, height: n.height + style.routePad * BOTH_SIDES,
    }));
    let points: DiagramPoint[];
    // The user's connectors carry fixed bends only where they must go round something; the editor draws the rest and keeps them tidy when shapes move.
    let direct = false;
    if (source.id === target.id) {
      const corner = { x: a.x + FEEDBACK_CLEARANCE, y: source.y - FEEDBACK_CLEARANCE - feedback++ * FEEDBACK_STEP };
      points = [...route(a, { x: corner.x, y: a.y }, obstacles), corner, ...route(corner, b, obstacles).slice(1)];
    } else if (spec.role === 'feedback') {
      const y = Math.min(...nodes.map(n => n.y)) - FEEDBACK_CLEARANCE - feedback++ * FEEDBACK_STEP;
      const from = { x: a.x, y }; const to = { x: b.x, y };
      points = [...route(a, from, obstacles), to, ...route(to, b, obstacles).slice(1)];
    } else ({ points, direct } = routed(a, b, obstacles));
    const previous = original.edges.find(e => e.sourceId === source.id && e.targetId === target.id && e.label === spec.label);
    const role = EDGE_ROLE_STYLES[spec.role];
    const stepEdge = agentic && source.flow !== undefined && target.flow !== undefined;
    const line = stepEdge ? EDGE_STYLES[role.flow] : role;
    return {
      ...previous, id: previous?.id ?? randomUUID(), sourceId: source.id, targetId: target.id, sourcePort, targetPort,
      route: 'orthogonal' as const, waypoints: direct ? [] : points.slice(1, -1), label: spec.label,
      stroke: line.stroke, dashed: line.dashed, arrows: 'end' as const,
      ...(stepEdge ? { flow: { ...previous?.flow, edgeType: role.flow } } : {}),
      ...(previous ? { labelOffset: { x: 0, y: 0 } } : {}),
    };
  });
  const kept = (original.footnotes ?? []).filter(f => ids.has(f.targetId) || edges.some(e => e.id === f.targetId));
  const noted = new Set(kept.map(f => f.targetId));
  const footnotes: DiagramFootnote[] = [...kept, ...plan.nodes.flatMap(spec => {
    const node = byKey.get(spec.key)!;
    return spec.footnote && node.description !== undefined && !noted.has(node.id)
      ? [{ id: randomUUID(), targetId: node.id, source: 'description' as const }] : [];
  })];
  const diagramType = agentic ? 'ai-flow' as const : original.diagramType;
  const document: DiagramDocument = {
    ...emptyDiagram(), ...(diagramType ? { diagramType } : {}),
    nodes, edges,
    ...(footnotes.length > 0 || original.footnotes ? { footnotes } : {}),
    legend: { visible: plan.legend.length > 0, position: 'bottom-left', entries: plan.legend.map(e => ({ colour: BORDERS[e.colour], label: e.label })) },
  };
  return validateDiagramDocument(document, new Set(original.nodes.flatMap(n => n.assetId ? [n.assetId] : [])));
}
