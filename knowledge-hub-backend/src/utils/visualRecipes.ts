import type { VisualAsset, VisualIcon, VisualLink, VisualNode, VisualTone } from '../types/visualComposition.js';
import { VISUAL_ASSET_IDS, VISUAL_ICON_IDS } from './scriptVisuals.js';

/**
 * Builds: scenes that enact a point instead of listing it. The designer names the subjects and when each beat lands;
 * this module owns every coordinate and state. It emits only the hand-placed vocabulary the renderers already accept,
 * so a build needs no renderer or Desktop change. The geometry was tuned against the rendered Imagine stage.
 */
export const VISUAL_RECIPE_TYPES = ['gather', 'unpack'] as const;
export type VisualRecipeType = typeof VISUAL_RECIPE_TYPES[number];

/** What each build is for and the exact shape it takes; read by the visual designer. */
export const VISUAL_RECIPE_GUIDE = {
  gather: '{"type":"gather","subjects":[{"label":"Copilot","asset":"copilot","tone":"blue"},{"label":"Agent","asset":"agent","tone":"teal"}],"caption":"Each with its own controls","gatherAt":1,"focus":{"label":"Business outcome","asset":"outcome","tone":"success","reveal":2},"result":{"text":"Resilience · Auditability · Accountability","reveal":3}} — 2–4 drawn subjects (each a distinct asset) start scattered across the stage under an optional caption naming the problem; at gatherAt they glide into one row and the caption fades, then the focus (a different asset) lands large among them, then an optional result line appears beneath. Use it when the narration turns from fragmentation to coordination: silos to one platform, scattered efforts to one outcome, separate tools to one workforce. Cue the scene where the narration names the fragmentation and gatherAt on the word that brings things together.',
  unpack: '{"type":"unpack","steps":[{"label":"Case assembled","icon":"worker","tone":"blue","reveal":0},{"label":"Remedy proposed","icon":"coin","tone":"blue","reveal":1},{"label":"Human approval","icon":"person","tone":"purple","reveal":2}],"interrupt":{"label":"New evidence","detail":"The proposal changes","icon":"document","reveal":3},"questionAt":4,"open":{"title":"Inside the box","parts":["What was reviewed","Which version","What evidence","Audit trail"],"reveal":5},"verdict":{"text":"A lot of engineering unfinished","reveal":6}} — 2–3 steps (distinct icons) build a plain left-to-right process; an optional interrupt arrives beneath and points back at the step before the last; at questionAt the last step is ringed; then the last step opens into a panel holding 2–4 short parts (what that step really contains); an optional verdict of at most five words lands last. Use it when the narration says a simple-looking step, box, role or term hides real work, or when something changes after a decision was taken. The last step is always the one that opens.',
} as const satisfies Record<VisualRecipeType, string>;

const TONES: readonly string[] = ['teal', 'blue', 'purple', 'neutral', 'warning', 'success'];
const LIMIT = { label: 32, stepLabel: 24, caption: 80, verdict: 32, minSubjects: 2, maxSubjects: 4, minSteps: 2, maxSteps: 3, minParts: 2, maxParts: 4 };
// Caption-sized text advances about 13.4px a character; the box is centred on the stage so short and long lines both sit mid-frame.
const CAPTION = { y: 728, height: 56, advance: 13.4, padding: 16, centre: 800, left: 80, right: 1520, grid: 8 };
const HALF = 0.5;
type GatherLayout = { peers: Array<{ x: number; y: number; rowX: number }>; hero: number };
const GATHER_LAYOUTS: Record<number, GatherLayout> = {
  2: { hero: 640, peers: [{ x: 296, y: 256, rowX: 368 }, { x: 1072, y: 440, rowX: 1000 }] },
  3: { hero: 1096, peers: [{ x: 104, y: 256, rowX: 184 }, { x: 684, y: 440, rowX: 456 }, { x: 1264, y: 264, rowX: 728 }] },
  4: { hero: 640, peers: [
    { x: 104, y: 256, rowX: 96 }, { x: 488, y: 440, rowX: 368 },
    { x: 880, y: 264, rowX: 1000 }, { x: 1264, y: 424, rowX: 1272 },
  ] },
};
const GATHER = {
  peer: { width: 232, height: 264 }, hero: { width: 320, height: 396, y: 304 }, rowY: 368,
};
const UNPACK = {
  // Steps are wide enough for a two-word label on one line, and sit high so a wrapped label still leaves a visible connector to the opened panel.
  step: { y: 240, width: 320, height: 176, right: 880, pitch: 400 },
  interrupt: { y: 584, width: 320, height: 200 },
  box: { x: 864, y: 504, width: 656, header: 64, row: 112, foot: 8 },
  title: { x: 888, y: 512, width: 608, height: 48 },
  part: { x: 888, pitch: 312, columns: 2, y: 568, width: 296, height: 96 },
  verdict: { x: 96, y: 560, width: 384, height: 160 },
};

type Fields = Record<string, unknown>;
function fail(message: string): never { throw new Error(`Invalid build: ${message}`); }
function fields(value: unknown, label: string): Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be an object.`);
  return value as Fields;
}
function text(value: unknown, limit: number, label: string): string {
  if (typeof value !== 'string' || !value.trim()) fail(`${label} must be a short phrase.`);
  if (value.length > limit) fail(`${label} is ${value.length} characters; keep it within ${limit}.`);
  return value.trim();
}
function tone(value: unknown, label: string): VisualTone {
  if (!TONES.includes(String(value))) fail(`${label} needs a tone: ${TONES.join(', ')}.`);
  return value as VisualTone;
}
function step(value: unknown, label: string, min: number, items: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > items) {
    fail(`${label} must be a whole item number ${min}–${items}${items < min ? ' (add a scene item for it to cue against)' : ''}.`);
  }
  return value;
}
function list(value: unknown, min: number, max: number, label: string): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) fail(`${label} needs ${min}–${max} entries.`);
  return value;
}
function caption(id: string, label: string, toneName: VisualTone, reveal: number): VisualNode {
  const { grid, left, right, centre, advance, padding } = CAPTION;
  const width = Math.min(right - left, Math.ceil((label.length * advance + padding) / grid) * grid);
  const x = Math.max(left, Math.min(right - width, Math.round((centre - width * HALF) / grid) * grid));
  return { id, kind: 'text', label, detail: '', icon: '', tone: toneName, reveal, size: 's', x, y: CAPTION.y, width, height: CAPTION.height };
}

function gather(data: Fields, items: number): { nodes: VisualNode[]; links: VisualLink[] } {
  const subjects = list(data['subjects'], LIMIT.minSubjects, LIMIT.maxSubjects, 'gather subjects').map((raw, index) => {
    const subject = fields(raw, 'a gather subject');
    if (!(VISUAL_ASSET_IDS as readonly string[]).includes(String(subject['asset']))) fail(`gather subject ${index + 1} needs a drawn asset: ${VISUAL_ASSET_IDS.join(', ')}.`);
    return { label: text(subject['label'], LIMIT.label, 'a gather subject label'), asset: subject['asset'] as VisualAsset, tone: tone(subject['tone'], 'a gather subject') };
  });
  const focus = fields(data['focus'], 'gather focus');
  if (!(VISUAL_ASSET_IDS as readonly string[]).includes(String(focus['asset']))) fail(`the gather focus needs a drawn asset: ${VISUAL_ASSET_IDS.join(', ')}.`);
  const assets = [...subjects.map(subject => subject.asset), focus['asset'] as VisualAsset];
  if (new Set(assets).size !== assets.length) fail('every gather subject and the focus need a different asset.');
  const gatherAt = step(data['gatherAt'], 'gatherAt', 1, items);
  const focusAt = step(focus['reveal'], 'the gather focus reveal', gatherAt, items);
  const layout = GATHER_LAYOUTS[subjects.length]!;
  const nodes: VisualNode[] = subjects.map((subject, index): VisualNode => {
    const { x, y, rowX } = layout.peers[index]!;
    return {
      id: `gather-${index + 1}`, kind: 'asset', asset: subject.asset, label: subject.label, detail: '', icon: '', tone: subject.tone, reveal: 0,
      x, y, ...GATHER.peer, states: [{ at: gatherAt, x: rowX, y: GATHER.rowY }],
    };
  });
  nodes.push({ id: 'gather-focus', kind: 'asset', asset: focus['asset'] as VisualAsset, label: text(focus['label'], LIMIT.label, 'the gather focus label'), detail: '', icon: '',
    tone: tone(focus['tone'], 'the gather focus'), reveal: focusAt, role: 'hero', x: layout.hero, y: GATHER.hero.y, width: GATHER.hero.width, height: GATHER.hero.height });
  if (data['caption'] !== undefined && data['caption'] !== '') {
    nodes.push({ ...caption('gather-caption', text(data['caption'], LIMIT.caption, 'the gather caption'), 'warning', 0), states: [{ at: gatherAt, opacity: 0 }] });
  }
  if (data['result'] !== undefined) {
    const result = fields(data['result'], 'gather result');
    nodes.push(caption('gather-result', text(result['text'], LIMIT.caption, 'the gather result text'), 'success', step(result['reveal'], 'the gather result reveal', focusAt, items)));
  }
  return { nodes, links: [] };
}

function unpack(data: Fields, items: number): { nodes: VisualNode[]; links: VisualLink[] } {
  let earliest = 0;
  const steps = list(data['steps'], LIMIT.minSteps, LIMIT.maxSteps, 'unpack steps').map((raw, index) => {
    const entry = fields(raw, 'an unpack step');
    const icon = String(entry['icon'] ?? '');
    if (!icon || !(VISUAL_ICON_IDS as readonly string[]).includes(icon)) fail(`unpack step ${index + 1} needs an icon: ${VISUAL_ICON_IDS.filter(Boolean).join(', ')}.`);
    const reveal = step(entry['reveal'], `unpack step ${index + 1} reveal`, earliest, items);
    earliest = reveal;
    return { label: text(entry['label'], LIMIT.stepLabel, 'an unpack step label'), icon: icon as VisualIcon, tone: tone(entry['tone'], 'an unpack step'), reveal };
  });
  const interruptData = data['interrupt'] === undefined ? undefined : fields(data['interrupt'], 'unpack interrupt');
  const interruptIcon = String(interruptData?.['icon'] ?? 'document');
  const icons = [...steps.map(entry => entry.icon), ...(interruptData ? [interruptIcon] : [])];
  if (interruptData && !VISUAL_ICON_IDS.filter(Boolean).includes(interruptIcon as Exclude<VisualIcon, ''>)) fail(`the unpack interrupt needs an icon: ${VISUAL_ICON_IDS.filter(Boolean).join(', ')}.`);
  if (new Set(icons).size !== icons.length) fail('every unpack step and the interrupt need a different icon.');
  const last = steps.length - 1;
  const opened = steps[last]!;
  const id = (index: number): string => `step-${index + 1}`;
  const x = (index: number): number => UNPACK.step.right - (last - index) * UNPACK.step.pitch;
  const interruptAt = interruptData ? step(interruptData['reveal'], 'the unpack interrupt reveal', opened.reveal, items) : opened.reveal;
  const questionAt = data['questionAt'] === undefined ? undefined : step(data['questionAt'], 'questionAt', Math.max(opened.reveal + 1, interruptAt), items);
  const open = fields(data['open'], 'unpack open');
  const openAt = step(open['reveal'], 'the unpack open reveal', Math.max(interruptAt, questionAt ?? 0, opened.reveal + 1), items);
  const parts = list(open['parts'], LIMIT.minParts, LIMIT.maxParts, 'unpack open parts').map(part => text(part, LIMIT.label, 'an unpack part'));
  const rows = Math.ceil(parts.length / UNPACK.part.columns);
  const nodes: VisualNode[] = steps.map((entry, index): VisualNode => ({
    id: id(index), kind: 'icon', icon: entry.icon, label: entry.label, detail: '', tone: entry.tone, reveal: entry.reveal,
    x: x(index), y: UNPACK.step.y, width: UNPACK.step.width, height: UNPACK.step.height,
    ...(index === last && questionAt !== undefined ? { states: [{ at: questionAt, focus: true }] } : {}),
  }));
  const links: VisualLink[] = steps.slice(1).map((entry, index): VisualLink => ({
    from: id(index), to: id(index + 1), label: '', tone: steps[index]!.tone, reveal: entry.reveal, style: 'solid', ...(index === 0 ? { motion: 'flow' as const } : {}) }));
  if (interruptData) {
    nodes.push({ id: 'unpack-interrupt', kind: 'icon', icon: interruptIcon as VisualIcon, label: text(interruptData['label'], LIMIT.label, 'the unpack interrupt label'),
      detail: interruptData['detail'] === undefined || interruptData['detail'] === '' ? '' : text(interruptData['detail'], LIMIT.label, 'the unpack interrupt detail'),
      tone: 'warning', reveal: interruptAt, x: x(last - 1), y: UNPACK.interrupt.y, width: UNPACK.interrupt.width, height: UNPACK.interrupt.height });
    links.push({ from: 'unpack-interrupt', to: id(last - 1), label: '', tone: 'warning', reveal: interruptAt, style: 'dashed', fromPort: 'top', toPort: 'bottom' });
  }
  nodes.push({ id: 'unpack-box', kind: 'panel', label: '', detail: '', icon: '', tone: opened.tone, reveal: openAt,
    x: UNPACK.box.x, y: UNPACK.box.y, width: UNPACK.box.width, height: UNPACK.box.header + rows * UNPACK.box.row + UNPACK.box.foot });
  nodes.push({ id: 'unpack-title', kind: 'text', label: text(open['title'], LIMIT.label, 'the unpack open title'), detail: '', icon: '', tone: opened.tone, reveal: openAt, size: 's', ...UNPACK.title });
  parts.forEach((label, index) => {
    nodes.push({ id: `part-${index + 1}`, kind: 'panel', label, detail: '', icon: '', tone: opened.tone, reveal: openAt, role: 'secondary',
      x: UNPACK.part.x + (index % UNPACK.part.columns) * UNPACK.part.pitch, y: UNPACK.part.y + Math.floor(index / UNPACK.part.columns) * UNPACK.box.row,
      width: UNPACK.part.width, height: UNPACK.part.height });
  });
  links.push({ from: id(last), to: 'unpack-box', label: '', tone: opened.tone, reveal: openAt, style: 'line', fromPort: 'bottom', toPort: 'top' });
  if (data['verdict'] !== undefined) {
    const verdict = fields(data['verdict'], 'unpack verdict');
    nodes.push({ id: 'unpack-verdict', kind: 'text', label: text(verdict['text'], LIMIT.verdict, 'the unpack verdict text'), detail: '', icon: '', tone: 'warning',
      reveal: step(verdict['reveal'], 'the unpack verdict reveal', openAt, items), size: 'l', ...UNPACK.verdict });
  }
  return { nodes, links };
}

/** Expands a build into hand-placed nodes and connections. `items` is the scene's item count: every reveal names one of them. */
export function expandVisualRecipe(value: unknown, items: number): { type: VisualRecipeType; nodes: VisualNode[]; links: VisualLink[] } {
  const data = fields(value, 'recipe');
  const type = VISUAL_RECIPE_TYPES.find(item => item === data['type']);
  if (!type) fail(`type must be one of ${VISUAL_RECIPE_TYPES.join(', ')}.`);
  return { type, ...(type === 'gather' ? gather(data, items) : unpack(data, items)) };
}
