/**
 * Chat tools for Athena Desktop's multi-track recorder.
 *
 * The server never touches the PC: the desktop page sends the recorder's state
 * with each chat turn, and start/stop are proposals the user confirms in the
 * chat card before Athena Desktop acts on them.
 */
import type { LlmToolDefinition } from './foundryClient.js';
import { promptGuidance } from './operationalGuidance.js';

const STATUSES = new Set(['idle', 'starting', 'recording', 'stopping']);
const RECORDING_STATUSES = new Set(['recording', 'complete', 'partial', 'interrupted']);
const ROLES = new Set(['camera', 'slides', 'teleprompter', 'screen']);
const MAX_RECENT = 10;
const MAX_TRACKS = 4;
const MAX_FILE_OR_LABEL_LENGTH = 200;
const MAX_REASON_LENGTH = 300;
const MAX_FOLDER_LENGTH = 500;
const MAX_NOTE_ID_LENGTH = 100;
const MAX_TIMESTAMP_LENGTH = 40;
const MAX_SCREENS = 3;

export interface RecordingTrackContext {
  file: string; role: string; label: string; bytes: number; offsetMs: number | null; endedEarly: string | null;
}
export interface RecordingSummaryContext {
  folder: string; title: string; noteId: string | null; status: string; createdAt: string; durationMs: number | null;
  reason: string | null; tracks: RecordingTrackContext[];
}
export interface RecordingContext {
  status: string;
  folder: string | null;
  error: string | null;
  active: { folder: string; title: string; noteId: string | null; startedAt: number | null; tracks: RecordingTrackContext[] } | null;
  recent: RecordingSummaryContext[];
  /** The sources last chosen in the recording dialog, used when Athena starts a recording. */
  usualSources: { camera: string | null; microphone: string | null; screens: Array<{ kind: 'screen' | 'window'; label: string; role: string }> } | null;
}

export interface RecordingActionProposal {
  action: 'start' | 'stop';
  noteId: string | null;
  title: string;
  reason: string;
}

export const RECORDING_TOOL_NAMES = new Set(['read_recording_status', 'propose_recording']);

const str = (value: unknown, max: number): string => typeof value === 'string' ? value.slice(0, max) : '';
const strOrNull = (value: unknown, max: number): string | null => typeof value === 'string' && value !== '' ? value.slice(0, max) : null;
const num = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;

function tracks(value: unknown): RecordingTrackContext[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_TRACKS).filter((t): t is Record<string, unknown> => !!t && typeof t === 'object').map(t => ({
    file: str(t['file'], MAX_FILE_OR_LABEL_LENGTH), role: ROLES.has(String(t['role'])) ? String(t['role']) : 'screen', label: str(t['label'], MAX_FILE_OR_LABEL_LENGTH),
    bytes: num(t['bytes']) ?? 0, offsetMs: num(t['offsetMs']), endedEarly: strOrNull(t['endedEarly'], MAX_REASON_LENGTH),
  }));
}

/** The recorder state from a chat request, or undefined when the page is not in a recording-capable Athena Desktop. */
export function parseRecordingContext(value: unknown): RecordingContext | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const v = value as Record<string, unknown>;
  if (!STATUSES.has(String(v['status']))) return undefined;
  const active = v['active'] && typeof v['active'] === 'object' ? v['active'] as Record<string, unknown> : null;
  const usual = v['usualSources'] && typeof v['usualSources'] === 'object' ? v['usualSources'] as Record<string, unknown> : null;
  return {
    status: String(v['status']),
    folder: strOrNull(v['folder'], MAX_FOLDER_LENGTH),
    error: strOrNull(v['error'], MAX_FOLDER_LENGTH),
    active: active === null ? null : {
      folder: str(active['folder'], MAX_FOLDER_LENGTH), title: str(active['title'], MAX_FILE_OR_LABEL_LENGTH), noteId: strOrNull(active['noteId'], MAX_NOTE_ID_LENGTH),
      startedAt: num(active['startedAt']), tracks: tracks(active['tracks']),
    },
    recent: (Array.isArray(v['recent']) ? v['recent'] : []).slice(0, MAX_RECENT)
      .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
      .map(r => ({
        folder: str(r['folder'], MAX_FOLDER_LENGTH), title: str(r['title'], MAX_FILE_OR_LABEL_LENGTH), noteId: strOrNull(r['noteId'], MAX_NOTE_ID_LENGTH),
        status: RECORDING_STATUSES.has(String(r['status'])) ? String(r['status']) : 'partial', createdAt: str(r['createdAt'], MAX_TIMESTAMP_LENGTH),
        durationMs: num(r['durationMs']), reason: strOrNull(r['reason'], MAX_REASON_LENGTH), tracks: tracks(r['tracks']),
      })),
    usualSources: usual === null ? null : {
      camera: strOrNull(usual['camera'], MAX_FILE_OR_LABEL_LENGTH), microphone: strOrNull(usual['microphone'], MAX_FILE_OR_LABEL_LENGTH),
      screens: (Array.isArray(usual['screens']) ? usual['screens'] : []).slice(0, MAX_SCREENS)
        .filter((s): s is Record<string, unknown> => !!s && typeof s === 'object')
        .map(s => ({ kind: s['kind'] === 'window' ? 'window' : 'screen', label: str(s['label'], MAX_FILE_OR_LABEL_LENGTH), role: ROLES.has(String(s['role'])) ? String(s['role']) : 'screen' })),
    },
  };
}

export const RECORDING_TOOLS: LlmToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'read_recording_status',
      description: "Reads Athena Desktop's multi-track recorder on this PC: whether it is recording, the live tracks, the save folder, the usual sources, and recent recordings with their saved files, roles, sizes, timing offsets and any track that ended early.",
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_recording',
      description: 'Proposes starting or stopping a multi-track recording (camera with microphone plus screens, one file each) in Athena Desktop. The user confirms it in the chat; nothing starts or stops until then. Starting uses the usual sources, which the user can change before confirming.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['start', 'stop'] },
          title: { type: 'string', description: 'Name for the recording folder, normally the open script title. Ignored when stopping.' },
          reason: { type: 'string', description: 'One short line shown on the confirmation card.' },
        },
        required: ['action'],
      },
    },
  },
];

export async function executeRecordingTool(
  name: string,
  args: Record<string, unknown>,
  context: RecordingContext | undefined,
  proposals: RecordingActionProposal[] | undefined,
  noteId: string | undefined,
): Promise<unknown> {
  if (context === undefined) return { error: 'Recording is only available in an up-to-date Athena Desktop.' };
  if (name === 'read_recording_status') return context;
  if (name === 'propose_recording') {
    const action = args['action'];
    if (action !== 'start' && action !== 'stop') return { error: 'action must be "start" or "stop".' };
    if (action === 'start' && context.status !== 'idle') return { error: 'A recording is already running; propose stopping it instead.' };
    if (action === 'stop' && context.status === 'idle') return { error: 'Nothing is recording.' };
    if (action === 'start' && context.folder === null) return { error: await promptGuidance('recording-folder-required') };
    const proposal: RecordingActionProposal = {
      action, noteId: action === 'start' ? noteId ?? null : context.active?.noteId ?? null,
      title: action === 'start' ? str(args['title'], MAX_FILE_OR_LABEL_LENGTH).trim() || 'Recording' : context.active?.title ?? 'Recording',
      reason: str(args['reason'], MAX_REASON_LENGTH).trim(),
    };
    if (proposals !== undefined) {
      const existing = proposals.findIndex(p => p.action === action);
      if (existing >= 0) proposals.splice(existing, 1, proposal);
      else proposals.push(proposal);
    }
    return { proposed: true, action, note: await promptGuidance('recording-confirmation-note') };
  }
  return { error: `Unknown recording tool ${name}` };
}
