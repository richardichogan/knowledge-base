/**
 * Athena Desktop bridge — present as `window.athenaDesktop` only when Athena
 * runs inside the desktop app (athena-desktop/src/preload.ts). Every file path
 * is checked against the user's chosen folders in the desktop app itself.
 */

import type { CommandRequest, DesktopCommandState, PresentationDisplay, PresentationScript, PresentationVideoState } from '../../../athena-desktop/src/elgatoProtocol';
import type { VisualVideoMode } from '../../../knowledge-hub-backend/src/types/visualComposition';
export type {
  DesktopCommand, CommandRequest, DesktopCommandState, PresentationDisplay, PresentationRun,
  PresentationVideoState, PresentationVisualScene,
} from '../../../athena-desktop/src/elgatoProtocol';
export type ScreenRole = 'slides' | 'teleprompter' | 'screen';
export type TrackRole = 'camera' | ScreenRole;
export interface RecordingDevice { deviceId: string; label: string }
export interface RecordingScreen { displayId: number; label: string; width: number; height: number; primary: boolean }
export interface RecordingWindow { windowId: string; label: string; width: number | null; height: number | null }
export interface RecordingSources { cameras: RecordingDevice[]; microphones: RecordingDevice[]; screens: RecordingScreen[]; windows: RecordingWindow[]; folder: string | null }
/** A whole display or one window, with its Show Runner role. */
export type RecordingSourceChoice = { displayId: number; role: ScreenRole } | { windowId: string; role: ScreenRole };
export interface RecordingTrackSummary {
  file: string; kind: 'camera' | 'screen'; role: TrackRole; label: string; bytes: number; offsetMs: number | null; endedEarly: string | null;
}
/** A saved recording, read from its manifest by Athena Desktop (athena-desktop/src/recordingProtocol.ts). */
export interface RecordingSummary {
  folder: string; title: string; noteId: string | null; status: 'recording' | 'complete' | 'partial' | 'interrupted';
  createdAt: string; durationMs: number | null; reason: string | null; tracks: RecordingTrackSummary[];
}
export interface RecordingState {
  status: 'idle' | 'starting' | 'recording' | 'stopping';
  folder: string | null;
  active: (Omit<RecordingSummary, 'status' | 'durationMs' | 'reason'> & { startedAt: number | null }) | null;
  recent: RecordingSummary[];
  error: string | null;
}

/** Multi-track recording (Athena Desktop 0.1.43+): camera with microphone plus up to three screens, one file each. */
export interface DesktopRecording {
  state(): Promise<RecordingState>;
  sources(): Promise<RecordingSources>;
  /** Opens a folder picker; null when cancelled. */
  chooseFolder(): Promise<string | null>;
  start(value: {
    noteId: string | null; title: string;
    camera: { deviceId: string; label: string } | null;
    microphone: { deviceId: string; label: string } | null;
    screens: RecordingSourceChoice[];
  }): Promise<RecordingState>;
  stop(): Promise<RecordingState>;
  showFolder(path: string): Promise<void>;
  /** Shows borders round the chosen screens and windows and a camera preview; null clears them. Absent in older desktops. */
  preview?(value: { camera: string | null; screens: RecordingSourceChoice[] } | null): Promise<void>;
  onState(listener: (state: RecordingState) => void): () => void;
}

export interface DesktopPresentation {
  scriptAnnotations?: boolean;
  scriptVisuals?: boolean;
  scriptVisualCompositions?: boolean;
  scriptVisualMotion?: boolean;
  scriptVisualCraft?: boolean;
  scriptVisualBranding?: boolean;
  scriptVisualAssets?: boolean;
  scriptVisualThemes?: boolean;
  scriptVisualImagineTheme?: boolean;
  scriptVisualFreeformTheme?: boolean;
  scriptVisualFreeformPages?: boolean;
  scriptVisualDeckStages?: boolean;
  scriptVisualVideo?: boolean;
  scriptDemo?: boolean;
  scriptDemoInspection?: boolean;
  scriptDemoWorkforce?: boolean;
  /** Plays imported application demos (docs/athena-demo-package.md). */
  scriptAppDemo?: boolean;
  /** Runs application demo setup, button clicks, dropdown choices, text-located targets and on-screen notes. */
  appDemoControls?: boolean;
  /** HTTPS demo origins the presenter approved on this PC. */
  demoOrigins?(): Promise<string[]>;
  removeDemoOrigin?(origin: string): Promise<string[]>;
  openDemo?(value: PresentationScript & { displayId: number; demoDisplayId: number }): Promise<void>;
  videoState?(): Promise<PresentationVideoState>;
  setVideoMode?(mode: VisualVideoMode, noteId: string): Promise<PresentationVideoState>;
  onVideoState?(listener: (value: PresentationVideoState) => void): () => void;
  openVisuals?(): Promise<void>;
  open(noteId?: string): Promise<void>;
  displays(): Promise<(PresentationDisplay & { preferred?: boolean; preferredDemo?: boolean })[]>;
  setDisplay?(id: number | null): Promise<void>;
  setDemoDisplay?(id: number | null): Promise<void>;
  identify(id: number): Promise<void>;
  state(): Promise<DesktopCommandState>;
  close(): Promise<void>;
  start(value: PresentationScript & { displayId: number }): Promise<void>;
  present?(value: PresentationScript): Promise<void>;
  release?(): Promise<void>;
  command(value: CommandRequest): Promise<void>;
  noteCommand?(noteId: string, command: 'play' | 'pause'): Promise<void>;
  options(value: { mirror: boolean; flip: boolean; opacity?: number }): Promise<void>;
  onState(listener: (value: DesktopCommandState) => void): () => void;
  onNote(listener: (value: string) => void): () => void;
  pairingStatus(): Promise<{ enabled: boolean; error: string | null }>;
  pair(): Promise<{ enabled: boolean; error: string | null }>;
  copyKey(): Promise<void>;
  revoke(): Promise<{ enabled: boolean; error: string | null }>;
}

export interface DesktopFolder {
  id: string;
  name: string;
  path: string;
  source?: 'daily-insights';
}

export interface DesktopFileInfo {
  path: string;
  folderId: string;
  localKey: string;
  hash: string;
  size: number;
  modifiedAt: string;
}

export interface DesktopSkippedFile {
  path: string;
  reason: string;
}

export interface AthenaDesktopBridge {
  version: string;
  idleSeconds?(): Promise<number>;
  /** Whether a program other than Athena (Teams, Zoom and so on) is recording from a microphone. Desktop 0.1.34 and later. */
  microphoneInUse?(): Promise<boolean>;
  claimNotice?(key: string): Promise<boolean>;
  notify?(value: { title: string; body: string; path: string }): Promise<boolean>;
  clipboardSource?(text: string): Promise<{ app: string | null; document: string | null; url: string | null } | null>;
  presentation?: DesktopPresentation;
  recording?: DesktopRecording;
  onCommand?(listener: (request: CommandRequest) => Promise<void>): () => void;
  voiceState?(value: { recording: boolean; transcribing: boolean }): Promise<void>;
  device(): Promise<{ deviceId: string; deviceName: string }>;
  listFolders(): Promise<DesktopFolder[]>;
  /** Opens a folder picker; null when cancelled. */
  addFolder(): Promise<DesktopFolder | null>;
  /** Explicit opt-in to structured M365 report capture. Requires rebuilt desktop. */
  addDailyInsights?(): Promise<DesktopFolder | null>;
  removeFolder(id: string): Promise<DesktopFolder | null>;
  scan(): Promise<{ files: DesktopFileInfo[]; skipped: DesktopSkippedFile[] }>;
  readFile(path: string): Promise<{ name: string; path: string; data: Uint8Array }>;
  /** The file's text, or null when it does not exist yet. */
  readText(path: string): Promise<string | null>;
  writeText(path: string, content: string): Promise<void>;
  showInFolder(path: string): Promise<void>;
  /** Opens a file picker inside the allowed folders; null when cancelled. */
  pickFile(): Promise<string | null>;
  /** Called (debounced) when files in the folders change. Returns an unsubscribe. */
  onFilesChanged(listener: () => void): () => void;
  /** Desktop 0.1.3+: an Athena `/chat?…` link opened elsewhere, to show in the floating chat (the chat window in older versions). */
  onOpenChat?(listener: (path: string) => void): () => void;
  /** Desktop 0.1.29+: an Athena page link (Think, Plan…) opened elsewhere, to show in this main window. */
  onOpenPath?(listener: (path: string) => void): () => void;
}

declare global {
  interface Window {
    athenaDesktop?: AthenaDesktopBridge;
  }
}

/** The desktop bridge, or null in a normal browser / the PWA. */
export function getDesktop(): AthenaDesktopBridge | null {
  return typeof window !== 'undefined' && window.athenaDesktop !== undefined ? window.athenaDesktop : null;
}

/** Electron wraps errors from the main process as "Error invoking remote method 'x': Error: message". */
export function desktopErrorMessage(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return text.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}
