/**
 * Pure rules for multi-track recordings: names, roles, the manifest and the
 * timing offsets Show Runner uses to align the separate files.
 */

export const SCREEN_ROLES = ['slides', 'teleprompter', 'screen'] as const;
export type ScreenRole = (typeof SCREEN_ROLES)[number];
export type TrackRole = 'camera' | ScreenRole;
export type TrackKind = 'camera' | 'screen';
export const MAX_SCREENS = 3;
export const ROLE_LABELS: Record<TrackRole, string> = {
  camera: 'Camera', slides: 'Slides', teleprompter: 'Teleprompter', screen: 'Screen',
};

export type RecordingStatus = 'recording' | 'complete' | 'partial' | 'interrupted';

export interface ManifestTrack {
  id: string;
  file: string;
  kind: TrackKind;
  role: TrackRole;
  label: string;
  mimeType: string;
  startedAt: number | null;
  firstChunkAt: number | null;
  stoppedAt: number | null;
  bytes: number;
  /** Milliseconds after the reference track (the camera when there is one) that this track started. */
  offsetMs: number | null;
  endedEarly: string | null;
}

export interface RecordingManifest {
  version: 1;
  app: 'Athena Desktop';
  noteId: string | null;
  title: string;
  status: RecordingStatus;
  createdAt: string;
  startedAt: number | null;
  stoppedAt: number | null;
  reason: string | null;
  referenceTrack: string | null;
  tracks: ManifestTrack[];
}

/** A whole display, or one window (desktopCapturer window source ID) recorded at its own size. */
export type ScreenChoice = { displayId: number; role: ScreenRole } | { windowId: string; role: ScreenRole };

export interface RecordingRequest {
  noteId: string | null;
  title: string;
  camera: { deviceId: string; label: string } | null;
  microphone: { deviceId: string; label: string } | null;
  screens: ScreenChoice[];
}

const FOLDER_UNSAFE = /[<>:"/\\|?*\u0000-\u001f]/g;
const MAX_TITLE = 80;

/** Folder name for one recording session: "<script title> <yyyy-mm-dd hh.mm.ss>". */
export function sessionFolderName(title: string, at: Date): string {
  const clean = title.replace(FOLDER_UNSAFE, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, MAX_TITLE).trim();
  const two = (n: number): string => n.toString().padStart(2, '0');
  const stamp = `${at.getFullYear().toString()}-${two(at.getMonth() + 1)}-${two(at.getDate())} ${two(at.getHours())}.${two(at.getMinutes())}.${two(at.getSeconds())}`;
  return `${clean || 'Recording'} ${stamp}`;
}

/** File names are only the role, so Show Runner's name-based role guess is never misled by the script title. */
export function trackFileName(role: TrackRole, extension: string, taken: ReadonlySet<string>): string {
  let name = `${role}.${extension}`;
  for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${role}-${n.toString()}.${extension}`;
  return name;
}

export function extensionFor(mimeType: string): string {
  return mimeType.toLowerCase().startsWith('video/mp4') ? 'mp4' : 'webm';
}

export function defaultScreenRole(index: number): ScreenRole {
  return SCREEN_ROLES[Math.min(index, SCREEN_ROLES.length - 1)] ?? 'screen';
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function device(value: unknown): { deviceId: string; label: string } | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object') throw new Error('Choose a camera and microphone from the list.');
  const v = value as Record<string, unknown>;
  const deviceId = text(v['deviceId'], 512);
  if (!deviceId) throw new Error('Choose a camera and microphone from the list.');
  return { deviceId, label: text(v['label'], 200) || 'Unnamed device' };
}

/** Validates a start request from the Athena page against the connected displays and open windows. */
export function parseRecordingRequest(value: unknown, displayIds: readonly number[], windowIds: readonly string[] = []): RecordingRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid recording request.');
  const v = value as Record<string, unknown>;
  const noteId = text(v['noteId'], 100);
  if (noteId && !/^[a-zA-Z0-9_-]+$/.test(noteId)) throw new Error('Invalid note ID.');
  const camera = device(v['camera']);
  const microphone = device(v['microphone']);
  const rawScreens = Array.isArray(v['screens']) ? v['screens'] : [];
  if (rawScreens.length > MAX_SCREENS) throw new Error(`Choose up to ${MAX_SCREENS.toString()} screens or windows.`);
  const screens: ScreenChoice[] = [];
  for (const raw of rawScreens) {
    const s = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    const displayId = s['displayId'];
    const windowId = s['windowId'];
    const role = s['role'];
    if (typeof role !== 'string' || !(SCREEN_ROLES as readonly string[]).includes(role)) throw new Error('Choose Slides, Teleprompter or Screen for each screen or window.');
    if (typeof windowId === 'string') {
      if (!windowIds.includes(windowId)) throw new Error('A chosen window has closed. Refresh the sources.');
      if (screens.some(item => 'windowId' in item && item.windowId === windowId)) throw new Error('Each window can be recorded once.');
      screens.push({ windowId, role: role as ScreenRole });
      continue;
    }
    if (typeof displayId !== 'number' || !displayIds.includes(displayId)) throw new Error('A chosen screen is no longer connected. Refresh the sources.');
    if (screens.some(item => 'displayId' in item && item.displayId === displayId)) throw new Error('Each screen can be recorded once.');
    screens.push({ displayId, role: role as ScreenRole });
  }
  if (!camera && screens.length === 0) throw new Error('Choose a camera or at least one screen or window to record.');
  if (microphone && !camera) throw new Error('The microphone is recorded with the camera. Choose a camera too.');
  return { noteId: noteId || null, title: text(v['title'], 200) || 'Recording', camera, microphone, screens };
}

export function newManifest(request: RecordingRequest, createdAt: Date): RecordingManifest {
  return {
    version: 1, app: 'Athena Desktop', noteId: request.noteId, title: request.title, status: 'recording',
    createdAt: createdAt.toISOString(), startedAt: null, stoppedAt: null, reason: null, referenceTrack: null, tracks: [],
  };
}

/** Offsets against the camera, or the earliest track when there is no camera. */
export function withOffsets(manifest: RecordingManifest): RecordingManifest {
  const started = manifest.tracks.filter(t => t.startedAt !== null);
  const reference = started.find(t => t.kind === 'camera')
    ?? [...started].sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0))[0];
  const base = reference?.startedAt ?? null;
  return {
    ...manifest,
    referenceTrack: reference?.id ?? null,
    startedAt: started.length ? Math.min(...started.map(t => t.startedAt ?? Infinity)) : manifest.startedAt,
    tracks: manifest.tracks.map(t => ({ ...t, offsetMs: base === null || t.startedAt === null ? null : Math.round(t.startedAt - base) })),
  };
}

/** Final status: partial when any track ended early or wrote nothing. */
export function finalStatus(manifest: RecordingManifest, stopReason: string | null): RecordingStatus {
  if (stopReason !== null && stopReason !== 'user') return 'partial';
  return manifest.tracks.length > 0 && manifest.tracks.every(t => t.endedEarly === null && t.bytes > 0) ? 'complete' : 'partial';
}

/** A manifest still marked recording when the app starts belongs to a recording the app never finished. */
export function markInterrupted(manifest: RecordingManifest): RecordingManifest {
  if (manifest.status !== 'recording') return manifest;
  return { ...withOffsets(manifest), status: 'interrupted', reason: manifest.reason ?? 'Athena Desktop closed or stopped unexpectedly while recording. The files hold everything written up to that point.' };
}

export function isManifest(value: unknown): value is RecordingManifest {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return v['version'] === 1 && typeof v['title'] === 'string' && typeof v['status'] === 'string' && Array.isArray(v['tracks']);
}
