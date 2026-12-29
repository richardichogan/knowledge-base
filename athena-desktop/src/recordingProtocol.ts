/** Recording messages from Athena Desktop (types only; knowledge-hub-web/src/types/desktop.ts mirrors them). */
import type { RecordingStatus, ScreenRole, TrackKind, TrackRole } from './recordingPlan';

export type { RecordingStatus, ScreenRole, TrackKind, TrackRole };

export interface RecordingDevice { deviceId: string; label: string }

export interface RecordingScreen {
  displayId: number;
  label: string;
  width: number;
  height: number;
  primary: boolean;
}

export interface RecordingSources {
  cameras: RecordingDevice[];
  microphones: RecordingDevice[];
  screens: RecordingScreen[];
  /** Open windows that can be recorded on their own, e.g. a browser sized to 1920×1080. */
  windows: RecordingWindow[];
  folder: string | null;
}

export interface RecordingWindow {
  windowId: string;
  label: string;
  /** Visible size in pixels; null when Windows does not report it. */
  width: number | null;
  height: number | null;
}

export interface RecordingTrackSummary {
  file: string;
  kind: TrackKind;
  role: TrackRole;
  label: string;
  bytes: number;
  offsetMs: number | null;
  endedEarly: string | null;
}

export interface RecordingSummary {
  folder: string;
  title: string;
  noteId: string | null;
  status: RecordingStatus;
  createdAt: string;
  durationMs: number | null;
  reason: string | null;
  tracks: RecordingTrackSummary[];
}

export interface RecordingState {
  status: 'idle' | 'starting' | 'recording' | 'stopping';
  /** Where new recordings are saved; null until one is chosen. */
  folder: string | null;
  active: (Omit<RecordingSummary, 'status' | 'durationMs' | 'reason'> & { startedAt: number | null }) | null;
  recent: RecordingSummary[];
  /** The last start, stop or device failure, cleared by the next successful start. */
  error: string | null;
}
