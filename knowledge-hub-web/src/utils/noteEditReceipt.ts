import type { NoteEditDeliveryResult } from '../types/ai';

const MAX_VERSION_ID = 64;

export function isNoteEditReceipt(value: unknown): value is NoteEditDeliveryResult {
  if (!value || typeof value !== 'object' || !('state' in value)
    || !('failed' in value) || !Array.isArray(value.failed) || !value.failed.every(item => typeof item === 'string')
    || !('applied' in value) || typeof value.applied !== 'number' || !Number.isSafeInteger(value.applied) || value.applied < 0
    || 'background' in value && typeof value.background !== 'boolean'
    || 'noteId' in value && (!('background' in value) || value.background !== true || !('versionId' in value)
      || value.state === 'blocked' || typeof value.noteId !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value.noteId))
    || 'error' in value && typeof value.error !== 'string'
    || 'versionId' in value && (typeof value.versionId !== 'string' || !value.versionId.trim() || value.versionId.length > MAX_VERSION_ID)) return false;
  switch (value.state) {
    case 'saved': return value.applied > 0 && !value.failed.length && !('error' in value && value.error);
    case 'partial': return value.applied > 0 && value.failed.length > 0;
    case 'blocked': return true;
    default: return false;
  }
}
