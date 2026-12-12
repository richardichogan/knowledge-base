/* Trusted DOM renderer; scene data never contributes executable markup. */
import { connectionGeometry, connectionRing } from './visualGeometry.js';
import { createDeck, createDeckPanel, fitDeck, setDeckReveals } from './visualDeck.js';
import { createPresenterVideo } from './visualVideo.js';
import { buildVisualAsset } from './visualAssets.js';

export const VISUAL_BUILD_INTERVAL_MS = 1600;
const SLIDE_WIDTH = 1600;
const SLIDE_HEIGHT = 900;
const AREA = { left: 80, top: 240, right: 1520, bottom: 800 };
const PRESENTER_SCALE = 2 / 3;
const ICON_DISC = 112;
const ASSET_BOX = 200;
const ROLE_SCALE = { hero: 1.45, secondary: 0.8 };
const roleScale = node => Object.hasOwn(ROLE_SCALE, node.role) ? ROLE_SCALE[node.role] : 1;
const iconDisc = node => ICON_DISC * roleScale(node);
const assetBox = node => Math.min(node.height, node.role === 'hero' ? 300 : ASSET_BOX * roleScale(node));
const leadOffset = node => node.kind === 'icon' ? iconDisc(node) / 2 : node.kind === 'asset' ? assetBox(node) / 2 : node.height / 2;
const movesNode = node => !!node.states?.some(state => state.x !== undefined || state.y !== undefined || state.scale !== undefined);
const fadesNode = node => !!node.states?.some(state => state.opacity !== undefined);

/** A node's authored position, scale, opacity and focus once every state up to this build step has applied (last write wins). */
export function visualNodeState(node, revealed) {
  const state = { x: node.x, y: node.y, scale: 1, opacity: 1, focus: false };
  for (const change of node.states ?? []) {
    if (change.at > revealed) break;
    for (const key of Object.keys(state)) if (change[key] !== undefined) state[key] = change[key];
  }
  return state;
}

/** Maps the node's authored box onto its state: the box centre lands on the state's position and scales about itself. */
function stateFrame(node, state) {
  const x = state.x + node.width / 2 - state.scale * (node.x + node.width / 2);
  const y = state.y + node.height / 2 - state.scale * (node.y + node.height / 2);
  return { transform: `translate(${x}px, ${y}px) scale(${state.scale})`, opacity: state.opacity };
}

/** An asset's svg fills its node box but draws centred and aspect-true; connectors and obstacles should follow the drawing. */
function tightDrawing(element, rect) {
  const [, , width, height] = (element.getAttribute('viewBox') ?? '').split(/\s+/).map(Number);
  if (!(width > 0 && height > 0)) return rect;
  const fit = Math.min(rect.width / width, rect.height / height);
  return { x: rect.x + (rect.width - width * fit) / 2, y: rect.y + (rect.height - height * fit) / 2, width: width * fit, height: height * fit };
}
const EASE = 'cubic-bezier(0.2, 0, 0.38, 0.9)';
const ENTRANCE_MS = 600;
const DRAW_MS = 700;
const STATE_MS = 900;
const STAGGER_MS = 90;
const TEXT_SIZES = ['xl', 'l', 'm', 's'];
// Official reversed artwork, without the construction grid; geometry is unchanged.
// https://www.ibm.com/design/language/4cd1ac2975364715d895c04784521ee9/8bar-neg.svg
// IBM | Microsoft lockup from the Imagine Enterprise deck master: black for the light stage, white for its blue dividers.
const IMAGINE_LOCKUP = 'data:image/png;base64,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';
const IMAGINE_LOCKUP_REVERSED = 'data:image/png;base64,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';
const IBM_8BAR = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="57.6 61.7 1109.6 440.2" fill="#ffffff">
<rect x="57.6" y="473.9" width="215.8" height="28"/><rect x="57.6" y="415" width="215.8" height="28"/>
<rect x="119.2" y="356.2" width="92.5" height="28"/><rect x="119.2" y="297.3" width="92.5" height="28"/>
<rect x="119.2" y="238.5" width="92.5" height="28"/><rect x="119.2" y="179.7" width="92.5" height="28"/>
<rect x="57.6" y="120.8" width="215.8" height="28"/><rect x="57.6" y="62" width="215.8" height="28"/>
<path d="M304.2,473.9v28h227c29.1,0,55.8-10.6,76.2-28H304.2z"/>
<path d="M304.2,415v28h329c5-8.7,9-18.2,11.8-28H304.2z"/>
<polygon points="365.8,356.2 365.8,384.2 365.8,384.2 458.3,384.2 458.3,356.2"/>
<path d="M610.4,297.3H365.8v28h267.3C626.9,314.7,619.4,305.2,610.4,297.3z"/>
<path d="M365.8,238.5v28h244.6c9-8.1,16.5-17.7,22.7-28H365.8z"/>
<path d="M644.6,148.8c-2.8-9.8-6.7-19.3-11.8-28H304.2v28H644.6z"/>
<path d="M607.3,90c-20.5-17.4-47.1-28-76.2-28h-227v28H607.3z"/>
<polygon points="365.8,179.7 365.8,207.7 365.8,207.7 458.3,207.7 458.3,179.7"/>
<path d="M550.7,207.7h94.7c2.2-9,3.4-18.5,3.4-28h-98.1V207.7z"/>
<path d="M550.7,356.2v28h98.1c0-9.5-1.1-19.1-3.4-28H550.7z"/>
<rect x="674" y="473.6" width="154.1" height="28"/><rect x="674" y="414.7" width="154.1" height="28"/>
<rect x="735.7" y="355.9" width="92.5" height="28"/><rect x="735.7" y="297.1" width="92.5" height="28"/>
<rect x="735.7" y="238.2" width="92.5" height="28"/>
<rect x="1013.1" y="473.6" width="154.1" height="28"/><rect x="1013.1" y="414.7" width="154.1" height="28"/>
<rect x="1013.1" y="355.9" width="92.5" height="28"/><rect x="1013.1" y="297.1" width="92.5" height="28"/>
<polygon points="1013.1,266.2 1105.5,266.2 1105.5,238.2 1013.1,238.2 932.1,238.2 922.5,266.2 1003.5,266.2 1013.1,239.6"/>
<polygon points="1105.5,179.4 952.5,179.4 943,207.4 1105.5,207.4"/>
<polygon points="993.4,61.7 983.6,89.7 1167.2,89.7 1167.2,61.7"/>
<polygon points="920.6,501.3 930.4,473.6 910.8,473.6"/>
<polygon points="899.9,442.8 941.3,442.8 951.1,414.7 890,414.7"/>
<polygon points="879.1,383.9 962.1,383.9 971.9,355.9 869.3,355.9"/>
<polygon points="858.4,325.1 982.8,325.1 992.9,297.1 848.3,297.1"/>
<polygon points="909.1,238.2 828.1,238.2 828.1,239.6 837.6,266.2 918.6,266.2"/>
<polygon points="735.7,207.4 898.2,207.4 888.6,179.4 735.7,179.4"/>
<polygon points="963.2,148.6 1167.2,148.6 1167.2,120.5 973,120.5"/>
<polygon points="868.2,120.5 674,120.5 674,148.6 878,148.6"/>
<polygon points="847.7,61.7 674,61.7 674,89.7 857.5,89.7"/>
</svg>`;
const XHTML = 'http://www.w3.org/1999/xhtml';
const SVG = 'http://www.w3.org/2000/svg';
const pad = value => String(value).padStart(2, '0');

export function visualBuildSteps(items) {
  const steps = [0];
  for (let index = 0; index < items.length; index++) {
    const current = items[index], next = items[index + 1];
    const sameCue = next && (typeof current.at === 'number' && current.at === next.at
      || current.cue && next.cue && current.cue.blockId === next.cue.blockId && current.cue.quote === next.cue.quote);
    if (!sameCue) steps.push(index + 1);
  }
  return steps;
}

const snap = (value, step = 8) => Math.round(value / step) * step;
const contains = (a, b) => a.x <= b.x && a.y <= b.y && a.x + a.width >= b.x + b.width && a.y + a.height >= b.y + b.height;
const separation = (a, b) => Math.max(a.x - (b.x + b.width), b.x - (a.x + a.width), a.y - (b.y + b.height), b.y - (a.y + a.height));
const withinArea = node => node.kind === 'image' || node.x >= AREA.left - 1 && node.y >= AREA.top - 1
  && node.x + node.width <= AREA.right + 1 && node.y + node.height <= AREA.bottom + 1;

/** An unlinked text node sitting inside a connected diagram (e.g. a lifecycle hub) is a centred label, not an edge caption. */
function hubText(node, nodes, connected) {
  if (node.kind !== 'text' || connected.has(node.id)) return false;
  const linked = nodes.filter(item => connected.has(item.id));
  if (linked.length < 3) return false;
  const xs = linked.map(item => item.x + item.width / 2), ys = linked.map(item => item.y + item.height / 2);
  const x = node.x + node.width / 2, y = node.y + node.height / 2;
  return x > Math.min(...xs) && x < Math.max(...xs) && y > Math.min(...ys) && y < Math.max(...ys);
}

function relations(nodes) {
  const result = [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j];
      result.push(contains(a, b) ? 'contains' : contains(b, a) ? 'contained' : separation(a, b));
    }
  }
  return result;
}

/**
 * Connectors can only be straight when their subjects share centre lines. This snaps comparable peers to equal sizes,
 * shared rows/columns (icon rows align on their symbols) and even spacing on an 8px grid. Each step is kept only if it
 * preserves every separation and containment, so deliberate groupings never collapse.
 */
export function alignVisualNodes(nodes, links = []) {
  let layout = nodes.map(node => ({ ...node }));
  const linked = new Set(links.flatMap(link => [`${link.from}>${link.to}`, `${link.to}>${link.from}`]));
  const connected = new Set(links.flatMap(link => [link.from, link.to]));
  const hubs = new Set(nodes.filter(node => hubText(node, nodes, connected)).map(node => node.id));
  const edge = node => node.kind === 'text' && !connected.has(node.id) && !hubs.has(node.id);
  const lineY = node => node.y + leadOffset(node);
  const lineX = node => edge(node) ? node.x : node.x + node.width / 2;
  const placeY = (node, value) => { node.y = value - leadOffset(node); };
  const placeX = (node, value) => { node.x = edge(node) ? value : value - node.width / 2; };
  // Nodes whose states move or scale them keep their authored position: the build sequence depends on it.
  const peersOf = list => list.filter(node => node.kind !== 'image' && !movesNode(node));
  const attempt = change => {
    const next = layout.map(node => ({ ...node }));
    change(next);
    next.forEach((node, index) => {
      if (!withinArea(layout[index])) return;
      node.x = Math.min(Math.max(node.x, AREA.left), AREA.right - node.width);
      node.y = Math.min(Math.max(node.y, AREA.top), AREA.bottom - node.height);
    });
    const before = relations(layout), after = relations(next);
    const kept = before.every((relation, index) => typeof relation === 'string' ? after[index] === relation
      : relation <= 0 || typeof after[index] === 'number' && after[index] >= Math.min(relation, 32));
    if (kept && layout.every((node, index) => !withinArea(node) || withinArea(next[index]))) layout = next;
  };
  const cluster = (list, value, place, axis) => {
    const peers = peersOf(list);
    const parent = peers.map((_, index) => index);
    const find = index => parent[index] === index ? index : (parent[index] = find(parent[index]));
    for (let i = 0; i < peers.length; i++) {
      for (let j = i + 1; j < peers.length; j++) {
        const a = peers[i], b = peers[j];
        if (axis === 'x' && edge(a) !== edge(b)) continue;
        const span = axis === 'y' ? Math.min(a.height, b.height) : Math.min(a.width, b.width);
        const tolerance = linked.has(`${a.id}>${b.id}`) ? Math.max(40, span / 2) : 40;
        if (Math.abs(value(a) - value(b)) <= tolerance) parent[find(i)] = find(j);
      }
    }
    const sets = new Map();
    peers.forEach((node, index) => { const root = find(index); sets.set(root, [...(sets.get(root) ?? []), node]); });
    for (const set of sets.values()) {
      const target = snap(set.reduce((sum, node) => sum + value(node), 0) / set.length);
      set.forEach(node => place(node, target));
    }
  };
  const distribute = (list, line, value, place) => {
    const sets = new Map();
    for (const node of peersOf(list)) {
      const key = Math.round(line(node));
      sets.set(key, [...(sets.get(key) ?? []), node]);
    }
    for (const set of sets.values()) {
      if (set.length < 3) continue;
      set.sort((a, b) => value(a) - value(b));
      const gaps = set.slice(1).map((node, index) => value(node) - value(set[index]));
      if (Math.min(...gaps) * 1.8 < Math.max(...gaps)) continue;
      const first = value(set[0]), last = value(set.at(-1));
      set.forEach((node, index) => place(node, snap(first + (last - first) * index / (set.length - 1))));
    }
  };
  attempt(next => {
    const sets = [];
    for (const node of peersOf(next)) {
      // Block fields carry meaning in their size (tiers, splits), so they keep their authored dimensions.
      if (node.kind === 'block') continue;
      const set = sets.find(group => group[0].kind === node.kind && group[0].role === node.role
        && Math.abs(group[0].width - node.width) <= group[0].width * 0.25
        && Math.abs(group[0].height - node.height) <= group[0].height * 0.25);
      if (set) set.push(node); else sets.push([node]);
    }
    for (const set of sets) {
      const width = Math.max(16, snap(Math.max(...set.map(node => node.width)), 16));
      const height = Math.max(16, snap(Math.max(...set.map(node => node.height)), 16));
      for (const node of set) {
        const x = lineX(node), y = lineY(node);
        node.width = width; node.height = height;
        placeX(node, x); placeY(node, y);
      }
    }
  });
  attempt(next => cluster(next, lineY, placeY, 'y'));
  attempt(next => cluster(next, lineX, placeX, 'x'));
  attempt(next => distribute(next, lineY, lineX, placeX));
  attempt(next => distribute(next, lineX, lineY, placeY));
  return layout;
}

/**
 * Boxes align before render, but connectors attach to the measured lead (anchor), which drifts off the box centre
 * when a kicker or detail line makes a node asymmetric. Once real geometry is known, linked subjects snap onto
 * shared anchor centre lines so straight connectors land on the middle of what the viewer actually reads.
 */
function alignMeasuredAnchors(placed, measured, links, move) {
  const info = new Map(placed.map(node => [node.id, node]));
  const byId = new Map(measured.map(node => [node.id, node]));
  const centre = (node, axis) => axis === 'y' ? node.anchor.y + node.anchor.height / 2 : node.anchor.x + node.anchor.width / 2;
  const movable = node => { const source = info.get(node.id); return source && source.kind !== 'image' && !movesNode(source); };
  for (const axis of ['y', 'x']) {
    const parent = new Map(measured.map(node => [node.id, node.id]));
    const find = id => { while (parent.get(id) !== id) { parent.set(id, parent.get(parent.get(id))); id = parent.get(id); } return id; };
    for (const link of links) {
      if (link.route === 'arc') continue;
      const a = byId.get(link.from), b = byId.get(link.to);
      if (!a || !b || !movable(a) || !movable(b)) continue;
      const horizontal = Math.abs(centre(b, 'x') - centre(a, 'x')) >= Math.abs(centre(b, 'y') - centre(a, 'y'));
      if (horizontal !== (axis === 'y')) continue;
      if (Math.abs(centre(a, axis) - centre(b, axis)) <= 64) parent.set(find(a.id), find(b.id));
    }
    const clusters = new Map();
    for (const node of measured) {
      const root = find(node.id);
      clusters.set(root, [...(clusters.get(root) ?? []), node]);
    }
    for (const set of clusters.values()) {
      if (set.length < 2) continue;
      const hero = set.find(node => info.get(node.id)?.role === 'hero');
      const target = hero ? centre(hero, axis) : set.reduce((sum, node) => sum + centre(node, axis), 0) / set.length;
      const deltas = new Map(set.map(node => [node.id, target - centre(node, axis)]));
      const shifted = measured.map(node => ({ ...node.bounds,
        [axis]: node.bounds[axis] + (deltas.get(node.id) ?? 0) }));
      let safe = true;
      for (let i = 0; i < measured.length && safe; i++) {
        for (let j = i + 1; j < measured.length && safe; j++) {
          const before = separation(measured[i].bounds, measured[j].bounds);
          if (before > 0 && separation(shifted[i], shifted[j]) < Math.min(before, 16)) safe = false;
        }
      }
      if (!safe) continue;
      for (const node of set) {
        const delta = deltas.get(node.id);
        if (!delta) continue;
        const dx = axis === 'x' ? delta : 0, dy = axis === 'y' ? delta : 0;
        for (const rect of new Set([node.bounds, node.anchor, ...node.obstacles])) { rect.x += dx; rect.y += dy; }
        move(node.id, dx, dy);
      }
    }
  }
}

/** A still grid and a fixed pool of light: the drawn graphics are the only thing on the slide that moves. */
function createBackdrop(document) {
  const element = document.createElement('div');
  element.className = 'slide-backdrop';
  element.setAttribute('aria-hidden', 'true');
  const glow = document.createElement('div');
  glow.className = 'slide-backdrop__glow';
  element.append(glow);
  return { element, live() {}, visible() {}, dispose() {} };
}

let nextRenderer = 0;
export function createVisualRenderer(stage, status, _footerHost, options = {}) {
  const document = stage.ownerDocument;
  const view = document.defaultView;
  const rendererId = `visual-${++nextRenderer}`;
  stage.classList.add('visual-viewport');
  const slide = document.createElement('div');
  slide.className = 'visual-slide';
  const backdrop = createBackdrop(document);
  const layers = document.createElement('div');
  layers.className = 'slide-layers';
  const footer = document.createElement('footer');
  footer.className = 'slide-footer';
  const copyright = document.createElement('span');
  copyright.className = 'slide-footer__copyright';
  copyright.hidden = true;
  const presentationTitle = document.createElement('span');
  presentationTitle.className = 'slide-footer__title';
  const pageNumber = document.createElement('span');
  pageNumber.className = 'slide-footer__page';
  footer.append(copyright, presentationTitle, pageNumber);
  const lockup = document.createElement('img');
  lockup.className = 'slide-lockup';
  lockup.alt = 'IBM and Microsoft logos';
  lockup.hidden = true;
  const progress = document.createElement('div');
  progress.className = 'slide-progress';
  progress.setAttribute('aria-hidden', 'true');
  const progressFill = document.createElement('span');
  progress.append(progressFill);
  slide.append(backdrop.element, layers, lockup, footer, progress);
  stage.replaceChildren(slide);
  const presenterVideo = createPresenterVideo(slide, { capture: options.captureVideo, report: options.onVideoState });
  const fit = () => {
    const width = stage.clientWidth, height = stage.clientHeight;
    const scale = width && height ? Math.min(width / SLIDE_WIDTH, height / SLIDE_HEIGHT) : 1;
    slide.style.transform = `translate(${(width - SLIDE_WIDTH * scale) / 2}px, ${(height - SLIDE_HEIGHT * scale) / 2}px) scale(${scale})`;
  };
  const resizer = typeof view?.ResizeObserver === 'function' ? new view.ResizeObserver(fit) : null;
  resizer?.observe(stage);
  fit();
  let inViewport = true;
  const visibility = typeof view?.IntersectionObserver === 'function'
    ? new view.IntersectionObserver(entries => {
      inViewport = entries.some(entry => entry.isIntersecting);
      backdrop.visible(inViewport);
      setLive();
    }) : null;
  visibility?.observe(stage);
  let signature = '';
  let layer = null;
  let live = false;
  let wantsMotion = true;
  let previousRevealed = -1;
  let buildSteps = [0];
  let sceneRevision = 0;
  let openingDelay = 0;
  let renderedSection = null;
  let ring = null;
  let imageError = '';
  let packetError = '';
  const reveals = new Map();
  const animations = new Map();
  const loops = new Map();
  let stated = [];
  const motionPreference = view?.matchMedia?.('(prefers-reduced-motion: reduce)');
  const reduced = () => !!motionPreference?.matches;
  const iconPaths = {
    person: 'M16 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12ZM5 29v-4a11 8 0 0 1 22 0v4',
    worker: 'M16 3v4M12 3h8M5 8h22v18H5ZM10 14h2v3h-2ZM20 14h2v3h-2ZM11 22h10M1 14v7M31 14v7',
    document: 'M7 2h12l7 7v21H7ZM19 2v8h7M11 16h11M11 21h11M11 26h8',
    check: 'M27 8 12 24 5 17',
    system: 'M9 9h14v14H9ZM13 1v8M19 1v8M13 23v8M19 23v8M1 13h8M1 19h8M23 13h8M23 19h8',
    arrow: 'M3 16h25M19 7l9 9-9 9',
    boundary: 'M16 2 29 8v9c0 6-7 11-13 14C10 28 3 23 3 17V8ZM10 16l4 4 9-10',
    clock: 'M16 4a12 12 0 1 0 0 24 12 12 0 0 0 0-24ZM16 9v7l5 3',
    quality: 'M16 3.5 19.2 12.1 28.4 12.5 21.1 18.2 23.6 27 16 21.9 8.4 27 10.9 18.2 3.6 12.5 12.8 12.1Z',
    coin: 'M5 7c0-1.7 4.9-3 11-3s11 1.3 11 3-4.9 3-11 3S5 8.7 5 7ZM5 7v6c0 1.7 4.9 3 11 3s11-1.3 11-3V7M5 13v6c0 1.7 4.9 3 11 3s11-1.3 11-3v-6M5 19v5c0 1.7 4.9 3 11 3s11-1.3 11-3v-5',
    gauge: 'M3 22a13 13 0 1 1 26 0M16 22l6-8M16 9v3.5M6.8 12.8l2.5 2.5M25.2 12.8l-2.5 2.5',
  };
  function svgElement(tag, attributes = {}) {
    const element = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
    return element;
  }
  function html(tag, className, text) {
    const element = document.createElementNS(XHTML, tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }
  function cancelAnimations(element) {
    animations.get(element)?.forEach(animation => animation.cancel());
    animations.delete(element);
  }
  function stopLoop(element) { loops.get(element)?.cancel(); loops.delete(element); }
  function stopLoops() { for (const element of [...loops.keys()]) stopLoop(element); }
  function setLive() {
    const motionPermitted = !reduced();
    live = wantsMotion && motionPermitted && inViewport && !document.hidden;
    slide.classList.toggle('visual-slide--live', motionPermitted);
    slide.classList.toggle('visual-slide--motion-paused', motionPermitted && !live);
    for (const active of animations.values()) {
      for (const animation of active) {
        if (live) animation.play();
        else if (motionPermitted) animation.pause();
      }
    }
    backdrop.live(live);
    if (!live) stopLoops();
    else syncLoops();
  }
  const reduceMotion = () => {
    if (reduced()) {
      for (const owner of [...animations.keys()]) cancelAnimations(owner);
      layers.querySelectorAll('.composition-visible').forEach(element => element.classList.add('composition-settled'));
    }
    setLive();
    syncLoops();
  };
  motionPreference?.addEventListener?.('change', reduceMotion);
  const updateDocumentVisibility = () => setLive();
  document.addEventListener('visibilitychange', updateDocumentVisibility);
  function showStatus() {
    status.textContent = packetError || imageError;
    status.hidden = !status.textContent;
  }
  function watchImage(image, message) {
    const revision = sceneRevision;
    image.onerror = () => {
      if (revision !== sceneRevision) return;
      imageError = message;
      showStatus();
    };
    image.onload = () => {
      if (revision !== sceneRevision) return;
      imageError = '';
      showStatus();
    };
  }
  function animate(owner, target, frames, timing) {
    if (typeof target?.animate !== 'function') return;
    const animation = target.animate(frames, { fill: 'backwards', ...timing });
    const active = animations.get(owner) ?? new Set();
    active.add(animation);
    animations.set(owner, active);
    if (!live && !reduced()) animation.pause();
    animation.onfinish = () => { active.delete(animation); };
  }
  function travel(token, path, delay) {
    const length = typeof path.getTotalLength === 'function' ? path.getTotalLength() : 0;
    if (!length || typeof token.animate !== 'function') return { cancel() {} };
    const frames = Array.from({ length: 41 }, (_, index) => {
      const point = path.getPointAtLength(length * index / 40);
      return { offset: index / 40 * 0.8, transform: `translate(${point.x}px, ${point.y}px)`,
        opacity: index < 4 ? index / 4 : index > 36 ? (40 - index) / 4 : 1 };
    });
    frames.push({ offset: 1, transform: frames.at(-1).transform, opacity: 0 });
    const duration = Math.min(3200, Math.max(1400, length * 4)) / 0.8;
    return token.animate(frames, { duration, delay, iterations: Infinity, easing: 'linear' });
  }
  function orbit(current, delay) {
    const length = typeof current.track.getTotalLength === 'function' ? current.track.getTotalLength() : 0;
    if (!length || typeof current.dot.animate !== 'function') return { cancel() {} };
    const frames = Array.from({ length: 97 }, (_, index) => {
      const point = current.track.getPointAtLength(length * (current.clockwise ? index / 96 : 1 - index / 96));
      return { transform: `translate(${point.x}px, ${point.y}px)`, opacity: 1 };
    });
    return current.dot.animate(frames, { duration: 8000, delay, iterations: Infinity, easing: 'linear' });
  }
  /** Counts a stat figure up from zero as it enters; the loop registry restores the final value if motion stops mid-count. */
  function startCount(owner, delay) {
    const value = owner.querySelector('h2');
    const final = value?.textContent ?? '';
    const match = final.match(/-?[\d,]*\d(?:\.\d+)?/);
    if (!value || !match || typeof view?.requestAnimationFrame !== 'function') return;
    const target = Number(match[0].replace(/,/g, ''));
    if (!Number.isFinite(target)) return;
    const decimals = (match[0].split('.')[1] ?? '').length;
    const grouped = match[0].includes(',');
    stopLoop(value);
    const start = (view.performance?.now?.() ?? Date.now()) + delay;
    let frame = 0;
    const tick = now => {
      const progress = Math.min(1, Math.max(0, (now - start) / 1400));
      const eased = 1 - (1 - progress) ** 3;
      const current = target * eased;
      const text = decimals ? current.toFixed(decimals) : grouped ? Math.round(current).toLocaleString() : String(Math.round(current));
      value.textContent = final.replace(match[0], text);
      if (progress < 1) frame = view.requestAnimationFrame(tick);
      else { value.textContent = final; loops.delete(value); }
    };
    frame = view.requestAnimationFrame(tick);
    loops.set(value, { cancel() { view.cancelAnimationFrame(frame); value.textContent = final; } });
  }
  function syncLoops(delays = new Map()) {
    for (const [element, parts] of reveals) {
      if (!parts.token) continue;
      if (!live || !element.classList.contains('composition-visible')) { stopLoop(element); continue; }
      if (!loops.has(element)) loops.set(element, travel(parts.token, parts.path, delays.get(element) ?? 0));
    }
    if (!ring) return;
    const complete = ring.links.length > 0 && ring.links.every(group => group.classList.contains('composition-visible'));
    if (!live || !complete) stopLoop(ring.dot);
    else if (!loops.has(ring.dot)) loops.set(ring.dot, orbit(ring, delays.get(ring) ?? 0));
  }
  /** Moves, scales, fades and spotlights nodes to wherever the narration has taken them; recomputed from the step so seeking is reversible. */
  function applyStates(revealed, previous, smooth, opening) {
    for (const { node, element, mover } of stated) {
      const next = visualNodeState(node, revealed);
      element.classList.toggle('visual-node--focus', next.focus);
      if (!mover) continue;
      const target = stateFrame(node, next);
      const origin = stateFrame(node, visualNodeState(node, previous));
      if (smooth && (origin.transform !== target.transform || origin.opacity !== target.opacity)) {
        animate(mover, mover, [origin, target], { duration: STATE_MS, delay: opening + 120, easing: EASE });
      }
      mover.style.transform = target.transform;
      mover.style.opacity = String(target.opacity);
    }
  }
  function setReveals(revealed, motion = true) {
    if (!layer) return;
    const previousStep = buildSteps.indexOf(previousRevealed);
    const nextStep = buildSteps.indexOf(revealed);
    const smooth = motion && !reduced() && nextStep >= 0 && nextStep === previousStep + 1
      && (previousRevealed === -1 || previousStep >= 0);
    const settle = !motion || reduced() || revealed !== previousRevealed && !smooth;
    if (settle) for (const owner of [...animations.keys()]) cancelAnimations(owner);
    const opening = previousRevealed === -1 ? openingDelay : 0;
    const elements = [...layer.querySelectorAll('[data-reveal]')];
    const nodeCount = elements.filter(element => reveals.get(element)?.node
      && Number(element.getAttribute('data-reveal')) <= revealed && !element.classList.contains('composition-visible')).length;
    const loopDelays = new Map();
    let nodeIndex = 0, linkIndex = 0;
    for (const element of elements) {
      const visible = Number(element.getAttribute('data-reveal')) <= revealed;
      const changed = element.classList.contains('composition-visible') !== visible;
      if (!changed) {
        if (settle && visible) element.classList.add('composition-settled');
        continue;
      }
      cancelAnimations(element);
      element.classList.toggle('composition-visible', visible);
      element.classList.toggle('composition-settled', !smooth);
      element.setAttribute('aria-hidden', String(!visible));
      if (!visible || !smooth) continue;
      const parts = reveals.get(element);
      if (parts?.node) {
        const delay = opening + nodeIndex++ * STAGGER_MS;
        const entrance = parts.node.entrance || 'rise';
        const transform = { fade: 'none', rise: 'translateY(24px)', left: 'translateX(-32px)',
          right: 'translateX(32px)', scale: 'scale(0.94)', wipe: 'none' }[entrance] ?? 'translateY(24px)';
        // Chromium composites animated transforms on a foreignObject at the wrong scale and offset mid-flight,
        // so the entrance rides the HTML node inside the holder, where the CSS box model is reliable.
        animate(element, element.firstElementChild ?? element, [
          { opacity: 0, transform, clipPath: entrance === 'wipe' ? 'inset(0 100% 0 0)' : 'inset(0)' },
          { opacity: 1, transform: 'none', clipPath: 'inset(0)' },
        ], { duration: ENTRANCE_MS, delay, easing: EASE });
        element.style.setProperty('--emphasis-delay', `${delay + 420}ms`);
        if (parts.node.kind === 'stat') startCount(element, delay + 240);
        if (parts.ripple) animate(element, parts.ripple, [{ transform: 'scale(1)', opacity: 0.6 }, { transform: 'scale(1.8)', opacity: 0 }],
          { duration: 1100, delay: delay + 360, easing: 'cubic-bezier(0, 0, 0.38, 0.9)', fill: 'none' });
      } else if (parts?.draw) {
        const delay = opening + (parts.endpointReveal > previousRevealed ? nodeCount * STAGGER_MS + 420 : 0) + linkIndex++ * 160;
        animate(element, parts.draw, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: DRAW_MS, delay, easing: EASE });
        if (parts.arrow) animate(element, parts.arrow, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, delay: delay + DRAW_MS - 140 });
        if (parts.label) animate(element, parts.label, [{ opacity: 0 }, { opacity: 1 }], { duration: 320, delay: delay + DRAW_MS - 80 });
        loopDelays.set(element, delay + DRAW_MS + 160);
        if (ring?.links.includes(element)) loopDelays.set(ring, Math.max(loopDelays.get(ring) ?? 0, delay + DRAW_MS + 240));
      } else if (parts?.fade) {
        animate(element, element, [{ opacity: 0 }, { opacity: 1 }], { duration: ENTRANCE_MS, delay: opening, easing: EASE });
      }
    }
    applyStates(revealed, previousRevealed, smooth, opening);
    previousRevealed = revealed;
    syncLoops(loopDelays);
  }
  function eyebrow(label, page) {
    const element = html('p', 'slide-eyebrow');
    if (page > 0) element.append(html('span', 'slide-eyebrow__number', pad(page)));
    if (label) element.append(html('span', '', label));
    return element;
  }
  function slideHeader(scene, page) {
    const header = html('header', 'slide-header');
    header.append(eyebrow(scene.composition?.label, page), html('h1', 'slide-title', scene.title));
    if (scene.subtitle) header.append(html('p', 'slide-subtitle', scene.subtitle));
    return header;
  }
  function glyph(icon) {
    if (!iconPaths[icon]) return null;
    const element = svgElement('svg', { viewBox: '0 0 32 32', 'aria-hidden': 'true', class: 'visual-node__icon' });
    element.append(svgElement('path', { d: iconPaths[icon] }));
    return element;
  }
  function nodeElement(scene, node, linked) {
    const size = TEXT_SIZES.includes(node.size) ? node.size : 'm';
    const element = html('div', `visual-node visual-node--${node.kind} visual-tone--${node.tone}`
      + (Object.hasOwn(ROLE_SCALE, node.role) ? ` visual-node--${node.role}` : '')
      + (node.kind === 'text' ? ` visual-text--${size}${linked ? ' visual-node--centred' : ''}` : ''));
    let ripple = null;
    if (node.kind === 'image') {
      if (/^https:\/\//i.test(scene.imageUrl)) {
        const image = html('img');
        image.src = scene.imageUrl;
        image.alt = scene.imageAlt;
        image.referrerPolicy = 'no-referrer';
        watchImage(image, 'The scene illustration could not be loaded. Reload to retry.');
        element.append(image);
      }
      return { element, ripple };
    }
    if (node.kind === 'icon') {
      const disc = html('span', 'visual-node__disc');
      ripple = html('span', 'visual-node__ripple');
      disc.append(ripple, glyph(node.icon) ?? html('span', 'visual-node__dot'));
      element.append(disc);
    } else if (node.kind === 'panel' && node.icon) {
      const icon = glyph(node.icon);
      if (icon) element.append(icon);
    } else if (node.kind === 'asset') {
      const drawing = buildVisualAsset(document, node.asset);
      if (drawing) element.append(drawing);
    } else if (node.kind === 'quote') {
      element.append(html('span', 'visual-node__quotemark', '\u201C'));
    }
    if (node.kicker) element.append(html('p', 'visual-node__kicker', node.kicker));
    if (node.label) {
      const label = html('h2');
      if (node.emphasis) label.append(html('span', `visual-emphasis visual-emphasis--${node.emphasis}`, node.label));
      else label.textContent = node.label;
      element.append(label);
    }
    if (node.detail) element.append(html('p', 'visual-node__detail', node.detail));
    return { element, ripple };
  }
/**
 * Fits the whole arrangement to the content area: an oversized composition shrinks so every icon, detail and
 * label stays, and a sparse one grows (bounded) so a few subjects still command the frame. The transform wraps
 * the group, so fonts, discs, connectors and build animations scale together. Framed presenter scenes and
 * legacy inset-image scenes keep their authored geometry.
 */
function contentAutofit(composition, placed) {
  if (composition.frame === 'around-presenter') return { svg: '', css: '' };
  const boxes = [];
  for (const node of placed) {
    if (node.kind === 'image') return { svg: '', css: '' };
    boxes.push({ x: node.x, y: node.y, width: node.width, height: node.height });
    let sx = node.x, sy = node.y, sscale = 1;
    for (const change of node.states ?? []) {
      if (change.x === undefined && change.y === undefined && change.scale === undefined) continue;
      if (change.x !== undefined) sx = change.x;
      if (change.y !== undefined) sy = change.y;
      if (change.scale !== undefined) sscale = change.scale;
      boxes.push({ x: sx + node.width * (1 - sscale) / 2, y: sy + node.height * (1 - sscale) / 2,
        width: node.width * sscale, height: node.height * sscale });
    }
  }
  if (!boxes.length) return { svg: '', css: '' };
  const left = Math.min(...boxes.map(box => box.x)), top = Math.min(...boxes.map(box => box.y));
  const right = Math.max(...boxes.map(box => box.x + box.width)), bottom = Math.max(...boxes.map(box => box.y + box.height));
  const fit = Math.min((AREA.right - AREA.left) / Math.max(1, right - left), (AREA.bottom - AREA.top) / Math.max(1, bottom - top));
  const scale = Math.max(0.55, Math.min(fit, 1.4));
  if (Math.abs(scale - 1) < 0.02) return { svg: '', css: '' };
  const x = (AREA.left + AREA.right) / 2 - scale * (left + right) / 2;
  const y = (AREA.top + AREA.bottom) / 2 - scale * (top + bottom) / 2;
  return {
    svg: ` translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${scale.toFixed(4)})`,
    css: ` translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${scale.toFixed(4)})`,
  };
}

function arrowHead(end, tip) {
    if (!end || !tip) return null;
    const dx = tip[0] - end[0], dy = tip[1] - end[1];
    const length = Math.hypot(dx, dy);
    if (length < 4) return null;
    const ux = dx / length, uy = dy / length;
    const back = [tip[0] - ux * 24, tip[1] - uy * 24];
    const corners = [tip, [back[0] - uy * 13, back[1] + ux * 13], [back[0] + uy * 13, back[1] - ux * 13]];
    return svgElement('path', { d: `M${corners.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`, class: 'composition-arrow' });
  }
  function composed(scene, page, revealed, motion) {
    const composition = scene.composition;
    const presenter = !!scene.presenterLayout;
    layer.classList.add('slide-layer--composed');
    layer.append(slideHeader(scene, page));
    const svg = svgElement('svg', { viewBox: `0 0 ${SLIDE_WIDTH} ${SLIDE_HEIGHT}`, role: 'group', 'aria-label': scene.title });
    svg.classList.add('composition');
    const defs = svgElement('defs');
    // A composition that frames itself around the presenter video is authored at full size; others shrink into the left two thirds.
    const framed = presenter && composition.frame === 'around-presenter';
    const scale = presenter && !framed ? PRESENTER_SCALE : 1;
    const offsetY = presenter && !framed ? AREA.top + (AREA.bottom - AREA.top) * (1 - scale) / 2 - AREA.top * scale : 0;
    const content = svgElement('g', { transform: `translate(${AREA.left - AREA.left * scale} ${offsetY}) scale(${scale})` });
    const reference = svgElement('rect', { width: SLIDE_WIDTH, height: SLIDE_HEIGHT, fill: 'none', 'aria-hidden': 'true' });
    const ringLayer = svgElement('g');
    const connections = svgElement('g');
    content.append(reference, ringLayer, connections);
    svg.append(defs, content);
    const placed = composition.pattern ? composition.nodes.map(node => ({ ...node })) : alignVisualNodes(composition.nodes, composition.links);
    const autofit = contentAutofit(composition, placed);
    const baseTx = AREA.left - AREA.left * scale;
    content.setAttribute('transform',
      `translate(${baseTx} ${offsetY}) scale(${scale})${autofit.svg}`);
    const nodesLayer = html('div', 'composition-nodes');
    nodesLayer.style.transform = `translate(${baseTx}px, ${offsetY}px) scale(${scale})${autofit.css}`;
    const connected = new Set(composition.links.flatMap(link => [link.from, link.to]));
    const centred = new Set(placed.filter(node => connected.has(node.id) || hubText(node, placed, connected)).map(node => node.id));
    const subjects = new Map();
    const holders = new Map();
    placed.forEach((node, index) => {
      const holder = html('div', 'composition-reveal composition-subject');
      holder.setAttribute('data-reveal', node.reveal);
      holder.style.left = `${node.x}px`;
      holder.style.top = `${node.y}px`;
      holder.style.width = `${node.width}px`;
      holder.style.height = `${node.height}px`;
      if (connected.has(node.id)) holder.classList.add('composition-linked');
      holder.style.setProperty('--float-delay', `${-((index * 1.7) % 6)}s`);
      const { element, ripple } = nodeElement(scene, node, centred.has(node.id));
      holder.append(element);
      reveals.set(holder, { node, ripple });
      subjects.set(node.id, element);
      holders.set(node.id, holder);
      if (node.states?.length) {
        const mover = movesNode(node) || fadesNode(node) ? html('div', 'composition-mover') : null;
        mover?.append(holder);
        stated.push({ node, element, mover });
        nodesLayer.append(mover ?? holder);
      } else nodesLayer.append(holder);
    });
    layer.append(svg, nodesLayer);
    // Panels or blocks authored at one size stay one size: when any of them needs more height for wrapped text,
    // all of them grow to it, and those stacked in a column spread so the gaps between them are unchanged.
    const peers = new Map();
    for (const node of placed) {
      if (node.kind !== 'panel' && node.kind !== 'block') continue;
      const element = subjects.get(node.id);
      element.style.height = 'auto';
      const needed = element.offsetHeight;
      element.style.height = '';
      const key = `${node.kind}|${node.width}|${node.height}`;
      const group = peers.get(key) ?? { needed: 0, nodes: [] };
      group.needed = Math.max(group.needed, needed);
      group.nodes.push(node);
      peers.set(key, group);
    }
    for (const { needed, nodes: group } of peers.values()) {
      const growth = needed - group[0].height;
      if (!(growth > 1)) continue;
      const columns = new Map();
      for (const node of group) columns.set(node.x, [...(columns.get(node.x) ?? []), node]);
      for (const column of columns.values()) {
        column.sort((a, b) => a.y - b.y);
        column.forEach((node, index) => {
          node.y += (index - (column.length - 1) / 2) * growth - growth / 2;
          node.height = needed;
        });
        const bottom = column[column.length - 1].y + needed;
        const shift = column[0].y < AREA.top ? AREA.top - column[0].y
          : bottom > AREA.bottom ? Math.max(AREA.top - column[0].y, AREA.bottom - bottom) : 0;
        for (const node of column) {
          node.y += shift;
          const holder = holders.get(node.id);
          holder.style.top = `${node.y}px`;
          holder.style.height = `${needed}px`;
        }
      }
    }
    const nodes = placed.map(node => {
      const element = subjects.get(node.id);
      const box = { x: node.x, y: node.y, width: node.width, height: node.height };
      const hostRect = element.getBoundingClientRect();
      const unitX = hostRect.width && node.width ? hostRect.width / node.width : 0;
      const unitY = hostRect.height && node.height ? hostRect.height / node.height : 0;
      const measure = child => {
        if (!unitX || !unitY) return null;
        const rect = child.getBoundingClientRect();
        return rect.width && rect.height ? {
          x: box.x + (rect.left - hostRect.left) / unitX,
          y: box.y + (rect.top - hostRect.top) / unitY,
          width: rect.width / unitX,
          height: rect.height / unitY,
        } : null;
      };
      const measureDrawn = child => {
        const rect = measure(child);
        return rect && child.classList.contains('visual-asset') ? tightDrawing(child, rect) : rect;
      };
      const parts = [...element.children].map(measureDrawn).filter(Boolean);
      const left = Math.min(...parts.map(rect => rect.x)), top = Math.min(...parts.map(rect => rect.y));
      const union = parts.length ? { x: left, y: top, width: Math.max(...parts.map(rect => rect.x + rect.width)) - left,
        height: Math.max(...parts.map(rect => rect.y + rect.height)) - top } : box;
      const solid = node.kind === 'panel' || node.kind === 'image' || !parts.length;
      const bounds = solid ? box : union;
      const lead = node.kind === 'icon' ? element.querySelector('.visual-node__disc')
        : node.kind === 'text' ? element.querySelector('h2')
          : node.kind === 'asset' ? element.querySelector('.visual-asset') : null;
      return { id: node.id, bounds, anchor: lead ? measureDrawn(lead) ?? bounds : bounds, obstacles: solid ? [bounds] : parts };
    });
    alignMeasuredAnchors(placed, nodes, composition.links, (id, dx, dy) => {
      const holder = holders.get(id);
      const node = placed.find(item => item.id === id);
      if (!holder || !node) return;
      node.x += dx;
      node.y += dy;
      holder.style.left = `${node.x}px`;
      holder.style.top = `${node.y}px`;
    });
    const geometryRing = connectionRing(composition.links, nodes);
    ring = null;
    if (geometryRing) {
      const arcs = composition.links.filter(link => link.route === 'arc');
      const members = new Set(arcs.flatMap(link => [link.from, link.to]));
      const maskId = `${rendererId}-${sceneRevision}-ring`;
      // Mask regions cover three slide-widths: overflowing arrangements live outside 0–1600 in local space before the autofit transform shrinks them.
      const mask = svgElement('mask', { id: maskId, maskUnits: 'userSpaceOnUse', x: -SLIDE_WIDTH, y: -SLIDE_HEIGHT, width: SLIDE_WIDTH * 3, height: SLIDE_HEIGHT * 3 });
      mask.append(svgElement('rect', { x: -SLIDE_WIDTH, y: -SLIDE_HEIGHT, width: SLIDE_WIDTH * 3, height: SLIDE_HEIGHT * 3, fill: '#fff' }));
      for (const node of nodes) {
        for (const rect of node.obstacles) mask.append(svgElement('rect', { x: rect.x - 20, y: rect.y - 20, width: rect.width + 40, height: rect.height + 40, fill: '#000' }));
      }
      defs.append(mask);
      const group = svgElement('g', { mask: `url(#${maskId})`,
        'data-reveal': Math.min(...placed.filter(node => members.has(node.id)).map(node => node.reveal)) });
      group.classList.add('composition-reveal', 'composition-ring', `visual-tone--${arcs[0]?.tone ?? 'blue'}`);
      const track = svgElement('path', { d: geometryRing.path, class: 'composition-ring__track' });
      const dot = svgElement('circle', { r: 10, class: 'composition-ring__dot' });
      group.append(track, dot);
      ringLayer.append(group);
      reveals.set(group, { fade: true });
      ring = { track, dot, clockwise: geometryRing.clockwise, links: [] };
    }
    composition.links.forEach((link, index) => {
      const from = nodes.find(node => node.id === link.from), to = nodes.find(node => node.id === link.to);
      if (!from || !to) throw new Error('A visual connection is missing its source or target.');
      const fanOut = composition.links.filter(other => other.from === link.from && other.route !== 'arc').length > 1;
      const fanIn = composition.links.filter(other => other.to === link.to && other.route !== 'arc').length > 1;
      const fan = composition.links.filter(other => other.route !== 'arc' && (fanOut ? other.from === link.from : fanIn && other.to === link.to));
      const siblings = fan.map(other => nodes.find(node => node.id === (fanOut ? other.to : other.from))).filter(Boolean);
      const geometry = connectionGeometry(from, to, link, nodes, geometryRing, fanOut ? 'from' : fanIn ? 'to' : null, siblings);
      const maskId = `${rendererId}-${sceneRevision}-draw-${index}`;
      const mask = svgElement('mask', { id: maskId, maskUnits: 'userSpaceOnUse', x: -SLIDE_WIDTH, y: -SLIDE_HEIGHT, width: SLIDE_WIDTH * 3, height: SLIDE_HEIGHT * 3 });
      const draw = svgElement('path', { d: geometry.path, class: 'composition-draw', pathLength: 1 });
      mask.append(draw);
      defs.append(mask);
      const group = svgElement('g', { 'data-reveal': link.reveal });
      group.classList.add('composition-reveal', `visual-tone--${link.tone}`, `composition-link--${link.style}`);
      const path = svgElement('path', { d: geometry.path, class: 'composition-link', mask: `url(#${maskId})` });
      group.append(path);
      const arrow = link.style === 'line' ? null : arrowHead(geometry.end, geometry.tip);
      if (arrow) group.append(arrow);
      let token = null;
      if (link.motion === 'flow') {
        token = svgElement('g', { class: 'composition-token' });
        token.append(svgElement('circle', { r: 20, class: 'composition-token__halo' }), svgElement('circle', { r: 8 }));
        group.append(token);
      }
      const label = link.label ? svgElement('text', { x: geometry.label.x, y: geometry.label.y,
        'text-anchor': geometry.label.anchor, class: 'composition-link-label' }) : null;
      if (label) { label.textContent = link.label; group.append(label); }
      const endpointReveal = Math.max(...placed.filter(node => node.id === link.from || node.id === link.to).map(node => node.reveal));
      reveals.set(group, { draw, path, arrow, token, label, endpointReveal });
      if (ring && geometry.route === 'ring') ring.links.push(group);
      connections.append(group);
    });
    setReveals(revealed, motion);
  }
  /** A deck layout from the Imagine pack: the slide master's header above flowing content that builds with the narration. */
  function deckScene(scene, page, revealed) {
    layer.classList.add('slide-layer--deck', `slide-layer--deck-${scene.composition.deck.layout}`);
    const deck = createDeck(document, scene.composition.deck, { glyph });
    const panel = createDeckPanel(document, scene.composition.deck);
    if (panel) layer.append(panel);
    layer.append(slideHeader(scene, page), deck);
    fitDeck(deck);
    // Plex arrives after first paint in the browser preview and changes every line break.
    void document.fonts?.ready.then(() => { if (deck.isConnected) fitDeck(deck); });
    setDeckReveals(deck, revealed, wantsMotion);
  }
  function titleScene(scene, page) {
    const treatment = scene.composition?.imageTreatment;
    layer.classList.add('slide-layer--title');
    if (treatment) {
      layer.classList.add(`slide-layer--image-${treatment}`);
      const image = html('img', 'slide-image');
      image.alt = scene.imageAlt;
      image.referrerPolicy = 'no-referrer';
      if (/^https:\/\//i.test(scene.imageUrl)) image.src = scene.imageUrl;
      else { imageError = 'The header image is not available.'; showStatus(); }
      watchImage(image, 'The header image could not be loaded. Reload to retry.');
      layer.append(image);
    }
    const content = html('div', 'slide-title-block');
    content.append(eyebrow(scene.composition?.label, page), html('h1', 'slide-display', scene.title), html('span', 'slide-rule'));
    if (scene.subtitle) content.append(html('p', 'slide-lede', scene.subtitle));
    layer.append(content);
  }
  /** Wraps each cued phrase in a mark that the narration switches on; the words themselves stay visible throughout. */
  function emphasised(tag, className, text, phrases, kind, used) {
    const element = html(tag, className);
    const marks = phrases.filter(phrase => !used.has(phrase.reveal) && phrase.label && text.includes(phrase.label))
      .map(phrase => ({ ...phrase, start: text.indexOf(phrase.label) })).sort((a, b) => a.start - b.start);
    let cursor = 0;
    for (const mark of marks) {
      if (mark.start < cursor) continue;
      used.add(mark.reveal);
      element.append(document.createTextNode(text.slice(cursor, mark.start)));
      const span = html('span', `visual-emphasis visual-emphasis--${kind} slide-close__mark`, mark.label);
      span.setAttribute('data-emphasis-reveal', String(mark.reveal));
      element.append(span);
      cursor = mark.start + mark.label.length;
    }
    element.append(document.createTextNode(text.slice(cursor)));
    return element;
  }
  function setCloseMarks(revealed, opening = false) {
    layer?.querySelectorAll('[data-emphasis-reveal]').forEach(mark => {
      const on = Number(mark.getAttribute('data-emphasis-reveal')) <= revealed;
      if (on && !mark.classList.contains('slide-close__mark--on')) mark.style.setProperty('--emphasis-delay', opening ? '1200ms' : '120ms');
      mark.classList.toggle('slide-close__mark--on', on);
    });
  }
  /** The end page: always full frame and centred, with the slide master's own sign-off. */
  function closeScene(scene, revealed) {
    layer.classList.add('slide-layer--close');
    const content = html('div', 'slide-close');
    const phrases = scene.items.map((item, index) => ({ label: item.label, reveal: index + 1 }));
    const used = new Set();
    const statement = emphasised('h1', 'slide-close__statement', scene.title, phrases, 'highlight', used);
    if (scene.subtitle) content.append(emphasised('p', 'slide-close__setup', scene.subtitle, phrases, 'underline', used));
    content.append(statement, html('p', 'slide-close__thanks', 'Thank you'));
    layer.append(content);
    setCloseMarks(revealed, true);
  }
  function brandLogo() {
    const logo = html('img', 'slide-brand');
    logo.alt = 'IBM eight-bar logo';
    logo.src = `data:image/svg+xml,${encodeURIComponent(IBM_8BAR)}`;
    return logo;
  }
  function illustration(artwork) {
    const svg = svgElement('svg', { viewBox: '0 0 1600 900', preserveAspectRatio: 'xMidYMid slice', role: 'img', 'aria-label': artwork.description });
    svg.classList.add('artwork');
    artwork.shapes.forEach(shape => {
      if (!['circle', 'rect', 'path'].includes(shape.kind) || !['teal', 'blue', 'purple', 'neutral'].includes(shape.tone)) return;
      const element = svgElement(shape.kind, { opacity: shape.opacity });
      element.classList.add(`artwork__${shape.tone}`);
      if (shape.kind === 'circle') {
        element.setAttribute('cx', String(shape.x));
        element.setAttribute('cy', String(shape.y));
        element.setAttribute('r', String(shape.radius));
      } else if (shape.kind === 'rect') {
        for (const key of ['x', 'y', 'width', 'height']) element.setAttribute(key, String(shape[key]));
        element.setAttribute('rx', String(shape.radius));
      } else {
        if (!/^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]+$/.test(shape.d)) return;
        element.setAttribute('d', shape.d);
      }
      svg.append(element);
    });
    return svg;
  }
  function legacy(scene, revealed) {
    const container = html('div', `scene scene--${scene.template} scene--${scene.layout || (scene.template === 'title' ? 'hero' : 'diagram')}${scene.artwork ? ' scene--illustrated' : ''}`);
    const canvas = html('div', 'visual-canvas');
    container.append(canvas);
    if (scene.artwork) canvas.append(illustration(scene.artwork));
    if (scene.template === 'image' && /^https:\/\//i.test(scene.imageUrl)) {
      const image = html('img', 'scene-image');
      image.src = scene.imageUrl;
      image.alt = scene.imageAlt;
      image.referrerPolicy = 'no-referrer';
      watchImage(image, 'The scene image could not be loaded.');
      canvas.append(image);
    }
    const content = html('div', 'scene-content');
    content.append(html('p', 'scene-eyebrow', scene.template === 'title' ? 'Perspective' : {
      concept: 'Connected ideas', steps: 'How it works', comparison: 'The distinction', statistic: 'In focus', image: 'A closer look',
    }[scene.template] || ''), html('h1', '', scene.title));
    if (scene.subtitle) content.append(html('p', 'subtitle', scene.subtitle));
    const items = html('div', 'items');
    scene.items.forEach((item, index) => {
      const visible = index < revealed;
      const card = html('div', `item${visible ? ' item--visible' : ''}`);
      card.setAttribute('aria-hidden', String(!visible));
      const marker = html('span', 'item__marker', pad(index + 1));
      marker.setAttribute('aria-hidden', 'true');
      card.append(marker, html('h2', '', item.label), html('p', '', item.detail));
      items.append(card);
    });
    if (scene.items.length) content.append(items);
    canvas.append(content);
    layer.append(container);
  }
  // Moving into a new script section holds a slightly longer cross-fade (about one second) as a pause between sections.
  function replaceLayer(transition, hasScene, sectionChange) {
    const previous = layer;
    layer = null;
    if (previous) {
      if (transition && typeof previous.animate === 'function') {
        previous.classList.add('slide-layer--leaving');
        previous.setAttribute('aria-hidden', 'true');
        const exit = previous.animate([{ opacity: 1 }, { opacity: 0 }], { duration: sectionChange ? 500 : 400, easing: EASE, fill: 'forwards' });
        exit.onfinish = () => previous.remove();
        exit.oncancel = () => previous.remove();
      } else previous.remove();
    }
    if (!hasScene) return;
    layer = html('div', 'slide-layer');
    layers.append(layer);
    if (transition && typeof layer.animate === 'function') {
      layer.animate([{ opacity: 0, transform: 'translateY(24px)' }, { opacity: 1, transform: 'none' }],
        { duration: sectionChange ? 700 : ENTRANCE_MS, delay: sectionChange ? 300 : 200, easing: EASE, fill: 'backwards' });
    }
  }
  // Freeform slides arrive as Ariadne's own SVG, already allowlisted by the protocol parser. The parsed DOM is checked
  // again before drawing so nothing active (script, handlers, foreign content, outside references) can reach the page.
  const FREEFORM_BLOCKED = new Set(['script', 'style', 'foreignobject', 'image', 'iframe', 'a', 'animate', 'set', 'animatemotion', 'animatetransform', 'feimage']);
  function freeformDrawing(markup) {
    if (typeof markup !== 'string' || !markup) return null;
    const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml');
    const root = parsed.documentElement;
    if (!root || root.localName !== 'svg' || root.namespaceURI !== 'http://www.w3.org/2000/svg' || parsed.querySelector('parsererror')) return null;
    for (const element of [root, ...root.querySelectorAll('*')]) {
      if (element.namespaceURI !== 'http://www.w3.org/2000/svg' || FREEFORM_BLOCKED.has(element.localName.toLowerCase())) return null;
      for (const attribute of [...element.attributes]) {
        const name = attribute.name.toLowerCase();
        const value = attribute.value;
        if (name.startsWith('on') || name === 'style') return null;
        if ((name === 'href' || name === 'xlink:href') && !/^#[\w-]+$/.test(value)) return null;
        if (/javascript:|data:|expression\(|@import/i.test(value) || /url\(\s*['"]?(?!#)/i.test(value)) return null;
      }
    }
    const drawing = document.importNode(root, true);
    drawing.setAttribute('width', '1600');
    drawing.setAttribute('height', '900');
    drawing.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    return drawing;
  }
  function setFreeformReveals(frame, revealed) {
    frame.querySelectorAll('[data-reveal]').forEach(element => {
      const hidden = Number(element.getAttribute('data-reveal')) > revealed;
      element.classList.toggle('freeform__pending', hidden);
      element.setAttribute('aria-hidden', String(hidden));
    });
  }
  function freeformScene(scene, revealed) {
    const drawing = freeformDrawing(scene.svg);
    if (!drawing) { legacy(scene, revealed); return; }
    const frame = document.createElement('div');
    frame.className = 'freeform';
    frame.setAttribute('role', 'img');
    frame.setAttribute('aria-label', [scene.title, ...scene.items.map(item => item.label)].filter(Boolean).join('. '));
    frame.append(drawing);
    layer.append(frame);
    setFreeformReveals(frame, revealed);
  }
  function render(packet) {
    if (!packet || typeof packet !== 'object') return;
    const scene = packet.scene;
    const page = packet.page > 0 ? packet.page : 0;
    const total = packet.total > 0 ? packet.total : 0;
    const key = JSON.stringify({ scene, page, last: total > 0 && page === total });
    if (signature !== key) { sceneRevision++; imageError = ''; }
    packetError = packet.error || '';
    showStatus();
    // A deck layout fills the frame, so it never shares the slide with the presenter video.
    const presenter = !!scene?.presenterLayout && scene.template !== 'close' && !scene.composition?.deck;
    presenterVideo.update(presenter, packet.video);
    slide.classList.toggle('visual-slide--presenter', presenter);
    slide.classList.toggle('visual-slide--keynote', scene?.theme === 'keynote');
    // A drawn Freeform slide paints the whole frame itself, including its own background.
    const drawn = scene?.theme === 'freeform' && typeof scene.svg === 'string' && !!scene.svg;
    slide.classList.toggle('visual-slide--freeform', drawn);
    const imagine = scene?.theme === 'imagine';
    // A typographic title becomes the deck's blue section divider; image headers keep the light stage.
    const divider = imagine && scene.template === 'title' && !scene.composition?.imageTreatment
      && (!scene.composition || scene.composition.nodes.length === 0);
    slide.classList.toggle('visual-slide--imagine', imagine);
    slide.classList.toggle('visual-slide--divider', divider);
    // The master deck's dark, blue and split stages: the lockup reverses to white wherever it sits on colour.
    const deck = imagine ? scene.composition?.deck : null;
    const surface = deck?.layout === 'split' ? 'split' : deck?.surface ?? '';
    for (const name of ['dark', 'blue', 'split']) slide.classList.toggle(`visual-slide--surface-${name}`, surface === name);
    lockup.hidden = !imagine;
    if (imagine) lockup.src = divider || surface ? IMAGINE_LOCKUP_REVERSED : IMAGINE_LOCKUP;
    copyright.hidden = !imagine;
    copyright.textContent = imagine ? `\u00a9 ${new Date().getFullYear()} IBM Corporation` : '';
    presentationTitle.textContent = packet.presentationTitle || '';
    pageNumber.textContent = total && page ? `${pad(page)} / ${pad(total)}` : '';
    footer.hidden = !scene || drawn;
    progress.hidden = !scene || drawn || !total || !page;
    progressFill.style.transform = `scaleX(${total ? Math.min(1, page / total) : 0})`;
    wantsMotion = packet.animate !== false;
    setLive();
    if (signature === key) {
      if (drawn) { const frame = layer?.querySelector('.freeform'); if (frame) { setFreeformReveals(frame, packet.revealed); return; } }
      if (scene?.template === 'close') { setCloseMarks(packet.revealed); return; }
      if (scene?.composition?.deck) { const deck = layer?.querySelector('.deck'); if (deck) setDeckReveals(deck, packet.revealed, wantsMotion); return; }
      if (scene?.composition) { setReveals(packet.revealed, wantsMotion); return; }
      layer?.querySelectorAll('.item').forEach((item, index) => {
        const visible = index < packet.revealed;
        item.classList.toggle('item--visible', visible);
        item.setAttribute('aria-hidden', String(!visible));
      });
      return;
    }
    signature = key;
    for (const owner of [...animations.keys()]) cancelAnimations(owner);
    stopLoops();
    reveals.clear();
    stated = [];
    ring = null;
    previousRevealed = -1;
    buildSteps = visualBuildSteps(scene?.items ?? []);
    const transition = live && !!layer && !!scene;
    const section = Number.isInteger(scene?.section) ? scene.section : null;
    const sectionChange = transition && section !== null && renderedSection !== null && section !== renderedSection;
    renderedSection = section;
    openingDelay = transition ? sectionChange ? 420 : 320 : 0;
    replaceLayer(transition, !!scene, sectionChange);
    if (!scene) return;
    if (drawn) {
      freeformScene(scene, packet.revealed);
      return;
    } else if (scene.template === 'close') {
      closeScene(scene, packet.revealed);
    } else if (scene.composition?.imageTreatment || scene.template === 'title' && (!scene.composition || scene.composition.nodes.length === 0)) {
      titleScene(scene, page);
    } else if (scene.composition?.deck) {
      deckScene(scene, page, packet.revealed);
    } else if (scene.composition) {
      composed(scene, page, packet.revealed, wantsMotion);
    } else legacy(scene, packet.revealed);
    // The dedicated closing slide carries the white IBM eight-bar; content slides stay clear of it.
    // The Imagine theme's lockup already brands every slide, and the white mark would vanish on its light stage.
    if (scene.template === 'close' && scene.theme !== 'imagine') layer.append(brandLogo());
  }
  render.disconnectVideo = message => presenterVideo.disconnect(message);
  render.dispose = () => {
    sceneRevision++;
    motionPreference?.removeEventListener?.('change', reduceMotion);
    for (const owner of [...animations.keys()]) cancelAnimations(owner);
    stopLoops();
    reveals.clear();
    stated = [];
    resizer?.disconnect();
    visibility?.disconnect();
    document.removeEventListener('visibilitychange', updateDocumentVisibility);
    backdrop.dispose();
    presenterVideo.dispose();
    slide.remove();
    stage.classList.remove('visual-viewport');
  };
  return render;
}

if (typeof document !== 'undefined' && document.documentElement.hasAttribute('data-athena-visual-output')) {
    const status = document.getElementById('status');
    let clientId = '';
    let requestId = '';
    let feedbackSequence = 0;
    const render = createVisualRenderer(document.getElementById('stage'), status, document.body, {
      captureVideo: true,
      onVideoState: video => {
        const reportedClient = clientId;
        const sequence = ++feedbackSequence;
        void fetch('./video-status', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clientId, requestId: video.requestId, sequence, status: video.status, error: video.error }),
        }).then(response => {
          if (response.status === 409) return;
          if (!response.ok) throw new Error('Camera status was not acknowledged by Athena.');
        }).catch(error => {
          if (sequence !== feedbackSequence || video.requestId !== requestId || reportedClient !== clientId) return;
          console.error('[Visual output] Camera status failed:', error);
          render.disconnectVideo('Camera stopped because Athena could not confirm the output connection. Retry from the script toolbar.');
          events.close();
          status.hidden = false;
          status.textContent = 'Camera stopped: its connection could not be confirmed. Reopen browser visuals and retry Camera.';
        });
      },
    });
    const events = new EventSource('./events');
    events.onmessage = event => {
      try {
        const packet = JSON.parse(event.data);
        clientId = packet.videoClientId || '';
        requestId = packet.video?.requestId || '';
        render(packet);
      } catch (error) {
        console.error('[Visual output] Invalid presentation update:', error);
        render.disconnectVideo('Camera stopped because the presentation update could not be read.');
        status.hidden = false; status.textContent = 'The presentation update could not be read.';
      }
    };
    events.onerror = () => {
      render.disconnectVideo('Camera stopped because Athena disconnected. Reconnect and retry Camera from the script toolbar.');
      status.hidden = false;
      status.textContent = 'Presentation disconnected. The last visual is held; return to Athena to reconnect.';
    };
    window.addEventListener('pagehide', () => { events.close(); render.dispose(); }, { once: true });
}
