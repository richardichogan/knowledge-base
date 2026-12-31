/**
 * services/drawioImport.ts — reads a draw.io / diagrams.net file (.drawio or
 * its XML, plain or compressed, one or many pages) into import shapes and
 * connectors. Geometry, groups, swimlanes, labels (with bold and italic),
 * colours, borders, text placement, arrows, bends, tooltips, custom data and
 * embedded PNG/SVG pictures carry over. Shapes Athena has no equivalent for
 * become the closest kind, and every approximation is reported.
 */
import { inflateRawSync } from 'node:zlib';
import { XMLParser } from 'fast-xml-parser';
import { ValidationError } from '../types/errors.js';
import type { DiagramKind, DiagramNode, DiagramPoint, DiagramPort } from '../types/diagram.js';
import { buildImportedPage, type ImportEdge, type ImportShape, type ImportedPage } from './diagramImportModel.js';

type XNode = Record<string, unknown>;

const MAX_PAGES = 30;
const MAX_FILE_CHARS = 20_000_000;
const HALF = 0.5;
const HEX_PREFIX_LENGTH = 2;
const HEX_RADIX = 16;
const ITALIC_STYLE_BIT = 2;
const ROUND_RECT_MIN_ARC = 40;
const FULL_ROTATION_DEGREES = 360;
const DEFAULT_FONT_SIZE = 12;
const DEFAULT_DASH_LENGTH = 3;
const DOTTED_DASH_MAX_LENGTH = 2;
const MIN_BENT_PATH_POINTS = 3;
const DATA_IMAGE_BASE64_GROUP = 2;
const DATA_IMAGE_PAYLOAD_GROUP = 3;
const ORTHOGONAL_STYLES = new Set(['orthogonalEdgeStyle', 'elbowEdgeStyle', 'entityRelationEdgeStyle', 'isometricEdgeStyle']);
const NAMED_COLOURS: Record<string, string> = { white: '#ffffff', black: '#000000', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', gray: '#808080', grey: '#808080' };
const ARROW_DIRECTIONS: Record<string, NonNullable<DiagramNode['arrowDirection']>> = { east: 'right', west: 'left', north: 'up', south: 'down' };
/** draw.io shape names drawn here as a near equivalent, with the (singular) name used in the import summary. */
const APPROXIMATE_SHAPES: Record<string, string> = {
  ellipse: 'ellipse', doubleEllipse: 'ellipse', cylinder: 'cylinder', cylinder3: 'cylinder', datastore: 'cylinder',
  cloud: 'cloud', triangle: 'triangle', parallelogram: 'parallelogram', trapezoid: 'trapezoid', step: 'chevron',
  process: 'process shape', note: 'note shape', card: 'card shape', callout: 'callout', actor: 'person shape', umlActor: 'person shape',
  internalStorage: 'storage shape', cube: 'cube', tape: 'tape shape', manualInput: 'manual input', table: 'table',
};

const parser = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: '', preserveOrder: true, parseAttributeValue: false,
  parseTagValue: false, trimValues: false, processEntities: true, htmlEntities: false,
});

const tag = (n: XNode): string => Object.keys(n).find(k => k !== ':@') ?? '';
const attrs = (n: XNode): Record<string, string> => (n[':@'] ?? {}) as Record<string, string>;
const kids = (n: XNode): XNode[] => { const v = n[tag(n)]; return Array.isArray(v) ? v as XNode[] : []; };
const text = (n: XNode): string => kids(n).map(k => (typeof k['#text'] === 'string' ? k['#text'] : '')).join('');
const find = (nodes: XNode[], name: string): XNode | undefined => nodes.find(n => tag(n) === name);

function parseXml(source: string): XNode[] {
  try { return parser.parse(source) as XNode[]; }
  catch { throw new ValidationError('That file is not a readable draw.io diagram.', { file: 'invalid' }); }
}

/** Compressed pages are base64 of raw-deflated, URI-encoded XML. */
function inflatePage(content: string): string {
  try {
    const inflated = inflateRawSync(Buffer.from(content.trim(), 'base64')).toString('latin1');
    return decodeURIComponent(inflated);
  } catch {
    throw new ValidationError('A page in that draw.io file could not be decompressed.', { file: 'invalid' });
  }
}

function parseStyle(style: string): { tokens: Set<string>; values: Map<string, string> } {
  const tokens = new Set<string>();
  const values = new Map<string, string>();
  for (const part of style.split(';')) {
    const item = part.trim();
    if (item === '') continue;
    const eq = item.indexOf('=');
    if (eq < 0) tokens.add(item);
    else values.set(item.slice(0, eq).trim(), item.slice(eq + 1).trim());
  }
  return { tokens, values };
}

const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeEntities = (s: string): string => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e.startsWith('#x') || e.startsWith('#X')) return String.fromCodePoint(parseInt(e.slice(HEX_PREFIX_LENGTH), HEX_RADIX));
  if (e.startsWith('#')) return String.fromCodePoint(parseInt(e.slice(1), 10));
  return ENTITIES[e.toLowerCase()] ?? m;
});

/** draw.io HTML label → Athena label text, keeping bold and italic as Markdown. */
export function drawioLabel(value: string, html: boolean): string {
  if (!html) return value.replace(/\r\n?/g, '\n').trim();
  const out = value
    .replace(/\r?\n/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:div|p|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<(b|strong)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi, (_m, _t, inner: string) => inner.trim() === '' ? inner : `**${inner}**`)
    .replace(/<(i|em)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi, (_m, _t, inner: string) => inner.trim() === '' ? inner : `*${inner}*`)
    .replace(/<[^>]+>/g, '');
  return decodeEntities(out).replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function colour(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  let v = raw.trim();
  const lightDark = /^light-dark\(\s*([^,]+),/i.exec(v);
  if (lightDark) v = lightDark[1]!.trim();
  if (v === '' || v.toLowerCase() === 'default' || v.toLowerCase() === 'inherit') return undefined;
  if (v.toLowerCase() === 'none') return 'none';
  return NAMED_COLOURS[v.toLowerCase()] ?? (/^#[0-9a-f]{3,8}$/i.test(v) ? v : undefined);
}

const numberOf = (v: string | undefined): number | undefined => {
  if (v === undefined) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

function bold(label: string, fontStyle: number | undefined): string {
  if (label === '' || fontStyle === undefined) return label;
  const wrap = (line: string, mark: string): string => line.trim() === '' || line.startsWith(mark) ? line : `${mark}${line}${mark}`;
  return label.split('\n').map(line => {
    let l = line;
    if ((fontStyle & 1) === 1) l = wrap(l, '**');
    if ((fontStyle & ITALIC_STYLE_BIT) === ITALIC_STYLE_BIT) l = wrap(l, '*');
    return l;
  }).join('\n');
}

/** A readable name from a stencil or image path, e.g. "img/lib/azure2/compute/Function_Apps.svg" → "Function Apps". */
function stencilName(ref: string): string {
  const last = ref.split(/[/.]/).filter(Boolean).filter(p => !/^(svg|png|jpe?g|gif|mxgraph)$/i.test(p)).at(-1) ?? '';
  const words = last.replace(/^\d+[_-]?/, '').replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

interface Geometry { x: number; y: number; width: number; height: number; relative: boolean; points: DiagramPoint[]; sourcePoint?: DiagramPoint; targetPoint?: DiagramPoint }
interface Cell {
  id: string; label: string; style: ReturnType<typeof parseStyle>; html: boolean; vertex: boolean; edge: boolean;
  parent: string | null; source: string | null; target: string | null; geometry: Geometry | null; visible: boolean;
  description: string;
}

function point(n: XNode | undefined): DiagramPoint | undefined {
  if (n === undefined) return undefined;
  const a = attrs(n);
  return { x: numberOf(a['x']) ?? 0, y: numberOf(a['y']) ?? 0 };
}

function geometryOf(cell: XNode): Geometry | null {
  const g = find(kids(cell), 'mxGeometry');
  if (g === undefined) return null;
  const a = attrs(g);
  const children = kids(g);
  const points = kids(find(children, 'Array') ?? {}).filter(n => tag(n) === 'mxPoint').map(n => point(n)!);
  const named = (as: string): DiagramPoint | undefined => point(children.find(n => tag(n) === 'mxPoint' && attrs(n)['as'] === as));
  const sourcePoint = named('sourcePoint');
  const targetPoint = named('targetPoint');
  return {
    x: numberOf(a['x']) ?? 0, y: numberOf(a['y']) ?? 0, width: numberOf(a['width']) ?? 0, height: numberOf(a['height']) ?? 0,
    relative: a['relative'] === '1', points,
    ...(sourcePoint !== undefined ? { sourcePoint } : {}), ...(targetPoint !== undefined ? { targetPoint } : {}),
  };
}

const RESERVED_DATA = new Set(['id', 'label', 'tooltip', 'placeholders', 'link', 'linkTarget']);

/** Cells in document (z) order; UserObject/object wrappers carry the label, tooltip and custom data. */
function cellsOf(root: XNode): Cell[] {
  const out: Cell[] = [];
  for (const n of kids(root)) {
    const name = tag(n);
    let wrapper: Record<string, string> | null = null;
    let cell: XNode | undefined;
    if (name === 'mxCell') cell = n;
    else if (name === 'UserObject' || name === 'object') { wrapper = attrs(n); cell = find(kids(n), 'mxCell'); }
    if (cell === undefined) continue;
    const a = attrs(cell);
    const style = parseStyle(a['style'] ?? '');
    const data = wrapper === null ? [] : Object.entries(wrapper).filter(([k, v]) => !RESERVED_DATA.has(k) && v.trim() !== '').map(([k, v]) => `${k}: ${v}`);
    const tooltip = wrapper?.['tooltip']?.trim() ?? '';
    out.push({
      id: wrapper?.['id'] ?? a['id'] ?? '', label: wrapper?.['label'] ?? a['value'] ?? '', style, html: style.values.get('html') === '1',
      vertex: a['vertex'] === '1', edge: a['edge'] === '1', parent: a['parent'] ?? null, source: a['source'] ?? null, target: a['target'] ?? null,
      geometry: geometryOf(cell), visible: a['visible'] !== '0', description: [tooltip, data.join('\n')].filter(Boolean).join('\n\n'),
    });
  }
  return out;
}

function dataImage(ref: string): ImportShape['image'] {
  const m = /^data:(image\/(?:png|svg\+xml))(;base64)?,(.*)$/is.exec(ref);
  if (!m) return undefined;
  const contentType = m[1]!.toLowerCase() as 'image/png' | 'image/svg+xml';
  const payload = m[DATA_IMAGE_PAYLOAD_GROUP]!;
  try {
    // draw.io drops ";base64" (";" separates styles), so decide by content.
    const looksBase64 = m[DATA_IMAGE_BASE64_GROUP] !== undefined || /^[a-z0-9+/=\s]+$/i.test(payload);
    const bytes = looksBase64 ? Buffer.from(payload, 'base64') : Buffer.from(decodeURIComponent(payload), 'utf8');
    return bytes.length > 0 ? { bytes, contentType } : undefined;
  } catch { return undefined; }
}

interface Counter { add: (what: string) => void; notes: () => string[] }
function counter(): Counter {
  const counts = new Map<string, number>();
  return {
    add: (what): void => { counts.set(what, (counts.get(what) ?? 0) + 1); },
    notes: (): string[] => [...counts].map(([what, n]) => what.replace('{n}', n.toString()).replace(/\{s\}/g, n === 1 ? '' : 's').replace(/\{were\}/g, n === 1 ? 'was' : 'were')),
  };
}

function pageFromModel(name: string, model: XNode): ImportedPage {
  const rootNode = find(kids(model), 'root');
  if (rootNode === undefined) return buildImportedPage(name, [], [], ['This page is empty.']);
  const cells = cellsOf(rootNode);
  const byId = new Map(cells.map(c => [c.id, c]));
  const rootIds = new Set(cells.filter(c => c.parent === null || !byId.has(c.parent)).map(c => c.id));
  const layers = new Set(cells.filter(c => c.parent !== null && rootIds.has(c.parent) && !c.vertex && !c.edge).map(c => c.id));
  const hiddenLayers = new Set(cells.filter(c => layers.has(c.id) && !c.visible).map(c => c.id));
  const approx = counter();
  const skipped = counter();

  const isTop = (c: Cell): boolean => c.parent === null || rootIds.has(c.parent) || layers.has(c.parent);
  const inHiddenLayer = (c: Cell): boolean => {
    for (let cur: Cell | undefined = c; cur !== undefined; cur = cur.parent !== null ? byId.get(cur.parent) : undefined) if (hiddenLayers.has(cur.id) || !cur.visible) return true;
    return false;
  };
  const origin = new Map<string, DiagramPoint>();
  const absolute = (c: Cell): DiagramPoint => {
    const known = origin.get(c.id);
    if (known !== undefined) return known;
    const own = c.geometry !== null && !c.geometry.relative ? { x: c.geometry.x, y: c.geometry.y } : { x: 0, y: 0 };
    const parent = c.parent !== null ? byId.get(c.parent) : undefined;
    const base = parent === undefined || isTop(c) || parent.edge ? { x: 0, y: 0 } : absolute(parent);
    const result = { x: base.x + own.x, y: base.y + own.y };
    origin.set(c.id, result);
    return result;
  };
  const offsetOfParent = (c: Cell): DiagramPoint => {
    const parent = c.parent !== null ? byId.get(c.parent) : undefined;
    return parent === undefined || isTop(c) ? { x: 0, y: 0 } : absolute(parent);
  };

  const shapes: ImportShape[] = [];
  const emitted = new Set<string>();
  const edgeLabels = new Map<string, string[]>();
  const vertexCells = cells.filter(c => c.vertex && !layers.has(c.id) && !inHiddenLayer(c));
  if (hiddenLayers.size > 0 || cells.some(c => (c.vertex || c.edge) && !c.visible)) skipped.add('Hidden layers and shapes were left out.');

  for (const c of vertexCells) {
    const parent = c.parent !== null ? byId.get(c.parent) : undefined;
    const label = drawioLabel(c.label, c.html);
    if (parent?.edge === true) { if (label !== '') edgeLabels.set(parent.id, [...(edgeLabels.get(parent.id) ?? []), label]); continue; }
    const { tokens, values } = c.style;
    if (tokens.has('group') || values.get('shape') === 'group') continue; // invisible groups: children keep their place
    if (c.geometry === null) continue;
    const shapeName = values.get('shape') ?? [...tokens][0] ?? '';
    const at = absolute(c);
    let kind: DiagramKind = 'process';
    let image: ImportShape['image'];
    let fallbackLabel = '';
    const extra: Partial<ImportShape> = {};
    const imageRef = values.get('image');
    const filled = colour(values.get('fillColor'));
    const stroked = colour(values.get('strokeColor'));
    if (tokens.has('swimlane') || shapeName === 'swimlane') kind = values.get('horizontal') === '0' ? 'swimlane' : 'container';
    else if (tokens.has('rhombus') || shapeName === 'rhombus') kind = 'decision';
    else if (shapeName === 'hexagon') kind = 'hexagon';
    else if (shapeName === 'document') kind = 'document';
    else if (shapeName === 'singleArrow' || shapeName === 'doubleArrow' || shapeName === 'flexArrow') {
      kind = 'arrow';
      const dir = ARROW_DIRECTIONS[values.get('direction') ?? 'east'] ?? 'right';
      extra.arrowDirection = shapeName === 'doubleArrow' ? (dir === 'up' || dir === 'down' ? 'up-down' : 'left-right') : dir;
    } else if (tokens.has('line') || shapeName === 'line') {
      kind = 'line';
      const vertical = values.get('direction') === 'south' || values.get('direction') === 'north';
      extra.lineStart = vertical ? { x: HALF, y: 0 } : { x: 0, y: HALF };
      extra.lineEnd = vertical ? { x: HALF, y: 1 } : { x: 1, y: HALF };
    } else if (shapeName === 'image' || tokens.has('image') || (imageRef !== undefined && shapeName === 'label')) {
      image = imageRef !== undefined ? dataImage(imageRef) : undefined;
      if (image !== undefined) kind = 'image';
      else { approx.add('{n} picture{s} or icon{s} linked from outside the file became labelled boxes.'); fallbackLabel = stencilName(imageRef ?? ''); }
    } else if (tokens.has('text') || (filled === 'none' && stroked === 'none' && shapeName === '')) kind = 'text';
    else if (shapeName.startsWith('mxgraph.')) { approx.add('{n} library stencil{s} (such as cloud icons) became labelled boxes.'); fallbackLabel = stencilName(shapeName); }
    else if (APPROXIMATE_SHAPES[shapeName] !== undefined) approx.add(`{n} ${APPROXIMATE_SHAPES[shapeName]}{s} {were} drawn as the nearest Athena shape.`);
    if (kind === 'process' && (values.get('rounded') === '1' && (numberOf(values.get('arcSize')) ?? 0) >= ROUND_RECT_MIN_ARC || shapeName === 'ellipse' || tokens.has('ellipse'))) kind = 'terminator';
    if ((numberOf(values.get('rotation')) ?? 0) % FULL_ROTATION_DEGREES !== 0) approx.add('{n} rotated shape{s} {were} imported upright.');
    if (c.label.includes('%') && /%[a-z]+%/i.test(c.label)) approx.add('{n} placeholder label{s} {were} imported as written.');

    const dashed = values.get('dashed') === '1';
    const pattern = (values.get('dashPattern') ?? '').split(/\s+/).map(Number);
    const align = values.get('align');
    const vAlign = values.get('verticalAlign');
    const parentShape = parent !== undefined && !isTop(c) ? parent.id : null;
    shapes.push({
      key: c.id, kind, ...extra, ...(image !== undefined ? { image } : {}),
      label: bold(label || fallbackLabel, numberOf(values.get('fontStyle'))),
      ...(c.description !== '' ? { description: c.description } : {}),
      x: at.x, y: at.y, width: c.geometry.width, height: c.geometry.height,
      parentKey: parentShape,
      fill: kind === 'text' ? (filled ?? 'none') : (filled ?? '#ffffff'),
      stroke: kind === 'text' ? (stroked ?? 'none') : (stroked ?? '#000000'),
      textColor: colour(values.get('fontColor')) ?? '#000000',
      fontSize: numberOf(values.get('fontSize')) ?? DEFAULT_FONT_SIZE,
      ...(values.has('strokeWidth') ? { strokeWidth: numberOf(values.get('strokeWidth')) } : {}),
      ...(dashed ? { strokeStyle: (pattern[0] ?? DEFAULT_DASH_LENGTH) <= DOTTED_DASH_MAX_LENGTH ? 'dotted' as const : 'dashed' as const } : {}),
      ...(align === 'left' || align === 'center' || align === 'right' ? { textAlign: align } : {}),
      ...(vAlign === 'top' || vAlign === 'middle' || vAlign === 'bottom' ? { textVerticalAlign: vAlign } : {}),
    });
    emitted.add(c.id);
  }
  // A shape inside a removed group belongs to the nearest kept ancestor.
  for (const s of shapes) {
    let parent = s.parentKey ?? null;
    while (parent !== null && !emitted.has(parent)) {
      const p = byId.get(parent);
      parent = p === undefined || isTop(p) ? null : p.parent;
    }
    s.parentKey = parent;
  }

  const edges: ImportEdge[] = [];
  const lines: ImportShape[] = [];
  const centre = (key: string): DiagramPoint | undefined => {
    const s = shapes.find(x => x.key === key);
    return s === undefined ? undefined : { x: s.x + s.width * HALF, y: s.y + s.height * HALF };
  };
  for (const c of cells) {
    if (!c.edge || inHiddenLayer(c) || c.geometry === null) continue;
    const { tokens, values } = c.style;
    const off = offsetOfParent(c);
    const shift = (p: DiagramPoint): DiagramPoint => ({ x: p.x + off.x, y: p.y + off.y });
    const waypoints = c.geometry.points.map(shift);
    const label = [drawioLabel(c.label, c.html), ...(edgeLabels.get(c.id) ?? [])].filter(Boolean).join(' ');
    const stroke = colour(values.get('strokeColor'));
    const dashed = values.get('dashed') === '1';
    const strokeWidth = numberOf(values.get('strokeWidth'));
    const source = c.source !== null && emitted.has(c.source) ? c.source : null;
    const target = c.target !== null && emitted.has(c.target) ? c.target : null;
    if (source === null || target === null) {
      const a = source !== null ? centre(source) : c.geometry.sourcePoint !== undefined ? shift(c.geometry.sourcePoint) : undefined;
      const b = target !== null ? centre(target) : c.geometry.targetPoint !== undefined ? shift(c.geometry.targetPoint) : undefined;
      if (a === undefined || b === undefined) { skipped.add('{n} connector{s} without both ends {were} left out.'); continue; }
      const path = [a, ...waypoints, b];
      if (path.length >= MIN_BENT_PATH_POINTS) approx.add('{n} unattached line{s} with bends {were} straightened.');
      if ((values.get('endArrow') ?? 'classic') !== 'none' || (values.get('startArrow') ?? 'none') !== 'none') approx.add('Arrowheads were dropped from {n} unattached line{s} (Athena lines have none).');
      const x = Math.min(a.x, b.x); const y = Math.min(a.y, b.y);
      const w = Math.max(1, Math.abs(b.x - a.x)); const h = Math.max(1, Math.abs(b.y - a.y));
      lines.push({
        key: `${c.id}#line`, kind: 'line', label, x, y, width: w, height: h,
        lineStart: { x: Math.abs(b.x - a.x) < 1 ? HALF : (a.x - x) / w, y: Math.abs(b.y - a.y) < 1 ? HALF : (a.y - y) / h },
        lineEnd: { x: Math.abs(b.x - a.x) < 1 ? HALF : (b.x - x) / w, y: Math.abs(b.y - a.y) < 1 ? HALF : (b.y - y) / h },
        stroke: stroke ?? '#000000', ...(strokeWidth !== undefined ? { strokeWidth } : {}),
        ...(dashed ? { strokeStyle: 'dashed' as const } : {}),
      });
      continue;
    }
    const port = (x: string | undefined, y: string | undefined): DiagramPort | undefined => {
      const px = numberOf(x); const py = numberOf(y);
      if (px === undefined || py === undefined) return undefined;
      if (Math.abs(px - HALF) >= Math.abs(py - HALF)) return px >= HALF ? 'right' : 'left';
      return py >= HALF ? 'bottom' : 'top';
    };
    const end = values.get('endArrow') ?? 'classic';
    const start = values.get('startArrow') ?? 'none';
    const hasEnd = end !== 'none' && end !== '';
    const hasStart = start !== 'none' && start !== '';
    const edgeStyle = values.get('edgeStyle') ?? '';
    if (tokens.has('curved') || values.get('curved') === '1') approx.add('{n} curved connector{s} {were} drawn with straight segments.');
    edges.push({
      sourceKey: source, targetKey: target,
      sourcePort: port(values.get('exitX'), values.get('exitY')), targetPort: port(values.get('entryX'), values.get('entryY')),
      route: ORTHOGONAL_STYLES.has(edgeStyle) ? 'orthogonal' : 'straight', waypoints, label,
      ...(c.description !== '' ? { description: c.description } : {}),
      stroke: stroke ?? '#000000', ...(strokeWidth !== undefined ? { strokeWidth } : {}), dashed,
      arrows: hasEnd && hasStart ? 'both' : hasEnd ? 'end' : hasStart ? 'start' : 'none',
      ...(values.has('fontSize') ? { fontSize: numberOf(values.get('fontSize')) } : {}),
    });
  }
  return buildImportedPage(name, [...shapes, ...lines], edges, [...approx.notes(), ...skipped.notes()]);
}

/** All pages of a draw.io file, in file order. */
export function parseDrawio(source: string): ImportedPage[] {
  if (source.length > MAX_FILE_CHARS) throw new ValidationError('That draw.io file is too large to import.', { file: 'too large' });
  const doc = parseXml(source);
  const top = doc.find(n => tag(n) === 'mxfile' || tag(n) === 'mxGraphModel');
  if (top === undefined) throw new ValidationError('That file is not a draw.io diagram (no mxfile or mxGraphModel).', { file: 'invalid' });
  if (tag(top) === 'mxGraphModel') return [pageFromModel('Page 1', top)];
  const pages = kids(top).filter(n => tag(n) === 'diagram');
  if (pages.length === 0) throw new ValidationError('That draw.io file has no pages.', { file: 'empty' });
  if (pages.length > MAX_PAGES) throw new ValidationError(`That draw.io file has more than ${MAX_PAGES.toString()} pages.`, { file: 'too many pages' });
  return pages.map((page, i) => {
    const name = attrs(page)['name']?.trim() || `Page ${(i + 1).toString()}`;
    const inline = find(kids(page), 'mxGraphModel');
    if (inline !== undefined) return pageFromModel(name, inline);
    const packed = text(page).trim();
    if (packed === '') return buildImportedPage(name, [], [], ['This page is empty.']);
    const model = parseXml(inflatePage(packed)).find(n => tag(n) === 'mxGraphModel');
    if (model === undefined) throw new ValidationError(`Page "${name}" could not be read.`, { file: 'invalid' });
    return pageFromModel(name, model);
  });
}
