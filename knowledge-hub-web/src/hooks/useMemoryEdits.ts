import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../services/api';
import { describeApiError, requireApiData } from '../services/apiError';
import { isAxiosError } from 'axios';
import { readMemoryDraft, removeMemoryDraft, writeMemoryDraft, type MemoryDraft } from './memoryDraftStorage';
import { noteDraftIdentity } from '../services/auth';
import { confirmDialog } from '../services/appDialogs';

type Lease = { token: string; valid: boolean };
const retained = new Map<string, { token: string; timer: number }>();
const writes = new Map<string, { chain: Promise<void>; error: unknown }>();

function conflictCode(error: unknown): string | undefined {
  return isAxiosError<{ error?: { code?: string } }>(error) && error.response?.status === 409
    ? error.response.data?.error?.code : undefined;
}

function stopRetaining(id: string): void {
  const held = retained.get(id);
  if (!held) return;
  window.clearInterval(held.timer);
  retained.delete(id);
}

export function useMemoryEdits(): {
  active: boolean;
  statusError: string | null;
  leaseError: string | null;
  leases: Record<string, Lease>;
  acquire: (id: string, draftToken?: string) => Promise<MemoryDraft | null>;
  persist: (id: string, draft: MemoryDraft) => void;
  flush: (id: string) => Promise<MemoryDraft | null>;
  discard: (id: string) => Promise<void>;
  retain: (id: string) => void;
  isRetained: (id: string) => boolean;
  release: (id: string) => void;
} {
  const status = useQuery({
    queryKey: ['memory-editing-status'],
    queryFn: async () => requireApiData(await api.memoryEditingStatus()),
    refetchInterval: 5_000,
  });
  const [leases, setLeases] = useState<Record<string, Lease>>({});
  const [leaseError, setLeaseError] = useState<string | null>(null);
  const [originalIdentity] = useState(() => noteDraftIdentity.snapshot());
  const identitySnapshot = useSyncExternalStore(noteDraftIdentity.subscribe, noteDraftIdentity.snapshot);
  const identityChanged = originalIdentity !== identitySnapshot;
  const current = useRef<Record<string, Lease>>({});
  const mounted = useRef(true);
  const pending = useRef(new Set<string>());
  const update = useCallback((next: Record<string, Lease>): void => {
    current.current = next;
    if (mounted.current) setLeases(next);
  }, []);

  const persist = useCallback((id: string, draft: MemoryDraft): void => {
    const previous = readMemoryDraft(id);
    const sequence = (previous?.sequence ?? 0) + 1;
    const next = { ...draft, sequence };
    writeMemoryDraft(id, next);
    const state = writes.get(id) ?? { chain: Promise.resolve(), error: null };
    writes.set(id, state);
    const identity = noteDraftIdentity.snapshot();
    state.chain = state.chain.then(async () => {
      if (identity !== noteDraftIdentity.snapshot()) throw new Error('The signed-in session changed; the local draft was retained.');
      await api.saveMemoryDraft(id, next.token, { content: next.content, scopeType: next.scopeType,
        scopeValue: next.scopeValue, revision: next.revision, sequence }).then(requireApiData);
      state.error = null;
      if (mounted.current) setLeaseError(null);
    }).catch((error: unknown) => {
      state.error = error;
      if (mounted.current) setLeaseError(`The draft is only saved in this tab; shared protection could not be updated. ${describeApiError(error)}`);
    });
  }, []);

  const flush = useCallback(async (id: string): Promise<MemoryDraft | null> => {
    const state = writes.get(id);
    if (state) {
      await state.chain;
      if (state.error) throw state.error;
    }
    return readMemoryDraft(id);
  }, []);

  const discard = useCallback(async (id: string): Promise<void> => {
    const draft = await flush(id);
    if (draft?.sequence) await api.discardMemoryDraft(id, draft.token, draft.sequence).then(requireApiData);
    removeMemoryDraft(id);
  }, [flush]);

  const release = useCallback((id: string): void => {
    const lease = current.current[id];
    const token = lease?.token ?? retained.get(id)?.token;
    if (!token) return;
    stopRetaining(id);
    const next = { ...current.current };
    delete next[id];
    update(next);
    void api.releaseMemoryEdit(token).then(requireApiData).catch((error: unknown) => {
      console.error('[memory] Could not release edit protection:', error);
    });
  }, [update]);

  const acquire = useCallback(async (id: string, draftToken?: string): Promise<MemoryDraft | null> => {
    if (originalIdentity !== noteDraftIdentity.snapshot()) throw new Error('The signed-in session changed. Reopen Memory before editing.');
    if (current.current[id]?.valid) return readMemoryDraft(id);
    if (pending.current.has(id)) throw new Error('Opening this editor is already in progress.');
    pending.current.add(id);
    setLeaseError(null);
    let acquiredToken: string | undefined;
    try {
      await writes.get(id)?.chain;
      let token: string;
      let shared = null as import('../services/api').SharedMemoryDraft | null;
      if (draftToken) {
        try {
          requireApiData(await api.renewMemoryEdit(draftToken));
          token = draftToken;
          acquiredToken = token;
          shared = (requireApiData(await api.sharedMemoryDrafts()).drafts.find(item => item.memoryId === id)?.draft) ?? null;
        } catch (error) {
          if (conflictCode(error) !== 'MEMORY_EDIT_EXPIRED') throw error;
          stopRetaining(id);
          const edit = requireApiData(await api.acquireMemoryEdit(id).catch(async (failure: unknown) => {
            if (conflictCode(failure) !== 'MEMORY_EDIT_ACTIVE') throw failure;
            if (!await confirmDialog('Take over this edit and restore its shared draft? The other editor will lose protection. Any changes it has not yet synced remain only in that editor.', { title: 'Restore draft', confirmLabel: 'Take over' })) throw new Error('The existing edit was not taken over.');
            return api.acquireMemoryEdit(id, true);
          }));
          token = edit.token; acquiredToken = token; shared = edit.draft;
        }
      } else {
        const edit = requireApiData(await api.acquireMemoryEdit(id).catch(async (failure: unknown) => {
          if (conflictCode(failure) !== 'MEMORY_EDIT_ACTIVE') throw failure;
          if (!await confirmDialog('Take over this edit and restore its shared draft? The other editor will lose protection. Any changes it has not yet synced remain only in that editor.', { title: 'Restore draft', confirmLabel: 'Take over' })) throw new Error('The existing edit was not taken over.');
          return api.acquireMemoryEdit(id, true);
        }));
        token = edit.token; acquiredToken = token; shared = edit.draft;
      }
      if (originalIdentity !== noteDraftIdentity.snapshot()) throw new Error('The signed-in session changed. Reopen Memory before editing.');
      let local = readMemoryDraft(id);
      if (local && shared && (local.content !== shared.content || local.scopeType !== shared.scopeType
        || local.scopeValue !== shared.scopeValue || local.revision !== shared.revision)) {
        if (retained.get(id)?.token !== token) await api.releaseMemoryEdit(token).then(requireApiData);
        acquiredToken = undefined;
        throw new Error('The local and shared drafts differ. Both have been retained; copy the local draft before restoring the shared version.');
      }
      if (shared) local = { ...shared, token };
      else if (local) local = { content: local.content, scopeType: local.scopeType, scopeValue: local.scopeValue, revision: local.revision, token };
      if (local) writeMemoryDraft(id, local);
      writes.delete(id);
      if (!mounted.current) {
        if (retained.get(id)?.token !== token) await api.releaseMemoryEdit(token).then(requireApiData);
        return local;
      }
      update({ ...current.current, [id]: { token, valid: true } });
      if (local && !shared) {
        persist(id, local);
        await flush(id);
        local = readMemoryDraft(id);
      }
      return local;
    } catch (error) {
      if (acquiredToken && current.current[id]?.token !== acquiredToken && retained.get(id)?.token !== acquiredToken) {
        try { await api.releaseMemoryEdit(acquiredToken).then(requireApiData); }
        catch (releaseError) { console.error('[memory] Could not release edit protection after opening failed:', releaseError); }
      }
      throw error;
    } finally {
      pending.current.delete(id);
    }
  }, [update, persist, flush, originalIdentity]);

  const retain = useCallback((id: string): void => {
    const lease = current.current[id];
    if (!lease?.valid || retained.get(id)?.token === lease.token) return;
    stopRetaining(id);
    const identity = noteDraftIdentity.snapshot();
    const timer = window.setInterval(() => {
      if (identity !== noteDraftIdentity.snapshot()) { stopRetaining(id); return; }
      void api.renewMemoryEdit(lease.token).then(requireApiData).catch((error: unknown) => {
        console.error('[memory] Could not renew retained draft protection:', error);
      });
    }, 20_000);
    retained.set(id, { token: lease.token, timer });
  }, []);
  const isRetained = useCallback((id: string): boolean => retained.has(id), []);

  useEffect(() => {
    mounted.current = true;
    const timer = window.setInterval(() => {
      Object.entries(current.current).forEach(([id, lease]) => {
        if (!lease.valid) return;
        void api.renewMemoryEdit(lease.token).then(requireApiData).catch((error: unknown) => {
          if (current.current[id]?.token !== lease.token) return;
          update({ ...current.current, [id]: { ...lease, valid: false } });
          if (mounted.current) setLeaseError(`Edit protection was lost. Copy your draft and reopen the entry before saving. ${describeApiError(error)}`);
        });
      });
    }, 20_000);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
      Object.keys(current.current).forEach(id => {
        if (retained.get(id)?.token !== current.current[id]?.token) release(id);
      });
    };
  }, [release, update]);

  return {
    active: identityChanged || status.isLoading || status.isError || status.data?.active !== false,
    statusError: identityChanged ? 'The signed-in session changed. Reopen Memory before editing.' : status.isError ? describeApiError(status.error) : null,
    leaseError, leases, acquire, persist, flush, discard, retain, isRetained, release,
  };
}
