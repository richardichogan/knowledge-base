import { APP_DEMO_ID, APP_DEMO_NOTE_LIMIT, APP_DEMO_VALUE_LIMIT, APP_DEMO_VERSION, DEMO_CUE_LIMITS, compareCuePositions,
  readScriptDemo, scriptAppDemoFromPhrases, type AppDemoAction, type CuePosition } from './scriptDemo.js';
import { SCRIPT_DIRECTION_LIMIT } from './scriptDirections.js';
import type { VisualScriptBlock } from './scriptVisuals.js';

/** Structural contract: docs/athena-demo-package.md. Runtime targets and narration quality require rehearsal/review. */
export const DEMO_MANIFEST_SCHEMA = 'athena-demo-manifest/1';
export const DEMO_PLAN_SCHEMA = 'athena-demo-plan/1';
export const DEMO_TARGET_KINDS = ['point', 'hover', 'link', 'tab', 'disclosure', 'dismiss', 'search', 'button', 'choose'] as const;
export type DemoTargetKind = typeof DEMO_TARGET_KINDS[number];
/** A button's `after` value when its click removes or hides the button itself. Not usable as a target id. */
export const DEMO_BUTTON_GONE = 'gone';
export const DEMO_PACKAGE_FILES = ['manifest.json', 'script.md', 'plan.json'] as const;
export const DEMO_PACKAGE_LIMITS = {
  totalBytes: 1_000_000, manifestChars: 200_000, planChars: 200_000, scriptChars: 300_000,
  routes: 50, targets: 300, sections: 60, paragraph: 4000, heading: 200, title: 200, label: 120,
  description: 500, path: 500, values: 20, appName: 80, origin: 200,
  sectionActions: DEMO_CUE_LIMITS.sectionActions, totalActions: 96, phrase: DEMO_CUE_LIMITS.phrase,
  setup: 24, locatorText: 200,
} as const;

export interface DemoRoute { id: string; label: string; path: string; ready: string }
export interface DemoTarget {
  id: string; label: string; kind: DemoTargetKind; description: string;
  route?: string;
  /** link: the route it opens. button: the route its click opens. */
  to?: string;
  /** button: the target its click reveals, or "gone" when the click removes the button. */
  after?: string;
  /** button: a target that shows the click's result is already on screen (for example after a rehearsal); Desktop points at it instead of clicking. */
  doneWhen?: string;
  values?: string[];
  /** Finds the element by its visible text or accessible name instead of data-demo-id="<id>". */
  text?: string;
  /** Limits a text match to the element marked data-demo-id="<within>". */
  within?: string;
  /** Limits a text match to the element whose aria-label is this text. */
  withinLabel?: string;
  /** Limits a text match to the open dialog. */
  inDialog?: true;
  /** Uses the first match in page order when the text appears more than once. */
  first?: true;
}
export interface DemoManifest {
  schema: typeof DEMO_MANIFEST_SCHEMA;
  app: { id: string; name: string; origin: string };
  start: { route: string };
  routes: DemoRoute[];
  targets: DemoTarget[];
  /** Runs from the start route each time the demo window opens, before the audience sees it (for example a data reset). */
  setup?: DemoSequenceAction[];
}
export interface DemoScriptSection { title: string; paragraphs: string[] }
export type DemoPlanAction =
  | { action: 'navigate'; route: string; phrase: string; note?: string }
  | { action: 'inspect'; target: string; phrase: string; note?: string }
  | { action: 'type'; target: string; value: string; phrase: string; note?: string };
export interface DemoPlan {
  title: string;
  sections: Array<{ title: string; directions: string; actions: DemoPlanAction[] }>;
}
/** An action without its cue: what the route-sequence check needs. */
export type DemoSequenceAction =
  | { action: 'navigate'; route: string }
  | { action: 'inspect'; target: string }
  | { action: 'type'; target: string; value: string };

function object(value: unknown, where: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${where} must be an object.`);
  return value as Record<string, unknown>;
}
function keys(value: Record<string, unknown>, where: string, required: string[], optional: string[] = []): void {
  const missing = required.filter(key => value[key] === undefined);
  if (missing.length) throw new Error(`${where} is missing ${missing.join(', ')}.`);
  const unknown = Object.keys(value).filter(key => !required.includes(key) && !optional.includes(key));
  if (unknown.length) throw new Error(`${where} has unsupported field(s): ${unknown.join(', ')}.`);
}
function text(value: unknown, where: string, limit: number, empty = false): string {
  if (typeof value !== 'string') throw new Error(`${where} must be text.`);
  if (!empty && !value.trim()) throw new Error(`${where} must not be empty.`);
  if (value.length > limit) throw new Error(`${where} is ${value.length} characters; the limit is ${limit}.`);
  return value;
}
function identifier(value: unknown, where: string): string {
  if (typeof value !== 'string' || !APP_DEMO_ID.test(value)) {
    throw new Error(`${where} must be lowercase letters, digits and hyphens (1–64 characters, starting with a letter or digit).`);
  }
  return value;
}

/** Local origins need no approval; an https origin needs the presenter's approval in Athena Desktop. */
export function demoOriginKind(origin: string): 'local' | 'https' {
  let url: URL;
  try { url = new URL(origin); } catch { throw new Error('app.origin must be an absolute origin such as http://localhost:5173.'); }
  if (url.origin !== origin) throw new Error('app.origin must be an exact origin with no path or trailing slash, such as http://localhost:5173.');
  if (url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1') && url.port) return 'local';
  if (url.protocol === 'https:' && url.hostname) return 'https';
  throw new Error('app.origin must be http://localhost:<port>, http://127.0.0.1:<port> or an https:// origin.');
}

/** The pathname and declared query parameters a page must have to be on this route. */
export function demoRouteMatch(path: string): { pathname: string; params: Array<[string, string]> } {
  const url = new URL(path, 'http://route.invalid');
  return { pathname: url.pathname, params: [...url.searchParams.entries()] };
}

function routePath(value: unknown, where: string): string {
  const path = text(value, where, DEMO_PACKAGE_LIMITS.path);
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('#') || /\s/.test(path)) {
    throw new Error(`${where} must be a path starting with / (no origin, fragment or spaces).`);
  }
  const url = new URL(path, 'http://route.invalid');
  if (url.origin !== 'http://route.invalid') throw new Error(`${where} must stay on the application origin.`);
  return path;
}

/** One navigate, inspect or type action; `required` and `optional` name the extra fields its file allows. */
function sequenceEntry(entry: Record<string, unknown>, at: string, required: string[] = [], optional: string[] = []): DemoSequenceAction {
  if (entry.action === 'navigate') {
    keys(entry, at, ['action', 'route', ...required], optional);
    return { action: 'navigate', route: identifier(entry.route, `${at}.route`) };
  }
  if (entry.action === 'inspect') {
    keys(entry, at, ['action', 'target', ...required], optional);
    return { action: 'inspect', target: identifier(entry.target, `${at}.target`) };
  }
  if (entry.action === 'type') {
    keys(entry, at, ['action', 'target', 'value', ...required], optional);
    return { action: 'type', target: identifier(entry.target, `${at}.target`), value: text(entry.value, `${at}.value`, APP_DEMO_VALUE_LIMIT, true) };
  }
  throw new Error(`${at}.action must be navigate, inspect or type.`);
}

/** Text-based location: `text` with at most one scope, and `first` for repeated text. */
function targetLocator(target: Record<string, unknown>, where: string): Pick<DemoTarget, 'text' | 'within' | 'withinLabel' | 'inDialog' | 'first'> {
  const scopes = (['within', 'withinLabel', 'inDialog'] as const).filter(key => target[key] !== undefined);
  if (scopes.length > 1) throw new Error(`${where} may use only one of within, withinLabel or inDialog.`);
  if (target.text === undefined) {
    if (scopes.length || target.first !== undefined) throw new Error(`${where} needs "text" to use within, withinLabel, inDialog or first.`);
    return {};
  }
  if (target.inDialog !== undefined && target.inDialog !== true) throw new Error(`${where}.inDialog must be true when present.`);
  if (target.first !== undefined && target.first !== true) throw new Error(`${where}.first must be true when present.`);
  return {
    text: text(target.text, `${where}.text`, DEMO_PACKAGE_LIMITS.locatorText),
    ...(target.within !== undefined ? { within: identifier(target.within, `${where}.within`) } : {}),
    ...(target.withinLabel !== undefined ? { withinLabel: text(target.withinLabel, `${where}.withinLabel`, DEMO_PACKAGE_LIMITS.label) } : {}),
    ...(target.inDialog === true ? { inDialog: true as const } : {}),
    ...(target.first === true ? { first: true as const } : {}),
  };
}

export function parseDemoManifest(value: unknown): DemoManifest {
  const data = object(value, 'manifest.json');
  keys(data, 'manifest.json', ['schema', 'app', 'start', 'routes', 'targets'], ['setup']);
  if (data.schema !== DEMO_MANIFEST_SCHEMA) throw new Error(`manifest.json schema must be "${DEMO_MANIFEST_SCHEMA}".`);
  const app = object(data.app, 'manifest.json app');
  keys(app, 'manifest.json app', ['id', 'name', 'origin']);
  const origin = text(app.origin, 'app.origin', DEMO_PACKAGE_LIMITS.origin);
  demoOriginKind(origin);
  const start = object(data.start, 'manifest.json start');
  keys(start, 'manifest.json start', ['route']);
  if (!Array.isArray(data.routes) || !data.routes.length || data.routes.length > DEMO_PACKAGE_LIMITS.routes) {
    throw new Error(`manifest.json routes must list 1–${DEMO_PACKAGE_LIMITS.routes} routes.`);
  }
  if (!Array.isArray(data.targets) || !data.targets.length || data.targets.length > DEMO_PACKAGE_LIMITS.targets) {
    throw new Error(`manifest.json targets must list 1–${DEMO_PACKAGE_LIMITS.targets} targets.`);
  }
  const routes = data.routes.map((item, index): DemoRoute => {
    const where = `routes[${index}]`;
    const route = object(item, where);
    keys(route, where, ['id', 'label', 'path', 'ready']);
    return { id: identifier(route.id, `${where}.id`), label: text(route.label, `${where}.label`, DEMO_PACKAGE_LIMITS.label),
      path: routePath(route.path, `${where}.path`), ready: identifier(route.ready, `${where}.ready`) };
  });
  const routeIds = new Set<string>();
  for (const route of routes) {
    if (routeIds.has(route.id)) throw new Error(`Route id "${route.id}" is used more than once.`);
    routeIds.add(route.id);
  }
  const knownRoute = (id: string, where: string): string => {
    if (!routeIds.has(id)) throw new Error(`${where} refers to unknown route "${id}".`);
    return id;
  };
  const targets = data.targets.map((item, index): DemoTarget => {
    const where = `targets[${index}]`;
    const target = object(item, where);
    if (typeof target.kind !== 'string' || !DEMO_TARGET_KINDS.some(kind => kind === target.kind)) {
      throw new Error(`${where}.kind must be one of ${DEMO_TARGET_KINDS.join(', ')}.`);
    }
    const kind = target.kind as DemoTargetKind;
    const valued = kind === 'search' || kind === 'choose';
    keys(target, where, ['id', 'label', 'kind', 'description', ...(kind === 'link' ? ['to'] : []), ...(valued ? ['values'] : [])],
      ['route', 'text', 'within', 'withinLabel', 'inDialog', 'first', ...(kind === 'button' ? ['to', 'after', 'doneWhen'] : [])]);
    if (kind === 'button' && (target.to === undefined) === (target.after === undefined)) {
      throw new Error(`${where} is a button: give either "to" (the route its click opens) or "after" (the target its click reveals, or "${DEMO_BUTTON_GONE}" when the click removes it).`);
    }
    if (target.doneWhen !== undefined && target.to !== undefined) {
      throw new Error(`${where}.doneWhen is only for a button whose result stays on its page ("after"), not one that opens a route.`);
    }
    let values: string[] | undefined;
    if (valued) {
      if (!Array.isArray(target.values) || !target.values.length || target.values.length > DEMO_PACKAGE_LIMITS.values) {
        throw new Error(`${where}.values must list 1–${DEMO_PACKAGE_LIMITS.values} exact strings.`);
      }
      values = target.values.map((entry, position) => text(entry, `${where}.values[${position}]`, APP_DEMO_VALUE_LIMIT, true));
      if (new Set(values).size !== values.length) throw new Error(`${where}.values must not repeat a value.`);
    }
    const id = identifier(target.id, `${where}.id`);
    if (id === DEMO_BUTTON_GONE) throw new Error(`${where}.id "${DEMO_BUTTON_GONE}" is reserved for buttons that remove themselves.`);
    return {
      id, label: text(target.label, `${where}.label`, DEMO_PACKAGE_LIMITS.label), kind,
      description: text(target.description, `${where}.description`, DEMO_PACKAGE_LIMITS.description),
      ...(target.route !== undefined ? { route: knownRoute(identifier(target.route, `${where}.route`), `${where}.route`) } : {}),
      ...(target.to !== undefined ? { to: knownRoute(identifier(target.to, `${where}.to`), `${where}.to`) } : {}),
      ...(target.after !== undefined ? { after: target.after === DEMO_BUTTON_GONE ? DEMO_BUTTON_GONE : identifier(target.after, `${where}.after`) } : {}),
      ...(target.doneWhen !== undefined ? { doneWhen: identifier(target.doneWhen, `${where}.doneWhen`) } : {}),
      ...(values ? { values } : {}),
      ...targetLocator(target, where),
    };
  });
  const targetIds = new Map<string, DemoTarget>();
  for (const target of targets) {
    if (targetIds.has(target.id)) throw new Error(`Target id "${target.id}" is used more than once.`);
    targetIds.set(target.id, target);
  }
  for (const target of targets) {
    if (target.doneWhen !== undefined) {
      const shown = targetIds.get(target.doneWhen);
      if (!shown) throw new Error(`Target "${target.id}" doneWhen refers to unknown target "${target.doneWhen}".`);
      if (shown.id === target.id) throw new Error(`Target "${target.id}" doneWhen must name the target its result shows, not the button itself.`);
      if (shown.route !== undefined && target.route !== undefined && shown.route !== target.route) {
        throw new Error(`Target "${target.id}" doneWhen names "${shown.id}" on another route; it must be on the button's page.`);
      }
    }
    if (target.after === undefined || target.after === DEMO_BUTTON_GONE) continue;
    const revealed = targetIds.get(target.after);
    if (!revealed) throw new Error(`Target "${target.id}" after refers to unknown target "${target.after}".`);
    if (revealed.id === target.id) throw new Error(`Target "${target.id}" cannot reveal itself; use "${DEMO_BUTTON_GONE}" when its click removes it.`);
    if (revealed.route !== undefined && target.route !== undefined && revealed.route !== target.route) {
      throw new Error(`Target "${target.id}" reveals "${revealed.id}" on another route; a button that changes page uses "to".`);
    }
  }
  for (const route of routes) {
    const ready = targetIds.get(route.ready);
    if (!ready) throw new Error(`Route "${route.id}" ready target "${route.ready}" is not a declared target.`);
    if (ready.route !== undefined && ready.route !== route.id) throw new Error(`Route "${route.id}" ready target "${route.ready}" belongs to route "${ready.route}".`);
  }
  let setup: DemoSequenceAction[] | undefined;
  if (data.setup !== undefined) {
    if (!Array.isArray(data.setup) || !data.setup.length || data.setup.length > DEMO_PACKAGE_LIMITS.setup) {
      throw new Error(`manifest.json setup must list 1–${DEMO_PACKAGE_LIMITS.setup} actions.`);
    }
    setup = data.setup.map((item, index) => sequenceEntry(object(item, `setup[${index}]`), `setup[${index}]`));
  }
  const manifest: DemoManifest = {
    schema: DEMO_MANIFEST_SCHEMA,
    app: { id: identifier(app.id, 'app.id'), name: text(app.name, 'app.name', DEMO_PACKAGE_LIMITS.appName), origin },
    start: { route: knownRoute(identifier(start.route, 'start.route'), 'start.route') },
    routes, targets,
    ...(setup ? { setup } : {}),
  };
  if (setup) validateAppDemoSequence(manifest, setup, index => `setup[${index}]`);
  return manifest;
}

const SECTION_PREFIX = '## ';
const FORBIDDEN_LINES: Array<[RegExp, string]> = [
  [/^\s*(?:[-*+]|\d+[.)])\s/, 'list items'],
  [/^\s*>/, 'quotes'],
  [/^\s*\|/, 'tables'],
  [/^\s*(?:```|~~~)/, 'code blocks'],
];

export function parseDemoScript(markdown: string): DemoScriptSection[] {
  if (typeof markdown !== 'string') throw new Error('script.md must be text.');
  if (markdown.length > DEMO_PACKAGE_LIMITS.scriptChars) throw new Error(`script.md exceeds ${DEMO_PACKAGE_LIMITS.scriptChars} characters.`);
  const sections: DemoScriptSection[] = [];
  let lines: string[] = [];
  const flush = (): void => {
    if (!lines.length) return;
    const paragraph = lines.join(' ');
    const section = sections.at(-1)!;
    if (paragraph.length > DEMO_PACKAGE_LIMITS.paragraph) {
      throw new Error(`script.md section "${section.title}" has a paragraph over ${DEMO_PACKAGE_LIMITS.paragraph} characters.`);
    }
    section.paragraphs.push(paragraph);
    lines = [];
  };
  for (const [index, raw] of markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n').entries()) {
    const line = raw.trim();
    const where = `script.md line ${index + 1}`;
    if (line.startsWith(SECTION_PREFIX)) {
      flush();
      if (sections.length >= DEMO_PACKAGE_LIMITS.sections) throw new Error(`script.md supports at most ${DEMO_PACKAGE_LIMITS.sections} sections.`);
      sections.push({ title: text(line.slice(SECTION_PREFIX.length).trim(), `${where} heading`, DEMO_PACKAGE_LIMITS.heading), paragraphs: [] });
      continue;
    }
    if (line.startsWith('#')) throw new Error(`${where}: only "## " section headings are allowed.`);
    if (!line) { if (sections.length) flush(); continue; }
    if (!sections.length) throw new Error(`${where}: spoken text must follow a "## " section heading.`);
    for (const [pattern, name] of FORBIDDEN_LINES) if (pattern.test(raw)) throw new Error(`${where}: ${name} are not allowed in spoken text.`);
    if (/<\/?[a-z][^>]*>/i.test(line)) throw new Error(`${where}: HTML is not allowed in spoken text.`);
    if (/!?\[[^\]]*\]\([^)]*\)/.test(line)) throw new Error(`${where}: links and images are not allowed in spoken text.`);
    lines.push(line);
  }
  flush();
  if (!sections.length) throw new Error('script.md needs at least one "## " section.');
  for (const section of sections) {
    if (!section.paragraphs.length) throw new Error(`script.md section "${section.title}" has no spoken text.`);
  }
  return sections;
}

/** Simulates the demo from the start route; every target must be on the page the demo will be showing. */
export function validateAppDemoSequence(manifest: DemoManifest, actions: DemoSequenceAction[], describe: (index: number) => string = index => `Action ${index + 1}`): void {
  const routes = new Set(manifest.routes.map(route => route.id));
  const targets = new Map(manifest.targets.map(target => [target.id, target]));
  let current = manifest.start.route;
  for (const [index, action] of actions.entries()) {
    const where = describe(index);
    if (action.action === 'navigate') {
      if (!routes.has(action.route)) throw new Error(`${where}: route "${action.route}" is not in the demo manifest.`);
      current = action.route;
      continue;
    }
    const target = targets.get(action.target);
    if (!target) throw new Error(`${where}: target "${action.target}" is not in the demo manifest.`);
    if (target.route !== undefined && target.route !== current) {
      throw new Error(`${where}: target "${target.id}" is on route "${target.route}", but the demo is on "${current}" at that point.`);
    }
    if (action.action === 'type') {
      if (target.kind !== 'search' && target.kind !== 'choose') {
        throw new Error(`${where}: only search and choose targets accept a value; "${target.id}" is a ${target.kind} target.`);
      }
      if (!target.values?.includes(action.value)) throw new Error(`${where}: "${action.value}" is not one of the declared values for "${target.id}".`);
      continue;
    }
    if (target.kind === 'link' || (target.kind === 'button' && target.to !== undefined)) current = target.to!;
    for (const [field, id] of [['reveals', target.after], ['shows its result with', target.doneWhen]] as const) {
      if (target.kind !== 'button' || id === undefined || id === DEMO_BUTTON_GONE) continue;
      const revealed = targets.get(id);
      if (revealed?.route !== undefined && revealed.route !== current) {
        throw new Error(`${where}: "${target.id}" ${field} "${revealed.id}", which is on route "${revealed.route}", but the demo is on "${current}".`);
      }
    }
  }
}

export function appDemoActionLabel(manifest: DemoManifest | null | undefined, action: DemoSequenceAction): string {
  if (action.action === 'navigate') return `Open ${manifest?.routes.find(route => route.id === action.route)?.label ?? action.route}`;
  const target = manifest?.targets.find(item => item.id === action.target);
  const label = target?.label ?? action.target;
  if (action.action === 'type') return target?.kind === 'choose' ? `Choose "${action.value}" in ${label}` : `Type "${action.value}" in ${label}`;
  switch (target?.kind) {
    case 'hover': return `Hover over ${label}`;
    case 'link': return `Open ${label}`;
    case 'tab': return `Select ${label}`;
    case 'disclosure': return `Expand ${label}`;
    case 'dismiss': return `Close ${label}`;
    case 'button': return `Click ${label}`;
    default: return `Point at ${label}`;
  }
}

function phraseLocation(section: DemoScriptSection, phrase: string): CuePosition | undefined {
  let match: CuePosition | undefined;
  for (const [index, paragraph] of section.paragraphs.entries()) {
    const offset = paragraph.indexOf(phrase);
    if (offset < 0) continue;
    if (match || offset !== paragraph.lastIndexOf(phrase)) return undefined;
    match = { index, offset };
  }
  return match;
}

export function parseDemoPlan(value: unknown, manifest: DemoManifest, script: DemoScriptSection[]): DemoPlan {
  const data = object(value, 'plan.json');
  keys(data, 'plan.json', ['schema', 'app', 'title', 'sections']);
  if (data.schema !== DEMO_PLAN_SCHEMA) throw new Error(`plan.json schema must be "${DEMO_PLAN_SCHEMA}".`);
  if (data.app !== manifest.app.id) throw new Error(`plan.json app must equal manifest app.id "${manifest.app.id}".`);
  const title = text(data.title, 'plan.json title', DEMO_PACKAGE_LIMITS.title);
  if (!Array.isArray(data.sections) || data.sections.length !== script.length) {
    throw new Error(`plan.json must list exactly ${script.length} section(s), matching the "## " headings in script.md.`);
  }
  let total = 0;
  const sequence: DemoSequenceAction[] = [];
  const labels: string[] = [];
  const sections = data.sections.map((item, sectionIndex) => {
    const where = `plan.json sections[${sectionIndex}]`;
    const section = object(item, where);
    keys(section, where, ['title'], ['directions', 'actions']);
    const spoken = script[sectionIndex]!;
    if (section.title !== spoken.title) throw new Error(`${where} title must be exactly "${spoken.title}" to match script.md.`);
    const directions = section.directions === undefined ? '' : text(section.directions, `${where}.directions`, SCRIPT_DIRECTION_LIMIT, true);
    const rawActions = section.actions ?? [];
    if (!Array.isArray(rawActions) || rawActions.length > DEMO_PACKAGE_LIMITS.sectionActions) {
      throw new Error(`${where}.actions must list at most ${DEMO_PACKAGE_LIMITS.sectionActions} actions.`);
    }
    total += rawActions.length;
    if (total > DEMO_PACKAGE_LIMITS.totalActions) throw new Error(`plan.json has more than ${DEMO_PACKAGE_LIMITS.totalActions} actions in total.`);
    let previous: CuePosition | undefined;
    const actions = rawActions.map((raw, actionIndex): DemoPlanAction => {
      const at = `${where}.actions[${actionIndex}]`;
      const entry = object(raw, at);
      const phrase = text(entry.phrase, `${at}.phrase`, DEMO_PACKAGE_LIMITS.phrase);
      const position = phraseLocation(spoken, phrase);
      if (!position) throw new Error(`${at}.phrase "${phrase}" must appear exactly once, in one paragraph of section "${spoken.title}".`);
      if (previous && compareCuePositions(position, previous) < 0) throw new Error(`${at}.phrase "${phrase}" comes before the previous action's phrase; list actions in narration order.`);
      previous = position;
      const note = entry.note === undefined ? undefined : text(entry.note, `${at}.note`, APP_DEMO_NOTE_LIMIT);
      const action = { ...sequenceEntry(entry, at, ['phrase'], ['note']), phrase, ...(note !== undefined ? { note } : {}) };
      sequence.push(sequenceAction(action));
      labels.push(at);
      return action;
    });
    return { title: spoken.title, directions, actions };
  });
  validateAppDemoSequence(manifest, sequence, index => labels[index]!);
  return { title, sections };
}

/** Reads every section's saved walkthrough; an imported Script may hold only plans for its own application. */
export function scriptAppDemoSequence(manifest: DemoManifest, sections: VisualScriptBlock[],
  replace?: { sectionId: string; actions: AppDemoAction[] }): Array<{ sectionId: string; actions: AppDemoAction[] }> {
  return sections.filter(section => section.props?.scriptSection).flatMap(section => {
    if (replace && section.id === replace.sectionId) return [{ sectionId: section.id, actions: replace.actions }];
    const demo = readScriptDemo(section);
    if (!demo) return [];
    if (demo.version !== APP_DEMO_VERSION) throw new Error('This Script mixes Turnaround cues with an imported application demo. Remove one before presenting.');
    if (demo.app !== manifest.app.id) throw new Error(`A section's walkthrough belongs to "${demo.app}", not "${manifest.app.id}".`);
    return [{ sectionId: section.id ?? '', actions: demo.actions }];
  });
}

export function validateScriptAppDemo(manifest: DemoManifest, sections: VisualScriptBlock[],
  replace?: { sectionId: string; actions: AppDemoAction[] }): void {
  const plans = scriptAppDemoSequence(manifest, sections, replace);
  const flat = plans.flatMap((plan, planIndex) => plan.actions.map((action, actionIndex) => ({ action, where: `Section ${planIndex + 1} action ${actionIndex + 1}` })));
  if (flat.length > DEMO_PACKAGE_LIMITS.totalActions) throw new Error(`A presentation supports at most ${DEMO_PACKAGE_LIMITS.totalActions} walkthrough actions.`);
  validateAppDemoSequence(manifest, flat.map(({ action }) => sequenceAction(action)), index => flat[index]!.where);
}

export function sequenceAction(action: DemoSequenceAction): DemoSequenceAction {
  return action.action === 'navigate' ? { action: 'navigate', route: action.route }
    : action.action === 'inspect' ? { action: 'inspect', target: action.target }
    : { action: 'type', target: action.target, value: action.value };
}

const TEXT_STYLE = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' } as const;

/**
 * Validates the three package files and builds the new Script note's blocks: a title heading, then one demo section
 * per "## " heading with its spoken paragraphs, presenter directions and anchored v4 walkthrough.
 */
export function buildDemoPackageNote(files: { manifest: unknown; script: unknown; plan: unknown },
  newId: () => string = () => globalThis.crypto.randomUUID()): { title: string; manifest: DemoManifest; blocks: VisualScriptBlock[]; sections: number; actions: number } {
  let totalBytes = 0;
  for (const [name, value] of [['manifest.json', files.manifest], ['script.md', files.script], ['plan.json', files.plan]] as const) {
    if (typeof value !== 'string') throw new Error(`${name} must be text.`);
    totalBytes += new TextEncoder().encode(value).byteLength;
    if (totalBytes > DEMO_PACKAGE_LIMITS.totalBytes) throw new Error('The unzipped demo package is larger than 1 MB.');
  }
  const json = (value: unknown, name: string, limit: number): unknown => {
    if (typeof value !== 'string') throw new Error(`${name} must be text.`);
    if (value.length > limit) throw new Error(`${name} exceeds ${limit} characters.`);
    try { return JSON.parse(value.replace(/^\uFEFF/, '')); }
    catch (error) { throw new Error(`${name} is not valid JSON: ${error instanceof Error ? error.message : 'parse error'}.`); }
  };
  const manifest = parseDemoManifest(json(files.manifest, 'manifest.json', DEMO_PACKAGE_LIMITS.manifestChars));
  if (typeof files.script !== 'string') throw new Error('script.md must be text.');
  const script = parseDemoScript(files.script);
  const plan = parseDemoPlan(json(files.plan, 'plan.json', DEMO_PACKAGE_LIMITS.planChars), manifest, script);
  const inline = (value: string): unknown[] => [{ type: 'text', text: value, styles: {} }];
  const blocks: VisualScriptBlock[] = [{ id: newId(), type: 'heading',
    props: { ...TEXT_STYLE, level: 1, isToggleable: false }, content: inline(plan.title), children: [] }];
  for (const [index, section] of plan.sections.entries()) {
    const heading: VisualScriptBlock = { id: newId(), type: 'heading',
      props: { ...TEXT_STYLE, level: 2, isToggleable: false, scriptSection: true, scriptDirection: section.directions,
        scriptVisuals: '', scriptDemo: '', scriptKind: 'demo', scriptTheme: '', scriptLocked: false, scriptPace: 0 },
      content: inline(section.title),
      children: script[index]!.paragraphs.map(paragraph => ({ id: newId(), type: 'paragraph', props: { ...TEXT_STYLE }, content: inline(paragraph), children: [] })) };
    if (section.actions.length) {
      heading.props!.scriptDemo = JSON.stringify(scriptAppDemoFromPhrases(heading, manifest.app.id, section.actions));
    }
    blocks.push(heading);
  }
  blocks.push({ id: newId(), type: 'paragraph', props: { ...TEXT_STYLE }, content: [], children: [] });
  return { title: plan.title, manifest, blocks, sections: plan.sections.length,
    actions: plan.sections.reduce((sum, section) => sum + section.actions.length, 0) };
}
