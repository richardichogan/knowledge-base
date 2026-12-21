import { DEMO_STEPS, type DemoStep } from './demoSteps';
import { parseVisualDeck } from './visualDeck';
import { parseFreeformSvg } from './freeformSvg';
import { parseFreeformHtml, parseImagineHtml } from './freeformHtml';
export const ELGATO_PORT = 43129;
export const COMMANDS = [
  'open-athena', 'new-note', 'new-diagram', 'speak', 'present-note',
  'play', 'pause', 'toggle-play', 'stop', 'faster', 'slower', 'text-larger', 'text-smaller',
  'stop-presenting',
] as const;
export type DesktopCommand = typeof COMMANDS[number];
export interface PresentationVideoState extends VisualVideoState { noteId: string | null; available: boolean }
export function parseVisualVideoMode(value: unknown): VisualVideoMode {
  if (value !== 'guide' && value !== 'camera' && value !== 'off') throw new Error('Choose Guide, Camera or Off for presenter video.');
  return value;
}
export interface CommandRequest { id: string; command: DesktopCommand; issuedAt: number }
export interface PresentationState {
  sessionId: string;
  noteId: string | null;
  title: string;
  status: 'ready' | 'playing' | 'paused' | 'ended' | 'disconnected';
  speed: number;
  fontSize: number;
  progress: number;
  displayId: number | null;
  mirror: boolean;
  flip: boolean;
  opacity: number;
  error: string | null;
}
export const PRESENTATION_STYLES = [
  'bold', 'italic', 'underline', 'strike', 'code',
  'colour-teal', 'colour-yellow', 'colour-pink', 'cue-pause', 'cue-beat',
] as const;
export type PresentationStyle = typeof PRESENTATION_STYLES[number];
export interface PresentationRun { text: string; styles: PresentationStyle[] }
export interface PresentationArtwork {
  description: string;
  shapes: Array<{ kind: 'circle' | 'rect' | 'path'; x: number; y: number; width: number; height: number; radius: number;
    d: string; tone: 'teal' | 'blue' | 'purple' | 'neutral'; opacity: number }>;
}
export interface PresentationVisualScene {
  id: string; template: 'title' | 'statistic' | 'comparison' | 'steps' | 'concept' | 'image' | 'close';
  title: string; subtitle: string; at: number; imageUrl: string; imageAlt: string;
  items: Array<{ label: string; detail: string; at: number }>;
  artwork?: PresentationArtwork;
  layout?: 'hero' | 'split' | 'diagram';
  composition?: VisualComposition;
  presenterLayout?: boolean;
  brandMark?: 'ibm-8bar';
  /** Renderer skin. Absent = Carbon dark; 'keynote' = navy gradient with gold accents; 'imagine' = light deck stage with the brand lockup; 'freeform' = Ariadne's shared look. */
  theme?: 'keynote' | 'imagine' | 'freeform';
  /** Freeform only: the whole slide drawn as one allowlisted SVG; elements with data-reveal appear on that reveal. */
  svg?: string;
  /** Freeform or Imagine: the whole slide as one self-contained web page, shown in a sandboxed frame; its window.reveal(n) shows the slide at reveal n. */
  html?: string;
  visualSummary?: string;
  /** Index of the script section the scene belongs to; a change of section lengthens the visual cross-fade. */
  section?: number;
}
export interface PresentationPilotAction { action: 'scope-list' | 'jobs' | 'first-job'; at: number }
export type PresentationTurnaroundRoute =
  | 'overview' | 'plan' | 'scopeList' | 'challenge' | 'finalScope'
  | 'scenarioPlanner' | 'productionImpact' | 'gate' | 'audit' | 'workforce';
export interface PresentationNavigationAction { action: 'navigate'; route: PresentationTurnaroundRoute; at: number }
export interface PresentationInspectionAction {
  action: 'inspect'; target: DemoStep; at: number;
  selection?: { jobId: string; workOrderId: string };
}
export type PresentationDemoAction = PresentationPilotAction | PresentationNavigationAction | PresentationInspectionAction;
export function isWorkforceDemo(actions: PresentationDemoAction[]): boolean {
  return actions.some(action => action.action === 'navigate' && action.route === 'workforce'
    || action.action === 'inspect' && action.target.startsWith('workforce-'));
}
export interface PresentationScript {
  noteId: string; title: string; text: string; runs?: PresentationRun[]; visuals?: PresentationVisualScene[];
  demo?: PresentationDemoAction[]; appDemo?: PresentationAppDemo; brand?: PresentationBrand;
}

/** The owner's brand pack for script visuals (served by the backend at /api/brand-pack); every part is optional. */
export interface PresentationBrand {
  /** SVG markup of the white closing-slide mark. */
  closingMark?: string;
  closingMarkAlt?: string;
  /** Imagine-theme lockups as image data URIs: dark for the light stage, reversed for dividers and photographs. */
  lockup?: string;
  lockupReversed?: string;
  lockupAlt?: string;
  /** Imagine-theme footer line; {year} becomes the current year. */
  copyright?: string;
  /** Imagine-theme pictures keyed as DECK_IMAGES in visualDeck.ts, as image data URIs. */
  library?: Record<string, string>;
}

const BRAND_KEYS = ['closingMark', 'closingMarkAlt', 'lockup', 'lockupReversed', 'lockupAlt', 'copyright', 'library'];
const BRAND_IMAGE = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const BRAND_UNSAFE_SVG = /<script|<foreignObject|<image|\son[a-z]+\s*=|javascript:|href\s*=/i;
const BRAND_LIMITS = { image: 400_000, mark: 20_000, line: 200, pictures: 24 } as const;

/** Validates a brand pack: plain artwork data only. Undefined when absent; throws on anything else. */
export function parsePresentationBrand(value: unknown): PresentationBrand | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid brand pack.');
  const v = value as Record<string, unknown>;
  if (Object.keys(v).some(key => !BRAND_KEYS.includes(key))) throw new Error('Invalid brand pack.');
  const text = (key: string, max: number): string | undefined => {
    const item = v[key];
    if (item === undefined) return undefined;
    if (typeof item !== 'string' || item.length > max) throw new Error(`Invalid brand pack ${key}.`);
    return item;
  };
  const image = (key: string, item: unknown): string | undefined => {
    if (item === undefined) return undefined;
    if (typeof item !== 'string' || item.length > BRAND_LIMITS.image || !BRAND_IMAGE.test(item)) throw new Error(`Invalid brand pack ${key}.`);
    return item;
  };
  const mark = text('closingMark', BRAND_LIMITS.mark)?.trim();
  if (mark !== undefined && (!/^<svg[\s>]/.test(mark) || BRAND_UNSAFE_SVG.test(mark))) throw new Error('Invalid brand pack closingMark.');
  let library: Record<string, string> | undefined;
  if (v.library !== undefined) {
    if (!v.library || typeof v.library !== 'object' || Array.isArray(v.library)) throw new Error('Invalid brand pack library.');
    const entries = Object.entries(v.library as Record<string, unknown>);
    if (entries.length > BRAND_LIMITS.pictures) throw new Error('Invalid brand pack library.');
    library = {};
    for (const [key, item] of entries) {
      const picture = /^[a-z-]{1,40}$/.test(key) ? image(`library.${key}`, item) : undefined;
      if (picture === undefined) throw new Error('Invalid brand pack library.');
      library[key] = picture;
    }
  }
  const brand: PresentationBrand = {};
  if (mark !== undefined) brand.closingMark = mark;
  const closingMarkAlt = text('closingMarkAlt', BRAND_LIMITS.line); if (closingMarkAlt !== undefined) brand.closingMarkAlt = closingMarkAlt;
  const lockup = image('lockup', v.lockup); if (lockup !== undefined) brand.lockup = lockup;
  const lockupReversed = image('lockupReversed', v.lockupReversed); if (lockupReversed !== undefined) brand.lockupReversed = lockupReversed;
  const lockupAlt = text('lockupAlt', BRAND_LIMITS.line); if (lockupAlt !== undefined) brand.lockupAlt = lockupAlt;
  const copyright = text('copyright', BRAND_LIMITS.line); if (copyright !== undefined) brand.copyright = copyright;
  if (library) brand.library = library;
  return brand;
}

/** Imported application demo (docs/athena-demo-package.md): the manifest plus timed actions, re-validated here. */
export const APP_DEMO_TARGET_KINDS = ['point', 'hover', 'link', 'tab', 'disclosure', 'dismiss', 'search', 'button', 'choose'] as const;
export type AppDemoTargetKind = typeof APP_DEMO_TARGET_KINDS[number];
/** A button's `after` value when its click removes or hides the button itself. */
export const APP_DEMO_BUTTON_GONE = 'gone';
export interface AppDemoRoute { id: string; path: string; ready: string }
/** Finds a target by its visible text or accessible name instead of data-demo-id, optionally inside one scope. */
export interface AppDemoLocator { text?: string; within?: string; withinLabel?: string; inDialog?: true; first?: true }
export interface AppDemoTarget extends AppDemoLocator {
  id: string; kind: AppDemoTargetKind; route?: string;
  /** link or button: the route the click opens. */
  to?: string;
  /** button: the target the click reveals, or "gone" when the click removes the button. */
  after?: string;
  /** button with `after`: a target showing the click's result already happened; Desktop points at it instead of clicking. */
  doneWhen?: string;
  values?: string[];
}
export type AppDemoSetupAction =
  | { action: 'navigate'; route: string }
  | { action: 'inspect'; target: string }
  | { action: 'type'; target: string; value: string };
export type AppDemoTimedAction =
  | { action: 'navigate'; route: string; at: number; note?: string }
  | { action: 'inspect'; target: string; at: number; note?: string }
  | { action: 'type'; target: string; value: string; at: number; note?: string };
export interface PresentationAppDemo {
  app: { id: string; name: string; origin: string };
  start: string;
  routes: AppDemoRoute[];
  targets: AppDemoTarget[];
  /** Runs from the start route each time the demo window opens, before the audience sees it. */
  setup?: AppDemoSetupAction[];
  actions: AppDemoTimedAction[];
}
const APP_DEMO_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** 'local' needs no approval; 'https' must be approved by the presenter before Desktop opens it. */
export function appDemoOriginKind(origin: string): 'local' | 'https' {
  let url: URL;
  try { url = new URL(origin); } catch { throw new Error('Invalid demo application origin.'); }
  if (url.origin !== origin) throw new Error('Invalid demo application origin.');
  if (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1') && url.port) return 'local';
  if (url.protocol === 'https:' && url.hostname) return 'https';
  throw new Error('Demo applications must run on http://localhost, http://127.0.0.1 or an https:// origin.');
}

/** A page is on a route when its pathname matches and every query parameter written in the route path has that value. */
export function appDemoRouteMatches(url: URL, path: string): boolean {
  const route = new URL(path, url.origin);
  return url.pathname === route.pathname && [...route.searchParams.entries()].every(([key, value]) => url.searchParams.get(key) === value);
}

export function parsePresentationAppDemo(value: unknown, length: number): PresentationAppDemo | undefined {
  if (value === undefined) return undefined;
  const object = (item: unknown, what: string): Record<string, unknown> => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error(`Invalid application demo ${what}.`);
    return item as Record<string, unknown>;
  };
  const id = (item: unknown, what: string): string => {
    if (typeof item !== 'string' || !APP_DEMO_ID.test(item)) throw new Error(`Invalid application demo ${what}.`);
    return item;
  };
  const data = object(value, 'payload');
  const app = object(data.app, 'application');
  if (typeof app.name !== 'string' || !app.name.trim() || app.name.length > 80 || typeof app.origin !== 'string') throw new Error('Invalid application demo application.');
  const origin = app.origin;
  appDemoOriginKind(origin);
  if (!Array.isArray(data.routes) || data.routes.length < 1 || data.routes.length > 50) throw new Error('Invalid application demo routes.');
  if (!Array.isArray(data.targets) || data.targets.length < 1 || data.targets.length > 300) throw new Error('Invalid application demo targets.');
  const routes = data.routes.map((item): AppDemoRoute => {
    const route = object(item, 'route');
    if (typeof route.path !== 'string' || route.path.length > 500 || !route.path.startsWith('/') || route.path.startsWith('//')
      || route.path.includes('#') || /\s/.test(route.path)) throw new Error('Invalid application demo route path.');
    if (new URL(route.path, origin).origin !== origin) throw new Error('Application demo routes must stay on the application origin.');
    return { id: id(route.id, 'route'), path: route.path, ready: id(route.ready, 'route ready target') };
  });
  const routeIds = new Set(routes.map(route => route.id));
  if (routeIds.size !== routes.length) throw new Error('Application demo route ids must be unique.');
  const targets = data.targets.map((item): AppDemoTarget => {
    const target = object(item, 'target');
    if (typeof target.kind !== 'string' || !APP_DEMO_TARGET_KINDS.some(kind => kind === target.kind)) throw new Error('Invalid application demo target kind.');
    const kind = target.kind as AppDemoTargetKind;
    const route = target.route === undefined ? undefined : id(target.route, 'target route');
    if (route !== undefined && !routeIds.has(route)) throw new Error('Application demo target refers to an unknown route.');
    if (kind === 'link' ? target.to === undefined : kind !== 'button' && target.to !== undefined) throw new Error('Only link and button targets have a destination route.');
    if (kind === 'button' ? (target.to === undefined) === (target.after === undefined) : target.after !== undefined) {
      throw new Error('An application demo button needs either a destination route or the target its click reveals.');
    }
    const to = target.to === undefined ? undefined : id(target.to, 'link destination');
    if (to !== undefined && !routeIds.has(to)) throw new Error('Application demo link opens an unknown route.');
    const after = target.after === undefined ? undefined : target.after === APP_DEMO_BUTTON_GONE ? APP_DEMO_BUTTON_GONE : id(target.after, 'revealed target');
    if (target.doneWhen !== undefined && (kind !== 'button' || after === undefined)) throw new Error('Only buttons with a revealed result have doneWhen.');
    const doneWhen = target.doneWhen === undefined ? undefined : id(target.doneWhen, 'done target');
    const valued = kind === 'search' || kind === 'choose';
    if (valued !== (target.values !== undefined)) throw new Error('Only search and choose targets have declared values.');
    let values: string[] | undefined;
    if (target.values !== undefined) {
      if (!Array.isArray(target.values) || target.values.length < 1 || target.values.length > 20
        || target.values.some(entry => typeof entry !== 'string' || entry.length > 100)) throw new Error('Invalid application demo values.');
      values = target.values as string[];
    }
    const scopes = (['within', 'withinLabel', 'inDialog'] as const).filter(key => target[key] !== undefined).length;
    if (scopes > 1 || ((scopes || target.first !== undefined) && target.text === undefined)
      || (target.inDialog !== undefined && target.inDialog !== true) || (target.first !== undefined && target.first !== true)) {
      throw new Error('Invalid application demo target locator.');
    }
    const words = (entry: unknown, limit: number): string => {
      if (typeof entry !== 'string' || !entry.trim() || entry.length > limit) throw new Error('Invalid application demo target locator.');
      return entry;
    };
    return {
      id: id(target.id, 'target'), kind, ...(route !== undefined ? { route } : {}), ...(to !== undefined ? { to } : {}),
      ...(after !== undefined ? { after } : {}), ...(doneWhen !== undefined ? { doneWhen } : {}), ...(values ? { values } : {}),
      ...(target.text !== undefined ? { text: words(target.text, 200) } : {}),
      ...(target.within !== undefined ? { within: id(target.within, 'target scope') } : {}),
      ...(target.withinLabel !== undefined ? { withinLabel: words(target.withinLabel, 120) } : {}),
      ...(target.inDialog === true ? { inDialog: true as const } : {}),
      ...(target.first === true ? { first: true as const } : {}),
    };
  });
  const byId = new Map(targets.map(target => [target.id, target]));
  if (byId.size !== targets.length) throw new Error('Application demo target ids must be unique.');
  if (byId.has(APP_DEMO_BUTTON_GONE)) throw new Error(`Application demo target id "${APP_DEMO_BUTTON_GONE}" is reserved.`);
  for (const target of targets) {
    if (target.after !== undefined && target.after !== APP_DEMO_BUTTON_GONE && (!byId.has(target.after) || target.after === target.id)) {
      throw new Error('Application demo button reveals an unknown target.');
    }
    const done = target.doneWhen === undefined ? undefined : byId.get(target.doneWhen);
    if (target.doneWhen !== undefined && (!done || done.id === target.id
      || (done.route !== undefined && target.route !== undefined && done.route !== target.route))) {
      throw new Error('Application demo button doneWhen must name another target on its page.');
    }
  }
  for (const route of routes) {
    const ready = byId.get(route.ready);
    if (!ready || (ready.route !== undefined && ready.route !== route.id)) throw new Error('Application demo route ready target is not on that route.');
  }
  const start = id(data.start, 'start route');
  if (!routeIds.has(start)) throw new Error('Application demo start route is unknown.');
  let current = start;
  const step = (entry: Record<string, unknown>): AppDemoSetupAction => {
    if (entry.action === 'navigate') {
      const route = id(entry.route, 'navigation route');
      if (!routeIds.has(route)) throw new Error('Application demo navigation opens an unknown route.');
      current = route;
      return { action: 'navigate', route };
    }
    if (entry.action !== 'inspect' && entry.action !== 'type') throw new Error('Invalid application demo action.');
    const target = byId.get(id(entry.target, 'action target'));
    if (!target) throw new Error('Application demo action uses an unknown target.');
    if (target.route !== undefined && target.route !== current) throw new Error('Application demo action uses a target that is not on the current route.');
    if (entry.action === 'type') {
      if ((target.kind !== 'search' && target.kind !== 'choose') || typeof entry.value !== 'string' || !target.values?.includes(entry.value)) {
        throw new Error('Application demo typing and choosing must use a declared value.');
      }
      return { action: 'type', target: target.id, value: entry.value };
    }
    if (target.to !== undefined) current = target.to;
    for (const shown of [target.after, target.doneWhen]) {
      const revealed = shown === undefined || shown === APP_DEMO_BUTTON_GONE ? undefined : byId.get(shown);
      if (revealed?.route !== undefined && revealed.route !== current) throw new Error('Application demo button reveals a target that is not on the current route.');
    }
    return { action: 'inspect', target: target.id };
  };
  let setup: AppDemoSetupAction[] | undefined;
  if (data.setup !== undefined) {
    if (!Array.isArray(data.setup) || data.setup.length < 1 || data.setup.length > 24) throw new Error('Invalid application demo setup.');
    setup = data.setup.map(item => step(object(item, 'setup action')));
    current = start;
  }
  if (!Array.isArray(data.actions) || data.actions.length < 1 || data.actions.length > 96) throw new Error('Invalid application demo cues.');
  let previous = -1;
  const actions = data.actions.map((item): AppDemoTimedAction => {
    const entry = object(item, 'action');
    if (typeof entry.at !== 'number' || !Number.isSafeInteger(entry.at) || entry.at < 0 || entry.at < previous || entry.at > length) {
      throw new Error('Invalid application demo action order or position.');
    }
    previous = entry.at;
    if (entry.note !== undefined && (typeof entry.note !== 'string' || !entry.note.trim() || entry.note.length > 200)) throw new Error('Invalid application demo note.');
    const note = typeof entry.note === 'string' ? { note: entry.note } : {};
    return { ...step(entry), at: entry.at, ...note };
  });
  return { app: { id: id(app.id, 'application id'), name: app.name, origin }, start, routes, targets, ...(setup ? { setup } : {}), actions };
}

export function parsePresentationDemo(value: unknown, length: number): PresentationDemoAction[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length < 1 || value.length > 96) throw new Error('Invalid Turnaround demo cues.');
  const pilot = value.length === 3 && value.every((item, index) => {
    const entry = item && typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : null;
    return entry?.action === (['scope-list', 'jobs', 'first-job'] as const)[index];
  });
  const routes = ['overview', 'plan', 'scopeList', 'challenge', 'finalScope', 'scenarioPlanner', 'productionImpact', 'gate', 'audit', 'workforce'];
  const walkthrough = value.some(item => item && typeof item === 'object' && item.action === 'inspect');
  let previous = -1;
  const actions = value.map((item, index): PresentationDemoAction => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Invalid Turnaround demo action.');
    const entry = item as Record<string, unknown>;
    if (typeof entry.at !== 'number' || !Number.isSafeInteger(entry.at)
      || entry.at < 0 || entry.at < previous || (!walkthrough && entry.at === previous) || entry.at > length) throw new Error('Invalid Turnaround demo action order or position.');
    previous = entry.at;
    if (pilot) return { action: (['scope-list', 'jobs', 'first-job'] as const)[index]!, at: entry.at };
    if (entry.action === 'inspect') {
      if (typeof entry.target !== 'string' || !DEMO_STEPS.some(step => step === entry.target)) throw new Error('Invalid Turnaround inspection target.');
      let selection: PresentationInspectionAction['selection'];
      if (entry.selection !== undefined) {
        const value = entry.selection as Record<string, unknown> | null;
        if (entry.target !== 'plan-job-expand' || !value || Array.isArray(value)
          || typeof value.jobId !== 'string' || !/^NPT2-TA-2027_[a-zA-Z0-9_-]{1,80}$/.test(value.jobId)
          || typeof value.workOrderId !== 'string' || !/^WO-[0-9]{1,12}$/.test(value.workOrderId)) {
          throw new Error('Invalid Turnaround job/work-order selection.');
        }
        selection = { jobId: value.jobId, workOrderId: value.workOrderId };
      }
      return { action: 'inspect', target: entry.target as DemoStep, at: entry.at, ...(selection ? { selection } : {}) };
    }
    if (entry.action !== 'navigate' || typeof entry.route !== 'string' || !routes.includes(entry.route)) {
      throw new Error('Invalid Turnaround navigation action.');
    }
    return { action: 'navigate', route: entry.route as PresentationTurnaroundRoute, at: entry.at };
  });
  if (isWorkforceDemo(actions) && actions.some(action => action.action === 'navigate' ? action.route !== 'workforce'
    : action.action !== 'inspect' || !action.target.startsWith('workforce-'))) {
    throw new Error('Workforce and business walkthrough actions must use separate scripts.');
  }
  return actions;
}

export const PRESENTATION_ASSET_IDS = ['foundation', 'workforce-pair', 'copilot', 'agent', 'automation', 'system', 'owner',
  'outcome', 'boundary', 'layers', 'process', 'plan'];
const PRESENTATION_ICONS = ['', 'person', 'worker', 'document', 'check', 'system', 'arrow', 'boundary', 'clock', 'quality', 'coin', 'gauge'];

export function parsePresentationVisuals(value: unknown, length: number): PresentationVisualScene[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 240) throw new Error('Invalid presentation visuals.');
  const string = (value: unknown, max: number): string => {
    if (typeof value !== 'string' || value.length > max) throw new Error('Invalid presentation visual text.');
    return value;
  };
  const composition = (value: unknown, reveals: number, titleOnly: boolean): VisualComposition => {
    if (!value || typeof value !== 'object') throw new Error('Invalid presentation composition.');
    const data = value as Record<string, unknown>;
    if (data.deck !== undefined) {
      if (data.pattern !== undefined || data.imageTreatment !== undefined || data.frame !== undefined || titleOnly
        || !Array.isArray(data.nodes) || data.nodes.length || !Array.isArray(data.links) || data.links.length) throw new Error('Invalid presentation deck layout.');
      return { label: string(data.label, 100), imagePrompt: '', nodes: [], links: [], deck: parseVisualDeck(data.deck, reveals) };
    }
    if (data.imageTreatment !== undefined && data.imageTreatment !== 'full' && data.imageTreatment !== 'blend') throw new Error('Invalid header image treatment.');
    if (data.frame !== undefined && data.frame !== 'around-presenter') throw new Error('Invalid presentation composition frame.');
    if (data.pattern !== undefined && (data.imageTreatment !== undefined || data.frame !== undefined)) throw new Error('A pattern composition cannot also set imageTreatment or frame.');
    if (!Array.isArray(data.nodes) || (!data.nodes.length && !data.imageTreatment && !titleOnly) || data.nodes.length > 24
      || !Array.isArray(data.links) || data.links.length > 24) throw new Error('Invalid presentation composition elements.');
    if (data.imageTreatment && (data.nodes.length || data.links.length || reveals)) throw new Error('Header imagery cannot be mixed with animated diagram content.');
    if (!data.nodes.length && (data.links.length || reveals)) throw new Error('A title-only composition cannot contain connections or builds.');
    const number = (value: unknown, min: number, max: number): number => {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error('Invalid presentation composition geometry.');
      return value;
    };
    const reveal = (value: unknown): number => {
      const result = number(value, 0, reveals);
      if (!Number.isInteger(result)) throw new Error('Invalid presentation composition reveal.');
      return result;
    };
    const tone = (value: unknown): VisualNode['tone'] => {
      if (!['teal', 'blue', 'purple', 'neutral', 'warning', 'success'].includes(String(value))) throw new Error('Invalid presentation composition tone.');
      return value as VisualNode['tone'];
    };
    const pattern = ((): VisualPattern | undefined => {
      if (data.pattern === undefined) return undefined;
      if (!data.pattern || typeof data.pattern !== 'object' || Array.isArray(data.pattern)) throw new Error('Invalid presentation composition pattern.');
      const raw = data.pattern as Record<string, unknown>;
      if (!['flow', 'converge', 'branch', 'stack', 'compare', 'hub', 'cycle', 'statement', 'tree', 'tiers'].includes(String(raw.type))
        || !['icon', 'panel', 'text', 'block'].includes(String(raw.kind))) throw new Error('Invalid presentation composition pattern.');
      if (!Array.isArray(raw.subjects) || !raw.subjects.length || raw.subjects.length > 24) throw new Error('Invalid presentation composition pattern.');
      const subjectIds = new Set<string>();
      const subjects = raw.subjects.map((entry: unknown): VisualPatternSubject => {
        if (!entry || typeof entry !== 'object') throw new Error('Invalid presentation composition pattern subject.');
        const subject = entry as Record<string, unknown>;
        const id = string(subject.id, 80);
        if (!id.trim() || subjectIds.has(id)) throw new Error('Invalid presentation composition pattern subject id.');
        subjectIds.add(id);
        if (subject.icon !== undefined && !PRESENTATION_ICONS.includes(String(subject.icon))) throw new Error('Invalid presentation composition pattern icon.');
        if (subject.asset !== undefined && !PRESENTATION_ASSET_IDS.includes(String(subject.asset))) throw new Error('Invalid presentation composition pattern asset.');
        if (subject.emphasis !== undefined && !['highlight', 'underline', 'strike'].includes(String(subject.emphasis))) throw new Error('Invalid presentation composition pattern emphasis.');
        return { id, label: string(subject.label, 120), detail: string(subject.detail, 240), tone: tone(subject.tone), reveal: reveal(subject.reveal),
          ...(subject.asset === undefined ? {} : { asset: subject.asset as NonNullable<VisualPatternSubject['asset']> }),
          ...(subject.icon === undefined ? {} : { icon: subject.icon as NonNullable<VisualPatternSubject['icon']> }),
          ...(subject.kicker === undefined ? {} : { kicker: string(subject.kicker, 40) }),
          ...(subject.emphasis === undefined ? {} : { emphasis: subject.emphasis as NonNullable<VisualPatternSubject['emphasis']> }) };
      });
      const focus = raw.focus === undefined ? undefined : string(raw.focus, 80);
      if (focus !== undefined && !subjectIds.has(focus)) throw new Error('Invalid presentation composition pattern focus.');
      return { type: raw.type as VisualPattern['type'], kind: raw.kind as VisualPattern['kind'],
        ...(focus === undefined ? {} : { focus }), subjects };
    })();
    const ids = new Set<string>();
    const nodes = data.nodes.map((raw: unknown): VisualNode => {
      if (!raw || typeof raw !== 'object') throw new Error('Invalid presentation composition node.');
      const node = raw as Record<string, unknown>;
      const id = string(node.id, 80);
      if (!id.trim() || ids.has(id)) throw new Error('Invalid presentation composition node id.');
      ids.add(id);
      const kind = String(node.kind);
      if (!['panel', 'text', 'icon', 'image', 'asset', 'stat', 'block', 'quote'].includes(kind) || !PRESENTATION_ICONS.includes(String(node.icon))) throw new Error('Invalid presentation composition node type.');
      if (kind === 'asset' ? !PRESENTATION_ASSET_IDS.includes(String(node.asset)) : node.asset !== undefined) throw new Error('Invalid presentation composition asset.');
      if (node.role !== undefined && (!['hero', 'primary', 'secondary'].includes(String(node.role)) || !['panel', 'icon', 'asset', 'stat', 'block'].includes(kind))) throw new Error('Invalid presentation composition role.');
      const x = pattern ? number(node.x, -1200, 3200) : number(node.x, 80, 1520);
      const y = pattern ? number(node.y, -1200, 2400) : number(node.y, 240, 790);
      const width = pattern ? number(node.width, 1, 2400) : number(node.width, 40, 1440);
      const height = pattern ? number(node.height, 1, 2400) : number(node.height, 40, 550);
      // Pattern-generated geometry is trusted: the layout engine may overrun the stage and the renderer scales the whole scene to fit.
      if (!pattern && (x + width > 1520 || y + height > 800)) throw new Error('Presentation composition is outside the stage.');
      if (node.entrance !== undefined && !['fade', 'rise', 'left', 'right', 'scale', 'wipe'].includes(String(node.entrance))) throw new Error('Invalid presentation composition entrance.');
      if (node.emphasis !== undefined && !['highlight', 'underline', 'strike'].includes(String(node.emphasis))) throw new Error('Invalid presentation composition emphasis.');
      if (node.size !== undefined && !['xl', 'l', 'm', 's'].includes(String(node.size))) throw new Error('Invalid presentation composition text size.');
      const appears = reveal(node.reveal);
      const states = node.states === undefined ? undefined : ((): VisualNodeState[] => {
        if (!Array.isArray(node.states) || !node.states.length || node.states.length > 4) throw new Error('Invalid presentation composition states.');
        let previous = appears, left = x, top = y, scale = 1;
        return node.states.map((entry: unknown): VisualNodeState => {
          if (!entry || typeof entry !== 'object') throw new Error('Invalid presentation composition state.');
          const state = entry as Record<string, unknown>;
          const at = reveal(state.at);
          if (at <= previous) throw new Error('Invalid presentation composition state order.');
          previous = at;
          const result: VisualNodeState = { at };
          if (state.x !== undefined) result.x = number(state.x, 80, 1520);
          if (state.y !== undefined) result.y = number(state.y, 240, 790);
          if (state.scale !== undefined) result.scale = number(state.scale, 0.5, 1.4);
          if (state.opacity !== undefined) result.opacity = number(state.opacity, 0, 1);
          if (state.focus !== undefined) {
            if (typeof state.focus !== 'boolean' || !['panel', 'icon', 'asset'].includes(kind)) throw new Error('Invalid presentation composition focus.');
            result.focus = state.focus;
          }
          if (Object.keys(result).length === 1) throw new Error('Invalid presentation composition state.');
          left = result.x ?? left; top = result.y ?? top; scale = result.scale ?? scale;
          const w = width * scale, h = height * scale;
          if (left + (width - w) / 2 < 80 || top + (height - h) / 2 < 240 || left + (width + w) / 2 > 1520 || top + (height + h) / 2 > 800) throw new Error('Presentation composition is outside the stage.');
          return result;
        });
      })();
      return { id, kind: kind as VisualNode['kind'], x, y, width, height,
        label: string(node.label, 120), detail: string(node.detail, 240), icon: node.icon as VisualNode['icon'],
        tone: tone(node.tone), reveal: appears,
        ...(kind === 'asset' ? { asset: node.asset as NonNullable<VisualNode['asset']> } : {}),
        ...(node.role === undefined ? {} : { role: node.role as NonNullable<VisualNode['role']> }),
        ...(states === undefined ? {} : { states }),
        ...(node.entrance === undefined ? {} : { entrance: node.entrance as NonNullable<VisualNode['entrance']> }),
        ...(node.emphasis === undefined ? {} : { emphasis: node.emphasis as NonNullable<VisualNode['emphasis']> }),
        ...(node.size === undefined ? {} : { size: node.size as NonNullable<VisualNode['size']> }),
        ...(node.kicker === undefined || node.kicker === '' ? {} : { kicker: string(node.kicker, 40) }) };
    });
    const links = data.links.map((raw: unknown): VisualLink => {
      if (!raw || typeof raw !== 'object') throw new Error('Invalid presentation composition connection.');
      const link = raw as Record<string, unknown>;
      const from = string(link.from, 80), to = string(link.to, 80), at = reveal(link.reveal);
      if (!ids.has(from) || !ids.has(to) || from === to || !['solid', 'dashed', 'line'].includes(String(link.style))
        || nodes.some(node => (node.id === from || node.id === to) && node.reveal > at)) throw new Error('Invalid presentation composition connection.');
      if (nodes.some(node => (node.id === from || node.id === to)
        && node.states?.some(state => state.x !== undefined || state.y !== undefined || state.scale !== undefined || state.opacity !== undefined))) {
        throw new Error('A connected presentation node can only change focus.');
      }
      if (link.motion !== undefined && !['draw', 'flow'].includes(String(link.motion))) throw new Error('Invalid presentation composition connection motion.');
      if (link.route !== undefined && !['direct', 'arc'].includes(String(link.route))) throw new Error('Invalid presentation composition connection route.');
      for (const port of [link.fromPort, link.toPort]) {
        if (port !== undefined && (typeof port !== 'string' || !['top', 'right', 'bottom', 'left'].includes(port))) throw new Error('Invalid presentation connection port.');
      }
      return { from, to, label: string(link.label, 80), tone: tone(link.tone), reveal: at, style: link.style as VisualLink['style'],
        ...(link.motion === undefined ? {} : { motion: link.motion as NonNullable<VisualLink['motion']> }),
        ...(link.route === undefined ? {} : { route: link.route as NonNullable<VisualLink['route']> }),
        ...(link.fromPort === undefined ? {} : { fromPort: link.fromPort as NonNullable<VisualLink['fromPort']> }),
        ...(link.toPort === undefined ? {} : { toPort: link.toPort as NonNullable<VisualLink['toPort']> }) };
    });
    return { label: string(data.label, 100), imagePrompt: string(data.imagePrompt, 1800), nodes, links,
      ...(data.imageTreatment === undefined ? {} : { imageTreatment: data.imageTreatment as NonNullable<VisualComposition['imageTreatment']> }),
      ...(data.frame === undefined ? {} : { frame: 'around-presenter' as const }),
      ...(pattern === undefined ? {} : { pattern }) };
  };
  const artwork = (value: unknown): PresentationArtwork => {
    if (!value || typeof value !== 'object') throw new Error('Invalid presentation artwork.');
    const data = value as Record<string, unknown>;
    if (!Array.isArray(data.shapes) || !data.shapes.length || data.shapes.length > 32) throw new Error('Invalid presentation artwork shapes.');
    const number = (value: unknown, min: number, max: number): number => {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error('Invalid presentation artwork geometry.');
      return value;
    };
    const description = string(data.description, 500);
    if (!description.trim()) throw new Error('Presentation artwork needs a description.');
    return { description, shapes: data.shapes.map((raw: unknown) => {
      if (!raw || typeof raw !== 'object') throw new Error('Invalid presentation artwork shape.');
      const shape = raw as Record<string, unknown>;
      if (!['circle', 'rect', 'path'].includes(String(shape.kind)) || !['teal', 'blue', 'purple', 'neutral'].includes(String(shape.tone))) throw new Error('Invalid presentation artwork shape.');
      const d = string(shape.d, 2400);
      if (shape.kind === 'path' && (!/^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]+$/.test(d) || !/^[Mm]/.test(d))) throw new Error('Invalid presentation artwork path.');
      return { kind: shape.kind as PresentationArtwork['shapes'][number]['kind'], tone: shape.tone as PresentationArtwork['shapes'][number]['tone'],
        x: number(shape.x, -1600, 3200), y: number(shape.y, -900, 1800), width: number(shape.width, 0, 3200),
        height: number(shape.height, 0, 1800), radius: number(shape.radius, 0, 1600), opacity: number(shape.opacity, 0.05, 1), d };
    }) };
  };
  let previous = -1;
  const at = (value: unknown): number => {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < previous || value > length) throw new Error('Visual cues must follow the script.');
    previous = value; return value;
  };
  return value.map((raw: unknown): PresentationVisualScene => {
    if (!raw || typeof raw !== 'object') throw new Error('Invalid presentation scene.');
    const scene = raw as Record<string, unknown>;
    const template = ['title', 'statistic', 'comparison', 'steps', 'concept', 'image', 'close'].find(item => item === scene.template);
    if (!template || !Array.isArray(scene.items) || scene.items.length > 6) throw new Error('Invalid presentation visual template.');
    const imageUrl = string(scene.imageUrl, 2000);
    if (imageUrl && !/^https:\/\//i.test(imageUrl)) throw new Error('Invalid presentation image URL.');
    if (scene.layout !== undefined && !['hero', 'split', 'diagram'].includes(String(scene.layout))) throw new Error('Invalid presentation layout.');
    if (scene.presenterLayout !== undefined && typeof scene.presenterLayout !== 'boolean') throw new Error('Invalid presenter layout.');
    if (scene.theme !== undefined && scene.theme !== 'keynote' && scene.theme !== 'imagine' && scene.theme !== 'freeform') throw new Error('Invalid visual theme.');
    if (scene.svg !== undefined && (scene.theme !== 'freeform' || scene.composition !== undefined || scene.artwork !== undefined)) throw new Error('A drawn slide needs the Freeform theme, without a composition or artwork.');
    const svg = scene.svg === undefined ? undefined : parseFreeformSvg(scene.svg, scene.items.length);
    if (scene.html !== undefined && ((scene.theme !== 'freeform' && scene.theme !== 'imagine') || scene.svg !== undefined || scene.composition !== undefined || scene.artwork !== undefined || imageUrl)) {
      throw new Error('An HTML slide needs the Imagine or Freeform theme, without a drawing, composition, artwork or image.');
    }
    const html = scene.html === undefined ? undefined : scene.theme === 'imagine' ? parseImagineHtml(scene.html) : parseFreeformHtml(scene.html);
    if (scene.brandMark !== undefined && (scene.brandMark !== 'ibm-8bar' || template !== 'close')) throw new Error('Invalid closing brand mark.');
    if (scene.section !== undefined && (typeof scene.section !== 'number' || !Number.isSafeInteger(scene.section) || scene.section < 0)) throw new Error('Invalid presentation section.');
    const composed = scene.composition === undefined ? undefined
      : composition(scene.composition, template === 'close' ? 0 : scene.items.length, template === 'title' || template === 'close');
    if (composed?.deck && (scene.theme !== 'imagine' || imageUrl || scene.artwork !== undefined)) throw new Error('A deck layout needs the Imagine theme, without imagery.');
    if (composed?.imageTreatment && (!['title', 'image'].includes(template) || !imageUrl || scene.artwork)) throw new Error('An image header needs a resolved image, without diagram animation.');
    return { id: string(scene.id, 100), template: template as PresentationVisualScene['template'],
      title: string(scene.title, 160), subtitle: string(scene.subtitle, 500), imageUrl, imageAlt: string(scene.imageAlt, 500),
      ...(scene.artwork === undefined ? {} : { artwork: artwork(scene.artwork) }),
      ...(composed === undefined ? {} : { composition: composed }),
      ...(scene.layout === undefined ? {} : { layout: scene.layout as NonNullable<PresentationVisualScene['layout']> }),
      ...(scene.presenterLayout === undefined ? {} : { presenterLayout: scene.presenterLayout }),
      ...(scene.theme === undefined ? {} : { theme: scene.theme }),
      ...(scene.visualSummary === undefined ? {} : { visualSummary: string(scene.visualSummary, 240) }),
      ...(svg === undefined ? {} : { svg }),
      ...(html === undefined ? {} : { html }),
      ...(scene.brandMark === undefined ? {} : { brandMark: scene.brandMark }),
      ...(scene.section === undefined ? {} : { section: scene.section as number }),
      at: at(scene.at), items: scene.items.map((raw: unknown) => {
        if (!raw || typeof raw !== 'object') throw new Error('Invalid visual reveal.');
        const item = raw as Record<string, unknown>;
        return { label: string(item.label, 120), detail: string(item.detail, 400), at: at(item.at) };
      }) };
  });
}

export function parsePresentationRuns(value: unknown, text: string): PresentationRun[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 500_000) throw new Error('The presentation formatting is invalid or too large.');
  let length = 0;
  const runs = value.map((item: unknown): PresentationRun => {
    if (!item || typeof item !== 'object') throw new Error('The presentation formatting is invalid.');
    const run = item as Record<string, unknown>;
    if (Object.keys(run).some(key => key !== 'text' && key !== 'styles') || typeof run.text !== 'string'
      || !Array.isArray(run.styles) || run.styles.length > PRESENTATION_STYLES.length
      || !run.styles.every((style: unknown) => PRESENTATION_STYLES.some(allowed => allowed === style))) {
      throw new Error('The presentation formatting is invalid.');
    }
    length += run.text.length;
    if (length > 500_000) throw new Error('The presentation formatting is too large.');
    const styles = run.styles;
    return { text: run.text, styles: PRESENTATION_STYLES.filter(style => styles.includes(style)) };
  });
  if (runs.map(run => run.text).join('') !== text) throw new Error('The formatted presentation does not match its script.');
  return runs;
}
export interface PresentationDisplay {
  id: number; label: string; width: number; height: number; scale: number; primary: boolean;
}
export interface DesktopCommandState {
  protocol: 1;
  presentation: PresentationState;
  recording: boolean;
  transcribing: boolean;
  error: string | null;
}
export function parseCommand(value: unknown, now = Date.now()): CommandRequest {
  if (!value || typeof value !== 'object') throw new Error('A command object is required.');
  const v = value as Record<string, unknown>;
  if (Object.keys(v).some(k => !['id', 'command', 'issuedAt'].includes(k))
    || typeof v.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(v.id)
    || typeof v.command !== 'string' || !COMMANDS.some(c => c === v.command)
    || typeof v.issuedAt !== 'number' || !Number.isFinite(v.issuedAt)
    || Math.abs(now - v.issuedAt) > 30_000) throw new Error('Unknown, invalid or expired command.');
  return { id: v.id, command: v.command as DesktopCommand, issuedAt: v.issuedAt };
}
export function initialPresentation(): PresentationState {
  return { sessionId: '', noteId: null, title: '', status: 'ready', speed: 80, fontSize: 64,
    progress: 0, displayId: null, mirror: false, flip: false, opacity: 100, error: null };
}
export function playbackCommand(state: PresentationState, command: DesktopCommand): PresentationState {
  const next = { ...state, error: null };
  switch (command) {
    case 'play': case 'toggle-play':
      if (state.displayId === null || !state.sessionId) throw new Error('Choose a script and connect an output display first.');
      next.status = command === 'toggle-play' && state.status === 'playing' ? 'paused' : 'playing';
      if (state.status === 'ended' || state.progress >= 1) next.progress = 0;
      break;
    case 'pause': next.status = 'paused'; break;
    case 'stop': next.status = 'ready'; next.progress = 0; break;
    case 'faster': next.speed = Math.min(300, state.speed + 2); break;
    case 'slower': next.speed = Math.max(10, state.speed - 2); break;
    case 'text-larger': next.fontSize = Math.min(96, state.fontSize + 4); break;
    case 'text-smaller': next.fontSize = Math.max(24, state.fontSize - 4); break;
    default: throw new Error('Not a playback command.');
  }
  return next;
}
import type { VisualComposition, VisualNode, VisualNodeState, VisualLink, VisualPattern, VisualPatternSubject, VisualVideoMode, VisualVideoState } from '../assets/visualComposition';
