import { BrowserWindow, screen, type WebContents } from 'electron';
import { createHash } from 'node:crypto';
import { classifyUrl } from './navigation';
import { appDemoRouteMatches, type AppDemoRoute, type AppDemoTarget, type AppDemoTimedAction, type AppDemoTargetKind, type PresentationAppDemo } from './elgatoProtocol';

/** What the page reports about a marked element; `problem` means it breaks its kind's rules and must not be touched. */
export interface AppDemoElement {
  x: number; y: number;
  problem?: string;
  /** tab selected, disclosure open, search field focused. */
  done?: boolean;
  /** Resolved href of a link target. */
  href?: string;
  value?: string;
}

/**
 * Runs inside the demo page (serialised with toString), so it must stay self-contained.
 * Desktop enforces the kind rules in docs/athena-demo-package.md here, whatever the manifest says.
 */
export function locateAppDemoElement(id: string, kind: AppDemoTargetKind, scroll: boolean): AppDemoElement | null {
  const shown = (el: Element): boolean => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  };
  const marked = Array.from(document.querySelectorAll('[data-demo-id]')).find(el => el.getAttribute('data-demo-id') === id && shown(el));
  if (!marked) return null;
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
    const searchable = marked instanceof HTMLInputElement
      && (marked.type === 'text' || marked.type === 'search' || marked.getAttribute('role') === 'searchbox');
    if (!searchable || marked.disabled || marked.readOnly) problem = 'is not an enabled text or search field';
  }
  if (kind === 'tab' || kind === 'disclosure' || kind === 'dismiss') {
    if (node.getAttribute('aria-disabled') === 'true' || node instanceof HTMLButtonElement && node.disabled) {
      problem = 'is disabled';
    } else if (node instanceof HTMLButtonElement && node.form && node.type !== 'button') {
      problem = 'would submit or reset a form';
    }
  }
  if (problem) return { x: 0, y: 0, problem };
  if (kind === 'point' && node.getBoundingClientRect().height > innerHeight / 2) {
    const heading = node.querySelector('h1, h2, h3, h4, h5, h6');
    if (heading && shown(heading)) node = heading;
  }
  if (scroll) node.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const box = node.getBoundingClientRect();
  const x = Math.round(Math.min(Math.max(box.left + box.width / 2, 4), innerWidth - 4));
  const y = Math.round(Math.min(Math.max(box.top + Math.min(box.height / 2, innerHeight / 3), 4), innerHeight - 4));
  const hit = document.elementFromPoint(x, y);
  if (!hit || !(node === hit || node.contains(hit))) return null;
  if (kind !== 'point' && kind !== 'hover') {
    const control = hit.closest('button, input, select, textarea, a[href]');
    if (control && control !== node && node.contains(control)) return { x, y, problem: 'contains a different interactive control at the click position' };
  }
  const done = kind === 'tab' ? marked.getAttribute('aria-selected') === 'true'
    : kind === 'disclosure' ? (marked.tagName === 'SUMMARY' ? !!(marked.parentElement as HTMLDetailsElement | null)?.open : marked.getAttribute('aria-expanded') === 'true')
    : kind === 'search' ? marked === document.activeElement : false;
  return { x, y, done, ...(node instanceof HTMLAnchorElement ? { href: node.href } : {}),
    ...(marked instanceof HTMLInputElement ? { value: marked.value } : {}) };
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
    try {
      const start = this.route(demo.start);
      await win.loadURL(demo.app.origin + start.path).catch(() => undefined);
      if (this.win !== win) throw new Error('Demo window was closed.');
      win.show();
      if (!await this.routeReady(win, generation, start, 60_000)) {
        if (this.win !== win || generation !== this.generation || win.isDestroyed()) {
          throw new Error(`The ${demo.app.name} demo window closed before it was ready. The script remains paused.`);
        }
        throw new Error(`${demo.app.name} did not show "${start.id}" within 60 seconds. The script remains paused; sign in if prompted, check the application is running at ${demo.app.origin} and reopen the demo.`);
      }
      this.opening = false;
    } catch (error) {
      this.opening = false;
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
    const next = this.demo?.actions[this.completed];
    if (this.playing && this.win && !this.busy && next !== undefined && next.at <= position) void this.run();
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

  private locate(win: BrowserWindow, target: AppDemoTarget, scroll: boolean): Promise<AppDemoElement | null> {
    this.url(win);
    return win.webContents.executeJavaScript(`(${locateAppDemoElement.toString()})(${JSON.stringify(target.id)},${JSON.stringify(target.kind)},${scroll})`, true) as Promise<AppDemoElement | null>;
  }

  /** The route's pathname and query match and its ready target is visible; checked at least once. */
  private async routeReady(win: BrowserWindow, generation: number, route: AppDemoRoute, ms: number): Promise<boolean> {
    const deadline = Date.now() + ms;
    const ready = this.target(route.ready);
    for (;;) {
      if (this.win !== win || generation !== this.generation || win.isDestroyed()) return false;
      const current = win.webContents.getURL();
      if (current.startsWith(`${this.demo!.app.origin}/`) && appDemoRouteMatches(new URL(current), route.path)) {
        const found = await win.webContents.executeJavaScript(`(${locateAppDemoElement.toString()})(${JSON.stringify(ready.id)},"point",false)`, true) as AppDemoElement | null;
        if (found && !found.problem) return true;
      }
      if (Date.now() >= deadline) return false;
      await pause(200);
    }
  }

  private async perform(win: BrowserWindow, action: AppDemoTimedAction, generation: number): Promise<boolean> {
    const active = (): boolean => this.playing && this.win === win && generation === this.generation && !win.isDestroyed();
    const demo = this.demo!;
    if (action.action === 'navigate') {
      const route = this.route(action.route);
      const current = new URL(win.webContents.getURL());
      if (current.origin === demo.app.origin && appDemoRouteMatches(current, route.path) && await this.routeReady(win, generation, route, 0)) return true;
      // A redirect (for example to sign-in) aborts loadURL; the ready check below reports the outcome.
      await win.webContents.loadURL(demo.app.origin + route.path).catch(() => undefined);
      if (!active()) return false;
      if (await this.routeReady(win, generation, route, 10_000)) return true;
      if (!active()) return false;
      throw new Error(`${demo.app.name} did not show "${route.id}" within 10 seconds. No further actions will run.`);
    }
    const target = this.target(action.target);
    if (target.route !== undefined && !appDemoRouteMatches(this.url(win), this.route(target.route).path)) {
      throw new Error(`The demo is not on "${target.route}", so "${target.id}" was not used. No further actions will run.`);
    }
    const deadline = Date.now() + 10_000;
    while (active() && Date.now() < deadline) {
      const item = await this.locate(win, target, true);
      if (!active()) return false;
      if (!item) { await pause(200); continue; }
      if (item.problem) throw new Error(`"${target.id}" ${item.problem}, so the demo did not touch it. No further actions will run.`);
      await win.webContents.executeJavaScript(`(${moveAppDemoCursor.toString()})(${item.x},${item.y})`, true);
      await pause(550);
      if (!active()) return false;
      const check = await this.locate(win, target, false);
      if (!active()) return false;
      if (!check || check.problem || check.x !== item.x || check.y !== item.y) continue;
      win.webContents.sendInputEvent({ type: 'mouseMove', x: check.x, y: check.y });
      if (target.kind === 'point' || target.kind === 'hover' || (target.kind === 'search' && action.action === 'inspect')) return true;
      if (check.done && target.kind !== 'search') return true;
      const before = this.url(win).pathname;
      if (target.kind === 'link') {
        const destination = this.route(target.to!);
        const href = check.href ? new URL(check.href) : null;
        if (!href || href.origin !== demo.app.origin || !appDemoRouteMatches(href, destination.path)) {
          throw new Error(`"${target.id}" does not link to "${destination.id}". No click was sent.`);
        }
      }
      win.webContents.sendInputEvent({ type: 'mouseDown', x: check.x, y: check.y, button: 'left', clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseUp', x: check.x, y: check.y, button: 'left', clickCount: 1 });
      if (target.kind === 'link') {
        if (await this.routeReady(win, generation, this.route(target.to!), 10_000)) return true;
        if (!active()) return false;
        throw new Error(`"${target.id}" did not open "${target.to}". No further actions will run.`);
      }
      if (target.kind === 'search' && action.action === 'type') {
        await pause(150);
        const focused = await this.locate(win, target, false);
        if (!active()) return false;
        if (!focused?.done || focused.problem) throw new Error(`"${target.id}" did not receive focus. Nothing was typed.`);
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'A', modifiers: ['control'] });
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'A', modifiers: ['control'] });
        win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Backspace' });
        win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Backspace' });
        if (action.value) await win.webContents.insertText(action.value);
      }
      const verifyUntil = Date.now() + 10_000;
      while (active() && Date.now() < verifyUntil) {
        await pause(200);
        if (this.url(win).pathname !== before) throw new Error(`"${target.id}" changed the page. No further actions will run.`);
        const after = await this.locate(win, target, false);
        if (!active()) return false;
        if (target.kind === 'dismiss' ? !after : action.action === 'type' ? after?.value === action.value : after?.done) return true;
      }
      if (!active()) return false;
      throw new Error(`The demo did not confirm "${target.id}". No further actions will run.`);
    }
    if (!active()) return false;
    throw new Error(`Could not find "${target.id}" on screen. The demo has paused; nothing was clicked.`);
  }

  private async run(): Promise<void> {
    const win = this.win;
    if (!win || win.isDestroyed() || !this.demo) return;
    const generation = this.generation;
    this.busy = true;
    try {
      while (this.playing && this.win === win && generation === this.generation) {
        const action = this.demo.actions[this.completed];
        if (!action || action.at > this.position) break;
        if (!await this.perform(win, action, generation) || this.win !== win || generation !== this.generation) break;
        this.completed++;
      }
    } catch (error) {
      if (this.win === win && generation === this.generation) {
        this.playing = false;
        this.failed(error instanceof Error ? error.message : 'The demo could not continue.');
      }
    } finally {
      this.busy = false;
      if (this.demo && this.completed >= this.demo.actions.length && this.draining) {
        this.draining = false;
        this.playing = false;
      }
      const next = this.demo?.actions[this.completed];
      if (this.playing && this.win && next !== undefined && next.at <= this.position) void this.run();
    }
  }
}
