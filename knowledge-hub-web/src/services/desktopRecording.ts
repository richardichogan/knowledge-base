/**
 * Athena Desktop's recorder state, shared by the script toolbar, the Updates
 * panel and Athena's chat context. Absent outside a recording-capable desktop.
 */
import { useSyncExternalStore } from 'react';
import { getDesktop, type DesktopRecording, type RecordingSourceChoice, type RecordingState, type ScreenRole } from '../types/desktop';

export interface UsualSources {
  camera: { deviceId: string; label: string } | null;
  microphone: { deviceId: string; label: string } | null;
  /** Displays by ID; windows by capture ID, which lasts only while that window stays open. */
  screens: Array<{ displayId?: number; windowId?: string; label: string; role: ScreenRole }>;
}

const USUAL_KEY = 'athena.recording.sources';
let snapshot: RecordingState | null = null;
let subscribed = false;
const listeners = new Set<() => void>();

export function desktopRecording(): DesktopRecording | null {
  return getDesktop()?.recording ?? null;
}

function publish(state: RecordingState): void {
  snapshot = state;
  for (const listener of listeners) listener();
}

function ensureSubscribed(): void {
  const recording = desktopRecording();
  if (subscribed || recording === null) return;
  subscribed = true;
  recording.onState(publish);
  void recording.state().then(publish).catch(() => { /* an older desktop without the recorder */ });
}

function subscribe(listener: () => void): () => void {
  ensureSubscribed();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useDesktopRecording(): RecordingState | null {
  return useSyncExternalStore(subscribe, () => snapshot, () => null);
}

export function readUsualSources(): UsualSources | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(USUAL_KEY) ?? 'null');
    if (!raw || typeof raw !== 'object') return null;
    const v = raw as Partial<UsualSources>;
    return { camera: v.camera ?? null, microphone: v.microphone ?? null, screens: Array.isArray(v.screens) ? v.screens : [] };
  } catch { return null; }
}

export function saveUsualSources(sources: UsualSources): void {
  try { localStorage.setItem(USUAL_KEY, JSON.stringify(sources)); } catch { /* storage full or blocked */ }
}

/** Starts with the usual sources, keeping only those still connected. */
export async function startWithUsualSources(noteId: string | null, title: string): Promise<RecordingState> {
  const recording = desktopRecording();
  if (recording === null) throw new Error('Recording needs an up-to-date Athena Desktop.');
  const usual = readUsualSources();
  if (usual === null) throw new Error('Choose the sources once from Record in the script toolbar first.');
  const sources = await recording.sources();
  const camera = usual.camera && sources.cameras.some(c => c.deviceId === usual.camera?.deviceId) ? usual.camera : null;
  const microphone = camera && usual.microphone && sources.microphones.some(m => m.deviceId === usual.microphone?.deviceId) ? usual.microphone : null;
  const screens: RecordingSourceChoice[] = [];
  for (const s of usual.screens) {
    if (s.windowId !== undefined) {
      const open = sources.windows.find(w => w.windowId === s.windowId) ?? sources.windows.find(w => w.label === s.label);
      if (open !== undefined) screens.push({ windowId: open.windowId, role: s.role });
    } else if (s.displayId !== undefined && sources.screens.some(d => d.displayId === s.displayId)) screens.push({ displayId: s.displayId, role: s.role });
  }
  if ((usual.camera && !camera) || screens.length < usual.screens.length) {
    throw new Error('Some of the usual sources are not connected or the window has closed. Choose the sources again from Record in the script toolbar.');
  }
  return recording.start({ noteId, title, camera, microphone, screens });
}

/** What Athena sees of the recorder with each chat turn. */
export async function recordingChatContext(): Promise<Record<string, unknown> | undefined> {
  const recording = desktopRecording();
  if (recording === null) return undefined;
  const state = snapshot ?? await recording.state().catch(() => null);
  if (state === null) return undefined;
  const usual = readUsualSources();
  return {
    status: state.status, folder: state.folder, error: state.error, active: state.active, recent: state.recent.slice(0, 10),
    usualSources: usual === null ? null : {
      camera: usual.camera?.label ?? null, microphone: usual.microphone?.label ?? null,
      screens: usual.screens.map(s => ({ kind: s.windowId !== undefined ? 'window' : 'screen', label: s.label, role: s.role })),
    },
  };
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2).toString()} MB`;
  return `${Math.round(bytes / 1024).toString()} KB`;
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  const two = (n: number): string => n.toString().padStart(2, '0');
  return h > 0 ? `${h.toString()}:${two(m)}:${two(s)}` : `${m.toString()}:${two(s)}`;
}
