/**
 * components/athena/RememberedNotice.tsx — confirms standing instructions
 * Athena saved during a turn ("Remembered: …") with a one-click Undo.
 */
import React, { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../services/api';
import { describeApiError, requireApiData } from '../../services/apiError';
import { useMemoryEdits } from '../../hooks/useMemoryEdits';
import { readMemoryDraft, removeMemoryDraft, removeMemoryDraftIfUnchanged } from '../../hooks/memoryDraftStorage';
import { confirmDialog } from '../../services/appDialogs';
import type { MemoryScopeType, SavedMemory } from '../../types';

function scopeLabel(m: Pick<SavedMemory, 'scopeType' | 'scopeValue'>): string {
  if (m.scopeType === 'output') return `when producing ${m.scopeValue ?? 'that output'}`;
  if (m.scopeType === 'persona') return `${m.scopeValue ?? ''} persona`;
  if (m.scopeType === 'project') return `workstream ${m.scopeValue ?? ''}`;
  if (m.scopeType === 'agent') return `${m.scopeValue ?? 'that'} agent`;
  if (m.scopeType === 'feature') return `operational guidance for ${m.scopeValue ?? 'that task'}`;
  return 'everywhere';
}

export const RememberedNotice: React.FC<{ memories: SavedMemory[] }> = ({ memories }) => {
  const qc = useQueryClient();
  const leases = useMemoryEdits();
  const [undone, setUndone] = useState<Set<string>>(new Set());
  const [edited, setEdited] = useState<Record<string, { content: string; revision: number; scopeType: MemoryScopeType; scopeValue: string | null }>>({});
  const [editing, setEditing] = useState<{ id: string; text: string; revision: number; scopeType: MemoryScopeType; scopeValue: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const cancelling = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const revisionFor = async (m: SavedMemory): Promise<number> => {
    const revision = edited[m.id]?.revision ?? m.revision;
    if (revision !== undefined) return revision;
    const current = requireApiData(await api.listMemories()).memories.find((entry) => entry.id === m.id);
    if (!current || current.content !== m.content || current.scopeType !== m.scopeType || current.scopeValue !== m.scopeValue) {
      throw new Error('This entry changed or was removed. Open Memory to review it before changing it.');
    }
    return current.revision;
  };

  const perform = async (m: SavedMemory, action: (revision: number) => Promise<void>, revision?: number): Promise<void> => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await action(revision ?? await revisionFor(m));
      void qc.invalidateQueries({ queryKey: ['memories'] });
    } catch (err) {
      setError(describeApiError(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const saveEdit = (): void => {
    if (cancelling.current || editing === null || editing.text.trim() === '' || leases.active || !leases.leases[editing.id]?.valid) return;
    const m = memories.find((entry) => entry.id === editing.id);
    if (!m) return;
    const lease = leases.leases[m.id];
    if (!lease) return;
    void perform(m, async (revision) => {
      const submitted = await leases.flush(m.id);
      const saved = requireApiData(await api.updateMemory(m.id, { content: editing.text.trim(), scopeType: editing.scopeType,
        scopeValue: editing.scopeType === 'global' ? null : editing.scopeValue, revision, editLease: lease.token,
        ...(submitted?.sequence && { draftSequence: submitted.sequence }) }));
      setEdited((entries) => ({ ...entries, [m.id]: { content: saved.content, revision: saved.revision, scopeType: saved.scopeType, scopeValue: saved.scopeValue } }));
      try {
        if (!removeMemoryDraftIfUnchanged(m.id, submitted)) {
          setError('The earlier edit was saved, but a newer local draft was retained.');
          return;
        }
      } catch (err) { setError(`The change was saved, but its local draft could not be removed: ${describeApiError(err)}`); return; }
      setEditing(null);
      leases.release(m.id);
    }, editing.revision);
  };

  return (
    <div className="ai-remembered">
      {error !== null && <span className="ai-remembered__error" role="alert">{error}</span>}
      {(leases.statusError || leases.leaseError) && <span className="ai-remembered__error" role="alert">{leases.leaseError ?? leases.statusError}</span>}
      {editing !== null && leases.active && !leases.statusError && <span className="ai-remembered__scope" role="status">Editing is paused while Athena is responding.</span>}
      {editing !== null && <span className="ai-remembered__scope">Drafts sync for recovery; unsynced changes remain only in this tab. Other servers need the updated backend to protect them.</span>}
      {memories.map((m) => (
        <div key={m.id} className={`ai-remembered__item${undone.has(m.id) ? ' ai-remembered__item--undone' : ''}`}>
          <span className="ai-remembered__label">{undone.has(m.id) ? 'Forgotten' : 'Remembered'}</span>
          {editing?.id === m.id ? (
            <input
              className="ai-remembered__input"
              value={editing.text}
              readOnly={busy || leases.active || !leases.leases[m.id]?.valid}
              autoFocus
              aria-label="Edit what Athena remembers"
              onChange={(e) => {
                const lease = leases.leases[m.id];
                setEditing({ ...editing, text: e.target.value });
                if (!lease?.valid) return;
                leases.retain(m.id);
                try { leases.persist(m.id, { content: e.target.value, scopeType: editing.scopeType, scopeValue: editing.scopeValue ?? '',
                  revision: editing.revision, token: lease.token }); }
                catch (err) { setError(`The draft could not be preserved locally: ${describeApiError(err)}`); }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') saveEdit();
                if (e.key === 'Escape') {
                  cancelling.current = true;
                  void leases.discard(m.id).then(() => { setEditing(null); leases.release(m.id); })
                    .catch((err: unknown) => { setError(describeApiError(err)); })
                    .finally(() => { cancelling.current = false; });
                }
              }}
              onBlur={saveEdit}
            />
          ) : (
            <span className="ai-remembered__text">{edited[m.id]?.content ?? m.content}</span>
          )}
          <span className="ai-remembered__scope">· {scopeLabel(editing?.id === m.id ? editing : edited[m.id] ?? m)}</span>
          {editing?.id === m.id && !leases.leases[m.id]?.valid && <button type="button" className="ai-remembered__undo" disabled={busy || leases.active} onClick={() => {
            let draft;
            try { draft = readMemoryDraft(m.id); }
            catch (err) { setError(describeApiError(err)); return; }
            void leases.acquire(m.id, draft?.token).then(() => { if (draft) leases.retain(m.id); })
              .catch((err: unknown) => { setError(describeApiError(err)); });
          }}>Restore edit protection</button>}
          {editing?.id === m.id && !leases.leases[m.id]?.valid && <button type="button" className="ai-remembered__undo" disabled={busy} onClick={async () => {
            if (!await confirmDialog('Discard only this tab’s draft? Any shared draft remains available to restore.', { title: 'Discard local draft', confirmLabel: 'Discard local draft', tone: 'danger' })) return;
            try { removeMemoryDraft(m.id); }
            catch (err) { setError(describeApiError(err)); return; }
            setEditing(null); leases.release(m.id);
          }}>Discard local copy</button>}
          {!undone.has(m.id) && editing?.id !== m.id && (
            <>
              <button
                type="button"
                className="ai-remembered__undo"
                disabled={busy || leases.active}
                onClick={() => {
                  if (busyRef.current) return;
                  busyRef.current = true;
                  setBusy(true);
                  setError(null);
                  let draft;
                  try { draft = readMemoryDraft(m.id); }
                  catch (err) { setError(describeApiError(err)); busyRef.current = false; setBusy(false); return; }
                  void leases.acquire(m.id, draft?.token)
                    .then(async restored => {
                      const revision = restored?.revision ?? await revisionFor(m);
                      if (restored) leases.retain(m.id);
                      setEditing({ id: m.id, text: restored?.content ?? edited[m.id]?.content ?? m.content, revision,
                        scopeType: restored?.scopeType ?? edited[m.id]?.scopeType ?? m.scopeType,
                        scopeValue: restored ? restored.scopeValue || null : edited[m.id]?.scopeValue ?? m.scopeValue });
                    })
                    .catch((err: unknown) => {
                      if (draft) setEditing({ id: m.id, text: draft.content, revision: draft.revision,
                        scopeType: draft.scopeType, scopeValue: draft.scopeValue || null });
                      else leases.release(m.id);
                      setError(describeApiError(err));
                    })
                    .finally(() => { busyRef.current = false; setBusy(false); });
                }}
              >
                Edit
              </button>
              <button
                type="button"
                className="ai-remembered__undo"
                disabled={busy || leases.active}
                onClick={() => { void perform(m, async (revision) => {
                  requireApiData(await api.deleteMemory(m.id, revision));
                  setUndone((s) => new Set(s).add(m.id));
                }); }}
              >
                Undo
              </button>
            </>
          )}
        </div>
      ))}
    </div>
  );
};
