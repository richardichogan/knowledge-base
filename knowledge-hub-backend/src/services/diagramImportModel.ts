/**
 * services/diagramImportModel.ts — the format-neutral middle of diagram import.
 * A parser (draw.io, Visio) describes shapes and connectors in absolute file
 * coordinates; this turns them into a valid Athena DiagramDocument: new ids,
 * content moved to the top-left, sizes and styles clamped to the editor's
 * limits, connector sides inferred, and embedded pictures set aside for upload.
 */
import { randomUUID } from 'node:crypto';
import { DIAGRAM_ICON_KINDS, emptyDiagram, type DiagramDocument, type DiagramEdge, type DiagramKind, type DiagramNode, type DiagramPoint, type DiagramPort } from '../types/diagram.js';
import { DIAGRAM_LIMITS, validateDiagramDocument } from './diagramValidation.js';

export interface ImportShape {
  key: string;
  kind: DiagramKind;
  label: string;
  description?: string | undefined;
  x: number; y: number; width: number; height: number;
  /** Key of the group or swimlane it sits in. */
  parentKey?: string | null | undefined;
  fill?: string | undefined; stroke?: string | undefined; textColor?: string | undefined;
  fontSize?: number | undefined; strokeWidth?: number | undefined;
  strokeStyle?: 'solid' | 'dashed' | 'dotted' | undefined;
  textAlign?: 'left' | 'center' | 'right' | undefined;
  textVerticalAlign?: 'top' | 'middle' | 'bottom' | undefined;
  arrowDirection?: DiagramNode['arrowDirection'];
  /** Lines: end points as fractions of the box. */
  lineStart?: DiagramPoint | undefined; lineEnd?: DiagramPoint | undefined;
  image?: { bytes: Buffer; contentType: 'image/png' | 'image/svg+xml' } | undefined;
}

export interface ImportEdge {
  sourceKey: string; targetKey: string;
  sourcePort?: DiagramPort | undefined; targetPort?: DiagramPort | undefined;
  route: 'straight' | 'orthogonal';
  waypoints: DiagramPoint[];
  label: string;
  description?: string | undefined;
  stroke?: string | undefined; strokeWidth?: number | undefined;
  dashed: boolean;
  arrows: DiagramEdge['arrows'];
  fontSize?: number | undefined;
}

export interface ImportedImage { assetId: string; bytes: Buffer; contentType: 'image/png' | 'image/svg+xml'; name: string }
export interface ImportedPage { name: string; document: DiagramDocument; images: ImportedImage[]; notes: string[] }

const COLOR_RE = /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|transparent|none)$/i;
// Imported text may contain control characters, except for tabs and line breaks.
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const MARGIN = 80;
const COORDINATE_PRECISION = 100;
const HALF = 0.5;
const IMAGE_NAME_MAX_LENGTH = 60;
const DEFAULT_NODE_WIDTH = 120;
const DEFAULT_NODE_HEIGHT = 60;
const DEFAULT_NODE_FONT_SIZE = 12;
const DEFAULT_EDGE_FONT_SIZE = 11;
const MIN_STROKE_WIDTH = 0.5;
const MAX_STROKE_WIDTH = 6;
const DEFAULT_STROKE_WIDTH = 1.5;
const PARENT_KINDS: ReadonlySet<DiagramKind> = new Set(['container', 'swimlane']);

export const importColour = (value: string | undefined, fallback: string): string => {
  const v = (value ?? '').trim();
  return COLOR_RE.test(v) ? v.toLowerCase() : fallback;
};

const clamp = (v: number | undefined, min: number, max: number, fallback: number): number =>
  v === undefined || !Number.isFinite(v) ? fallback : Math.min(max, Math.max(min, v));

const round = (v: number): number => Math.round(v * COORDINATE_PRECISION) / COORDINATE_PRECISION;

export const importText = (text: string, max: number): string => text.replace(CONTROL_RE, '').slice(0, max);

/** The side of a box a line leaving towards `toward` most likely starts from. */
export function sideToward(box: { x: number; y: number; width: number; height: number }, toward: DiagramPoint): DiagramPort {
  const dx = toward.x - (box.x + box.width * HALF);
  const dy = toward.y - (box.y + box.height * HALF);
  // Scale by the box shape so a wide box prefers its long sides only when the point really is above or below.
  if (Math.abs(dx) * box.height >= Math.abs(dy) * box.width) return dx >= 0 ? 'right' : 'left';
  return dy >= 0 ? 'bottom' : 'top';
}

/**
 * Turns one parsed page into a validated document. Problems that make a shape or
 * connector unusable are reported in `notes`; the import never fails for them.
 */
export function buildImportedPage(name: string, shapes: ImportShape[], edges: ImportEdge[], parserNotes: string[]): ImportedPage {
  const notes = [...parserNotes];
  if (shapes.length > DIAGRAM_LIMITS.maxNodes) {
    notes.push(`Only the first ${DIAGRAM_LIMITS.maxNodes.toString()} of ${shapes.length.toString()} shapes were imported.`);
    shapes = shapes.slice(0, DIAGRAM_LIMITS.maxNodes);
  }
  const minX = Math.min(...shapes.map(s => s.x), ...edges.flatMap(e => e.waypoints.map(p => p.x)));
  const minY = Math.min(...shapes.map(s => s.y), ...edges.flatMap(e => e.waypoints.map(p => p.y)));
  const dx = Number.isFinite(minX) ? MARGIN - minX : 0;
  const dy = Number.isFinite(minY) ? MARGIN - minY : 0;
  const c = DIAGRAM_LIMITS.maxCoordinate;
  const at = (v: number, d: number): number => round(clamp(v + d, -c, c, 0));

  const ids = new Map(shapes.map(s => [s.key, randomUUID()]));
  const kinds = new Map(shapes.map(s => [s.key, s.kind]));
  const images: ImportedImage[] = [];
  const nodes: DiagramNode[] = shapes.map((s) => {
    const id = ids.get(s.key)!;
    const parent = s.parentKey !== undefined && s.parentKey !== null && PARENT_KINDS.has(kinds.get(s.parentKey) ?? 'process') ? ids.get(s.parentKey) ?? null : null;
    const bare = s.kind === 'text' || s.kind === 'line';
    let assetId: string | null = null;
    if (s.kind === 'image' && s.image !== undefined) {
      assetId = randomUUID();
      images.push({ assetId, bytes: s.image.bytes, contentType: s.image.contentType, name: `${(s.label.trim() || 'image').slice(0, IMAGE_NAME_MAX_LENGTH)}.${s.image.contentType === 'image/png' ? 'png' : 'svg'}` });
    }
    const kind: DiagramKind = s.kind === 'image' && assetId === null ? 'process' : s.kind;
    const node: DiagramNode = {
      id, kind, label: importText(s.label, DIAGRAM_LIMITS.maxNodeLabelChars),
      x: at(s.x, dx), y: at(s.y, dy),
      width: round(clamp(s.width, DIAGRAM_LIMITS.minNodeSize, DIAGRAM_LIMITS.maxNodeSize, DEFAULT_NODE_WIDTH)),
      height: round(clamp(s.height, DIAGRAM_LIMITS.minNodeSize, DIAGRAM_LIMITS.maxNodeSize, DEFAULT_NODE_HEIGHT)),
      parentId: parent,
      fill: importColour(s.fill, bare ? 'none' : '#ffffff'),
      stroke: importColour(s.stroke, bare && kind !== 'line' ? 'none' : '#161616'),
      textColor: importColour(s.textColor, '#161616'),
      fontSize: Math.round(clamp(s.fontSize, DIAGRAM_LIMITS.minFontSize, DIAGRAM_LIMITS.maxFontSize, DEFAULT_NODE_FONT_SIZE)),
      assetId,
    };
    if (s.description !== undefined && s.description.trim() !== '') node.description = importText(s.description.trim(), DIAGRAM_LIMITS.maxDescriptionChars);
    if (s.strokeWidth !== undefined) node.strokeWidth = clamp(s.strokeWidth, MIN_STROKE_WIDTH, MAX_STROKE_WIDTH, DEFAULT_STROKE_WIDTH);
    if (s.strokeStyle !== undefined && s.strokeStyle !== 'solid') node.strokeStyle = s.strokeStyle;
    if (s.textAlign !== undefined) node.textAlign = s.textAlign;
    if (s.textVerticalAlign !== undefined) node.textVerticalAlign = s.textVerticalAlign;
    if (kind === 'arrow' && s.arrowDirection !== undefined) node.arrowDirection = s.arrowDirection;
    if (kind === 'line') {
      node.lineStart = { x: clamp(s.lineStart?.x, 0, 1, 0), y: clamp(s.lineStart?.y, 0, 1, HALF) };
      node.lineEnd = { x: clamp(s.lineEnd?.x, 0, 1, 1), y: clamp(s.lineEnd?.y, 0, 1, HALF) };
    }
    // Imported shapes look as drawn: no automatic role icon or header.
    if (DIAGRAM_ICON_KINDS.includes(kind)) { node.icon = null; node.header = ''; }
    return node;
  });

  const byKey = new Map(shapes.map((s, i) => [s.key, nodes[i]!]));
  const out: DiagramEdge[] = [];
  let loose = 0;
  for (const e of edges) {
    const source = byKey.get(e.sourceKey);
    const target = byKey.get(e.targetKey);
    if (source === undefined || target === undefined || source.kind === 'line' || target.kind === 'line') { loose += 1; continue; }
    if (out.length >= DIAGRAM_LIMITS.maxEdges) { notes.push(`Only the first ${DIAGRAM_LIMITS.maxEdges.toString()} connectors were imported.`); break; }
    const waypoints = e.waypoints.slice(0, DIAGRAM_LIMITS.maxWaypointsPerEdge).map(p => ({ x: at(p.x, dx), y: at(p.y, dy) }));
    const centre = (n: DiagramNode): DiagramPoint => ({ x: n.x + n.width * HALF, y: n.y + n.height * HALF });
    const edge: DiagramEdge = {
      id: randomUUID(), sourceId: source.id, targetId: target.id,
      sourcePort: e.sourcePort ?? sideToward(source, waypoints[0] ?? centre(target)),
      targetPort: e.targetPort ?? sideToward(target, waypoints.at(-1) ?? centre(source)),
      route: e.route, waypoints, label: importText(e.label, DIAGRAM_LIMITS.maxEdgeLabelChars),
      stroke: importColour(e.stroke, '#161616'), dashed: e.dashed, arrows: e.arrows,
    };
    if (e.strokeWidth !== undefined) edge.strokeWidth = clamp(e.strokeWidth, MIN_STROKE_WIDTH, MAX_STROKE_WIDTH, DEFAULT_STROKE_WIDTH);
    if (e.fontSize !== undefined) edge.fontSize = Math.round(clamp(e.fontSize, DIAGRAM_LIMITS.minFontSize, DIAGRAM_LIMITS.maxFontSize, DEFAULT_EDGE_FONT_SIZE));
    if (e.description !== undefined && e.description.trim() !== '') edge.description = importText(e.description.trim(), DIAGRAM_LIMITS.maxDescriptionChars);
    out.push(edge);
  }
  if (loose > 0) notes.push(`${loose.toString()} connector${loose === 1 ? ' was' : 's were'} left out because an end was not attached to a shape.`);

  const document: DiagramDocument = { ...emptyDiagram(), nodes, edges: out };
  return { name, document: validateDiagramDocument(document, new Set(images.map(i => i.assetId))), images, notes };
}
