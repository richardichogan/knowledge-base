import type { MemoryScopeType } from '../types';
import { noteDraftIdentity } from '../services/auth';

export interface MemoryDraft {
  content: string;
  scopeType: MemoryScopeType;
  scopeValue: string;
  revision: number;
  token: string;
  sequence?: number;
}
export type NewMemoryDraft = Pick<MemoryDraft, 'content' | 'scopeType' | 'scopeValue'>;

function identity(): string {
  const current = noteDraftIdentity.get();
  if (!current) throw new Error('Sign in with the original account to recover memory drafts.');
  return encodeURIComponent(current);
}
const key = (id: string): string => `athena-memory-draft:${identity()}:${id}`;

export function readMemoryDraft(id: string): MemoryDraft | null {
  const raw = sessionStorage.getItem(key(id));
  if (raw === null) return null;
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object' || !('content' in value) || typeof value.content !== 'string'
    || !('scopeType' in value)
    || !('scopeValue' in value) || typeof value.scopeValue !== 'string'
    || !('revision' in value) || typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision) || value.revision < 1
    || !('token' in value) || typeof value.token !== 'string') {
    throw new Error('The saved local memory draft is invalid. It has not been removed.');
  }
  const scopeType = (['global', 'persona', 'project', 'output', 'agent', 'feature', 'skill'] as const).find(scope => scope === value.scopeType);
  if (!scopeType) throw new Error('The saved local memory draft has an invalid scope. It has not been removed.');
  if ('sequence' in value && (!Number.isSafeInteger(value.sequence) || Number(value.sequence) < 1)) {
    throw new Error('The saved local memory draft has an invalid sequence. It has not been removed.');
  }
  return { content: value.content, scopeType,
    scopeValue: value.scopeValue, revision: value.revision, token: value.token,
    ...('sequence' in value ? { sequence: Number(value.sequence) } : {}) };
}

export function writeMemoryDraft(id: string, draft: MemoryDraft): void {
  sessionStorage.setItem(key(id), JSON.stringify(draft));
}

export function removeMemoryDraft(id: string): void {
  sessionStorage.removeItem(key(id));
}
export function removeMemoryDraftIfUnchanged(id: string, expected: MemoryDraft | null): boolean {
  const current = readMemoryDraft(id);
  if (JSON.stringify(current) !== JSON.stringify(expected)) return false;
  if (current) removeMemoryDraft(id);
  return true;
}

const newKey = (category: string): string => `athena-memory-new:${identity()}:${category}`;
export function readNewMemoryDraft(category: string): NewMemoryDraft | null {
  const raw = sessionStorage.getItem(newKey(category));
  if (raw === null) return null;
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object' || !('content' in value) || typeof value.content !== 'string'
    || !('scopeType' in value) || !('scopeValue' in value) || typeof value.scopeValue !== 'string') {
    throw new Error('The saved new-entry draft is invalid. It has not been removed.');
  }
  const scopeType = (['global', 'persona', 'project', 'output', 'agent', 'feature', 'skill'] as const).find(scope => scope === value.scopeType);
  if (!scopeType) throw new Error('The saved new-entry draft has an invalid scope. It has not been removed.');
  return { content: value.content, scopeType, scopeValue: value.scopeValue };
}
export function writeNewMemoryDraft(category: string, draft: NewMemoryDraft): void {
  sessionStorage.setItem(newKey(category), JSON.stringify(draft));
}
export function removeNewMemoryDraft(category: string): void {
  sessionStorage.removeItem(newKey(category));
}
export function removeNewMemoryDraftIfUnchanged(category: string, expected: NewMemoryDraft | null): boolean {
  const current = readNewMemoryDraft(category);
  if (JSON.stringify(current) !== JSON.stringify(expected)) return false;
  if (current) removeNewMemoryDraft(category);
  return true;
}
