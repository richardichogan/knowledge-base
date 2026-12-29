/** Borders around the screens and windows being recorded, and a floating camera preview. All are hidden from screen capture. */
import { BrowserWindow, screen, type Rectangle } from 'electron';
import { join } from 'node:path';
import { windowPixelRect } from './windowSize';

export type OverlayTarget = { key: string; label: string } & ({ displayId: number } | { windowId: string });
export interface OverlayPlan { camera: string | null; targets: OverlayTarget[]; live: boolean }

const BORDER = 4;
const FOLLOW_MS = 250;
const PREVIEW_WIDTH = 384;
const PREVIEW_HEIGHT = 216;
export const OVERLAY_TITLES = new Set(['Athena recording border', 'Athena camera preview']);

interface Border { win: BrowserWindow; target: OverlayTarget; live: boolean }

export class RecordingOverlays {
  private readonly borders = new Map<string, Border>();
  private preview: BrowserWindow | null = null;
  private previewKey: string | null = null;
  private previewBounds: Rectangle | null = null;
  private dismissedKey: string | null = null;
  private follow: NodeJS.Timeout | null = null;

  constructor(private readonly assets: string) {}

  set(plan: OverlayPlan | null): void {
    const targets = plan?.targets ?? [];
    const live = plan?.live ?? false;
    for (const [key, border] of this.borders) {
      const next = targets.find(t => t.key === key);
      if (next === undefined || next.label !== border.target.label || live !== border.live) { this.closeWindow(border.win); this.borders.delete(key); }
    }
    for (const target of targets) if (!this.borders.has(target.key)) this.openBorder(target, live);
    this.place();
    const following = targets.some(t => 'windowId' in t);
    if (following && this.follow === null) this.follow = setInterval(() => { this.place(); }, FOLLOW_MS);
    if (!following && this.follow !== null) { clearInterval(this.follow); this.follow = null; }
    this.setPreview(plan?.camera ?? null, live);
  }

  private openBorder(target: OverlayTarget, live: boolean): void {
    const win = new BrowserWindow({
      show: false, frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false,
      focusable: false, skipTaskbar: true, hasShadow: false, alwaysOnTop: true, title: 'Athena recording border',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    win.setIgnoreMouseEvents(true);
    win.setContentProtection(true);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.once('ready-to-show', () => { if (!win.isDestroyed() && this.boundsFor(target) !== null) win.showInactive(); });
    void win.loadFile(join(this.assets, 'recording-border.html'), { query: { label: target.label, live: live ? '1' : '0' } });
    this.borders.set(target.key, { win, target, live });
  }

  /** Display borders sit just inside the display; window borders just outside the window, kept on its display. */
  private boundsFor(target: OverlayTarget): Rectangle | null {
    if ('displayId' in target) return screen.getAllDisplays().find(d => d.id === target.displayId)?.bounds ?? null;
    const pixels = windowPixelRect(target.windowId);
    if (pixels === null || pixels.x <= -30000) return null;
    const dip = screen.screenToDipRect(null, pixels);
    const area = screen.getDisplayMatching(dip).bounds;
    const left = Math.max(area.x, dip.x - BORDER), top = Math.max(area.y, dip.y - BORDER);
    const right = Math.min(area.x + area.width, dip.x + dip.width + BORDER), bottom = Math.min(area.y + area.height, dip.y + dip.height + BORDER);
    return right - left > BORDER * 4 && bottom - top > BORDER * 4 ? { x: left, y: top, width: right - left, height: bottom - top } : null;
  }

  private place(): void {
    for (const { win, target } of this.borders.values()) {
      if (win.isDestroyed()) continue;
      const bounds = this.boundsFor(target);
      if (bounds === null) { if (win.isVisible()) win.hide(); continue; }
      const now = win.getBounds();
      if (now.x !== bounds.x || now.y !== bounds.y || now.width !== bounds.width || now.height !== bounds.height) win.setBounds(bounds);
      if (!win.isVisible() && !win.webContents.isLoading()) win.showInactive();
    }
  }

  private setPreview(camera: string | null, live: boolean): void {
    const key = camera === null ? null : `${camera}|${live ? 'live' : 'preview'}`;
    if (key !== this.dismissedKey) this.dismissedKey = null;
    if (key === this.previewKey && this.preview !== null && !this.preview.isDestroyed()) return;
    this.previewKey = key;
    if (this.preview !== null && !this.preview.isDestroyed()) { this.previewBounds = this.preview.getBounds(); this.closeWindow(this.preview); }
    this.preview = null;
    if (camera === null || key === this.dismissedKey) return;
    const area = screen.getPrimaryDisplay().workArea;
    const bounds = this.previewBounds ?? { x: area.x + area.width - PREVIEW_WIDTH - 24, y: area.y + area.height - PREVIEW_HEIGHT - 24, width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT };
    const win = new BrowserWindow({
      ...bounds, show: false, frame: false, resizable: true, minWidth: 192, minHeight: 108, minimizable: false, maximizable: false,
      skipTaskbar: true, alwaysOnTop: true, title: 'Athena camera preview', backgroundColor: '#161616',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    win.setAspectRatio(16 / 9);
    win.setContentProtection(true);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.once('ready-to-show', () => { if (!win.isDestroyed()) win.showInactive(); });
    win.on('close', () => { if (this.preview === win) { this.previewBounds = win.getBounds(); this.dismissedKey = key; } });
    win.on('closed', () => { if (this.preview === win) this.preview = null; });
    void win.loadFile(join(this.assets, 'camera-preview.html'), { query: { device: camera, live: live ? '1' : '0' } });
    this.preview = win;
  }

  private closeWindow(win: BrowserWindow): void {
    if (!win.isDestroyed()) win.destroy();
  }
}
