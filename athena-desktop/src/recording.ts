/**
 * Multi-track recording: the camera with the microphone, plus up to three
 * screens, each written to its own file in one folder per session with a
 * timing manifest for Show Runner. Capture runs in a hidden recorder window;
 * this process owns the files, the manifest and every safety check.
 */
import { BrowserWindow, desktopCapturer, dialog, ipcMain, screen, shell, type IpcMainEvent } from 'electron';
import { createWriteStream, type WriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, statfs, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  extensionFor, finalStatus, isManifest, markInterrupted, newManifest, parseRecordingRequest, ROLE_LABELS,
  sessionFolderName, trackFileName, withOffsets, type RecordingManifest, type ScreenRole, type TrackKind, type TrackRole,
} from './recordingPlan';
import type { RecordingDevice, RecordingSources, RecordingState, RecordingSummary, RecordingWindow } from './recordingProtocol';
import { windowPixelSize } from './windowSize';
import { OVERLAY_TITLES, RecordingOverlays, type OverlayPlan, type OverlayTarget } from './recordingOverlays';

const GB = 1024 ** 3;
const MIN_START_BYTES = 5 * GB;
const MIN_RUNNING_BYTES = 1 * GB;
const SPACE_CHECK_MS = 10_000;
const COMMAND_TIMEOUT_MS = 30_000;
const STOP_TIMEOUT_MS = 60_000;
const RECENT_LIMIT = 20;
const RECORDER_IDLE_MS = 30_000;
const STATE_THROTTLE_MS = 1_000;

interface Settings { folder: string | null; active: string | null; recent: string[] }
interface Pending { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
interface TrackSpec { id: string; kind: TrackKind; role: TrackRole; label: string; deviceId?: string; audioDeviceId?: string; sourceId?: string }
interface Session {
  folder: string;
  manifestPath: string;
  manifest: RecordingManifest;
  files: Map<string, WriteStream>;
  spaceTimer: NodeJS.Timeout | null;
  stopping: Promise<void> | null;
}

export class RecordingManager {
  private settings: Settings = { folder: null, active: null, recent: [] };
  private recent: RecordingSummary[] = [];
  private status: RecordingState['status'] = 'idle';
  private error: string | null = null;
  private session: Session | null = null;
  private recorder: BrowserWindow | null = null;
  private recorderReady: Promise<void> | null = null;
  private markReady: (() => void) | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private stateTimer: NodeJS.Timeout | null = null;
  private readonly pending = new Map<string, Pending>();
  private readonly overlays: RecordingOverlays;
  private previewPlan: OverlayPlan | null = null;

  constructor(
    private readonly settingsPath: string,
    private readonly recorderHtml: string,
    private readonly recorderPreload: string,
    private readonly broadcast: (state: RecordingState) => void,
  ) {
    this.overlays = new RecordingOverlays(dirname(recorderHtml));
    ipcMain.on('recorder:ready', event => { if (this.fromRecorder(event)) this.markReady?.(); });
    ipcMain.on('recorder:reply', (event, reply: { id?: unknown; result?: unknown; error?: unknown }) => {
      if (!this.fromRecorder(event) || typeof reply?.id !== 'string') return;
      const item = this.pending.get(reply.id);
      if (!item) return;
      this.pending.delete(reply.id);
      clearTimeout(item.timer);
      if (reply.error !== undefined) item.reject(new Error(String(reply.error) || 'The recorder failed.'));
      else item.resolve(reply.result);
    });
    ipcMain.on('recorder:chunk', (event, trackId: unknown, data: unknown) => {
      if (this.fromRecorder(event) && typeof trackId === 'string' && data instanceof Uint8Array) this.chunk(trackId, data);
    });
    ipcMain.on('recorder:event', (event, value: unknown) => {
      if (this.fromRecorder(event) && value && typeof value === 'object') this.trackEvent(value as Record<string, unknown>);
    });
  }

  async load(): Promise<void> {
    try {
      const raw: unknown = JSON.parse(await readFile(this.settingsPath, 'utf8'));
      if (raw && typeof raw === 'object') {
        const v = raw as Record<string, unknown>;
        this.settings = {
          folder: typeof v['folder'] === 'string' ? v['folder'] : null,
          active: typeof v['active'] === 'string' ? v['active'] : null,
          recent: Array.isArray(v['recent']) ? v['recent'].filter((p): p is string => typeof p === 'string').slice(0, RECENT_LIMIT) : [],
        };
      }
    } catch { /* first run */ }
    if (this.settings.active !== null) {
      const path = this.settings.active;
      const manifest = await readManifest(path);
      if (manifest) await writeJson(path, markInterrupted(manifest)).catch(() => undefined);
      if (!this.settings.recent.includes(path)) this.settings.recent.unshift(path);
      this.settings.active = null;
      await this.save();
    }
    await this.refreshRecent();
  }

  isActive(): boolean { return this.status !== 'idle'; }

  state(): RecordingState {
    const s = this.session;
    return {
      status: this.status, folder: this.settings.folder, error: this.error, recent: this.recent,
      active: s === null ? null : {
        folder: s.folder, title: s.manifest.title, noteId: s.manifest.noteId, createdAt: s.manifest.createdAt,
        startedAt: s.manifest.tracks.reduce<number | null>((min, t) => t.startedAt === null ? min : min === null ? t.startedAt : Math.min(min, t.startedAt), null),
        tracks: s.manifest.tracks.map(t => ({ file: t.file, kind: t.kind, role: t.role, label: t.label, bytes: t.bytes, offsetMs: null, endedEarly: t.endedEarly })),
      },
    };
  }

  async sources(): Promise<RecordingSources> {
    const devices = await this.command('devices', {}) as { cameras?: RecordingDevice[]; microphones?: RecordingDevice[] };
    this.releaseSoon();
    const primary = screen.getPrimaryDisplay().id;
    return {
      cameras: devices.cameras ?? [], microphones: devices.microphones ?? [], folder: this.settings.folder,
      windows: await captureWindows(),
      screens: screen.getAllDisplays().map((d, i) => ({
        displayId: d.id, label: d.label || `Display ${(i + 1).toString()}`, width: Math.round(d.size.width * d.scaleFactor),
        height: Math.round(d.size.height * d.scaleFactor), primary: d.id === primary,
      })),
    };
  }

  /** Shows what the dialog's current choices will record: borders round each source and the camera preview. Ignored while recording. */
  async preview(raw: unknown): Promise<void> {
    if (this.status !== 'idle') return;
    if (!raw || typeof raw !== 'object') { this.previewPlan = null; this.overlays.set(null); return; }
    const v = raw as Record<string, unknown>;
    const camera = typeof v['camera'] === 'string' && v['camera'] !== '' ? v['camera'].slice(0, 500) : null;
    const displays = screen.getAllDisplays();
    const choices = (Array.isArray(v['screens']) ? v['screens'] : []).slice(0, 3)
      .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object');
    const windows = choices.some(c => typeof c['windowId'] === 'string') ? await captureWindows() : [];
    const targets: OverlayTarget[] = [];
    for (const c of choices) {
      const role = ROLE_LABELS[c['role'] as ScreenRole] ?? 'Screen';
      if (typeof c['windowId'] === 'string') {
        const win = windows.find(w => w.windowId === c['windowId']);
        if (win) targets.push({ key: win.windowId, label: `${role} · ${win.label}`, windowId: win.windowId });
      } else if (typeof c['displayId'] === 'number') {
        const index = displays.findIndex(d => d.id === c['displayId']);
        if (index >= 0) targets.push({ key: `display:${String(c['displayId'])}`, label: `${role} · ${displays[index]!.label || `Display ${(index + 1).toString()}`}`, displayId: displays[index]!.id });
      }
    }
    if (this.status !== 'idle') return;
    this.previewPlan = { camera, targets, live: false };
    this.overlays.set(this.previewPlan);
  }

  async chooseFolder(owner: BrowserWindow | null): Promise<string | null> {
    if (this.isActive()) throw new Error('Stop the recording before changing its folder.');
    const options: Electron.OpenDialogOptions = { title: 'Choose where Athena saves recordings', properties: ['openDirectory', 'createDirectory'], ...(this.settings.folder ? { defaultPath: this.settings.folder } : {}) };
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
    const folder = result.canceled ? undefined : result.filePaths[0];
    if (!folder) return null;
    this.settings.folder = folder;
    await this.save();
    this.emit();
    return folder;
  }

  async start(raw: unknown): Promise<RecordingState> {
    if (this.status !== 'idle') throw new Error('A recording is already running.');
    const root = this.settings.folder;
    if (root === null) throw new Error('Choose a folder for recordings first.');
    const displays = screen.getAllDisplays();
    const windows = await captureWindows();
    const request = parseRecordingRequest(raw, displays.map(d => d.id), windows.map(w => w.windowId));
    this.status = 'starting';
    this.error = null;
    this.emit();
    let folder: string | null = null;
    const files = new Map<string, WriteStream>();
    try {
      const free = await freeBytes(root);
      if (free < MIN_START_BYTES) throw new Error(`Only ${(free / GB).toFixed(1)} GB is free in the recordings folder. Free at least 5 GB before recording.`);
      const specs: TrackSpec[] = [];
      const targets: OverlayTarget[] = [];
      if (request.camera) {
        specs.push({
          id: 'camera', kind: 'camera', role: 'camera', deviceId: request.camera.deviceId,
          label: request.microphone ? `${request.camera.label} + ${request.microphone.label}` : request.camera.label,
          ...(request.microphone ? { audioDeviceId: request.microphone.deviceId } : {}),
        });
      }
      if (request.screens.length) {
        const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
        request.screens.forEach((choice, i) => {
          const id = `screen-${(i + 1).toString()}`;
          if ('windowId' in choice) {
            const win = windows.find(w => w.windowId === choice.windowId);
            specs.push({ id, kind: 'screen', role: choice.role, sourceId: choice.windowId,
              label: `${ROLE_LABELS[choice.role]} · ${win?.label ?? 'Window'}` });
            targets.push({ key: choice.windowId, label: `${ROLE_LABELS[choice.role]} · ${win?.label ?? 'Window'}`, windowId: choice.windowId });
            return;
          }
          const source = sources.find(s => s.display_id === choice.displayId.toString())
            ?? (sources.length === 1 && displays.length === 1 ? sources[0] : undefined);
          if (!source) throw new Error('Windows did not offer one of the chosen screens for capture. Refresh the sources and try again.');
          const index = displays.findIndex(d => d.id === choice.displayId);
          specs.push({ id, kind: 'screen', role: choice.role, sourceId: source.id,
            label: `${ROLE_LABELS[choice.role]} · ${displays[index]?.label || `Display ${(index + 1).toString()}`}` });
          targets.push({ key: `display:${choice.displayId.toString()}`, label: `${ROLE_LABELS[choice.role]} · ${displays[index]?.label || `Display ${(index + 1).toString()}`}`, displayId: choice.displayId });
        });
      }
      const now = new Date();
      folder = await uniqueFolder(join(root, sessionFolderName(request.title, now)));
      const prepared = await this.command('prepare', { tracks: specs }) as Array<{ id: string; mimeType: string }>;
      const manifest = newManifest(request, now);
      const taken = new Set<string>();
      for (const spec of specs) {
        const mimeType = prepared.find(p => p.id === spec.id)?.mimeType;
        if (!mimeType) throw new Error('The recorder did not prepare every source.');
        const file = trackFileName(spec.role, extensionFor(mimeType), taken);
        taken.add(file.toLowerCase());
        files.set(spec.id, await openFile(join(folder, file)));
        manifest.tracks.push({ id: spec.id, file, kind: spec.kind, role: spec.role, label: spec.label, mimeType,
          startedAt: null, firstChunkAt: null, stoppedAt: null, bytes: 0, offsetMs: null, endedEarly: null });
      }
      const manifestPath = join(folder, 'manifest.json');
      await writeJson(manifestPath, manifest);
      this.settings.active = manifestPath;
      await this.save();
      this.session = { folder, manifestPath, manifest, files, spaceTimer: null, stopping: null };
      await this.command('begin', {});
      this.status = 'recording';
      this.overlays.set({ camera: request.camera?.deviceId ?? null, targets, live: true });
      this.session.spaceTimer = setInterval(() => { void this.checkSpace(); }, SPACE_CHECK_MS);
      this.emit();
      return this.state();
    } catch (error) {
      await this.command('cancel', {}).catch(() => undefined);
      for (const stream of files.values()) await closeFile(stream).catch(() => undefined);
      // The folder was created for this attempt and nothing was recorded into it.
      if (folder !== null) await rm(folder, { recursive: true, force: true }).catch(() => undefined);
      if (this.session !== null && this.settings.active === this.session.manifestPath) { this.settings.active = null; await this.save().catch(() => undefined); }
      this.session = null;
      this.status = 'idle';
      this.overlays.set(this.previewPlan);
      this.error = error instanceof Error ? error.message : 'The recording could not start.';
      this.emit();
      this.releaseSoon();
      throw new Error(this.error);
    }
  }

  async stop(reason = 'user'): Promise<RecordingState> {
    const session = this.session;
    if (session === null) return this.state();
    if (session.stopping === null) session.stopping = this.finish(session, reason);
    await session.stopping;
    return this.state();
  }

  /** Opens a recording folder this app created; other paths are refused. */
  async showFolder(path: unknown): Promise<void> {
    if (typeof path !== 'string') throw new Error('Choose a recording.');
    const known = [...this.recent.map(r => r.folder), ...(this.session ? [this.session.folder] : [])].map(p => resolve(p).toLowerCase());
    if (!known.includes(resolve(path).toLowerCase())) throw new Error('That is not an Athena recording folder.');
    const failure = await shell.openPath(path);
    if (failure) throw new Error(failure);
  }

  close(): void {
    this.overlays.set(null);
    this.recorder?.destroy();
    this.recorder = null;
  }

  private async finish(session: Session, reason: string): Promise<void> {
    this.status = 'stopping';
    this.previewPlan = null;
    this.overlays.set(null);
    this.emit();
    if (session.spaceTimer !== null) clearInterval(session.spaceTimer);
    let stopError: string | null = null;
    try { await this.command('stop', {}, STOP_TIMEOUT_MS); }
    catch (error) { stopError = error instanceof Error ? error.message : 'The recorder did not stop cleanly.'; }
    for (const stream of session.files.values()) await closeFile(stream).catch(() => undefined);
    const timed = withOffsets(session.manifest);
    const ends = timed.tracks.map(t => t.stoppedAt).filter((at): at is number => at !== null);
    const stoppedAt = ends.length ? Math.max(...ends) : Date.now();
    const why = stopError ?? (reason === 'user' ? null : reason);
    const manifest: RecordingManifest = { ...timed, stoppedAt, status: finalStatus(timed, why), reason: why,
      tracks: timed.tracks.map(t => ({ ...t, stoppedAt: t.stoppedAt ?? stoppedAt })) };
    await writeJson(session.manifestPath, manifest).catch(() => undefined);
    this.settings.active = null;
    this.settings.recent = [session.manifestPath, ...this.settings.recent.filter(p => p !== session.manifestPath)].slice(0, RECENT_LIMIT);
    await this.save().catch(() => undefined);
    this.session = null;
    this.status = 'idle';
    this.error = why;
    await this.refreshRecent();
    this.emit();
    this.releaseSoon();
  }

  private chunk(trackId: string, data: Uint8Array): void {
    const session = this.session;
    const track = session?.manifest.tracks.find(t => t.id === trackId);
    const stream = session?.files.get(trackId);
    if (!track || !stream || stream.destroyed) return;
    stream.write(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    track.bytes += data.byteLength;
    track.firstChunkAt ??= Date.now();
    this.emitSoon();
  }

  private trackEvent(event: Record<string, unknown>): void {
    const session = this.session;
    const track = session?.manifest.tracks.find(t => t.id === event['id']);
    if (!session || !track) return;
    const at = typeof event['at'] === 'number' && Number.isFinite(event['at']) ? event['at'] : Date.now();
    if (event['type'] === 'started') track.startedAt = at;
    if (event['type'] === 'stopped' || event['type'] === 'error') {
      track.stoppedAt ??= at;
      const reason = typeof event['reason'] === 'string' ? event['reason'].slice(0, 300) : typeof event['message'] === 'string' ? event['message'].slice(0, 300) : null;
      if (reason) track.endedEarly ??= reason;
      void writeJson(session.manifestPath, session.manifest).catch(() => undefined);
      this.emit();
      if (this.status === 'recording' && session.manifest.tracks.every(t => t.stoppedAt !== null)) {
        void this.stop('Every recording source stopped.').catch(() => undefined);
      }
    }
  }

  private async checkSpace(): Promise<void> {
    const session = this.session;
    if (!session || this.status !== 'recording') return;
    await writeJson(session.manifestPath, session.manifest).catch(() => undefined);
    const free = await freeBytes(session.folder).catch(() => Infinity);
    if (free < MIN_RUNNING_BYTES) await this.stop('Disk space ran low, so Athena stopped and saved the recording.').catch(() => undefined);
  }

  private fromRecorder(event: IpcMainEvent): boolean {
    return this.recorder !== null && !this.recorder.isDestroyed() && event.sender === this.recorder.webContents;
  }

  private ensureRecorder(): Promise<void> {
    if (this.idleTimer !== null) { clearTimeout(this.idleTimer); this.idleTimer = null; }
    if (this.recorder !== null && !this.recorder.isDestroyed() && this.recorderReady !== null) return this.recorderReady;
    const win = new BrowserWindow({
      show: false, width: 320, height: 240, skipTaskbar: true, title: 'Athena recorder',
      webPreferences: { preload: this.recorderPreload, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    this.recorder = win;
    this.recorderReady = new Promise<void>(done => { this.markReady = done; });
    win.webContents.on('render-process-gone', () => {
      if (this.recorder === win) { this.recorder = null; this.recorderReady = null; }
      for (const [id, item] of this.pending) { clearTimeout(item.timer); item.reject(new Error('The recorder stopped unexpectedly.')); this.pending.delete(id); }
      if (this.session) void this.stop('The recorder stopped unexpectedly. The files hold everything captured up to that point.').catch(() => undefined);
    });
    win.on('closed', () => { if (this.recorder === win) { this.recorder = null; this.recorderReady = null; } });
    void win.loadFile(this.recorderHtml);
    return this.recorderReady;
  }

  private releaseSoon(): void {
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.status === 'idle' && this.pending.size === 0) this.close();
    }, RECORDER_IDLE_MS);
  }

  private async command(type: string, payload: Record<string, unknown>, timeout = COMMAND_TIMEOUT_MS): Promise<unknown> {
    if (type === 'cancel' && (this.recorder === null || this.recorder.isDestroyed())) return undefined;
    await this.ensureRecorder();
    const win = this.recorder;
    if (win === null || win.isDestroyed()) throw new Error('The recorder is not available.');
    const id = randomUUID();
    return new Promise((done, fail) => {
      const timer = setTimeout(() => { this.pending.delete(id); fail(new Error('The recorder did not respond in time.')); }, timeout);
      this.pending.set(id, { resolve: done, reject: fail, timer });
      win.webContents.send('recorder:command', { id, type, ...payload });
    });
  }

  private emit(): void {
    if (this.stateTimer !== null) { clearTimeout(this.stateTimer); this.stateTimer = null; }
    this.broadcast(this.state());
  }

  private emitSoon(): void {
    if (this.stateTimer !== null) return;
    this.stateTimer = setTimeout(() => { this.stateTimer = null; this.broadcast(this.state()); }, STATE_THROTTLE_MS);
  }

  private async refreshRecent(): Promise<void> {
    const out: RecordingSummary[] = [];
    for (const path of this.settings.recent) {
      const manifest = await readManifest(path);
      if (manifest) out.push(summarise(path, manifest));
    }
    this.recent = out;
  }

  private async save(): Promise<void> {
    await writeJson(this.settingsPath, this.settings);
  }
}

/** Open windows that can be captured, largest first (the recorder itself is hidden and not offered). */
async function captureWindows(): Promise<RecordingWindow[]> {
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } });
  return sources
    .filter(s => s.name.trim() !== '' && s.name !== 'Athena recorder' && !OVERLAY_TITLES.has(s.name))
    .map(s => {
      const size = windowPixelSize(s.id);
      return { windowId: s.id, label: s.name.trim().slice(0, 200), width: size?.width ?? null, height: size?.height ?? null };
    })
    .filter(w => w.width === null || (w.width >= 200 && w.height !== null && w.height >= 150))
    .sort((a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0));
}

function summarise(manifestPath: string, m: RecordingManifest): RecordingSummary {
  return {
    folder: resolve(manifestPath, '..'), title: m.title, noteId: m.noteId, status: m.status, createdAt: m.createdAt, reason: m.reason,
    durationMs: m.startedAt !== null && m.stoppedAt !== null ? Math.max(0, m.stoppedAt - m.startedAt) : null,
    tracks: m.tracks.map(t => ({ file: t.file, kind: t.kind, role: t.role, label: t.label, bytes: t.bytes, offsetMs: t.offsetMs, endedEarly: t.endedEarly })),
  };
}

async function readManifest(path: string): Promise<RecordingManifest | null> {
  try {
    const raw: unknown = JSON.parse(await readFile(path, 'utf8'));
    return isManifest(raw) ? raw : null;
  } catch { return null; }
}

/** Writes through a temporary file so a crash never leaves half a manifest. */
async function writeJson(path: string, value: unknown): Promise<void> {
  const temp = `${path}.${process.pid.toString()}.tmp`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await rename(temp, path);
}

async function freeBytes(path: string): Promise<number> {
  const stats = await statfs(path);
  return Number(stats.bavail) * Number(stats.bsize);
}

async function uniqueFolder(base: string): Promise<string> {
  for (let n = 1; n < 100; n += 1) {
    const path = n === 1 ? base : `${base} (${n.toString()})`;
    try { await mkdir(path, { recursive: false }); return path; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  }
  throw new Error('Could not create a folder for this recording.');
}

function openFile(path: string): Promise<WriteStream> {
  return new Promise((done, fail) => {
    const stream = createWriteStream(path, { flags: 'wx' });
    stream.once('open', () => { done(stream); });
    stream.once('error', fail);
  });
}

function closeFile(stream: WriteStream): Promise<void> {
  return new Promise((done, fail) => {
    if (stream.closed || stream.destroyed) { done(); return; }
    stream.once('error', fail);
    stream.end(() => { done(); });
  });
}
