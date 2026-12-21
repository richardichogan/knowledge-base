import { BrowserWindow, screen, type WebContents } from 'electron';
import { createHash } from 'node:crypto';
import { classifyUrl } from './navigation';
import {
  APP_DEMO_BUTTON_GONE, appDemoRouteMatches, type AppDemoLocator, type AppDemoRoute, type AppDemoSetupAction, type AppDemoTarget,
  type AppDemoTargetKind, type AppDemoTimedAction, type PresentationAppDemo,
} from './elgatoProtocol';

export interface AppDemoBox { left: number; top: number; width: number; height: number }

/** What the page reports about a target; `problem` means it breaks its kind's rules and must not be touched. */
export interface AppDemoElement {
  x: number; y: number;
  problem?: string;
  /** tab selected, disclosure open, search field focused. */
  done?: boolean;
  /** Resolved href of a link target. */
  href?: string;
  /** A search field's text, or the option a dropdown shows. */
  value?: string;
  /** The area the info overlay rings. */
  box?: AppDemoBox;
  /** How many visible elements match the target. */
  count?: number;
  /** A text locator without `first` matched this many elements, so nothing was chosen. */
  ambiguous?: number;
  /** A button or dropdown that is visible but disabled. */
  blocked?: true;
  /** Visible, but another element is on top of it at the click position. */
  covered?: true;
  /** A dropdown whose list is open. */
  expanded?: boolean;
  /** The id of the list a dropdown opens. */
  controls?: string;
}

/**
 * Runs inside the demo page (serialised with toString), so it must stay self-contained.
 * Desktop enforces the kind rules in docs/athena-demo-package.md here, whatever the manifest says.
 * Without `spec.text` the target is the element marked data-demo-id="id"; with it, the visible text or accessible name.
 */
export function locateAppDemoElement(id: string, kind: AppDemoTargetKind, scroll: boolean, spec?: AppDemoLocator | null): AppDemoElement | null {
  const visible = (el: Element): boolean => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (!(rect.width > 1 && rect.height > 1) || style.visibility === 'hidden' || style.display === 'none') return false;
    let opacity = 1;
    for (let node: Element | null = el; node; node = node.parentElement ?? null) {
      const value = parseFloat(getComputedStyle(node).opacity);
      if (!Number.isNaN(value)) opacity *= value;
    }
    return opacity > 0.05;
  };
  const disabledOf = (el: Element): boolean => el.getAttribute('aria-disabled') === 'true' || (el as Element & { disabled?: unknown }).disabled === true;
  const interactive = 'button, a[href], input, select, textarea, summary, [role="button"], [role="tab"], [role="combobox"], [role="option"], '
    + '[role="link"], [role="menuitem"], [role="checkbox"], [role="radio"], [role="switch"]';
  const norm = (text: string): string => text.replace(/\s+/g, ' ').trim();
  const skipped = (el: Element): boolean => ['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT'].includes(el.tagName) || el.localName === 'svg'
    || el.getAttribute('aria-hidden') === 'true' || (el.id ?? '').startsWith('athena-demo-');
  /** Reads an element's text; anything longer than `limit` characters (ignoring spaces) reads as a value no text can equal. */
  const reader = (limit: number): ((el: Element) => string) => {
    const over = '\u0000'.repeat(limit + 1);
    const memo = new Map<Element, string>();
    const read = (el: Element): string => {
      const known = memo.get(el);
      if (known !== undefined) return known;
      let text = '';
      let count = 0;
      for (const child of Array.from(el.childNodes)) {
        let part: string;
        if (child.nodeType === 3) part = child.textContent ?? '';
        else if (child.nodeType === 1 && !skipped(child as Element)) {
          const inner = read(child as Element);
          if (inner === over) { memo.set(el, over); return over; }
          part = ` ${inner} `;
        } else continue;
        text += part;
        count += part.replace(/\s/g, '').length;
        if (count > limit) { memo.set(el, over); return over; }
      }
      const result = norm(text);
      memo.set(el, result);
      return result;
    };
    return read;
  };

  let marked: Element;
  let pick: Element;
  let count: number;
  if (!spec?.text) {
    const all = Array.from(document.querySelectorAll('[data-demo-id]')).filter(el => el.getAttribute('data-demo-id') === id && visible(el));
    const first = all[0];
    if (!first) return null;
    marked = first; pick = first; count = all.length;
  } else {
    const want = norm(spec.text);
    const read = reader(want.length);
    const named = reader(400);
    const hidden = '[aria-hidden="true"], [id^="athena-demo-"]';
    let scope: Element | null = document.body;
    if (spec.within !== undefined) {
      scope = Array.from(document.querySelectorAll('[data-demo-id]')).find(el => el.getAttribute('data-demo-id') === spec.within && visible(el)) ?? null;
    } else if (spec.withinLabel !== undefined) {
      const label = norm(spec.withinLabel);
      scope = Array.from(document.querySelectorAll('[aria-label]')).find(el => norm(el.getAttribute('aria-label') ?? '') === label && visible(el)) ?? null;
    } else if (spec.inDialog) {
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open], [aria-modal="true"]')).filter(visible);
      const innermost = dialogs.filter(el => !dialogs.some(other => other !== el && el.contains(other)));
      scope = innermost[innermost.length - 1] ?? null;
    }
    if (!scope) return null;
    const area = scope;
    const names = (el: Element): string[] => {
      const list = [named(el)];
      const refs = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
        .map(ref => document.getElementById(ref)).filter((ref): ref is HTMLElement => !!ref).map(ref => named(ref));
      list.push(...refs);
      if (refs.length > 1) list.push(norm(refs.join(' ')));
      const label = el.getAttribute('aria-label');
      if (label) list.push(norm(label));
      const labels = (el as Element & { labels?: ArrayLike<Element> | null }).labels;
      if (labels) for (const item of Array.from(labels)) list.push(named(item));
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') list.push(norm(el.getAttribute('placeholder') ?? ''));
      if (el.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes((el as HTMLInputElement).type)) list.push(norm((el as HTMLInputElement).value));
      return list;
    };
    // Controls whose accessible name contains the text, and elements whose own text is exactly it, merged in page order.
    const found = new Map<Element, Element>();
    for (const el of Array.from(area.querySelectorAll(interactive))) {
      if (!el.closest(hidden) && names(el).some(name => name.includes(want)) && visible(el)) found.set(el, el);
    }
    for (const el of Array.from(area.querySelectorAll('*'))) {
      if (read(el) !== want || skipped(el) || el.closest('svg') || el.closest(hidden)) continue;
      if (Array.from(el.children).some(child => !skipped(child) && read(child) === want) || !visible(el)) continue;
      const labelled = el.tagName === 'LABEL' ? (el as HTMLLabelElement).control : null;
      const control = labelled ?? el.closest(interactive);
      const owned = !!control && area.contains(control);
      let owner: Element = el;
      if (kind === 'point') { if (owned && found.has(control!)) owner = control!; }
      else if (owned) owner = control!;
      else if (kind !== 'hover') continue;
      const existing = found.get(owner);
      if (existing === undefined || existing === owner) found.set(owner, el);
    }
    const ordered = Array.from(found.entries()).sort(([a], [b]) => (a === b ? 0 : a.compareDocumentPosition(b) & 4 ? -1 : 1));
    if (!ordered.length) return null;
    if (ordered.length > 1 && !spec.first) return { x: 0, y: 0, ambiguous: ordered.length, count: ordered.length };
    const choice = (kind === 'button' || kind === 'choose' ? ordered.find(([el]) => !disabledOf(el)) : undefined) ?? ordered[0]!;
    marked = choice[0]; pick = choice[1]; count = ordered.length;
  }

  let node: Element = marked;
  let problem = '';
  if (kind === 'link') {
    const link = marked.closest('a[href]');
    if (link instanceof HTMLAnchorElement) node = link; else problem = 'is not inside a link';
  } else if (kind === 'tab') {
    if (marked.getAttribute('role') !== 'tab') problem = 'is not a tab (role="tab")';
  } else if (kind === 'disclosure') {
    if (!(marked instanceof HTMLButtonElement && marked.hasAttribute('aria-expanded')) && marked.tagName !== 'SUMMARY') {
      problem = 'is not a disclosure button (aria-expanded) or summary';
    }
  } else if (kind === 'dismiss') {
    if (!(marked instanceof HTMLButtonElement) || marked.type !== 'button' || marked.closest('form') || marked.form) {
      problem = 'is not a close button outside a form';
    }
  } else if (kind === 'search') {
    const field = marked instanceof HTMLInputElement ? marked : null;
    const searchable = !!field && (field.type === 'text' || field.type === 'search' || field.getAttribute('role') === 'searchbox');
    if (!searchable || field!.disabled || field!.readOnly) problem = 'is not an enabled text or search field';
  } else if (kind === 'button') {
    if (!(marked instanceof HTMLButtonElement) && !['button', 'menuitem'].includes(marked.getAttribute('role') ?? '')) problem = 'is not a button';
  } else if (kind === 'choose') {
    if (marked.tagName === 'SELECT') problem = 'is a native select, which the demo cannot open; mark the custom dropdown instead';
    else {
      const trigger = marked.getAttribute('role') === 'combobox' || marked.hasAttribute('aria-haspopup') || marked.tagName === 'BUTTON' ? marked
        : Array.from(marked.querySelectorAll('[role="combobox"], [aria-haspopup]')).find(visible) ?? null;
      if (trigger) node = trigger; else problem = 'is not a dropdown';
    }
  }
  if (!problem && (kind === 'tab' || kind === 'disclosure' || kind === 'dismiss') && disabledOf(node)) problem = 'is disabled';
  if (!problem && (kind === 'tab' || kind === 'disclosure' || kind === 'dismiss' || kind === 'button' || kind === 'choose')
    && node instanceof HTMLButtonElement && node.form && node.type !== 'button') problem = 'would submit or reset a form';
  if (problem) return { x: 0, y: 0, problem };

  const details: AppDemoElement = { x: 0, y: 0, count };
  if (kind === 'tab') details.done = marked.getAttribute('aria-selected') === 'true';
  else if (kind === 'disclosure') {
    details.done = marked.tagName === 'SUMMARY' ? !!(marked.parentElement as HTMLDetailsElement | null)?.open : marked.getAttribute('aria-expanded') === 'true';
  } else if (kind === 'search') details.done = marked === document.activeElement;
  if (node instanceof HTMLAnchorElement) details.href = node.href;
  if (marked instanceof HTMLInputElement) details.value = marked.value;
  if (kind === 'choose') {
    details.value = node.tagName === 'INPUT' ? norm((node as HTMLInputElement).value) : reader(1000)(node);
    details.expanded = node.getAttribute('aria-expanded') === 'true';
    const controls = node.getAttribute('aria-controls');
    if (controls) details.controls = controls;
  }

  let aim: Element = node.contains(pick) ? pick : node;
  const tall = node.getBoundingClientRect().height > innerHeight / 2;
  if (kind === 'point' && tall && aim === node) {
    const heading = Array.from(node.querySelectorAll('h1, h2, h3, h4, h5, h6')).find(visible);
    if (heading) aim = heading;
  }
  if (scroll) aim.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const rect = aim.getBoundingClientRect();
  const x = Math.round(Math.min(Math.max(rect.left + rect.width / 2, 4), innerWidth - 4));
  const y = Math.round(Math.min(Math.max(rect.top + Math.min(rect.height / 2, innerHeight / 3), 4), innerHeight - 4));
  const ringed = (tall ? aim : node).getBoundingClientRect();
  const box: AppDemoBox = { left: Math.round(ringed.left), top: Math.round(ringed.top), width: Math.round(ringed.width), height: Math.round(ringed.height) };
  if ((kind === 'button' || kind === 'choose') && disabledOf(node)) return { ...details, x, y, box, blocked: true };
  const hit = document.elementFromPoint(x, y);
  if (!hit || !(node === hit || node.contains(hit))) return { ...details, x, y, box, covered: true };
  if (kind !== 'point' && kind !== 'hover') {
    const control = hit.closest(interactive);
    if (control && control !== node && node.contains(control)) return { x, y, problem: 'contains a different interactive control at the click position' };
  }
  return { ...details, x, y, box };
}

/** Runs inside the demo page: finds the open dropdown option whose text is exactly `value`. */
export function locateAppDemoOption(value: string, controls: string | null, scroll: boolean): AppDemoElement | null {
  const norm = (text: string): string => text.replace(/\s+/g, ' ').trim();
  const visible = (el: Element): boolean => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (!(rect.width > 1 && rect.height > 1) || style.visibility === 'hidden' || style.display === 'none') return false;
    let opacity = 1;
    for (let node: Element | null = el; node; node = node.parentElement ?? null) {
      const level = parseFloat(getComputedStyle(node).opacity);
      if (!Number.isNaN(level)) opacity *= level;
    }
    return opacity > 0.05;
  };
  const read = (el: Element): string => {
    let text = '';
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 3) text += child.textContent ?? '';
      else if (child.nodeType === 1) {
        const inner = child as Element;
        if (inner.localName !== 'svg' && inner.getAttribute('aria-hidden') !== 'true') text += ` ${read(inner)} `;
      }
    }
    return norm(text);
  };
  const want = norm(value);
  const list = controls ? document.getElementById(controls) : null;
  const root: ParentNode = list && visible(list) ? list : document;
  const options = Array.from(root.querySelectorAll('[role="option"]'))
    .filter(el => !el.closest('[aria-hidden="true"]') && read(el) === want && visible(el));
  const option = options[0];
  if (!option) return null;
  if (options.length > 1) return { x: 0, y: 0, ambiguous: options.length, count: options.length };
  if (option.getAttribute('aria-disabled') === 'true') return { x: 0, y: 0, problem: 'is unavailable' };
  if (scroll) option.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
  const rect = option.getBoundingClientRect();
  const x = Math.round(Math.min(Math.max(rect.left + rect.width / 2, 4), innerWidth - 4));
  const y = Math.round(Math.min(Math.max(rect.top + rect.height / 2, 4), innerHeight - 4));
  const box: AppDemoBox = { left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) };
  const hit = document.elementFromPoint(x, y);
  if (!hit || !(option === hit || option.contains(hit))) return { x, y, box, count: 1, covered: true };
  return { x, y, box, count: 1 };
}

/** Runs inside the demo page: the same visible cursor the Turnaround demo uses. */
export function moveAppDemoCursor(x: number, y: number): void {
  let cursor = document.getElementById('athena-demo-cursor');
  if (!cursor) {
    cursor = document.createElement('div');
    cursor.id = 'athena-demo-cursor';
    Object.assign(cursor.style, { position: 'fixed', zIndex: '2147483647', pointerEvents: 'none', width: '18px', height: '18px',
      border: '3px solid white', borderRadius: '50%', background: '#0f62fe', boxShadow: '0 0 0 3px #161616',
      transition: 'left 500ms ease, top 500ms ease', left: '24px', top: '24px' });
    document.body.appendChild(cursor);
  }
  const shown = cursor;
  requestAnimationFrame(() => { shown.style.left = `${x - 9}px`; shown.style.top = `${y - 9}px`; });
}

/** Runs inside the demo page: rings the target and shows the cue's note as a caption the audience can read. */
export function showAppDemoNote(note: string | null, box: AppDemoBox | null): void {
  document.getElementById('athena-demo-ring')?.remove();
  if (box) {
    const ring = document.createElement('div');
    ring.id = 'athena-demo-ring';
    Object.assign(ring.style, { position: 'fixed', pointerEvents: 'none', zIndex: '2147483646', boxSizing: 'border-box',
      left: `${box.left - 6}px`, top: `${box.top - 6}px`, width: `${box.width + 12}px`, height: `${box.height + 12}px`,
      border: '2px solid #3ddbd9', borderRadius: '4px', boxShadow: '0 0 0 4px rgba(61, 219, 217, 0.25)' });
    document.body.appendChild(ring);
  }
  let caption = document.getElementById('athena-demo-note');
  if (note === null) { caption?.remove(); return; }
  if (!caption) {
    caption = document.createElement('div');
    caption.id = 'athena-demo-note';
    caption.setAttribute('role', 'status');
    document.body.appendChild(caption);
  }
  const low = !!box && box.top + box.height > innerHeight * 0.65;
  Object.assign(caption.style, { position: 'fixed', left: '50%', transform: 'translateX(-50%)', top: low ? '24px' : '', bottom: low ? '' : '24px',
    maxWidth: 'min(720px, calc(100vw - 32px))', boxSizing: 'border-box', padding: '12px 16px', borderRadius: '8px',
    background: '#161616', color: '#f4f4f4', border: '1px solid rgba(61, 219, 217, 0.25)',
    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)', font: "400 18px/1.4 'IBM Plex Sans', 'Segoe UI', system-ui, sans-serif",
    pointerEvents: 'none', zIndex: '2147483646' });
  caption.textContent = note;
}

/** Runs inside the demo page: removes the ring, and unless `ringOnly` the caption and setup curtain too. */
export function clearAppDemoOverlay(ringOnly: boolean): void {
  document.getElementById('athena-demo-ring')?.remove();
  if (ringOnly) return;
  document.getElementById('athena-demo-note')?.remove();
  document.getElementById('athena-demo-curtain')?.remove();
}

/** Runs inside the demo page: hides setup from the audience. Clicks and hit tests pass through it. */
export function coverAppDemo(text: string): void {
  let curtain = document.getElementById('athena-demo-curtain');
  if (!curtain) {
    curtain = document.createElement('div');
    curtain.id = 'athena-demo-curtain';
    curtain.setAttribute('role', 'status');
    Object.assign(curtain.style, { position: 'fixed', inset: '0', zIndex: '2147483645', pointerEvents: 'none', background: '#161616',
      color: '#f4f4f4', display: 'flex', alignItems: 'center', justifyContent: 'center',
      font: "400 20px/1.4 'IBM Plex Sans', 'Segoe UI', system-ui, sans-serif" });
    document.body.appendChild(curtain);
  }
  curtain.textContent = text;
}

const pause = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

/** Plays an imported application demo on a separate display, synchronised with the prompter. */
export class ManifestDemoOutput {
  private win: BrowserWindow | null = null;
  private demo: PresentationAppDemo | null = null;
  private completed = 0;
  private position = 0;
  private playing = false;
  private opening = false;
  private draining = false;
  private busy = false;
  private generation = 0;
  private displayId: number | null = null;

  constructor(private readonly failed: (message: string) => void) {}

  get isOpening(): boolean { return this.opening; }
  get isReady(): boolean { return !!this.win && !this.opening && !this.win.isDestroyed(); }
  get origin(): string | null { return this.win ? this.demo?.app.origin ?? null : null; }

  async open(displayId: number, prompterId: number | null, demo: PresentationAppDemo): Promise<void> {
    const display = screen.getAllDisplays().find(item => item.id === displayId);
    if (!display || display.id === screen.getPrimaryDisplay().id || display.id === prompterId) {
      throw new Error('Choose a demo display separate from the presenter and prompter.');
    }
    this.close();
    this.opening = true;
    const generation = this.generation;
    this.demo = demo;
    this.completed = 0;
    const partition = `persist:athena-app-demo-${createHash('sha256').update(demo.app.origin).digest('hex')}`;
    const win = new BrowserWindow({ ...display.bounds, frame: false, show: false, autoHideMenuBar: true,
      webPreferences: { partition, contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false } });
    this.win = win;
    this.displayId = display.id;
    this.guard(win.webContents, partition, demo.app.origin);
    win.on('closed', () => {
      if (this.win !== win) return;
      this.win = null; this.displayId = null; this.generation++; this.playing = false;
      this.opening = false;
      this.failed(`The ${demo.app.name} demo window closed. Reopen it before continuing.`);
    });
    const closed = (): Error => new Error(`The ${demo.app.name} demo window closed before it was ready. The script remains paused.`);
    try {
      const start = this.route(demo.start);
      const load = async (): Promise<void> => {
        await win.loadURL(demo.app.origin + start.path).catch(() => undefined);
        if (this.win !== win) throw new Error('Demo window was closed.');
        win.show();
        if (!await this.routeReady(win, generation, start, 60_000)) {
          if (this.win !== win || generation !== this.generation || win.isDestroyed()) throw closed();
          throw new Error(`${demo.app.name} did not show "${start.id}" within 60 seconds. The script remains paused; sign in if prompted, check the application is running at ${demo.app.origin} and reopen the demo.`);
        }
      };
      await load();
      if (demo.setup) {
        for (const step of demo.setup) {
          await this.cover(win, `Preparing the ${demo.app.name} demo…`);
          let finished: boolean;
          try {
            finished = await this.perform(win, step, generation, true);
          } catch (error) {
            if (this.win !== win || generation !== this.generation || win.isDestroyed()) throw closed();
            const reason = error instanceof Error ? error.message : 'A setup step failed.';
            throw new Error(`${demo.app.name} demo setup did not finish: ${reason} Check you are signed in to ${demo.app.name} with permission for this step, then open the demo again.`);
          }
          if (!finished) throw closed();
        }
        // Setup ends wherever its last step left the application; the audience starts from a fresh start route.
        await load();
      }
      this.opening = false;
      this.kick();
    } catch (error) {
      this.opening = false;
      // The thrown error explains the failure; the window's closed handler must not replace it with a generic message.
      if (this.win === win) { this.win = null; this.displayId = null; this.generation++; this.playing = false; }
      if (!win.isDestroyed()) win.close();
      throw error;
    }
  }

  async reset(prompterId: number | null): Promise<void> {
    if (!this.isReady || this.displayId === null || !this.demo) return;
    await this.open(this.displayId, prompterId, this.demo);
  }

  close(): void {
    this.generation++;
    this.playing = false;
    this.opening = false;
    this.draining = false;
    const win = this.win;
    this.win = null;
    this.displayId = null;
    if (win && !win.isDestroyed()) win.close();
  }

  displayChanged(display: Electron.Display, removed: boolean, prompterId: number | null): void {
    if (!this.win || display.id !== this.displayId) return;
    if (removed || display.id === screen.getPrimaryDisplay().id || display.id === prompterId) {
      this.close();
      this.failed('The demo display changed or disconnected. Choose a separate display and reopen the demo.');
    } else this.win.setBounds(display.bounds);
  }

  update(position: number, playing: boolean, ended = false): void {
    this.position = position;
    this.draining = ended && (this.playing || this.draining);
    this.playing = playing || this.draining;
    this.kick();
  }

  private kick(): void {
    const next = this.demo?.actions[this.completed];
    if (this.playing && this.win && !this.opening && !this.busy && next !== undefined && next.at <= this.position) void this.run();
  }

  private guard(contents: WebContents, partition: string, origin: string): void {
    const allowed = (url: string): boolean => ['athena', 'sign-in', 'blank'].includes(classifyUrl(url, origin));
    contents.setWindowOpenHandler(({ url }) => allowed(url)
      ? { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true,
        webPreferences: { partition, contextIsolation: true, sandbox: true, nodeIntegration: false } } }
      : { action: 'deny' });
    contents.on('did-create-window', child => this.guard(child.webContents, partition, origin));
    contents.on('will-navigate', (event, url) => { if (!allowed(url)) event.preventDefault(); });
    contents.on('will-attach-webview', event => event.preventDefault());
  }

  private route(id: string): AppDemoRoute {
    const route = this.demo?.routes.find(item => item.id === id);
    if (!route) throw new Error(`The demo route "${id}" is not in the imported manifest.`);
    return route;
  }

  private target(id: string): AppDemoTarget {
    const target = this.demo?.targets.find(item => item.id === id);
    if (!target) throw new Error(`The demo target "${id}" is not in the imported manifest.`);
    return target;
  }

  private url(win: BrowserWindow): URL {
    const url = new URL(win.webContents.getURL());
    if (url.origin !== this.demo?.app.origin) throw new Error(`The demo left ${this.demo?.app.name ?? 'the application'}. Sign in if prompted and reopen the demo.`);
    return url;
  }

  private script(target: AppDemoTarget, kind: AppDemoTargetKind, scroll: boolean): string {
    const spec: AppDemoLocator | null = target.text === undefined ? null : {
      text: target.text,
      ...(target.within !== undefined ? { within: target.within } : {}),
      ...(target.withinLabel !== undefined ? { withinLabel: target.withinLabel } : {}),
      ...(target.inDialog ? { inDialog: true as const } : {}),
      ...(target.first ? { first: true as const } : {}),
    };
    return `(${locateAppDemoElement.toString()})(${JSON.stringify(target.id)},${JSON.stringify(kind)},${scroll},${JSON.stringify(spec)})`;
  }

  /** A page that is navigating cannot run scripts; that reads as "not found yet" and the caller retries. */
  private locate(win: BrowserWindow, target: AppDemoTarget, scroll: boolean, kind: AppDemoTargetKind = target.kind): Promise<AppDemoElement | null> {
    this.url(win);
    return (win.webContents.executeJavaScript(this.script(target, kind, scroll), true) as Promise<AppDemoElement | null>).catch(() => null);
  }

  private option(win: BrowserWindow, value: string, controls: string | null, scroll: boolean): Promise<AppDemoElement | null> {
    this.url(win);
    return (win.webContents.executeJavaScript(`(${locateAppDemoOption.toString()})(${JSON.stringify(value)},${JSON.stringify(controls)},${scroll})`, true) as Promise<AppDemoElement | null>)
      .catch(() => null);
  }

  private async inPage(win: BrowserWindow, code: string): Promise<void> {
    if (win.isDestroyed()) return;
    try {
      await win.webContents.executeJavaScript(code, true);
    } catch {
      // The page is navigating; the next step finds its targets again.
    }
  }

  private cursor(win: BrowserWindow, x: number, y: number): Promise<void> {
    return this.inPage(win, `(${moveAppDemoCursor.toString()})(${x},${y})`);
  }

  private overlay(win: BrowserWindow, note: string, box: AppDemoBox | null): Promise<void> {
    return this.inPage(win, `(${showAppDemoNote.toString()})(${JSON.stringify(note)},${JSON.stringify(box)})`);
  }

  private clearOverlay(win: BrowserWindow, ringOnly: boolean): Promise<void> {
    return this.inPage(win, `(${clearAppDemoOverlay.toString()})(${ringOnly})`);
  }

  private cover(win: BrowserWindow, text: string): Promise<void> {
    return this.inPage(win, `(${coverAppDemo.toString()})(${JSON.stringify(text)})`);
  }

  /** The route's pathname and query match and its ready target is visible; checked at least once. */
  private async routeReady(win: BrowserWindow, generation: number, route: AppDemoRoute, ms: number): Promise<boolean> {
    const deadline = Date.now() + ms;
    const ready = this.target(route.ready);
    for (;;) {
      if (this.win !== win || generation !== this.generation || win.isDestroyed()) return false;
      const current = win.webContents.getURL();
      if (current.startsWith(`${this.demo!.app.origin}/`) && appDemoRouteMatches(new URL(current), route.path)) {
        const found = await (win.webContents.executeJavaScript(this.script(ready, 'point', false), true) as Promise<AppDemoElement | null>).catch(() => null);
        // Covered still counts: a page reached by a click may keep its scroll position, and every later step checks its own target.
        if (found && !found.problem && !found.ambiguous) return true;
      }
      if (Date.now() >= deadline) return false;
      await pause(200);
    }
  }

  /** A button whose result is already on screen (for example after an earlier rehearsal) is pointed at, not clicked again. */
  private async showDone(win: BrowserWindow, done: AppDemoTarget, note: string | undefined, setup: boolean): Promise<boolean> {
    const shown = await this.locate(win, done, false, 'point');
    if (!shown || shown.problem) return false;
    if (setup) return true;
    const there = shown.ambiguous ? null : await this.locate(win, done, true, 'point');
    const aim = there && !there.problem && !there.ambiguous ? there : null;
    if (aim) await this.cursor(win, aim.x, aim.y);
    if (note) await this.overlay(win, note, aim?.box ?? null);
    return true;
  }

  /** Setup steps run while the window opens, behind a curtain, without the cursor or notes. */
  private async perform(win: BrowserWindow, action: AppDemoSetupAction | AppDemoTimedAction, generation: number, setup = false): Promise<boolean> {
    const active = (): boolean => (setup || this.playing) && this.win === win && generation === this.generation && !win.isDestroyed();
    const fail = (message: string): Error => new Error(setup ? message : `${message} No further actions will run.`);
    const demo = this.demo!;
    const note = setup ? undefined : (action as AppDemoTimedAction).note;
    if (action.action === 'navigate') {
      const route = this.route(action.route);
      const current = new URL(win.webContents.getURL());
      const there = current.origin === demo.app.origin && appDemoRouteMatches(current, route.path) && await this.routeReady(win, generation, route, 0);
      if (!there) {
        // A redirect (for example to sign-in) aborts loadURL; the ready check below reports the outcome.
        await win.webContents.loadURL(demo.app.origin + route.path).catch(() => undefined);
        if (!active()) return false;
        if (!await this.routeReady(win, generation, route, 10_000)) {
          if (!active()) return false;
          throw fail(`${demo.app.name} did not show "${route.id}" within 10 seconds.`);
        }
      }
      if (note) await this.overlay(win, note, null);
      return true;
    }
    const target = this.target(action.target);
    if (target.route !== undefined && !appDemoRouteMatches(this.url(win), this.route(target.route).path)) {
      throw fail(`The demo is not on "${target.route}", so "${target.id}" was not used.`);
    }
    const value = action.action === 'type' ? action.value : undefined;
    const pointOnly = target.kind === 'point' || target.kind === 'hover' || (value === undefined && (target.kind === 'search' || target.kind === 'choose'));
    const deadline = Date.now() + (setup ? 60_000 : 10_000);
    const done = target.kind === 'button' && target.doneWhen !== undefined ? this.target(target.doneWhen) : null;
    let last: AppDemoElement | null = null;
    let item: AppDemoElement | null = null;
    while (active() && Date.now() < deadline) {
      if (done && await this.showDone(win, done, note, setup)) return active();
      const found = await this.locate(win, target, true);
      if (!active()) return false;
      last = found;
      if (!found || found.ambiguous) { await pause(200); continue; }
      if (found.covered) {
        // A tooltip left open by an earlier hover can sit on the target. Its content keeps it open while the pointer
        // is over it, so move the pointer clear of the page content rather than onto the target.
        win.webContents.sendInputEvent({ type: 'mouseMove', x: 0, y: 0 });
        if (!setup) await this.cursor(win, found.x, found.y);
        await pause(200);
        continue;
      }
      if (found.problem) throw fail(`"${target.id}" ${found.problem}, so the demo did not touch it.`);
      if (!setup) {
        await this.cursor(win, found.x, found.y);
        if (note) await this.overlay(win, note, found.box ?? null);
      }
      if (found.blocked) { await pause(300); continue; }
      await pause(setup ? 250 : 550);
      if (!active()) return false;
      const check = await this.locate(win, target, false);
      if (!active()) return false;
      if (!check || check.problem || check.blocked || check.ambiguous || check.covered || check.x !== found.x || check.y !== found.y) {
        last = check;
        continue;
      }
      // The page can finish loading the button before the content that shows its result.
      if (done && await this.showDone(win, done, note, setup)) return active();
      win.webContents.sendInputEvent({ type: 'mouseMove', x: check.x, y: check.y });
      item = check;
      break;
    }
    if (!item) {
      if (!active()) return false;
      if (last?.ambiguous) throw fail(`"${target.text}" matches ${last.ambiguous} elements on screen; add "first" or a scope to "${target.id}". Nothing was clicked.`);
      if (last?.blocked) throw fail(`"${target.id}" stayed disabled, so the demo did not click it.`);
      if (last?.covered) throw fail(`"${target.id}" is on screen but covered by something else, so the demo did not use it.`);
      throw fail(`Could not find "${target.id}" on screen, so nothing was clicked.`);
    }
    if (pointOnly) return true;
    if (item.done && (target.kind === 'tab' || target.kind === 'disclosure')) return true;
    const before = this.url(win).pathname;
    const click = (x: number, y: number): void => {
      win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
    };
    const samePage = (): void => {
      if (this.url(win).pathname !== before) throw fail(`"${target.id}" changed the page.`);
    };

    if (target.kind === 'link') {
      const destination = this.route(target.to!);
      const href = item.href ? new URL(item.href) : null;
      if (!href || href.origin !== demo.app.origin || !appDemoRouteMatches(href, destination.path)) {
        throw fail(`"${target.id}" does not link to "${destination.id}". No click was sent.`);
      }
      click(item.x, item.y);
      await this.clearOverlay(win, true);
      if (await this.routeReady(win, generation, destination, 10_000)) return true;
      if (!active()) return false;
      throw fail(`"${target.id}" did not open "${target.to}".`);
    }

    if (target.kind === 'button') {
      const beforeCount = item.count ?? 1;
      click(item.x, item.y);
      await this.clearOverlay(win, true);
      if (target.to !== undefined) {
        if (await this.routeReady(win, generation, this.route(target.to), 10_000)) return true;
        if (!active()) return false;
        throw fail(`"${target.id}" did not open "${target.to}".`);
      }
      const revealed = target.after === undefined || target.after === APP_DEMO_BUTTON_GONE ? null : this.target(target.after);
      const until = Date.now() + (setup ? 120_000 : 15_000);
      while (active() && Date.now() < until) {
        await pause(200);
        samePage();
        if (revealed) {
          const shown = await this.locate(win, revealed, false);
          if (!active()) return false;
          if (shown && !shown.problem) return true;
        } else {
          const still = await this.locate(win, target, false);
          if (!active()) return false;
          if (!still || (!still.problem && (still.count ?? 1) < beforeCount)) return true;
        }
      }
      if (!active()) return false;
      throw fail(`The demo did not confirm "${target.id}".`);
    }

    if (target.kind === 'choose' && value !== undefined) {
      const wanted = value.replace(/\s+/g, ' ').trim();
      if (item.value === wanted) { await this.clearOverlay(win, true); return true; }
      if (!item.expanded) click(item.x, item.y);
      const listUntil = Date.now() + 5_000;
      let chosen = false;
      while (active() && Date.now() < listUntil) {
        await pause(150);
        samePage();
        const option = await this.option(win, value, item.controls ?? null, true);
        if (!active()) return false;
        if (!option || option.ambiguous || option.covered) continue;
        if (option.problem) throw fail(`"${target.id}" option "${value}" ${option.problem}, so nothing was chosen.`);
        if (!setup) await this.cursor(win, option.x, option.y);
        await pause(setup ? 200 : 450);
        if (!active()) return false;
        const again = await this.option(win, value, item.controls ?? null, false);
        if (!active()) return false;
        if (!again || again.problem || again.ambiguous || again.covered || again.x !== option.x || again.y !== option.y) continue;
        win.webContents.sendInputEvent({ type: 'mouseMove', x: again.x, y: again.y });
        click(again.x, again.y);
        chosen = true;
        break;
      }
      if (!chosen) {
        if (!active()) return false;
        throw fail(`"${target.id}" did not list "${value}". Nothing was chosen.`);
      }
      await this.clearOverlay(win, true);
      const verifyUntil = Date.now() + 10_000;
      while (active() && Date.now() < verifyUntil) {
        await pause(200);
        samePage();
        const after = await this.locate(win, target, false);
        if (!active()) return false;
        if (after?.value === wanted) return true;
      }
      if (!active()) return false;
      throw fail(`The demo did not confirm "${target.id}".`);
    }

    click(item.x, item.y);
    await this.clearOverlay(win, true);
    if (target.kind === 'search' && value !== undefined) {
      await pause(150);
      const focused = await this.locate(win, target, false);
      if (!active()) return false;
      if (!focused?.done || focused.problem) throw fail(`"${target.id}" did not receive focus. Nothing was typed.`);
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'A', modifiers: ['control'] });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'A', modifiers: ['control'] });
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Backspace' });
      if (value) await win.webContents.insertText(value);
    }
    const verifyUntil = Date.now() + 10_000;
    while (active() && Date.now() < verifyUntil) {
      await pause(200);
      samePage();
      const after = await this.locate(win, target, false);
      if (!active()) return false;
      if (target.kind === 'dismiss' ? !after : value !== undefined ? after?.value === value : after?.done) return true;
    }
    if (!active()) return false;
    throw fail(`The demo did not confirm "${target.id}".`);
  }

  private async run(): Promise<void> {
    const win = this.win;
    if (!win || win.isDestroyed() || !this.demo || this.opening) return;
    const generation = this.generation;
    this.busy = true;
    try {
      while (this.playing && this.win === win && generation === this.generation) {
        const action = this.demo.actions[this.completed];
        if (!action || action.at > this.position) break;
        // A cue's ring and note stay up until the next cue starts.
        await this.clearOverlay(win, false);
        if (!await this.perform(win, action, generation) || this.win !== win || generation !== this.generation) break;
        this.completed++;
      }
    } catch (error) {
      if (this.win === win && generation === this.generation) {
        this.playing = false;
        this.failed(error instanceof Error ? error.message : 'The demo could not continue.');
        void this.clearOverlay(win, false);
      }
    } finally {
      this.busy = false;
      if (this.demo && this.completed >= this.demo.actions.length && this.draining) {
        this.draining = false;
        this.playing = false;
      }
      this.kick();
    }
  }
}
