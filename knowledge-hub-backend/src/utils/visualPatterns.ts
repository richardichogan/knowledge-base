import type { VisualAsset, VisualIcon, VisualLink, VisualNode, VisualPattern, VisualPatternSubject, VisualPort, VisualTone } from '../types/visualComposition.js';

/**
 * Deterministic layout for script visuals. The designer chooses a pattern and its subjects; this module owns every
 * coordinate, so peers share exact centre lines, gaps are equal and the focal subject is always the largest.
 * Pure and browser-safe: the backend parser, Athena edits and the web preview all expand patterns identically.
 */
export const VISUAL_PATTERN_TYPES = ['flow', 'converge', 'branch', 'stack', 'compare', 'hub', 'cycle', 'statement', 'tree', 'tiers'] as const;
export const VISUAL_PATTERN_KINDS = ['icon', 'panel', 'text', 'block'] as const;
export const VISUAL_PATTERN_GUIDE = {
  flow: '2–5 subjects in one row, left to right, on a single centre line with equal gaps. A process, handoff or progression. Focus (optional) is normally the last subject.',
  converge: '2–4 sources stacked in a column on the left, equally spaced, all feeding the focus on the right. Several contributions combining into one outcome. Focus required.',
  branch: 'The focus on the left fanning out to 2–4 destinations stacked in an equally spaced column on the right. A coordinator, router or one input with several outputs. Focus required.',
  stack: '2–4 subjects in one centred column, top to bottom. Layers, a hierarchy or a dependency resting on a foundation. Focus (optional) is normally the base.',
  compare: 'Exactly 2 subjects, mirrored left and right at equal size. Before/after, old/new, two options. No focus.',
  hub: 'The focus in the centre with 2–6 subjects in two equally spaced columns either side of it. A central idea and its connected parts. Focus required.',
  cycle: '3–6 stages evenly spaced clockwise around an ellipse from the top, optionally around a focus hub. A lifecycle or loop. Links between consecutive stages become one continuous orbiting ring.',
  statement: 'One dominant statement (the focus) with 0–3 supporting subjects in a row beneath it. A takeaway or single big idea. Focus required.',
  tree: 'The focus as the root centred above 2–4 children in an equally spaced row beneath — an org chart. Ownership, accountability or one thing decomposing into parts. Focus required; connect root to each child with style "line" (ports are set by the engine).',
  tiers: 'A pyramid of 2–4 filled blocks listed base first, each tier narrower than the one beneath it. A foundation building to a peak, maturity levels or diminishing scale. Kind is always "block"; no focus, no connections.',
} as const satisfies Record<typeof VISUAL_PATTERN_TYPES[number], string>;

const AREA = { left: 80, right: 1520, top: 240, bottom: 800 };
const INNER = { left: 112, right: 1488, top: 256, bottom: 784 };
const HALF = 0.5;
export const half = (extent: number): number => extent * HALF;
const MID_X = half(INNER.left + INNER.right);
const MID_Y = half(INNER.top + INNER.bottom);
const COUNTS: Record<VisualPattern['type'], { min: number; max: number }> = {
  flow: { min: 2, max: 5 }, converge: { min: 3, max: 5 }, branch: { min: 3, max: 5 }, stack: { min: 2, max: 4 },
  compare: { min: 2, max: 2 }, hub: { min: 3, max: 7 }, cycle: { min: 3, max: 7 }, statement: { min: 1, max: 4 },
  tree: { min: 3, max: 5 }, tiers: { min: 2, max: 4 },
};
const SUBJECT_LIMIT = { id: 80, label: 120, detail: 240, kicker: 40 };
const TYPE = {
  advance: 0.53, labelLeading: 1.2, detailLeading: 1.35, kickerHeight: 17, kickerFont: 14, minWidth: 120,
  text: {
    xl: { font: 96, leading: 1.02, cap: 1200 }, l: { font: 64, leading: 1.08, cap: 640 },
    m: { font: 44, leading: 1.12, cap: 360 }, s: { font: 30, leading: 1.25, cap: 300 },
  },
  detailFont: 22, detailWidth: 466, textPadding: 8, textGap: 12,
};
const GRAPHIC = {
  labelFont: 30, detailFont: 20, focusCap: 320, peerCap: 240,
  focusAsset: 300, peerAsset: 200, icon: 112, padding: 48, assetGap: 16, iconGap: 20,
};
const PANEL = {
  block: { padX: 72, padY: 56, label: 40, detail: 20, gap: 8 },
  panel: { padX: 56, padY: 48, label: 32, detail: 22, gap: 12 },
  icon: 40, focusWidth: 400, width: { stack: 720, compare: 440, fan: 420, default: 320 },
};
const FOCUS = { scale: 1.45, minWidthRatio: 1.15, minHeightRatio: 1.1 };
const CONNECTOR = { advance: 14, verticalPadding: 80, horizontalPadding: 48, fanScale: 2 };
const SPACING = {
  separation: 24, rowMax: 240, flow: 96, linkedStack: 64, stack: 36, compare: 240, compareInset: 80,
  flankAt: 4, flank: 160, column: 48, fan: 200, tree: 120, children: 48, tierMaxHeight: 160,
  statement: { gap: 72, peers: 96, inset: 120 },
};
const RING = { maxRadiusX: 560, offsetRadiusY: 228, offsetStages: 4, oppositeStages: 2, fullTurn: Math.PI + Math.PI };
const ASPECT: Partial<Record<VisualAsset, number>> = { 'workforce-pair': 1.5, process: 1.82 };
const TONES = ['teal', 'blue', 'purple', 'neutral', 'warning', 'success'];
/** Tried in order until the pattern fits: full size, tighter gaps, then peers stepped down to the secondary role. */
const DENSITIES = [{ peer: 1, gap: 1 }, { peer: 1, gap: 0.7 }, { peer: 0.8, gap: 0.7 }, { peer: 0.8, gap: 0.5 }];

interface Box { subject: VisualPatternSubject; focus: boolean; role: 'hero' | 'primary' | 'secondary'; kind: VisualNode['kind']; size?: VisualNode['size'];
  width: number; height: number; anchor: number; x: number; y: number }

function fail(message: string): never { throw new Error(`Invalid visual pattern: ${message}`); }

/** Rendered height of wrapped text, mirroring visuals.css (IBM Plex Sans averages ~0.53em per character). */
function block(value: string, font: number, lineHeight: number, width: number): number {
  if (!value) return 0;
  const lines = value.split(/\s+/).reduce((state, word) => {
    const run = state.run ? state.run + 1 + word.length : word.length;
    return run * font * TYPE.advance > width && state.run ? { lines: state.lines + 1, run: word.length } : { lines: state.lines, run };
  }, { lines: 1, run: 0 }).lines;
  return Math.ceil(lines * font * lineHeight);
}

/** Natural single-line width of text, capped where the CSS would wrap it. */
function natural(value: string, font: number, cap: number): number {
  return Math.min(cap, Math.ceil(value.length * font * TYPE.advance));
}

/** Box sizes follow visuals.css: role scale 1.45 for the focus, 1 for peers, 0.8 for peers stepped down to fit. */
function measure(subject: VisualPatternSubject, focus: boolean, kind: typeof VISUAL_PATTERN_KINDS[number], textSize: VisualNode['size'],
  peerScale: number, panelWidth: number): Box {
  const r = focus ? FOCUS.scale : peerScale;
  const role: Box['role'] = focus ? 'hero' : peerScale < 1 ? 'secondary' : 'primary';
  const base = { subject, focus, role, x: 0, y: 0 };
  const kicker = subject.kicker ? TYPE.kickerHeight : 0;
  const kickerFont = TYPE.kickerFont * TYPE.labelLeading;
  if (subject.asset || kind === 'icon') {
    const asset = subject.asset;
    const cap = focus ? GRAPHIC.focusCap : GRAPHIC.peerCap * peerScale;
    const label = GRAPHIC.labelFont * r, detail = GRAPHIC.detailFont * r;
    const words = Math.max(natural(subject.label, label, cap), natural(subject.detail, detail, cap), natural(subject.kicker ?? '', kickerFont, cap));
    const graphic = asset ? (focus ? GRAPHIC.focusAsset : GRAPHIC.peerAsset * peerScale) : GRAPHIC.icon * r;
    const width = Math.max(words, asset ? graphic * (ASPECT[asset] ?? 1) : graphic + GRAPHIC.padding);
    const gap = asset ? GRAPHIC.assetGap : GRAPHIC.iconGap;
    const caption = [kicker, block(subject.label, label, TYPE.labelLeading, width), block(subject.detail, detail, TYPE.detailLeading, width)].filter(Boolean);
    const height = graphic + caption.reduce((sum, part) => sum + part, 0) + gap * caption.length;
    return { ...base, kind: asset ? 'asset' : 'icon', width, height, anchor: half(graphic) };
  }
  if (kind === 'panel' || kind === 'block') {
    const width = focus ? Math.max(PANEL.focusWidth, panelWidth) : panelWidth * peerScale;
    const { padX, padY, label, detail, gap } = PANEL[kind];
    const inner = Math.max(TYPE.minWidth, width - padX);
    const parts = [kind === 'panel' && subject.icon ? PANEL.icon * r : 0, kicker,
      block(subject.label, label * r, TYPE.labelLeading, inner), block(subject.detail, detail * r, TYPE.detailLeading, inner)].filter(Boolean);
    const height = padY + parts.reduce((sum, part) => sum + part, 0) + gap * (parts.length - 1);
    return { ...base, kind, width, height, anchor: half(height) };
  }
  const size = textSize ?? 'm';
  const { font, leading, cap } = TYPE.text[size];
  const width = Math.max(TYPE.minWidth, natural(subject.label, font, cap), natural(subject.detail, TYPE.detailFont, Math.min(cap, TYPE.detailWidth)),
    natural(subject.kicker ?? '', kickerFont, cap)) + TYPE.textPadding;
  const parts = [kicker, block(subject.label, font, leading, width),
    block(subject.detail, TYPE.detailFont, TYPE.detailLeading, Math.min(width, TYPE.detailWidth))].filter(Boolean);
  const height = parts.reduce((sum, part) => sum + part, 0) + TYPE.textGap * (parts.length - 1);
  return { ...base, kind: 'text', size, width, height, anchor: half(height) };
}

/** Where the connector attaches once a box is resized: icons and drawn assets keep their top graphic; other content re-centres. */
function resize(box: Box, height: number): void {
  if (box.kind !== 'icon' && box.kind !== 'asset') box.anchor = half(height);
  box.height = height;
}

/** Peers share one size; the focal subject is always strictly larger than every peer. */
function equalise(boxes: Box[]): void {
  const peers = boxes.filter(box => !box.focus);
  for (const group of [peers.filter(box => box.kind === 'asset'), peers.filter(box => box.kind !== 'asset')]) {
    if (!group.length) continue;
    const height = Math.max(...group.map(box => box.height));
    const square = group.filter(box => box.kind !== 'asset' || !ASPECT[box.subject.asset!]);
    const width = Math.max(0, ...square.map(box => box.width));
    for (const box of group) {
      resize(box, height);
      if (square.includes(box)) box.width = width;
    }
  }
  const focus = boxes.find(box => box.focus);
  if (!focus || !peers.length) return;
  const peerWidth = Math.max(...peers.map(box => box.width)), peerHeight = Math.max(...peers.map(box => box.height));
  focus.width = Math.max(focus.width, peerWidth * FOCUS.minWidthRatio);
  if (focus.height < peerHeight * FOCUS.minHeightRatio) resize(focus, peerHeight * FOCUS.minHeightRatio);
}

/** Room a connection label needs along its run, doubled at a fan junction where the label sits beyond the split. */
function labelRun(label: string, vertical: boolean, fan: boolean): number {
  if (!label) return 0;
  return (label.length * CONNECTOR.advance + (vertical ? CONNECTOR.verticalPadding : CONNECTOR.horizontalPadding)) * (fan ? CONNECTOR.fanScale : 1);
}

/** The anchor line that centres a group's full extent (captions included) on `middle`. */
function centredLine(boxes: Box[], middle: number): number {
  const above = Math.max(...boxes.map(box => box.anchor)), below = Math.max(...boxes.map(box => box.height - box.anchor));
  return middle - half(above + below) + above;
}

function placeRow(boxes: Box[], line: number, minGap: number, left = INNER.left, right = INNER.right): void {
  const total = boxes.reduce((sum, box) => sum + box.width, 0);
  const gap = Math.max(minGap, Math.min((right - left - total) / Math.max(1, boxes.length - 1), SPACING.rowMax));
  let x = half(left + right) - half(total + gap * (boxes.length - 1));
  for (const box of boxes) { box.x = x; box.y = line - box.anchor; x += box.width + gap; }
}

/** Stacks boxes with equal edge-to-edge vertical gaps, centring the group's full extent on `middle`. */
function placeColumn(boxes: Box[], centreX: number, middle: number, minGap: number): void {
  const total = boxes.reduce((sum, box) => sum + box.height, 0) + minGap * Math.max(0, boxes.length - 1);
  let y = middle - half(total);
  for (const box of boxes) {
    box.x = centreX - half(box.width);
    box.y = y;
    y += box.height + minGap;
  }
}

/** Even angular spacing; a ring around a focus starts half a step round so no subject sits directly above the centre. */
function placeRing(boxes: Box[], centreX: number, centreY: number, rx: number, ry: number, offset: boolean): void {
  const step = RING.fullTurn / boxes.length;
  const start = boxes.length === RING.oppositeStages ? Math.PI : -half(Math.PI) + (offset ? half(step) : 0);
  boxes.forEach((box, index) => {
    const angle = start + index * step;
    box.x = centreX + Math.cos(angle) * rx - half(box.width);
    box.y = centreY + Math.sin(angle) * ry - box.anchor;
  });
}

function columnAnchor(boxes: Box[]): number {
  const first = boxes[0]!, last = boxes[boxes.length - 1]!;
  return half(first.y + first.anchor + last.y + last.anchor);
}

/** Splits peers into two columns flanking a central focus — the hub arrangement, also used when a
 *  converge or branch has too many subjects for a single column of full content. */
function placeFlanked(lead: Box, others: Box[], gap: number, columnGap: number): void {
  const split = Math.ceil(half(others.length));
  const left = others.slice(0, split), right = others.slice(split);
  const radius = half(Math.max(...others.map(box => box.width)));
  lead.x = MID_X - half(lead.width);
  placeColumn(left, lead.x - gap - radius, MID_Y, columnGap);
  lead.y = columnAnchor(left) - lead.anchor;
  if (!right.length) return;
  placeColumn(right, lead.x + lead.width + gap + radius, MID_Y, columnGap);
  if (right.length !== left.length) {
    const shift = lead.y + lead.anchor - columnAnchor(right);
    for (const box of right) box.y += shift;
  }
}

function layout(pattern: VisualPattern, links: VisualLink[], density: typeof DENSITIES[number], small = false): Box[] {
  const focusId = pattern.focus;
  const textSize = (subject: VisualPatternSubject): VisualNode['size'] => pattern.type === 'statement'
    ? subject.id === focusId ? (small ? 'l' : 'xl') : 's'
    : subject.id === focusId ? (small ? 'm' : 'l') : small ? 's' : 'm';
  const panelWidth = pattern.type === 'stack' || pattern.type === 'compare' ? PANEL.width[pattern.type]
    : pattern.type === 'converge' || pattern.type === 'branch' ? PANEL.width.fan : PANEL.width.default;
  const boxes = pattern.subjects.map(subject => measure(subject, subject.id === focusId, pattern.kind, textSize(subject), density.peer, panelWidth));
  if (pattern.type !== 'statement' && pattern.type !== 'tiers') equalise(boxes);
  const focus = boxes.find(box => box.focus);
  const others = boxes.filter(box => !box.focus);
  const longest = (vertical: boolean, fan: boolean): number => Math.max(0, ...links.map(link => labelRun(link.label, vertical, fan)));
  switch (pattern.type) {
    case 'flow':
      placeRow(boxes, centredLine(boxes, MID_Y), Math.max(SPACING.flow * density.gap, longest(false, false)));
      break;
    case 'stack':
      placeColumn(boxes, MID_X, MID_Y, Math.max((links.length ? SPACING.linkedStack : SPACING.stack) * density.gap, longest(true, false)));
      break;
    case 'compare':
      placeRow(boxes, centredLine(boxes, MID_Y), SPACING.compare * density.gap, INNER.left + SPACING.compareInset, INNER.right - SPACING.compareInset);
      break;
    case 'hub':
    case 'converge':
    case 'branch': {
      if (pattern.type === 'hub' || others.length >= SPACING.flankAt) {
        // A single column of four-plus full subjects cannot fit the frame's height; flank the focus
        // hub-style instead — sources (or branches) on both sides still read as many-to-one.
        placeFlanked(focus!, others, Math.max(SPACING.flank * density.gap, longest(false, true)), SPACING.column * density.gap);
        break;
      }
      const gap = Math.max(SPACING.fan * density.gap, longest(false, true));
      const column = Math.max(...others.map(box => box.width));
      const span = column + gap + focus!.width;
      const leftEdge = MID_X - half(span);
      const columnX = pattern.type === 'converge' ? leftEdge + half(column) : leftEdge + focus!.width + gap + half(column);
      placeColumn(others, columnX, MID_Y, SPACING.column * density.gap);
      focus!.x = pattern.type === 'converge' ? leftEdge + column + gap : leftEdge;
      focus!.y = columnAnchor(others) - focus!.anchor;
      break;
    }
    case 'cycle': {
      const maxWidth = Math.max(...others.map(box => box.width)), height = Math.max(...others.map(box => box.height));
      const anchor = Math.max(...others.map(box => box.anchor));
      const offset = others.length === RING.offsetStages && !!focus;
      const rx = Math.min(RING.maxRadiusX, half(INNER.right - INNER.left - maxWidth));
      const stageReachY = Math.max(0, half(INNER.bottom - INNER.top - height));
      const ry = offset ? Math.min(RING.offsetRadiusY, stageReachY * Math.SQRT2) : stageReachY;
      const cy = offset ? MID_Y : INNER.top + anchor + ry;
      placeRing(others, MID_X, cy, rx, ry, !!focus);
      if (focus) { focus.x = MID_X - half(focus.width); focus.y = cy - half(focus.height); }
      break;
    }
    case 'statement':
    case 'tree': {
      const lead = focus!;
      lead.x = MID_X - half(lead.width);
      if (!others.length) { lead.y = MID_Y - half(lead.height); break; }
      const { gap, peers, inset } = pattern.type === 'statement' ? SPACING.statement
        : { gap: Math.max(SPACING.tree * density.gap, longest(true, false)), peers: SPACING.children * density.gap, inset: 0 };
      const rowHeight = Math.max(...others.map(box => box.height));
      lead.y = MID_Y - half(lead.height + gap + rowHeight);
      placeRow(others, lead.y + lead.height + gap + Math.max(...others.map(box => box.anchor)), peers, INNER.left + inset, INNER.right - inset);
      break;
    }
    case 'tiers': {
      // The box IS the data: widths step down evenly from a full-width base, so size carries the meaning.
      const gap = SPACING.separation, n = boxes.length;
      const avail = AREA.bottom - AREA.top;
      boxes.forEach((box, index) => {
        const width = (AREA.right - AREA.left) * (n + 1 - index) / (n + 1);
        const remeasured = measure(box.subject, false, 'block', undefined, density.peer, width / density.peer);
        box.width = width;
        box.height = remeasured.height;
      });
      const height = Math.max(Math.max(...boxes.map(box => box.height)), Math.min(SPACING.tierMaxHeight, (avail - gap * (n - 1)) / n));
      const base = MID_Y + half(n * height + gap * (n - 1));
      boxes.forEach((box, index) => {
        resize(box, height);
        box.x = MID_X - half(box.width);
        box.y = base - (index + 1) * height - index * gap;
      });
      break;
    }
  }
  return boxes;
}

/** Every pair of boxes keeps the 24px separation that stops captions and discs colliding. */
function separated(boxes: Box[]): boolean {
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!, b = boxes[j]!;
      const apart = Math.max(a.x - (b.x + b.width), b.x - (a.x + a.width), a.y - (b.y + b.height), b.y - (a.y + a.height));
      if (apart < SPACING.separation) return false;
    }
  }
  return true;
}

function fits(boxes: Box[]): boolean {
  for (const box of boxes) {
    if (box.x < AREA.left || box.y < AREA.top || box.x + box.width > AREA.right || box.y + box.height > AREA.bottom) return false;
  }
  return separated(boxes);
}

/** How far the arrangement overruns the content area on its worst axis (1 = fits exactly). */
function overflowRatio(boxes: Box[]): number {
  const width = Math.max(...boxes.map(box => box.x + box.width)) - Math.min(...boxes.map(box => box.x));
  const height = Math.max(...boxes.map(box => box.y + box.height)) - Math.min(...boxes.map(box => box.y));
  return Math.max(width / (AREA.right - AREA.left), height / (AREA.bottom - AREA.top), 1);
}

/** The renderer scales a whole composition down to fit the slide, so an arrangement may overrun the content
 * area by this linear ratio before any content is sacrificed (a 1.5 overrun renders at ~0.67 scale, which
 * keeps even the smallest caption text legible). */
const MAX_OVERFLOW = 1.5;

function ports(type: VisualPattern['type'], from: Box, to: Box): { fromPort?: VisualPort; toPort?: VisualPort } {
  const dx = (to.x + half(to.width)) - (from.x + half(from.width));
  const dy = (to.y + to.anchor) - (from.y + from.anchor);
  if (type === 'flow' || type === 'converge' || type === 'branch' || type === 'compare' || type === 'hub') {
    if (Math.abs(dx) < 1) return {};
    return dx > 0 ? { fromPort: 'right', toPort: 'left' } : { fromPort: 'left', toPort: 'right' };
  }
  if (type === 'stack' && Math.abs(dy) > 1) return dy > 0 ? { fromPort: 'bottom', toPort: 'top' } : { fromPort: 'top', toPort: 'bottom' };
  if (type === 'tree' && Math.abs(dy) > 1) return dy > 0 ? { fromPort: 'bottom', toPort: 'top' } : { fromPort: 'top', toPort: 'bottom' };
  return {};
}

export function parseVisualPattern(value: unknown, reveal: (value: unknown) => number, text: (value: unknown, limit: number, label: string, empty?: boolean) => string,
  icons: readonly string[], assets: readonly string[]): VisualPattern {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('pattern must be an object.');
  const data = value as Record<string, unknown>;
  if (!(VISUAL_PATTERN_TYPES as readonly string[]).includes(String(data.type))) fail(`type must be one of ${VISUAL_PATTERN_TYPES.join(', ')}.`);
  const type = data.type as VisualPattern['type'];
  const kind = data.kind ?? (type === 'tiers' ? 'block' : 'icon');
  if (!(VISUAL_PATTERN_KINDS as readonly string[]).includes(String(kind))) fail(`kind must be one of ${VISUAL_PATTERN_KINDS.join(', ')} (drawn graphics are chosen per subject with "asset").`);
  if ((kind === 'block') !== (type === 'tiers')) fail('kind "block" belongs to the tiers pattern only — a tiers always draws blocks, so omit its kind or set "block".');
  if (!Array.isArray(data.subjects)) fail('subjects must be an array.');
  const { min, max } = COUNTS[type];
  if (data.subjects.length < min || data.subjects.length > max) fail(`a ${type} needs ${min}–${max} subjects including any focus.`);
  const ids = new Set<string>();
  const subjects = data.subjects.map((raw): VisualPatternSubject => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('each subject must be an object.');
    const subject = raw as Record<string, unknown>;
    const id = text(subject.id, SUBJECT_LIMIT.id, 'pattern subject id');
    if (ids.has(id)) fail(`subject ids must be unique ("${id}").`);
    ids.add(id);
    if (!TONES.includes(String(subject.tone))) fail(`subject "${id}" needs a tone.`);
    const icon = String(subject.icon ?? '');
    if (!icons.includes(icon)) fail(`subject "${id}" has unknown icon "${icon}".`);
    if (subject.asset !== undefined && subject.asset !== '' && !assets.includes(String(subject.asset))) fail(`subject "${id}" has unknown asset "${String(subject.asset)}".`);
    if (subject.emphasis !== undefined && !['highlight', 'underline', 'strike'].includes(String(subject.emphasis))) fail(`subject "${id}" has invalid emphasis.`);
    const asset = subject.asset ? subject.asset as VisualAsset : undefined;
    if (asset && kind === 'block') fail(`subject "${id}": blocks are filled colour fields and draw no graphics, so they cannot take an asset.`);
    if (!asset && kind === 'icon' && !icon) fail(`subject "${id}" needs an icon (or an asset) in an icon pattern.`);
    return { id, label: text(subject.label, SUBJECT_LIMIT.label, 'pattern subject label', true), detail: text(subject.detail ?? '', SUBJECT_LIMIT.detail, 'pattern subject detail', true),
      tone: subject.tone as VisualTone, reveal: reveal(subject.reveal),
      ...(asset ? { asset } : {}), ...(icon ? { icon: icon as VisualIcon } : {}),
      ...(subject.kicker ? { kicker: text(subject.kicker, SUBJECT_LIMIT.kicker, 'pattern subject kicker') } : {}),
      ...(subject.emphasis ? { emphasis: subject.emphasis as NonNullable<VisualPatternSubject['emphasis']> } : {}) };
  });
  const focus = data.focus === undefined || data.focus === '' ? '' : String(data.focus);
  if (focus && !ids.has(focus)) fail(`focus "${focus}" is not one of the subjects.`);
  const needsFocus = ['converge', 'branch', 'hub', 'statement', 'tree'].includes(type);
  if (needsFocus && !focus) fail(`a ${type} needs a focus subject.`);
  if (type === 'compare' && focus) fail('a compare has no focus.');
  if (type === 'tiers' && focus) fail('a tiers has no focus — order the subjects base first.');
  if (type === 'cycle' && subjects.filter(subject => subject.id !== focus).length < min) fail('a cycle needs at least 3 stages.');
  return { type, kind: kind as VisualPattern['kind'], ...(focus ? { focus } : {}), subjects };
}

/** Slides the whole arrangement back inside the content area when its extent allows, preserving every relative position. */
function nudge(boxes: Box[]): void {
  const top = Math.min(...boxes.map(box => box.y)), bottom = Math.max(...boxes.map(box => box.y + box.height));
  const left = Math.min(...boxes.map(box => box.x)), right = Math.max(...boxes.map(box => box.x + box.width));
  if (bottom - top <= AREA.bottom - AREA.top) {
    const dy = Math.max(0, AREA.top - top) || Math.min(0, AREA.bottom - bottom);
    if (dy) for (const box of boxes) box.y += dy;
  }
  if (right - left <= AREA.right - AREA.left) {
    const dx = Math.max(0, AREA.left - left) || Math.min(0, AREA.right - right);
    if (dx) for (const box of boxes) box.x += dx;
  }
}

/** Expands a pattern into renderer nodes, and settles link ports/routes to match the geometry. */
export function layoutVisualPattern(pattern: VisualPattern, links: VisualLink[]): { nodes: VisualNode[]; links: VisualLink[] } {
  // Content is sacred: an arrangement that overruns the area is accepted whole (up to MAX_OVERFLOW) and the
  // renderer scales it down to fit, keeping every icon, detail and label. Degradation stages — dropping
  // connection labels, then details, then panel icons, then demoting to text — only apply beyond that bound.
  const stages: { pattern: VisualPattern; links: VisualLink[]; small?: boolean }[] = [{ pattern, links }];
  if (pattern.type === 'tiers' && links.length) fail('a tiers has no connections — the stacking itself carries the relationship.');
  const unlabelled = links.map(link => ({ ...link, label: '' }));
  const labelled = links.some(link => link.label);
  const strip = (base: VisualPattern, icons: boolean): VisualPattern =>
    ({ ...base, subjects: base.subjects.map(subject => {
      const { icon, ...rest } = subject;
      return { ...rest, detail: '', ...(icons || icon === undefined ? {} : { icon }) };
    }) });
  if (labelled) stages.push({ pattern, links: unlabelled });
  // A column of disc-and-caption icons is tall; panels carry the same icon, label, detail and kicker in a
  // denser card. Re-kind before any content is stripped — form degrades before meaning does.
  if (pattern.kind === 'icon') {
    const panelled: VisualPattern = { ...pattern, kind: 'panel' };
    stages.push({ pattern: panelled, links });
    if (labelled) stages.push({ pattern: panelled, links: unlabelled });
  }
  if (pattern.subjects.some(subject => subject.detail)) {
    const lean = strip(pattern, false);
    stages.push({ pattern: lean, links });
    if (labelled) stages.push({ pattern: lean, links: unlabelled });
  }
  if (pattern.kind === 'panel' && pattern.subjects.some(subject => subject.icon)) {
    stages.push({ pattern: strip(pattern, true), links: labelled ? unlabelled : links });
  }
  let boxes: Box[] = [];
  let settledLinks = links;
  let fitted = false;
  let best: { boxes: Box[]; links: VisualLink[]; ratio: number } | null = null;
  for (const stage of stages) {
    for (const density of DENSITIES) {
      const candidate = layout(stage.pattern, stage.links, density, stage.small ?? false);
      if (!fits(candidate)) nudge(candidate);
      if (fits(candidate)) { boxes = candidate; settledLinks = stage.links; fitted = true; break; }
      if (!separated(candidate)) continue;
      const ratio = overflowRatio(candidate);
      if (!best || ratio < best.ratio) best = { boxes: candidate, links: stage.links, ratio };
    }
    if (fitted) break;
    // Prefer the complete arrangement rendered smaller over a stripped one rendered at full size.
    if (best && best.ratio <= MAX_OVERFLOW) break;
  }
  if (!fitted && best) { boxes = best.boxes; settledLinks = best.links; fitted = true; }
  if (!fitted) {
    fail(`the ${pattern.type} is too crowded for the required 24px separation between subjects even with peers stepped down. Use fewer subjects, or shorten labels and connection labels.`);
  }
  const byId = new Map(boxes.map(box => [box.subject.id, box]));
  const ring = pattern.type === 'cycle' ? boxes.filter(box => !box.focus).map(box => box.subject.id) : [];
  const nodes = boxes.map((box): VisualNode => {
    const { subject } = box;
    return { id: subject.id, kind: box.kind, x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height),
      label: subject.label, detail: subject.detail, tone: subject.tone, reveal: subject.reveal,
      icon: box.kind === 'icon' || box.kind === 'panel' ? subject.icon ?? '' : '',
      ...(box.kind === 'asset' ? { asset: subject.asset! } : {}),
      ...(box.kind !== 'text' ? { role: box.role } : {}),
      ...(box.kind === 'text' && box.size ? { size: box.size } : {}),
      ...(subject.kicker ? { kicker: subject.kicker } : {}),
      ...(subject.emphasis ? { emphasis: subject.emphasis } : {}) };
  });
  const settled = settledLinks.map((link): VisualLink => {
    const from = byId.get(link.from), to = byId.get(link.to);
    if (!from || !to) return link;
    const rest = { ...link };
    delete rest.fromPort;
    delete rest.toPort;
    delete rest.route;
    const index = ring.indexOf(link.from);
    if (index >= 0 && ring[(index + 1) % ring.length] === link.to) return { ...rest, route: 'arc' };
    return { ...rest, ...ports(pattern.type, from, to) };
  });
  return { nodes, links: settled };
}
