/**
 * services/visioImport.ts — reads a Visio drawing (.vsdx, Open Packaging XML)
 * into import shapes and connectors. Each page's shapes inherit unset cells,
 * text and geometry from their master (stencil) shape. Visio measures in inches
 * from the bottom-left; Athena uses pixels from the top-left. Connections come
 * from the page's Connects list; containers from their member list. Groups are
 * ungrouped, rotation is dropped and theme-only colours fall back to defaults,
 * each reported in the import summary.
 */
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import { ValidationError } from '../types/errors.js';
import type { DiagramKind, DiagramPoint } from '../types/diagram.js';
import { buildImportedPage, type ImportEdge, type ImportShape, type ImportedPage } from './diagramImportModel.js';

type XNode = Record<string, unknown>;

const PX_PER_INCH = 96;
const MAX_PAGES = 30;
const HALF = 0.5;
const ROTATION_TOLERANCE = 0.001;
const POINTS_PER_INCH = 72;
const LINE_WEIGHT_SCALE = 1.333;
const DASHED_LINE_PATTERN_MIN = 2;
const DOTTED_LINE_PATTERN = 3;
const ALTERNATE_DOTTED_LINE_PATTERN = 10;
const RIGHT_HORIZONTAL_ALIGNMENT = 2;
const BOTTOM_VERTICAL_ALIGNMENT = 2;
const STRAIGHT_ROUTE_STYLE = 16;
const DEFAULT_PAGE_HEIGHT = 11;
/** Visio's legacy colour index (0–23) for files that store a number instead of #rrggbb. */
const INDEX_COLOURS = ['#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff', '#800000', '#008000', '#000080', '#808000', '#800080', '#008080', '#c0c0c0', '#e6e6e6', '#cdcdcd', '#b3b3b3', '#9a9a9a', '#808080', '#666666', '#4d4d4d', '#333333', '#1a1a1a'];

const parser = new XMLParser({
  ignoreAttributes: false, attributeNamePrefix: '', preserveOrder: true, parseAttributeValue: false,
  parseTagValue: false, trimValues: false, processEntities: true, htmlEntities: false,
});

const tag = (n: XNode): string => Object.keys(n).find(k => k !== ':@') ?? '';
const attrs = (n: XNode): Record<string, string> => (n[':@'] ?? {}) as Record<string, string>;
const kids = (n: XNode): XNode[] => { const v = n[tag(n)]; return Array.isArray(v) ? v as XNode[] : []; };
const find = (nodes: XNode[], name: string): XNode | undefined => nodes.find(n => tag(n) === name);
const all = (nodes: XNode[], name: string): XNode[] => nodes.filter(n => tag(n) === name);

async function readXml(zip: JSZip, path: string): Promise<XNode[] | null> {
  const file = zip.file(path);
  if (file === null) return null;
  try { return parser.parse(await file.async('string')) as XNode[]; }
  catch { throw new ValidationError(`Part of the Visio file (${path}) could not be read.`, { file: 'invalid' }); }
}

/** Relationship id → part path, resolved against the folder of the part that owns them. */
async function relationships(zip: JSZip, owner: string): Promise<Map<string, string>> {
  const slash = owner.lastIndexOf('/');
  const dir = owner.slice(0, slash);
  const rels = await readXml(zip, `${dir}/_rels/${owner.slice(slash + 1)}.rels`);
  const out = new Map<string, string>();
  for (const r of all(kids(find(rels ?? [], 'Relationships') ?? {}), 'Relationship')) {
    const a = attrs(r);
    if (a['Id'] === undefined || a['Target'] === undefined) continue;
    const target = a['Target'].startsWith('/') ? a['Target'].slice(1) : `${dir}/${a['Target']}`;
    out.set(a['Id'], target.split('/').reduce<string[]>((parts, p) => (p === '..' ? parts.slice(0, -1) : p === '.' ? parts : [...parts, p]), []).join('/'));
  }
  return out;
}

const relId = (n: XNode): string | undefined => { const rel = find(kids(n), 'Rel'); return rel === undefined ? undefined : attrs(rel)['r:id']; };

interface Sheet { node: XNode; master: Sheet | undefined }

function cellOf(sheet: Sheet | undefined, name: string): { v: string | undefined; f: string | undefined } | undefined {
  for (let s = sheet; s !== undefined; s = s.master) {
    const cell = all(kids(s.node), 'Cell').find(c => attrs(c)['N'] === name);
    if (cell !== undefined) return { v: attrs(cell)['V'], f: attrs(cell)['F'] };
  }
  return undefined;
}
const num = (sheet: Sheet | undefined, name: string): number | undefined => {
  const v = cellOf(sheet, name)?.v;
  const n = v === undefined ? NaN : Number(v);
  return Number.isFinite(n) ? n : undefined;
};
/** First row of a section (Character, Paragraph …) — its cells, inherited from the master when absent. */
function sectionCell(sheet: Sheet | undefined, section: string, name: string): string | undefined {
  for (let s = sheet; s !== undefined; s = s.master) {
    const sec = all(kids(s.node), 'Section').find(x => attrs(x)['N'] === section);
    const row = sec === undefined ? undefined : find(kids(sec), 'Row');
    const cell = row === undefined ? undefined : all(kids(row), 'Cell').find(c => attrs(c)['N'] === name);
    if (cell !== undefined) return attrs(cell)['V'];
  }
  return undefined;
}
function geometryRows(sheet: Sheet | undefined): string[] {
  for (let s = sheet; s !== undefined; s = s.master) {
    const sec = all(kids(s.node), 'Section').filter(x => attrs(x)['N'] === 'Geometry');
    if (sec.length > 0) return sec.flatMap(g => all(kids(g), 'Row').map(r => attrs(r)['T'] ?? ''));
  }
  return [];
}
function textOf(sheet: Sheet | undefined): string {
  for (let s = sheet; s !== undefined; s = s.master) {
    const t = find(kids(s.node), 'Text');
    if (t === undefined) continue;
    const parts: string[] = [];
    const walk = (nodes: XNode[]): void => { for (const n of nodes) { if (typeof n['#text'] === 'string') parts.push(n['#text']); else walk(kids(n)); } };
    walk(kids(t));
    return parts.join('').replace(/\u2028|\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
  }
  return '';
}

function colour(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const v = raw.trim();
  if (/^#[0-9a-f]{6}$/i.test(v)) return v;
  const i = Number(v);
  return Number.isInteger(i) && i >= 0 && i < INDEX_COLOURS.length ? INDEX_COLOURS[i] : undefined;
}

function kindFor(name: string, rows: string[]): DiagramKind {
  const n = name.toLowerCase();
  if (/swimlane|cff container|functional band|\blane\b/.test(n)) return 'swimlane';
  if (/container|\bpool\b|\bframe\b/.test(n)) return 'container';
  if (/decision|diamond/.test(n)) return 'decision';
  if (/terminat|start\/end|^start|^end\b|rounded rect|circle|ellipse|oval/.test(n)) return 'terminator';
  if (/^document|multi.?document/.test(n)) return 'document';
  if (/hexagon|preparation/.test(n)) return 'hexagon';
  if (/^text\b|text block|annotation/.test(n)) return 'text';
  if (/arrow/.test(n) && !/connector/.test(n)) return 'arrow';
  if (rows.includes('Ellipse')) return 'terminator';
  return 'process';
}

interface Counter { add: (what: string) => void; notes: () => string[] }
function counter(): Counter {
  const counts = new Map<string, number>();
  return { add: (what): void => { counts.set(what, (counts.get(what) ?? 0) + 1); }, notes: (): string[] => [...counts].map(([w, n]) => w.replace('{n}', n.toString()).replace(/\{s\}/g, n === 1 ? '' : 's').replace(/\{were\}/g, n === 1 ? 'was' : 'were')) };
}

async function mastersOf(zip: JSZip): Promise<Map<string, Map<string, Sheet>>> {
  const out = new Map<string, Map<string, Sheet>>();
  const index = await readXml(zip, 'visio/masters/masters.xml');
  if (index === null) return out;
  const rels = await relationships(zip, 'visio/masters/masters.xml');
  for (const m of all(kids(find(index, 'Masters') ?? {}), 'Master')) {
    const id = attrs(m)['ID'];
    const path = rels.get(relId(m) ?? '');
    if (id === undefined || path === undefined) continue;
    const content = await readXml(zip, path);
    const shapes = new Map<string, Sheet>();
    const walk = (nodes: XNode[]): void => {
      for (const s of all(nodes, 'Shape')) {
        const sid = attrs(s)['ID'];
        if (sid !== undefined) shapes.set(sid, { node: s, master: undefined });
        walk(kids(find(kids(s), 'Shapes') ?? {}));
      }
    };
    walk(kids(find(kids(find(content ?? [], 'MasterContents') ?? {}), 'Shapes') ?? {}));
    const names = attrs(m);
    shapes.set('__name', { node: { name: [], ':@': { NameU: names['NameU'] ?? names['Name'] ?? '' } }, master: undefined });
    out.set(id, shapes);
  }
  return out;
}

interface Placed { sheet: Sheet; id: string; name: string; left: number; bottom: number; width: number; height: number; oneD: boolean; parentGroup: string | null }

function pageShapes(top: XNode[], masters: Map<string, Map<string, Sheet>>): Placed[] {
  const out: Placed[] = [];
  const walk = (nodes: XNode[], originX: number, originY: number, inherited: Map<string, Sheet> | undefined, group: string | null): void => {
    for (const s of all(nodes, 'Shape')) {
      const a = attrs(s);
      const masterShapes = a['Master'] !== undefined ? masters.get(a['Master']) : inherited;
      const masterSheet = masterShapes === undefined ? undefined
        : a['MasterShape'] !== undefined ? masterShapes.get(a['MasterShape']) : [...masterShapes.entries()].find(([k]) => k !== '__name')?.[1];
      const sheet: Sheet = { node: s, master: masterSheet };
      const name = a['NameU'] ?? a['Name'] ?? (masterShapes !== undefined ? attrs(masterShapes.get('__name')!.node)['NameU'] ?? '' : '');
      const width = num(sheet, 'Width') ?? 0;
      const height = num(sheet, 'Height') ?? 0;
      const pinX = num(sheet, 'PinX') ?? 0;
      const pinY = num(sheet, 'PinY') ?? 0;
      const left = originX + pinX - (num(sheet, 'LocPinX') ?? width * HALF);
      const bottom = originY + pinY - (num(sheet, 'LocPinY') ?? height * HALF);
      const oneD = cellOf(sheet, 'BeginX') !== undefined && cellOf(sheet, 'EndX') !== undefined;
      const id = a['ID'] ?? '';
      out.push({ sheet, id, name: name.replace(/\.\d+$/, ''), left, bottom, width, height, oneD, parentGroup: group });
      if (a['Type'] === 'Group') walk(kids(find(kids(s), 'Shapes') ?? {}), left, bottom, masterShapes, id);
    }
  };
  walk(top, 0, 0, undefined, null);
  return out;
}

function pageFrom(name: string, content: XNode[], pageHeight: number, masters: Map<string, Map<string, Sheet>>): ImportedPage {
  const root = find(content, 'PageContents') ?? {};
  const placed = pageShapes(kids(find(kids(root), 'Shapes') ?? {}), masters);
  const approx = counter();
  const px = (inches: number): number => inches * PX_PER_INCH;
  const screenY = (visioY: number): number => px(pageHeight - visioY);
  const groups = new Set(placed.filter(p => attrs(p.sheet.node)['Type'] === 'Group').map(p => p.id));

  // Containers list their members in the Relationships cell: DEPENDSON(…, Sheet.12!SheetRef(), …).
  const memberOf = new Map<string, string>();
  for (const p of placed) {
    const rel = cellOf(p.sheet, 'Relationships')?.f ?? '';
    if (!/structure|container|DEPENDSON/i.test(rel) || p.oneD) continue;
    for (const m of rel.matchAll(/Sheet\.(\d+)!/g)) if (m[1] !== p.id && !memberOf.has(m[1]!)) memberOf.set(m[1]!, p.id);
  }

  const shapes: ImportShape[] = [];
  const kept = new Set<string>();
  const connectors: Placed[] = [];
  for (const p of placed) {
    if (p.oneD) { connectors.push(p); continue; }
    const label = textOf(p.sheet);
    const isGroup = groups.has(p.id);
    if (isGroup && label === '') { approx.add('{n} group{s} {were} ungrouped.'); continue; }
    if (p.width <= 0 || p.height <= 0) continue;
    let kind = kindFor(p.name, geometryRows(p.sheet));
    const fillPattern = num(p.sheet, 'FillPattern');
    const linePattern = num(p.sheet, 'LinePattern');
    const fill = fillPattern === 0 ? 'none' : colour(cellOf(p.sheet, 'FillForegnd')?.v);
    const stroke = linePattern === 0 ? 'none' : colour(cellOf(p.sheet, 'LineColor')?.v);
    if (kind === 'process' && fill === 'none' && stroke === 'none') kind = 'text';
    if (cellOf(p.sheet, 'FillForegnd')?.v === 'Themed' || cellOf(p.sheet, 'LineColor')?.v === 'Themed') approx.add('{n} shape{s} with theme colours {were} given default colours.');
    if (Math.abs(num(p.sheet, 'Angle') ?? 0) > ROTATION_TOLERANCE) approx.add('{n} rotated shape{s} {were} imported upright.');
    const style = Number(sectionCell(p.sheet, 'Character', 'Style') ?? '0');
    const size = Number(sectionCell(p.sheet, 'Character', 'Size') ?? NaN);
    const halign = Number(sectionCell(p.sheet, 'Paragraph', 'HorzAlign') ?? NaN);
    const valign = num(p.sheet, 'VerticalAlign');
    const lineWeight = num(p.sheet, 'LineWeight');
    const boldLabel = (style & 1) === 1 && label !== '' ? label.split('\n').map(l => (l.trim() === '' ? l : `**${l}**`)).join('\n') : label;
    const parent = memberOf.get(p.id) ?? (p.parentGroup !== null && !groups.has(p.parentGroup) ? p.parentGroup : null);
    shapes.push({
      key: p.id, kind, label: boldLabel,
      x: px(p.left), y: screenY(p.bottom + p.height), width: px(p.width), height: px(p.height),
      parentKey: parent,
      ...(fill !== undefined ? { fill } : {}), ...(stroke !== undefined ? { stroke } : {}),
      ...(kind === 'text' ? { fill: 'none', stroke: 'none' } : {}),
      textColor: colour(sectionCell(p.sheet, 'Character', 'Color')) ?? '#000000',
      ...(Number.isFinite(size) ? { fontSize: px(size) } : {}),
      ...(lineWeight !== undefined && lineWeight > 0 ? { strokeWidth: lineWeight * POINTS_PER_INCH * LINE_WEIGHT_SCALE } : {}),
      ...(linePattern !== undefined && linePattern >= DASHED_LINE_PATTERN_MIN ? { strokeStyle: linePattern === DOTTED_LINE_PATTERN || linePattern === ALTERNATE_DOTTED_LINE_PATTERN ? 'dotted' as const : 'dashed' as const } : {}),
      ...(halign === 0 ? { textAlign: 'left' as const } : halign === RIGHT_HORIZONTAL_ALIGNMENT ? { textAlign: 'right' as const } : {}),
      ...(valign === 0 ? { textVerticalAlign: 'top' as const } : valign === BOTTOM_VERTICAL_ALIGNMENT ? { textVerticalAlign: 'bottom' as const } : {}),
    });
    kept.add(p.id);
  }

  const connects = all(kids(find(kids(root), 'Connects') ?? {}), 'Connect').map(attrs);
  const ends = new Map<string, { begin?: string; end?: string }>();
  for (const c of connects) {
    const from = c['FromSheet']; const to = c['ToSheet']; const cell = c['FromCell'];
    if (from === undefined || to === undefined) continue;
    const entry = ends.get(from) ?? {};
    if (cell === 'BeginX') entry.begin = to; else if (cell === 'EndX') entry.end = to;
    ends.set(from, entry);
  }
  const edges: ImportEdge[] = [];
  const lines: ImportShape[] = [];
  for (const c of connectors) {
    const link = ends.get(c.id);
    const label = textOf(c.sheet);
    const stroke = colour(cellOf(c.sheet, 'LineColor')?.v);
    const linePattern = num(c.sheet, 'LinePattern');
    const beginArrow = (num(c.sheet, 'BeginArrow') ?? 0) > 0;
    const endArrow = (num(c.sheet, 'EndArrow') ?? 0) > 0;
    const lineWeight = num(c.sheet, 'LineWeight');
    const strokeWidth = lineWeight !== undefined && lineWeight > 0 ? lineWeight * POINTS_PER_INCH * LINE_WEIGHT_SCALE : undefined;
    if (link?.begin !== undefined && link.end !== undefined && kept.has(link.begin) && kept.has(link.end)) {
      const straight = /straight|line$/i.test(c.name) || num(c.sheet, 'ShapeRouteStyle') === STRAIGHT_ROUTE_STYLE;
      edges.push({
        sourceKey: link.begin, targetKey: link.end, route: straight ? 'straight' : 'orthogonal', waypoints: [], label,
        ...(stroke !== undefined ? { stroke } : {}), ...(strokeWidth !== undefined ? { strokeWidth } : {}),
        dashed: linePattern !== undefined && linePattern >= DASHED_LINE_PATTERN_MIN,
        arrows: beginArrow && endArrow ? 'both' : endArrow ? 'end' : beginArrow ? 'start' : 'none',
      });
      continue;
    }
    const bx = num(c.sheet, 'BeginX'); const by = num(c.sheet, 'BeginY'); const ex = num(c.sheet, 'EndX'); const ey = num(c.sheet, 'EndY');
    if (bx === undefined || by === undefined || ex === undefined || ey === undefined) continue;
    const parent = c.parentGroup !== null ? placed.find(p => p.id === c.parentGroup) : undefined;
    const a: DiagramPoint = { x: px(bx + (parent?.left ?? 0)), y: screenY(by + (parent?.bottom ?? 0)) };
    const b: DiagramPoint = { x: px(ex + (parent?.left ?? 0)), y: screenY(ey + (parent?.bottom ?? 0)) };
    if (link !== undefined) approx.add('{n} connector{s} attached at one end only became unattached lines.');
    if (beginArrow || endArrow) approx.add('Arrowheads were dropped from {n} unattached line{s} (Athena lines have none).');
    const x = Math.min(a.x, b.x); const y = Math.min(a.y, b.y);
    const w = Math.max(1, Math.abs(b.x - a.x)); const h = Math.max(1, Math.abs(b.y - a.y));
    lines.push({
      key: `${c.id}#line`, kind: 'line', label, x, y, width: w, height: h,
      lineStart: { x: Math.abs(b.x - a.x) < 1 ? HALF : (a.x - x) / w, y: Math.abs(b.y - a.y) < 1 ? HALF : (a.y - y) / h },
      lineEnd: { x: Math.abs(b.x - a.x) < 1 ? HALF : (b.x - x) / w, y: Math.abs(b.y - a.y) < 1 ? HALF : (b.y - y) / h },
      stroke: stroke ?? '#000000', ...(strokeWidth !== undefined ? { strokeWidth } : {}),
      ...(linePattern !== undefined && linePattern >= DASHED_LINE_PATTERN_MIN ? { strokeStyle: 'dashed' as const } : {}),
    });
  }
  if (edges.length > 0) approx.add('Connector bends were re-routed automatically.');
  return buildImportedPage(name, [...shapes, ...lines], edges, approx.notes());
}

/** All foreground pages of a .vsdx file, in file order. */
export async function parseVisio(bytes: Buffer): Promise<ImportedPage[]> {
  let zip: JSZip;
  try { zip = await JSZip.loadAsync(bytes); }
  catch { throw new ValidationError('That Visio file could not be opened.', { file: 'invalid' }); }
  const index = await readXml(zip, 'visio/pages/pages.xml');
  if (index === null) throw new ValidationError('That file is not a Visio drawing (no pages).', { file: 'invalid' });
  const rels = await relationships(zip, 'visio/pages/pages.xml');
  const masters = await mastersOf(zip);
  const pages = all(kids(find(index, 'Pages') ?? {}), 'Page').filter(p => attrs(p)['Background'] !== '1');
  if (pages.length > MAX_PAGES) throw new ValidationError(`That Visio file has more than ${MAX_PAGES.toString()} pages.`, { file: 'too many pages' });
  const out: ImportedPage[] = [];
  for (const [i, page] of pages.entries()) {
    const a = attrs(page);
    const name = (a['NameU'] ?? a['Name'] ?? '').trim() || `Page ${(i + 1).toString()}`;
    const path = rels.get(relId(page) ?? '');
    const content = path === undefined ? null : await readXml(zip, path);
    if (content === null) { out.push(buildImportedPage(name, [], [], ['This page could not be found in the file.'])); continue; }
    const pageSheet = find(kids(page), 'PageSheet');
    const height = pageSheet === undefined ? undefined : num({ node: pageSheet, master: undefined }, 'PageHeight');
    out.push(pageFrom(name, content, height ?? DEFAULT_PAGE_HEIGHT, masters));
  }
  return out;
}
