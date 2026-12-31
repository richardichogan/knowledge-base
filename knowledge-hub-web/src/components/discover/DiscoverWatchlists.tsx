import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { api } from '../../services/api';
import { describeApiError, requireApiData } from '../../services/apiError';
import { AppDialog } from '../AppDialog';
import { BlockingProgress } from '../BlockingProgress';
import { DataNotice } from '../DataNotice';
import { ReviewWorkspace, ReviewItem } from '../ReviewWorkspace';
import { useAthenaContext, type AthenaPageContext } from '../../context/AthenaContext';
import { groupProjectsByParent } from '../ProjectOptions';
import type { Watchlist, WatchlistInput, WatchRelationship, WatchRun, WatchRunStatus, WatchCompanyKnowledge, WatchProfileSource } from '../../types/watchlists';
import '../../styles/discoverWatchlists.scss';
import { noteDraftIdentity } from '../../services/auth';
import { confirmDialog } from '../../services/appDialogs';
import { registerWatchlistDraftEditor, sameDraft } from './watchlistDraftEditor';

const RELATIONSHIPS: WatchRelationship[] = ['competitor', 'partner', 'platform-provider', 'market-reference'];
const STATUS: Record<WatchRunStatus, string> = {
  running: 'Running', changes: 'Meaningful changes', no_meaningful_change: 'No meaningful change',
  insufficient_coverage: 'Insufficient coverage', failed: 'Monitoring failed',
};
const CLAIM_LABELS = {
  positioning: 'Positioning / wording', 'announced-capability': 'Announced capability',
  'documented-availability': 'Documented availability', 'customer-outcome': 'Reported customer outcome',
};
const emptyConfig = (): WatchlistInput => ({
  name: '', description: '', question: '', searchContext: '', entities: [{ name: '', relationship: 'competitor' }],
  criteria: [], baseline: { text: '', links: [] }, sourceIds: [], projectIds: [], cadence: 'weekly', paused: false,
});
const lines = (value: string): string[] => value.split('\n').map(v => v.trim()).filter(Boolean);
const date = (value: string): string => new Date(value).toLocaleString('en-GB');

interface WatchlistDraft { config: WatchlistInput; criteria: string; links: string }
function watchlistDraftKey(existing: Pick<Watchlist, 'id' | 'revision'> | null): string {
  const identity = noteDraftIdentity.get();
  if (!identity) throw new Error('Sign in to retain a watchlist draft.');
  return `kh-watchlist-draft:${identity}:${noteDraftIdentity.epoch()}:${existing?.id ?? 'new'}:${existing?.revision ?? 0}`;
}
function watchlistCreationToken(draftKey = watchlistDraftKey(null)): string {
  const key = `${draftKey}:creation-token`;
  const current = sessionStorage.getItem(key);
  if (current) return current;
  const token = crypto.randomUUID();
  sessionStorage.setItem(key, token);
  return token;
}
function clearWatchlistCreationToken(draftKey = watchlistDraftKey(null)): void {
  sessionStorage.removeItem(`${draftKey}:creation-token`);
}

function olderWatchlistDraftKeys(existing: Watchlist | null): string[] {
  const current = watchlistDraftKey(existing);
  const prefix = current.slice(0, current.lastIndexOf(':') + 1);
  return Array.from({ length: sessionStorage.length }, (_, index) => sessionStorage.key(index))
    .filter((key): key is string => key !== null && key.startsWith(prefix) && key !== current
      && /^(?:0|[1-9]\d*)(?:-conflict-[a-f0-9-]+)?$/i.test(key.slice(prefix.length)))
    .sort((a, b) => draftRevision(b) - draftRevision(a));
}
function draftRevision(key: string): number { return Number(key.slice(key.lastIndexOf(':') + 1).split('-')[0]); }

function isWatchlistDraft(value: unknown): value is WatchlistDraft {
  if (!value || typeof value !== 'object') return false;
  const d = value as Partial<WatchlistDraft>;
  const c = d.config;
  return typeof d.criteria === 'string' && typeof d.links === 'string' && !!c
    && ['name', 'description', 'question'].every(key => typeof c[key as 'name' | 'description' | 'question'] === 'string')
    && (c.searchContext === undefined || typeof c.searchContext === 'string')
    && Array.isArray(c.entities) && c.entities.length > 0 && c.entities.length <= 20
    && c.entities.every(e => e && typeof e.name === 'string' && RELATIONSHIPS.includes(e.relationship))
    && [c.criteria, c.sourceIds, c.projectIds, c.baseline?.links].every(v => Array.isArray(v) && v.every(item => typeof item === 'string'))
    && typeof c.baseline?.text === 'string' && ['daily', 'weekly'].includes(c.cadence) && typeof c.paused === 'boolean';
}

function watchlistInput(draft: WatchlistDraft): WatchlistInput {
  return {
    ...draft.config,
    entities: draft.config.entities.filter(entity => entity.name.trim()).map(entity => ({ ...entity, name: entity.name.trim() })),
    criteria: lines(draft.criteria),
    baseline: { ...draft.config.baseline, links: lines(draft.links) },
  };
}

function watchlistValidation(config: WatchlistInput): string | null {
  const missing = [!config.name.trim() && 'Name', !config.question.trim() && 'Monitoring question',
    !config.entities.length && 'Competitor list', !config.criteria.length && 'Comparison criteria'].filter(Boolean).join(', ');
  if (missing) return `Complete: ${missing}.`;
  return new Set(config.entities.map(entity => entity.name.toLocaleLowerCase())).size !== config.entities.length
    ? 'Each name in the competitor list must be unique.' : null;
}

const WatchlistForm: React.FC<{ existing: Watchlist | null; latestRevision: number | undefined; onClose: () => void; onSaved: (watchlist: Watchlist) => void; onContextChange: (context: AthenaPageContext) => void }> = ({ existing, latestRevision, onClose, onSaved, onContextChange }) => {
  const [initial] = useState(() => {
    const config = existing?.config ?? emptyConfig();
    const fallback = { config, criteria: config.criteria.join('\n'), links: config.baseline.links.join('\n') };
    try {
      const key = watchlistDraftKey(existing);
      const olderKeys = olderWatchlistDraftKeys(existing);
      const restoreKey = sessionStorage.getItem(key) !== null ? key : olderKeys.length === 1 ? olderKeys[0]! : key;
      const raw = sessionStorage.getItem(restoreKey);
      if (raw === null) return { draft: fallback, key, restored: false, olderKeys, revision: existing?.revision ?? 0, error: null };
      const parsed: unknown = JSON.parse(raw);
      if (!isWatchlistDraft(parsed)) throw new Error('The retained watchlist draft could not be read.');
      return { draft: parsed, key: restoreKey, restored: true, olderKeys,
        revision: existing ? draftRevision(restoreKey) : 0, error: null };
    } catch (error) {
      console.error('[watchlists] Draft could not be loaded:', error);
      return { draft: fallback, key: null, restored: false, olderKeys: [] as string[],
        revision: existing?.revision ?? 0, error: 'Draft recovery is unavailable. Keep this form open until it is saved.' };
    }
  });
  const [config, setConfig] = useState<WatchlistInput>(initial.draft.config);
  const [criteria, setCriteria] = useState(initial.draft.criteria);
  const [links, setLinks] = useState(initial.draft.links);
  const [draftError, setDraftError] = useState<string | null>(initial.error);
  const [draftKey, setDraftKey] = useState(initial.key);
  const [baseRevision, setBaseRevision] = useState(initial.revision);
  const [savedRevision, setSavedRevision] = useState(existing?.revision ?? 0);
  const [savedId, setSavedId] = useState(existing?.id ?? null);
  const [draftKeys, setDraftKeys] = useState(() => initial.key
    ? [...new Set([initial.key, ...initial.olderKeys])]
    : initial.olderKeys);
  const [submitted, setSubmitted] = useState(initial.restored);
  const [sharedReady, setSharedReady] = useState(false);
  const [sharedError, setSharedError] = useState<string | null>(null);
  const [editGeneration, setEditGeneration] = useState(0);
  const [sharedHasDraft, setSharedHasDraft] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [confirmingDraft, setConfirmingDraft] = useState(false);
  const { floatOpen } = useAthenaContext();
  const client = useQueryClient();
  const formRef = useRef<HTMLFormElement>(null);
  const savePending = useRef(false);
  const saved = useRef(false);
  const submittedDraft = useRef<WatchlistDraft | null>(null);
  const currentDraft = useRef<WatchlistDraft>({ config, criteria, links });
  const identity = useRef(noteDraftIdentity.snapshot());
  const shared = useRef<{ id: string; token: string; creationToken?: string; sequence: number; chain: Promise<void>; error: unknown;
    draining: boolean; pending: { draft: WatchlistDraft; revision: number; sequence: number; creationToken?: string } | null } | null>(null);
  const opening = useRef<{ id: string; promise: Promise<{ token: string; creationToken?: string; draft: unknown; revision: number; sequence: number }> } | null>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => { currentDraft.current = { config, criteria, links }; }, [config, criteria, links]);
  const persistShared = useCallback((draft: WatchlistDraft, revision: number): void => {
    const edit = shared.current;
    if (!edit) return;
    edit.pending = { draft, revision, sequence: ++edit.sequence, ...(edit.creationToken && { creationToken: edit.creationToken }) };
    if (edit.draining) return;
    edit.draining = true;
    edit.chain = (async () => {
      try {
        while (edit.pending) {
          const next = edit.pending;
          edit.pending = null;
          if (identity.current !== noteDraftIdentity.snapshot()) throw new Error('The signed-in session changed; this draft remains in the browser.');
          requireApiData(await api.saveWatchlistDraft(edit.id, edit.token, next.draft, next.revision, next.sequence, next.creationToken));
        }
        edit.error = null;
        if (mounted.current) setSharedError(null);
      } catch (error) {
        edit.error = error;
        if (mounted.current) setSharedError(`The draft is only retained in this browser; shared protection could not be updated. ${describeApiError(error)}`);
      } finally {
        edit.draining = false;
      }
    })();
  }, []);
  useEffect(() => {
    mounted.current = true;
    const editId = savedId ?? 'new';
    const acquire = (takeover = false): Promise<{ token: string; creationToken?: string; draft: unknown; revision: number; sequence: number }> =>
      editId === 'new'
        ? api.acquireNewWatchlistEdit(watchlistCreationToken(initial.key ?? undefined), takeover).then(requireApiData)
          .then(edit => ({ ...edit, revision: 0 }))
        : api.acquireWatchlistEdit(editId, takeover).then(requireApiData);
    if (!opening.current || opening.current.id !== editId) {
      const promise = Promise.resolve().then(() => acquire()).catch(async (error: unknown) => {
        const code = isAxiosError<{ error?: { code?: string } }>(error) ? error.response?.data?.error?.code : undefined;
        if (code !== 'WATCHLIST_EDIT_ACTIVE') throw error;
        if (!await confirmDialog('Take over this edit and restore its shared draft? The other editor loses protection; changes it has not yet synced remain only there.',
          { title: 'Restore watchlist draft', confirmLabel: 'Take over' })) throw new Error('The existing edit was not taken over.');
        return acquire(true);
      });
      opening.current = { id: editId, promise };
    }
    const promise = opening.current.promise;
    let active = true;
    void promise.then(async edit => {
      if (!active) return;
      try {
      if (identity.current !== noteDraftIdentity.snapshot()) {
        throw new Error('The signed-in session changed. Reopen this watchlist.');
      }
      if (edit.draft !== null) {
        if (!isWatchlistDraft(edit.draft)) {
          throw new Error('The shared draft could not be read. It has not been changed.');
        }
        const localToken = editId === 'new' && initial.restored && initial.key ? watchlistCreationToken(initial.key) : undefined;
        if (initial.restored && (JSON.stringify(currentDraft.current) !== JSON.stringify(edit.draft)
          || initial.revision !== edit.revision || (localToken !== undefined && localToken !== edit.creationToken))) {
          if (!await confirmDialog('The browser and shared drafts differ. Preserve the browser draft separately and restore the shared draft? You can select the retained browser draft in this editor.',
            { title: 'Different watchlist drafts', confirmLabel: 'Restore shared draft' })) {
            throw new Error('The browser and shared drafts differ. Both have been retained.');
          }
          if (!active) return;
          try {
            const key = `${watchlistDraftKey(savedId ? { id: savedId, revision: initial.revision } : null)}-conflict-${crypto.randomUUID()}`;
            sessionStorage.setItem(key, JSON.stringify(currentDraft.current));
            if (localToken) sessionStorage.setItem(`${key}:creation-token`, localToken);
            setDraftKeys(keys => [...new Set([...keys, key])]);
          } catch (error) {
            throw new Error(`The browser draft could not be preserved. Neither draft was replaced. ${describeApiError(error)}`);
          }
        }
        if (editId === 'new' && edit.creationToken) {
          const key = watchlistDraftKey(null);
          sessionStorage.setItem(key, JSON.stringify(edit.draft));
          sessionStorage.setItem(`${key}:creation-token`, edit.creationToken);
          setDraftKey(key);
          setDraftKeys(keys => [...new Set([...keys, key])]);
        }
        setConfig(edit.draft.config); setCriteria(edit.draft.criteria); setLinks(edit.draft.links);
        setBaseRevision(edit.revision); setSubmitted(true);
        setSharedHasDraft(true);
      }
      shared.current = { id: editId, token: edit.token, ...(edit.creationToken && { creationToken: edit.creationToken }),
        sequence: edit.sequence, chain: Promise.resolve(), error: null, draining: false, pending: null };
      setSharedReady(true);
      } catch (error) {
        await api.releaseWatchlistEdit(editId, edit.token).then(requireApiData);
        throw error;
      }
    }).catch((error: unknown) => { if (active) setSharedError(describeApiError(error)); });
    const timer = window.setInterval(() => {
      const edit = shared.current;
      if (!edit || edit.id !== editId) return;
      void api.renewWatchlistEdit(edit.id, edit.token).then(requireApiData).catch((error: unknown) => {
        if (active) { setSharedReady(false); setSharedError(`Edit protection was lost. The browser draft is retained. ${describeApiError(error)}`); }
      });
    }, 20_000);
    return () => {
      active = false;
      mounted.current = false;
      window.clearInterval(timer);
      void promise.then(async edit => {
        if (mounted.current && opening.current?.id === editId && opening.current.promise === promise) return;
        const held = shared.current;
        if (held?.token === edit.token) await held.chain;
        await api.releaseWatchlistEdit(editId, edit.token).then(requireApiData);
      }).catch((error: unknown) => console.error('[watchlists] Could not release edit protection:', error));
    };
  }, [savedId, editGeneration, initial.key, initial.restored, initial.revision]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reconcile the persisted revision without moving an active edit backwards
    if (latestRevision !== undefined) setSavedRevision(previous => Math.max(previous, latestRevision));
  }, [latestRevision]);
  useEffect(() => {
    if (!draftKey || saved.current) return;
    try {
      sessionStorage.setItem(draftKey, JSON.stringify({ config, criteria, links }));
      // eslint-disable-next-line react-hooks/set-state-in-effect -- surface the actual browser draft persistence result
      setDraftError(null);
    } catch (error) {
      console.error('[watchlists] Draft could not be retained:', error);
      setDraftError('This browser could not retain your draft. Keep this form open until it is saved.');
    }
  }, [config, criteria, links, draftKey]);
  useEffect(() => {
    const original = existing?.config ?? emptyConfig();
    const savedDraft = { config: original, criteria: original.criteria.join('\n'), links: original.baseline.links.join('\n') };
    if (sharedReady && !saved.current && !savePending.current
      && (floatOpen || sharedHasDraft || JSON.stringify({ config, criteria, links }) !== JSON.stringify(savedDraft))) {
      persistShared({ config, criteria, links }, baseRevision);
      setSharedHasDraft(true);
    }
  }, [baseRevision, config, criteria, draftKey, existing, floatOpen, links, persistShared, savedId, sharedHasDraft, sharedReady]);
  useEffect(() => {
    const content = JSON.stringify({ config, criteria, links });
    onContextChange({
      type: 'watchlist',
      title: existing ? 'Watchlist draft' : 'New watchlist draft',
      ...(savedId ? { id: savedId } : {}),
      watchlistDraft: { content, baseRevision, savedRevision },
      detail: `Unsaved watchlist editor content in the current browser tab:\n${JSON.stringify({ baseRevision, savedRevision, draftError })}`,
    });
  }, [baseRevision, config, criteria, draftError, existing, links, onContextChange, savedId, savedRevision]);
  const input = watchlistInput({ config, criteria, links });
  const entities = input.entities;
  const duplicate = new Set(entities.map(e => e.name.toLocaleLowerCase())).size !== entities.length;
  const validation = watchlistValidation(input);
  const sources = useQuery({ queryKey: ['discovery-feeds'], queryFn: async () => requireApiData(await api.listDiscoveryFeeds()) });
  const projects = useQuery({ queryKey: ['projects'], queryFn: async () => requireApiData(await api.getProjects()) });
  const save = useMutation({
    mutationFn: async () => {
      const edit = shared.current;
      if (!edit || !sharedReady || edit.id !== (savedId ?? 'new')) throw new Error('Edit protection is not available. Your draft is retained.');
      persistShared({ config, criteria, links }, baseRevision);
      await edit.chain;
      if (edit.error && savedId) throw edit.error;
      if (identity.current !== noteDraftIdentity.snapshot()) throw new Error('The signed-in session changed; this draft remains in the browser.');
      if (!savedId) {
        if (!edit.creationToken) throw new Error('The new watchlist creation token is unavailable. Your draft is retained.');
        return requireApiData(await api.saveWatchlist(input, undefined, edit.creationToken,
          { editToken: edit.token, draftSequence: edit.sequence }));
      }
      return requireApiData(await api.saveWatchlist(input, { id: savedId, revision: baseRevision, editToken: edit.token, draftSequence: edit.sequence }));
    },
    onSuccess: watchlist => {
      client.setQueryData<Watchlist[]>(['watchlists'], previous => [watchlist, ...(previous ?? []).filter(w => w.id !== watchlist.id)]);
      void client.invalidateQueries({ queryKey: ['watchlists'] });
      onSaved(watchlist);
      if (JSON.stringify(currentDraft.current) !== JSON.stringify(submittedDraft.current)) {
        setSavedId(watchlist.id);
        setBaseRevision(watchlist.revision);
        setSavedRevision(watchlist.revision);
        shared.current = null;
        opening.current = null;
        setSharedReady(false);
        setEditGeneration(value => value + 1);
        if (!savedId) {
          try {
            const nextKey = watchlistDraftKey(watchlist);
            sessionStorage.setItem(nextKey, JSON.stringify(currentDraft.current));
            if (draftKey) sessionStorage.removeItem(draftKey);
            if (draftKey) clearWatchlistCreationToken(draftKey);
            setDraftKey(nextKey);
          } catch (error) {
            console.error('[watchlists] Could not move the retained draft:', error);
            setDraftError('The watchlist was created, but the newer draft could not be moved. Keep this form open and save it again.');
            return;
          }
        }
        setDraftError('The earlier version was saved. Your newer edits are still in this form and have not been saved.');
        return;
      }
      saved.current = true;
      if (draftKey) {
        try {
          sessionStorage.removeItem(draftKey);
          if (!savedId) clearWatchlistCreationToken(draftKey);
        }
        catch (error) {
          console.error('[watchlists] Saved draft could not be cleared:', error);
          saved.current = false;
          setSavedId(watchlist.id);
          setBaseRevision(watchlist.revision);
          setSavedRevision(watchlist.revision);
          setDraftError('The watchlist was saved, but its retained draft could not be cleared.');
          return;
        }
      }
      onClose();
    },
    onError: async () => {
      if (!savedId) return;
      try {
        const watchlists = requireApiData(await api.getWatchlists());
        client.setQueryData(['watchlists'], watchlists);
        const current = watchlists.find(watchlist => watchlist.id === savedId);
        if (current) setSavedRevision(previous => Math.max(previous, current.revision));
      } catch (error) {
        console.error('[watchlists] Could not refresh the saved version:', error);
        setDraftError('The current saved version could not be refreshed. Your draft is retained.');
      }
    },
    onSettled: () => { savePending.current = false; },
  });
  const patch = (part: Partial<WatchlistInput>): void => { setConfig(c => ({ ...c, ...part })); };
  const submit = (): void => {
    setSubmitted(true);
    if (savePending.current || baseRevision !== savedRevision) return;
    if (validation) {
      const field = !config.name.trim() ? 'name' : !config.question.trim() ? 'question'
        : !entities.length || duplicate ? 'competitor' : 'criteria';
      const input = formRef.current?.querySelector<HTMLElement>(`[data-watchlist-field="${field}"]`);
      input?.focus();
      input?.scrollIntoView({ block: 'center' });
      return;
    }
    savePending.current = true;
    submittedDraft.current = { config, criteria, links };
    save.mutate();
  };
  const close = (): void => {
    if (savePending.current) return;
    void (async () => {
      const edit = shared.current;
      if (edit) await edit.chain;
      if (draftError && (!edit || edit.error || !sharedReady)) {
        if (!await confirmDialog('The draft may not be retained in this browser or in shared storage. Closing may lose your changes.',
          { title: 'Draft not protected', confirmLabel: 'Close anyway', tone: 'danger' })) return;
      } else if (edit?.error) {
        if (!await confirmDialog('The shared draft could not be updated. Close and keep the draft only in this browser?',
          { title: 'Draft not synchronised', confirmLabel: 'Close' })) return;
      }
      onClose();
    })();
  };
  useEffect(() => registerWatchlistDraftEditor(savedId ?? 'new', async (proposalId, proposal) => {
    const edit = shared.current;
    if (savePending.current || !edit || !sharedReady || edit.id !== (savedId ?? 'new')) {
      throw new Error('The watchlist editor is busy or its protection is unavailable.');
    }
    savePending.current = true;
    setConfirmingDraft(true);
    try {
      await edit.chain;
      if (edit.error) throw edit.error;
      if (identity.current !== noteDraftIdentity.snapshot() || shared.current !== edit
        || edit.sequence !== proposal.sequence || !sameDraft(currentDraft.current, proposal.current)) {
        throw new Error('The open draft changed. Ask Athena to read it again before confirming.');
      }
      try {
        await api.jobs(`/proposals/${proposalId}/confirm`, 'POST', { editToken: edit.token });
      } catch (error) {
        if (mounted.current) {
          setSharedReady(false);
          setSharedError('The draft change could not be confirmed. It may have reached shared storage; close and reopen the editor to reconcile both drafts.');
        }
        throw error;
      }
      edit.sequence = proposal.sequence + 1;
      if (!mounted.current) throw new Error('The shared draft was updated, but the editor closed. Reopen it to review the change.');
      if (!sameDraft(currentDraft.current, proposal.current)) {
        setSharedReady(false);
        setSharedError('The shared draft was updated while this editor changed. Close and reopen it to reconcile both drafts.');
        throw new Error('The shared draft was updated; the newer browser draft has been retained.');
      }
      currentDraft.current = proposal.draft;
      setConfig(proposal.draft.config);
      setCriteria(proposal.draft.criteria);
      setLinks(proposal.draft.links);
      setSubmitted(true);
      setSharedHasDraft(true);
    } finally {
      savePending.current = false;
      if (mounted.current) setConfirmingDraft(false);
    }
  }), [savedId, sharedReady]);
  const discard = (): void => {
    if (savePending.current || !shared.current || !sharedReady || !sharedHasDraft) return;
    void (async () => {
      if (!await confirmDialog('Discard this shared draft and its current browser copy? The saved watchlist and other retained browser drafts will not change.',
        { title: 'Discard watchlist draft', confirmLabel: 'Discard', tone: 'danger' })) return;
      const edit = shared.current;
      if (!edit || savePending.current) return;
      savePending.current = true;
      setDiscarding(true);
      try {
        await edit.chain;
        if (edit.error) throw edit.error;
        requireApiData(await api.discardWatchlistDraft(edit.id, edit.token, edit.sequence));
        saved.current = true;
        if (draftKey) {
          sessionStorage.removeItem(draftKey);
          if (edit.id === 'new') clearWatchlistCreationToken(draftKey);
        }
        onClose();
      } catch (error) {
        setSharedReady(false);
        setSharedError(`The draft could not be fully discarded. The browser copy is retained if it could not be cleared. ${describeApiError(error)}`);
      } finally {
        savePending.current = false;
        setDiscarding(false);
      }
    })();
  };
  return <AppDialog wide modal={false} className={`dw-editor${floatOpen ? ' dw-editor--chat-open' : ''}`} title={existing ? 'Edit watchlist' : 'New watchlist'} onClose={close} actions={<>
    <div className="dw-save-status">
      {submitted && validation && <p role="alert" className="dw-hint">{validation} Your entries are retained.</p>}
      {save.isError && <DataNotice title="Watchlist was not saved — your entries are retained" error={save.error} />}
    </div>
    {sharedHasDraft && <button type="button" className="dw-button" disabled={save.isPending || discarding || confirmingDraft || !sharedReady} onClick={discard}>Discard draft</button>}
    <button type="button" className="dw-button" disabled={save.isPending || discarding || confirmingDraft} onClick={close}>Close</button>
    <button type="button" className="dw-button dw-button--primary" disabled={save.isPending || discarding || confirmingDraft || baseRevision !== savedRevision || !sharedReady} onClick={submit}>{save.isPending ? 'Saving…' : 'Save watchlist'}</button>
  </>}>
    <BlockingProgress message={save.isPending ? 'Saving watchlist...' : discarding ? 'Discarding draft...' : confirmingDraft ? 'Applying draft change...' : null} />
    {sharedError && <p className="dw-hint" role="alert">{sharedError}</p>}
    {sharedError?.includes('browser and shared drafts differ') && <pre className="dw-summary">{JSON.stringify({ config, criteria, links }, null, 2)}</pre>}
    <form ref={formRef} id="watchlist-form" className="dw-form" noValidate onSubmit={e => { e.preventDefault(); submit(); }}>
      <fieldset className="dw-edit-fields" disabled={!sharedReady || confirmingDraft}>
      <p className="dw-hint">Enter the competitors you want to follow and your monitoring question. Every run searches the web for those names. Empty extra rows are ignored.</p>
      {!draftError && <p className="dw-hint" role="status">{initial.restored ? 'Your previous draft has been restored. ' : ''}Entries are retained in this browser tab until saved, including if you close this form or reload. Protected edits are also retained as a shared draft.</p>}
      {draftError && <p className="dw-hint" role="alert">{draftError}</p>}
      {draftKeys.some(key => key !== draftKey) && <div className="dw-field">
        <p>Other drafts are retained in this browser:</p>
        <div className="dw-actions">{draftKeys.map(key => <button key={key} type="button" className="dw-button" disabled={save.isPending || key === draftKey}
          onClick={() => {
            try {
              const raw = sessionStorage.getItem(key);
              const draft: unknown = raw ? JSON.parse(raw) : null;
              if (!isWatchlistDraft(draft)) throw new Error('The retained watchlist draft could not be read.');
              if (draftKey) {
                sessionStorage.setItem(draftKey, JSON.stringify({ config, criteria, links }));
                setDraftKeys(keys => [...new Set([...keys, draftKey])]);
              }
              if (!savedId) {
                const edit = shared.current;
                if (!edit || edit.id !== 'new') throw new Error('Edit protection is not available.');
                edit.creationToken = watchlistCreationToken(key);
              }
              setConfig(draft.config); setCriteria(draft.criteria); setLinks(draft.links);
              setDraftKey(key); setBaseRevision(draftRevision(key));
              setDraftError(null);
            } catch (error) {
              setDraftError(error instanceof Error ? error.message : 'The retained draft could not be read.');
            }
          }}>{savedId ? `Revision ${draftRevision(key)}` : 'New watchlist draft'}{key.includes('-conflict-') ? ' (preserved browser draft)' : ''}</button>)}</div>
      </div>}
      {savedId && baseRevision !== savedRevision && <div className="dw-field" role="alert">
        <p>This draft began at revision {baseRevision}; the saved watchlist is revision {savedRevision}. Your draft has been retained.</p>
        <button type="button" className="dw-button" disabled={save.isPending} onClick={() => {
          void confirmDialog('Use this older draft as the basis for an edit of the current watchlist? Saving it may replace changes made since the draft began. You can close this form to review the saved watchlist first.',
            { title: 'Review older draft', confirmLabel: 'Use older draft' }).then(confirmed => {
            if (confirmed) setBaseRevision(savedRevision);
          });
        }}>Use older draft against current version</button>
      </div>}
      <label className="dw-field">Name<input required maxLength={160} data-dialog-autofocus data-watchlist-field="name" aria-invalid={submitted && !config.name.trim()} value={config.name} onChange={e => patch({ name: e.target.value })} />
        {submitted && !config.name.trim() && <span className="dw-field-error">Enter a watchlist name.</span>}</label>
      <label className="dw-field">Description<textarea maxLength={2000} value={config.description} onChange={e => patch({ description: e.target.value })} /></label>
      <label className="dw-field">Monitoring question<textarea required maxLength={2000} data-watchlist-field="question" aria-invalid={submitted && !config.question.trim()} value={config.question} onChange={e => patch({ question: e.target.value })} />
        {submitted && !config.question.trim() && <span className="dw-field-error">Enter the question this watchlist should monitor.</span>}</label>
      <fieldset className="dw-fieldset"><legend>Competitor list</legend>
        <p className="dw-hint">One name per row. You can also track partners, products or market references.</p>
        {config.entities.map((entity, index) => <div className="dw-entity" key={index}>
          <input aria-label={`Competitor ${index + 1}`} data-watchlist-field="competitor" aria-invalid={submitted && (!entities.length || duplicate)} maxLength={120} value={entity.name}
            onChange={e => patch({ entities: config.entities.map((v, i) => i === index ? { ...v, name: e.target.value } : v) })} />
          <select aria-label={`Relationship ${index + 1}`} value={entity.relationship}
            onChange={e => patch({ entities: config.entities.map((v, i) => i === index ? { ...v, relationship: e.target.value as WatchRelationship } : v) })}>
            {RELATIONSHIPS.map(r => <option key={r} value={r}>{r.replace(/-/g, ' ')}</option>)}
          </select>
          <button type="button" className="dw-button" aria-label={`Remove entity ${index + 1}`} disabled={config.entities.length === 1}
            onClick={() => patch({ entities: config.entities.filter((_, i) => i !== index) })}>Remove</button>
        </div>)}
        <button type="button" className="dw-button" disabled={config.entities.length >= 20} onClick={() => patch({ entities: [...config.entities, { name: '', relationship: 'competitor' }] })}>Add competitor</button>
        {submitted && (!entities.length || duplicate) && <p className="dw-field-error">{duplicate ? 'Each competitor name must be unique.' : 'Enter at least one competitor.'}</p>}
      </fieldset>
      <label className="dw-field">Search context (optional) — added to each name's press release, announcement and blog searches, e.g. "Microsoft partner"
        <input maxLength={120} value={config.searchContext ?? ''} onChange={e => patch({ searchContext: e.target.value })} /></label>
      <label className="dw-field">Comparison criteria (one per line)<textarea required rows={3} data-watchlist-field="criteria" aria-invalid={submitted && !lines(criteria).length} value={criteria} onChange={e => setCriteria(e.target.value)} />
        {submitted && !lines(criteria).length && <span className="dw-field-error">Enter at least one comparison criterion.</span>}</label>
      <label className="dw-field">Our position (optional)<span className="dw-hint">Athena uses saved workstream information and indexed workstream notes and documents. Add text only for a specific comparison.</span><textarea rows={5} maxLength={16000} value={config.baseline.text}
        onChange={e => patch({ baseline: { ...config.baseline, text: e.target.value } })} /></label>
      {existing && <p className="dw-hint">Current baseline: v{existing.baselineVersion}. Editing the baseline or its links creates a new version. Existing runs keep their original version.</p>}
      <label className="dw-field">Links to supporting material (one http(s) URL per line, optional)<textarea rows={2} spellCheck={false} value={links} onChange={e => setLinks(e.target.value)} /></label>
      <fieldset className="dw-fieldset"><legend>Extra Discover sources (optional)</legend>
        <p className="dw-hint">Weekly checks use these feeds first, then search the web only for monitored names without fresh feed evidence. Run now performs a broader check.</p>
        {sources.isLoading && <p className="dw-hint">Loading sources…</p>}
        {sources.isError && <DataNotice title="Sources unavailable" error={sources.error} />}
                {sources.data?.map(s => <label key={s.id} className="dw-check"><input type="checkbox" checked={config.sourceIds.includes(s.id)}
          onChange={e => patch({ sourceIds: e.target.checked ? [...config.sourceIds, s.id] : config.sourceIds.filter(id => id !== s.id) })} />
          {s.title}{!s.isActive && ' (disabled — coverage will be incomplete)'}</label>)}
      </fieldset>
      <fieldset className="dw-fieldset"><legend>Linked workstreams (optional)</legend>
        <p className="dw-hint">Choose workstreams to focus the impact assessment. If none are selected, Athena considers your active workstreams.</p>
        {projects.isError && <DataNotice title="Workstreams unavailable" error={projects.error} />}
        {groupProjectsByParent(projects.data ?? [], config.projectIds).map(group => <fieldset key={group.label} className="dw-project-group">
          <legend>{group.label}</legend>
          {group.projects.map(p => <label key={p.id} className="dw-check"><input type="checkbox" checked={config.projectIds.includes(p.id)}
            onChange={e => patch({ projectIds: e.target.checked ? [...config.projectIds, p.id] : config.projectIds.filter(id => id !== p.id) })} />{p.name}</label>)}
        </fieldset>)}
      </fieldset>
      <label className="dw-check"><input type="checkbox" checked={config.paused} onChange={e => patch({ paused: e.target.checked })} />Paused</label>
      {validation && <p className="dw-hint" role="status">{validation}</p>}
      </fieldset>
    </form>
  </AppDialog>;
};

const reportDate = (value: string): string => new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const IMPACT_LABELS = {
  'confirmed-overlap': 'Confirmed overlap', 'possible-relevance': 'Possible relevance', 'insufficient-context': 'Not enough information',
} as const;
const RELEVANCE_LABELS = {
  high: 'High relevance', medium: 'Medium relevance', low: 'Low relevance',
  'no-material-impact': 'No material impact identified', 'insufficient-evidence': 'Insufficient evidence',
} as const;
type ProjectAssessment = NonNullable<WatchRun['findings'][number]['projectAssessments']>[number];
const assessmentLabel = (assessment: ProjectAssessment): string => assessment.relevance
  ? RELEVANCE_LABELS[assessment.relevance] : `${IMPACT_LABELS[assessment.relationship]} · saved overlap assessment`;
const RELEVANCE_ORDER = ['high', 'medium', 'low', 'no-material-impact', 'insufficient-evidence', undefined];
const compareAssessments = (a: ProjectAssessment, b: ProjectAssessment): number =>
  RELEVANCE_ORDER.indexOf(a.relevance) - RELEVANCE_ORDER.indexOf(b.relevance);
const BRIEFING_STATUSES = new Set<WatchRunStatus>(['changes', 'no_meaningful_change', 'insufficient_coverage']);
const STALE_AFTER_DAYS = { daily: 2, weekly: 14 } as const;
const NOW_LIMIT = 5;
const PROJECT_LIMIT = 4;
const RAIL_PROJECT_LIMIT = 3;
const PROJECT_ITEM_LIMIT = 2;
const SUMMARY_CLAMP = 560;
const DAY = 86_400_000;

type Finding = WatchRun['findings'][number];
type CompanyState = 'changes' | 'quiet' | 'incomplete' | 'missing' | 'unchecked';
interface Company { name: string; relationship: WatchRelationship | null; findings: Finding[]; state: CompanyState; label: string }

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const findingAnchor = (run: WatchRun, finding: Finding): string => `finding-${run.id}-${finding.id}`.replace(/[^\w-]/g, '_');
const relationshipLabel = (relationship: WatchRelationship): string => relationship.replace(/-/g, ' ');

function coverageGaps(run: WatchRun): string[] {
  const failures = run.coverage.webFailures ?? 0;
  return [
    ...(run.coverage.missingEntities === undefined ? ['Coverage was not recorded for this check.']
      : run.coverage.missingEntities.length ? [`No new evidence was collected in this check for ${run.coverage.missingEntities.join(', ')}.`] : []),
    ...(failures > 0 ? [`${count(failures, 'web search', 'web searches')} failed.`] : []),
    ...(run.coverage.truncated ? ['The evidence limit was reached, so some material was not read.'] : []),
  ];
}

function companyStates(watchlist: Watchlist, run: WatchRun | undefined): Company[] {
  const relationships = new Map<string, WatchRelationship>();
  [...watchlist.config.entities, ...(run?.config.entities ?? [])].forEach(e => { if (!relationships.has(e.name)) relationships.set(e.name, e.relationship); });
  const names = [...new Set([...watchlist.config.entities.map(e => e.name), ...(run?.config.entities.map(e => e.name) ?? []), ...(run?.findings.map(f => f.entity) ?? [])])];
  const incomplete = !!run && (run.status === 'insufficient_coverage' || run.coverage.missingEntities === undefined
    || run.coverage.truncated || (run.coverage.webFailures ?? 0) > 0);
  return names.map(name => {
    const findings = run?.findings.filter(f => f.entity === name) ?? [];
    const base = { name, relationship: relationships.get(name) ?? null, findings };
    if (findings.length) return { ...base, state: 'changes', label: count(findings.length, 'development') };
    if (!run || !run.config.entities.some(e => e.name === name)) return { ...base, state: 'unchecked', label: 'Not checked yet' };
    if (run.coverage.missingEntities?.includes(name)) return { ...base, state: 'missing', label: 'No new evidence this check' };
    if (incomplete) return { ...base, state: 'incomplete', label: 'Latest coverage incomplete' };
    return { ...base, state: 'quiet', label: 'No new developments this check' };
  });
}

// Breadth before depth: one development per company in watchlist order. Athena does not rank findings.
function keyDevelopments(companies: Company[], limit = NOW_LIMIT): Finding[] {
  const picked: Finding[] = [];
  for (let round = 0; picked.length < limit; round++) {
    const next = companies.flatMap(c => c.findings.slice(round, round + 1));
    if (!next.length) break;
    picked.push(...next.slice(0, limit - picked.length));
  }
  return picked;
}

const FindingSources: React.FC<{ run: WatchRun; finding: Finding }> = ({ run, finding }) => {
  const sources = [...new Set(finding.evidenceIds)].flatMap(id => run.evidence.filter(e => e.id === id));
  if (!sources.length) return <p className="dw-hint">No source link was saved for this development.</p>;
  return <ul className="dw-evidence" aria-label="Sources">{sources.map(e => <li key={e.id}><a href={e.url} target="_blank" rel="noreferrer">{e.title}</a>
    <span className="dw-evidence__meta">{reportDate(e.publishedAt)}{e.syndicatedIds.length > 0 && ` · ${e.syndicatedIds.length} syndicated copies counted once`}</span>
  </li>)}</ul>;
};

const FindingItem: React.FC<{ run: WatchRun; finding: Finding; open: boolean; onToggle: (open: boolean) => void; anchorPrefix?: string }> = ({ run, finding, open, onToggle, anchorPrefix = '' }) => {
  const anchor = `${anchorPrefix}${findingAnchor(run, finding)}`;
  const sourceCount = new Set(finding.evidenceIds).size;
  return <article className="dw-finding" id={anchor} tabIndex={-1} aria-labelledby={`${anchor}-title`}>
    <p className="dw-finding__meta">{CLAIM_LABELS[finding.kind]} · {finding.field || finding.criterion}</p>
    <h6 className="dw-finding__title" id={`${anchor}-title`}>{finding.headline ?? finding.changed}</h6>
    {finding.evidenceHighlight && <p className="dw-finding__evidence">{finding.evidenceHighlight.text}</p>}
    {finding.matters && <p className="dw-finding__matters"><span className="dw-label">Why it matters</span>{finding.matters}</p>}
    <details className="dw-details" open={open} onToggle={e => onToggle(e.currentTarget.open)}>
      <summary>Detail and {count(sourceCount, 'source')}</summary>
      <dl className="dw-facts">
        <div><dt>Saved observation</dt><dd>{finding.changed}</dd></div>
        {finding.uncertainty && <div><dt>Not yet established</dt><dd>{finding.uncertainty}</dd></div>}
        <div><dt>Microsoft involvement</dt><dd>{finding.microsoftInvolvement || 'Not separately assessed in this saved analysis.'}</dd></div>
        <div><dt>Workstream impact</dt><dd>
          {finding.projectAssessments?.length ? <ul className="dw-impacts">{finding.projectAssessments.map(a => <li key={a.projectId}>
            <span className="dw-impacts__project">{a.projectName} · {assessmentLabel(a)}</span>{a.impact}
            {a.watchNext && <span className="dw-impacts__note">Watch: {a.watchNext}</span>}
          </li>)}</ul>
            : finding.projectImpact ? <>{finding.projectImpact}<span className="dw-impacts__note">Saved assessment · workstream-by-workstream comparison was not recorded.</span></>
              : 'No workstream impact was recorded.'}
        </dd></div>
      </dl>
      <FindingSources run={run} finding={finding} />
    </details>
  </article>;
};

const useOpenSet = (): [Set<string>, (id: string, open: boolean) => void] => {
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggle = (id: string, value: boolean): void => setOpen(previous => {
    if (previous.has(id) === value) return previous;
    const next = new Set(previous);
    if (value) next.add(id); else next.delete(id);
    return next;
  });
  return [open, toggle];
};

const NowSection: React.FC<{
  watchlist: Watchlist; latest: WatchRun | undefined; briefing: WatchRun | undefined; companies: Company[]; running: boolean; loading: boolean;
  onOpen: (finding: Finding) => void;
  children: React.ReactNode;
}> = ({ watchlist, latest, briefing, companies, running, loading, onOpen, children }) => {
  const [fullSummary, setFullSummary] = useState(false);
  const [coverageOpen, setCoverageOpen] = useState(false);
  const summaryId = useId();
  const developments = keyDevelopments(companies);
  const total = briefing?.findings.length ?? 0;
  const gaps = briefing ? coverageGaps(briefing) : [];
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => { setNow(Date.now()); }, 60_000);
    return () => { window.clearInterval(timer); };
  }, []);
  const ageDays = briefing ? Math.floor((now - new Date(briefing.completedAt ?? briefing.startedAt).getTime()) / DAY) : 0;
  const stale = !!briefing && ageDays > STALE_AFTER_DAYS[watchlist.config.cadence];
  const patterns = briefing ? [...new Set(briefing.findings.flatMap(f => f.field ? [f.field] : []))]
    .map(field => ({ field, companies: [...new Set(briefing.findings.filter(f => f.field === field).map(f => f.entity))] }))
    .filter(pattern => pattern.companies.length > 1) : [];
  const assessments = briefing?.findings.flatMap(f => (f.projectAssessments ?? []).map(a => ({ ...a, finding: f }))) ?? [];
  const projects = [...new Set(assessments.map(a => a.projectId))]
    .map(id => assessments.filter(a => a.projectId === id).sort(compareAssessments))
    .sort((a, b) => compareAssessments(a[0]!, b[0]!));
  const tally = (['changes', 'quiet', 'incomplete', 'missing', 'unchecked'] as const).map(state => ({ state, n: companies.filter(c => c.state === state).length }))
    .filter(t => t.n > 0).map(t => ({ ...t, text: {
      changes: `${t.n} with developments`, quiet: `${t.n} with no meaningful change`, incomplete: `${t.n} with incomplete coverage`,
      missing: `${t.n} with no evidence found`, unchecked: `${t.n} not checked yet`,
    }[t.state] }));
  const summary = (briefing?.summary ?? '').replace(/^Coverage incomplete \([^)]*\)\.\s*/, '').trim();
  const longSummary = summary.length > SUMMARY_CLAMP;
  const watches = keyDevelopments(companies, total).filter(f => f.watchNext).slice(0, 3);
  const focusSection = (id: string): void => {
    requestAnimationFrame(() => {
      const target = document.getElementById(id);
      target?.scrollIntoView({ block: 'start', behavior: 'auto' });
      target?.focus({ preventScroll: true });
    });
  };
  const showCoverage = (): void => { setCoverageOpen(true); focusSection(`${summaryId}-coverage`); };
  const projectGroup = (items: typeof assessments, index: number): React.ReactNode => <section
    className="dw-project-insights__group" key={items[0]!.projectId} id={`${summaryId}-project-${index}`} tabIndex={-1}>
    <h6>{items[0]!.projectName}</h6>
    <ul className="dw-plain-list">{items.slice(0, PROJECT_ITEM_LIMIT).map(item => <li className="dw-project-insights__item" key={`${item.finding.id}-${item.projectId}`}>
      <span className={`dw-project-insights__relationship${item.relevance === 'insufficient-evidence' ? ' dw-project-insights__relationship--uncertain' : ''}`}>{assessmentLabel(item)}</span>
      <p>{item.impact}</p>
      {item.watchNext && <p><span className="dw-label">Watch</span>{item.watchNext}</p>}
      <button type="button" className="dw-link-button" onClick={() => onOpen(item.finding)}>{item.finding.entity} · {item.finding.field || item.finding.criterion}</button>
    </li>)}</ul>
    {items.length > PROJECT_ITEM_LIMIT && <p className="dw-hint">{count(items.length - PROJECT_ITEM_LIMIT, 'more implication')} in the company breakdown.</p>}
  </section>;

  return <div className={`dw-intelligence${briefing ? '' : ' dw-intelligence--empty'}`}>
    <div className="dw-intelligence__main">
    <section className="dw-now" aria-labelledby={`${summaryId}-title`}>
    <h4 id={`${summaryId}-title`}>What you need to know now</h4>
    {loading && <p className="dw-hint" role="status">Loading the latest check…</p>}
    {running && <p className="dw-notice" role="status">A check is running. This briefing will update when it finishes.</p>}
    {latest?.status === 'failed' && <p className="dw-notice dw-notice--error">
      The latest check on {reportDate(latest.startedAt)} failed{latest.summary ? `: ${latest.summary}` : '.'} {briefing ? `Showing the last completed check from ${reportDate(briefing.startedAt)}.` : 'There is no completed check to show yet.'}
    </p>}
    {!loading && !briefing && !running && latest?.status !== 'failed' && <p className="dw-empty">
      No checks yet. Choose Run now to search for developments, or wait for the next scheduled check. Missing evidence is not the same as no meaningful change.
    </p>}
    {briefing && <>
      <p className="dw-now__lead">{total > 0 ? `${count(total, 'competitor development')} worth your attention`
        : briefing.status === 'no_meaningful_change' ? 'No meaningful change identified in the collected evidence'
          : 'Not enough evidence for a development briefing'}</p>
      {summary ? <>
        <p id={summaryId} className={`dw-summary dw-now__summary${longSummary && !fullSummary ? ' dw-now__summary--clamped' : ''}`}>{summary}</p>
        {longSummary && <button type="button" className="dw-link-button" aria-expanded={fullSummary} aria-controls={summaryId}
          onClick={() => setFullSummary(v => !v)}>{fullSummary ? 'Show less' : 'Show full summary'}</button>}
      </> : <p className="dw-hint">No summary was recorded for this check.</p>}
      <p className="dw-now__tally">
        <span className={`dw-run__status dw-run__status--${briefing.status}`}>{briefing.status === 'insufficient_coverage' ? 'Coverage incomplete' : STATUS[briefing.status]}</span>
        {' · '}{count(companies.length, 'company monitored', 'companies monitored')} · {tally.map(t => t.text).join(' · ')}
      </p>
      <ul className="dw-plain-list dw-now__companies" aria-label="Companies monitored">{companies.map(c => <li key={c.name}>
        {c.findings.length > 0
          ? <button type="button" className={`dw-company-chip dw-company-chip--${c.state}`} title={c.label} onClick={() => onOpen(c.findings[0]!)}>
            {c.name}<span className="dw-company-chip__state">{c.findings.length}</span></button>
          : <span className={`dw-company-chip dw-company-chip--${c.state}`} title={c.label}>{c.name}<span className="dw-company-chip__state">{c.state === 'quiet' ? 'quiet' : '?'}</span></span>}
      </li>)}</ul>
      <details className="dw-details dw-coverage" id={`${summaryId}-coverage`} tabIndex={-1}
        open={coverageOpen} onToggle={event => { setCoverageOpen(event.currentTarget.open); }}>
        <summary>View coverage details</summary>
        <p className="dw-hint">Observed in this review on {reportDate(briefing.startedAt)} · evidence window {reportDate(briefing.windowStart)} to {reportDate(briefing.startedAt)}.
          Observation date is not the publication or event date.</p>
        {gaps.length > 0 && <p className="dw-hint">Coverage was incomplete. {gaps.join(' ')}</p>}
        <p className="dw-hint">Missing evidence does not mean nothing changed. Company outcomes reflect this saved review, not continuous market coverage.</p>
        {(briefing.coverage.sourcesChecked ?? 0) > 0 && <p className="dw-hint">{briefing.coverage.sourcesHealthy}/{briefing.coverage.sourcesChecked} Discover sources healthy.</p>}
        {!!briefing.coverage.webSearches && <p className="dw-hint">{briefing.coverage.webSearches - (briefing.coverage.webFailures ?? 0)}/{briefing.coverage.webSearches} web searches succeeded.</p>}
      </details>
      {stale && <p className="dw-notice dw-notice--warning">
        This briefing is {count(ageDays, 'day')} old. {watchlist.config.paused ? 'Monitoring is paused, so it is not being refreshed.' : `A ${watchlist.config.cadence} check was expected sooner; run now for current information.`}
      </p>}
      {developments.length > 0 && <section className="dw-now__block" aria-label="Key developments">
        <h5>Key developments</h5>
        {developments.some(f => !f.headline) && <p className="dw-hint">Earlier saved analysis is shown as recorded; concise headlines and evidence highlights were not separately saved.</p>}
        {total > developments.length && <p className="dw-hint">Showing {developments.length} of {total} developments</p>}
        <ol className="dw-now__list">{developments.map(f => <li className="dw-now__item" key={f.id}>
          <p className="dw-now__company">{f.entity} · {f.field || CLAIM_LABELS[f.kind]}</p>
          <h6 className="dw-now__headline">{f.headline ?? f.changed}</h6>
          {f.matters && <p className="dw-now__matters"><span className="dw-label">Why it matters</span>{f.matters}</p>}
          {f.evidenceHighlight && <p className="dw-now__evidence"><span className="dw-label">Key evidence</span>{f.evidenceHighlight.text}</p>}
          {!!f.projectAssessments?.length && <ul className="dw-plain-list dw-now__projects" aria-label="Workstreams affected">
            {[...f.projectAssessments].sort(compareAssessments).slice(0, 3).map(a => <li key={a.projectId}
              className={`dw-now__project dw-now__project--${a.relevance ?? 'unrated'}`}>{a.projectName}</li>)}
          </ul>}
          <button type="button" className="dw-link-button" onClick={() => onOpen(f)}>Detail and {count(new Set(f.evidenceIds).size, 'source')} in {f.entity}</button>
        </li>)}</ol>
      </section>}
      {patterns.length > 0 && <section className="dw-now__block" aria-label="Seen across several companies">
        <h5>Seen across several companies</h5>
        <ul className="dw-plain-list dw-now__patterns">{patterns.map(p => <li key={p.field}><strong>{p.field}</strong> · {p.companies.join(', ')}</li>)}</ul>
      </section>}
      <section className="dw-now__block dw-project-insights" aria-label="Impact on your work" id={`${summaryId}-projects`} tabIndex={-1}>
        <h5>Impact on your work</h5>
        {projects.length === 0 && <p className="dw-hint">No workstream-by-workstream assessment was saved. This does not establish that there is no impact.</p>}
        {projects.slice(0, PROJECT_LIMIT).map(projectGroup)}
        {projects.length > PROJECT_LIMIT && <details className="dw-details"><summary>{count(projects.length - PROJECT_LIMIT, 'more workstream')}</summary>
          {projects.slice(PROJECT_LIMIT).map((items, index) => projectGroup(items, index + PROJECT_LIMIT))}
        </details>}
      </section>
    </>}
    </section>
    {children}
    </div>
    {briefing && <aside className="dw-rail" aria-label="Personal intelligence context">
      <section className="dw-rail__section" aria-label="Workstream impact summary">
        <h5>Impact on your work</h5>
        {projects.length === 0 && <p className="dw-hint">Workstream impact has not been assessed in this saved review.</p>}
        {projects.slice(0, RAIL_PROJECT_LIMIT).map((items, index) => <button type="button" className="dw-rail__project" key={items[0]!.projectId}
          onClick={() => focusSection(`${summaryId}-project-${index}`)}>
          <strong>{items[0]!.projectName}</strong>
          <span className="dw-rail__relevance">{[...new Set(items.map(assessmentLabel))].join(' / ')}</span>
          <span className="dw-rail__reason">{items[0]!.impact}</span>
          <span className="dw-rail__link">View assessment{items.length > 1 ? 's' : ''}</span>
        </button>)}
        {projects.length > RAIL_PROJECT_LIMIT && <button type="button" className="dw-link-button"
          onClick={() => focusSection(`${summaryId}-projects`)}>All {projects.length} workstream assessments</button>}
      </section>
      <section className="dw-rail__section" aria-label="Watch next">
        <h5>Watch next</h5>
        {watches.length === 0 && <p className="dw-hint">No evidence-grounded watch signals were saved for this review.</p>}
        <ul className="dw-plain-list">{watches.map(f => <li className="dw-rail__watch" key={f.id}>
          <strong>{f.entity}</strong><p>{f.watchNext!.statement}</p>
          <button type="button" className="dw-link-button" onClick={() => onOpen(f)}>Supporting evidence</button>
        </li>)}</ul>
      </section>
      <section className="dw-rail__section" aria-label="Coverage summary">
        <h5>Coverage</h5>
        <p className="dw-hint">{count(companies.length, 'company monitored', 'companies monitored')}</p>
        <ul className="dw-plain-list dw-rail__coverage">{tally.map(t => <li key={t.state}>{t.text}</li>)}</ul>
        <button type="button" className="dw-link-button" onClick={showCoverage}>View coverage details</button>
      </section>
    </aside>}
  </div>;
};

const COMPANY_NOTE: Record<CompanyState, (name: string, date: string | null) => string> = {
  changes: (_, date) => `Developments recorded in the check on ${date}.`,
  quiet: (name, date) => `No meaningful change was found for ${name} in the check on ${date}.`,
  incomplete: (_, date) => `No development was recorded in the check on ${date}, but coverage was incomplete, so this is not proof of no change.`,
  missing: (name, date) => `The check on ${date} collected no new evidence for ${name}. Saved background and earlier findings remain available below; this is not proof of no activity.`,
  unchecked: (name, date) => date ? `${name} was not part of the check on ${date}. Run now to include it.` : `${name} has not been checked yet.`,
};

const CompanyBackground: React.FC<{ knowledge: WatchCompanyKnowledge | undefined; loading: boolean; unavailable: boolean; searchContext: string }> = ({ knowledge, loading, unavailable, searchContext }) => {
  const profile = knowledge?.profile;
  const source = (item: WatchProfileSource): React.ReactNode => <li key={item.id}>
    <a href={item.url} target="_blank" rel="noreferrer">{item.title}</a>
    <p>{item.excerpt}</p>
    <span className="dw-evidence__meta">
      {item.publishedAt ? `Source dated ${reportDate(item.publishedAt)}` : 'Publication date not supplied'}
      {' · '}Retrieved {reportDate(item.retrievedAt)}
    </span>
  </li>;
  return <section className="dw-company-background" aria-label="Saved company background">
    <h6>Saved background</h6>
    {loading && !knowledge && <p className="dw-hint" role="status">Loading saved company knowledge...</p>}
    {unavailable && !knowledge && <p className="dw-notice dw-notice--warning" role="status">
      Saved company knowledge could not be loaded. Use Retry in the error notice above; the current report remains available.</p>}
    {!loading && !unavailable && !knowledge && <p className="dw-hint">
      No background record was returned for this company. Its saved checks remain available in History.</p>}
    {profile?.error && <p className="dw-notice dw-notice--warning" role="status">{profile.error}</p>}
    {profile && profile.searchContext !== searchContext && <p className="dw-notice dw-notice--warning">
      These references were researched under an earlier search context. The next check will refresh them without discarding existing sources.</p>}
    {profile?.sources.length ? <>
      <p className="dw-hint">Retained source excerpts, not new announcements or independently verified full-page reviews.
        {' '}Run now refreshes background as well as checking for developments.</p>
      <ul className="dw-background-sources">{profile.sources.slice(0, 3).map(source)}</ul>
      {profile.sources.length > 3 && <details className="dw-details"><summary>{profile.sources.length - 3} more saved background sources</summary>
        <ul className="dw-background-sources">{profile.sources.slice(3).map(source)}</ul>
      </details>}
    </> : !loading && knowledge && <p className="dw-hint">
      Initial background research is needed. Run now or the next scheduled check will research this company without limiting sources to recent news.
      {knowledge.findingCount > 0 && ' Previously recorded developments are retained below.'}
    </p>}
  </section>;
};

const CompanyBreakdown: React.FC<{
  run: WatchRun | undefined; companies: Company[]; selected: Company; onSelect: (name: string) => void;
  openIds: Set<string>; onToggle: (id: string, open: boolean) => void;
  knowledge: WatchCompanyKnowledge[] | undefined; knowledgeLoading: boolean; knowledgeUnavailable: boolean; searchContext: string; lastCheck: WatchRun | undefined;
}> = ({ run, companies, selected, onSelect, openIds, onToggle, knowledge, knowledgeLoading, knowledgeUnavailable, searchContext, lastCheck }) => {
  const base = useId();
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);
  const index = companies.indexOf(selected);
  const known = knowledge?.find(company => company.name === selected.name);
  const displayRun = selected.findings.length ? run : known?.latestFindingRun;
  const retained = displayRun && displayRun.id !== lastCheck?.id;
  const onKeyDown = (event: React.KeyboardEvent, current: number): void => {
    const last = companies.length - 1;
    const target = { ArrowDown: current + 1, ArrowRight: current + 1, ArrowUp: current - 1, ArrowLeft: current - 1, Home: 0, End: last }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    const next = (target + companies.length) % companies.length;
    onSelect(companies[next]!.name);
    tabs.current[next]?.focus();
  };
  return <section className="dw-companies" aria-labelledby={`${base}-title`}>
    <h4 id={`${base}-title`}>Company by company</h4>
    <div className="dw-companies__layout">
      <div role="tablist" aria-label="Companies" aria-orientation="vertical" className="dw-company-tabs">
        {companies.map((company, i) => {
          const saved = knowledge?.find(item => item.name === company.name);
          return <button type="button" role="tab" key={company.name} id={`${base}-tab-${i}`} ref={el => { tabs.current[i] = el; }}
          aria-selected={i === index} aria-controls={`${base}-panel`} tabIndex={i === index ? 0 : -1}
          className={`dw-company-tab dw-company-tab--${company.state}`} onClick={() => onSelect(company.name)} onKeyDown={e => onKeyDown(e, i)}>
          <span className="dw-company-tab__name">{company.name}</span>
          <span className="dw-company-tab__state">{company.label}</span>
          {!!saved?.findingCount && <span className="dw-company-tab__saved">{count(saved.findingCount, 'saved finding')}</span>}
          {!!saved?.profile?.sources.length && <span className="dw-company-tab__saved">Background saved</span>}
        </button>; })}
      </div>
      <section role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-tab-${index}`} tabIndex={0} className="dw-company">
        <header className="dw-company__header">
          <h5>{selected.name}</h5>
          {selected.relationship && <span className="dw-badge">{relationshipLabel(selected.relationship)}</span>}
        </header>
        <p className={`dw-company__note dw-company__note--${selected.state}`}>
          {lastCheck?.status === 'failed' ? `The latest check on ${reportDate(lastCheck.startedAt)} failed. Existing company knowledge has not been cleared.`
            : COMPANY_NOTE[selected.state](selected.name, run ? reportDate(run.startedAt) : null)}</p>
        <CompanyBackground knowledge={known} loading={knowledgeLoading} unavailable={knowledgeUnavailable} searchContext={searchContext} />
        {displayRun && <section className="dw-company-developments" aria-label="Recorded company developments">
          <h6>{retained ? 'Previously recorded developments' : 'Developments in this check'}</h6>
          <p className="dw-hint">Recorded {reportDate(displayRun.startedAt)} · comparison context version {displayRun.baselineVersion}.
            {retained && ' These are retained findings, not new announcements in the latest check.'}
            {!!known?.findingCount && ` ${count(known.findingCount, 'finding')} across saved history.`}
          </p>
          {displayRun.findings.filter(f => f.entity === selected.name).map(f => <FindingItem key={f.id} run={displayRun} finding={f}
            anchorPrefix={retained ? `${base}-retained-` : ''}
            open={openIds.has(findingAnchor(displayRun, f))} onToggle={open => onToggle(findingAnchor(displayRun, f), open)} />)}
        </section>}
        {!displayRun && !knowledgeLoading && known && <p className="dw-hint">
          No dated developments have been recorded yet. This is separate from background research and is not a conclusion about the company's activity.</p>}
      </section>
    </div>
  </section>;
};

const HistoryRun: React.FC<{ run: WatchRun; companyName?: string }> = ({ run, companyName }) => {
  const [openIds, toggle] = useOpenSet();
  const historyId = useId();
  const gaps = coverageGaps(run);
  const findings = companyName ? run.findings.filter(f => f.entity === companyName) : run.findings;
  const names = [...new Set(findings.map(f => f.entity))];
  return <details className={`dw-details dw-history-entry dw-run dw-run--${run.status}`}>
    <summary>{reportDate(run.startedAt)} · {companyName ? 'Check: ' : ''}{STATUS[run.status]} · {count(findings.length, 'development')}</summary>
    {companyName && <p className="dw-hint">Comparison context version {run.baselineVersion}.
      {' '}Each check uses its saved monitoring brief; changes to that brief can affect comparisons.</p>}
    {(!companyName || run.status === 'failed') && <p className="dw-summary">{run.summary || (run.status === 'running' ? 'Monitoring in progress…' : 'No summary was recorded for this check.')}</p>}
    {companyName && findings.length === 0 && <p className="dw-hint">No developments were recorded for {companyName} in this check. This is not proof of no change.</p>}
    {gaps.length > 0 && <p className="dw-notice dw-notice--warning dw-run__warning">Coverage was incomplete. {gaps.join(' ')} Missing evidence does not mean no change.</p>}
    {names.map(name => <section className="dw-history-company" key={name} aria-label={`${name} developments`}>
      <p className="dw-history-company__name">{name}</p>
      {findings.filter(f => f.entity === name).map(f => <FindingItem key={f.id} run={run} finding={f} anchorPrefix={companyName ? historyId : ''}
        open={openIds.has(f.id)} onToggle={open => toggle(f.id, open)} />)}
    </section>)}
  </details>;
};

const CompanyHistory: React.FC<{ watchlistId: string; companyName: string }> = ({ watchlistId, companyName }) => {
  const [page, setPage] = useState(1);
  const history = useQuery({
    queryKey: ['watchlist-runs', watchlistId, page],
    queryFn: async () => requireApiData(await api.getWatchlistRuns(watchlistId, page)),
  });
  const runs = (history.data ?? []).filter(run => run.status !== 'running'
    && (run.config.entities.some(entity => entity.name === companyName) || run.findings.some(finding => finding.entity === companyName)));
  return <section className="dw-company-history" aria-label={`${companyName} history`}>
    <h4>History · {companyName}</h4>
    <p className="dw-hint">Saved checks, newest first, for the company selected above. Expand a check to compare its developments and sources over time.
      {' '}Repeated findings are retained as recorded, not counted as new events or an inferred trend.</p>
    {history.isError && <DataNotice title="Company history unavailable" error={history.error}
      onRetry={() => { void history.refetch(); }} busy={history.isFetching} />}
    {history.isLoading && <p className="dw-hint" role="status">Loading company history...</p>}
    {history.isSuccess && runs.length === 0 && <p className="dw-hint">No saved checks for {companyName} on this page.</p>}
    {runs.map(run => <HistoryRun key={run.id} run={run} companyName={companyName} />)}
    {(page > 1 || history.data?.length === 100) && <div className="dw-actions" aria-label="Company history pages">
      <button type="button" className="dw-button" disabled={page === 1 || history.isFetching} onClick={() => setPage(value => value - 1)}>Newer checks</button>
      <span className="dw-hint">History page {page}</span>
      <button type="button" className="dw-button" disabled={history.data?.length !== 100 || history.isFetching} onClick={() => setPage(value => value + 1)}>Older checks</button>
    </div>}
  </section>;
};

const WatchlistDetail: React.FC<{ watchlist: Watchlist; onEdit: () => void; broadcastContext?: boolean }> = ({ watchlist, onEdit, broadcastContext = true }) => {
  const client = useQueryClient();
  const { setAthenaContext } = useAthenaContext();
  const runPending = useRef(false);
  const [historyPage, setHistoryPage] = useState(1);
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [openIds, toggleOpen] = useOpenSet();
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  const fetchRuns = (page: number) => async () => requireApiData(await api.getWatchlistRuns(watchlist.id, page));
  const recent = useQuery({ queryKey: ['watchlist-runs', watchlist.id, 1], queryFn: fetchRuns(1),
    refetchInterval: query => query.state.data?.some(r => r.status === 'running') ? 5000 : false });
  const older = useQuery({ queryKey: ['watchlist-runs', watchlist.id, historyPage], queryFn: fetchRuns(historyPage), enabled: historyPage > 1 });
  const baselines = useQuery({ queryKey: ['watchlists', watchlist.id, 'baselines', watchlist.baselineVersion],
    queryFn: async () => requireApiData(await api.getWatchlistBaselines(watchlist.id)) });
  const run = useMutation({
    mutationFn: async () => requireApiData(await api.runWatchlist(watchlist.id)),
    onSettled: () => { runPending.current = false; setHistoryPage(1); void client.invalidateQueries({ queryKey: ['watchlists'] }); void client.invalidateQueries({ queryKey: ['watchlist-runs', watchlist.id] }); void client.invalidateQueries({ queryKey: ['watchlist-companies', watchlist.id] }); },
  });
  const runs = recent.data ?? [];
  const latest = runs.find(r => r.status !== 'running');
  const briefing = runs.find(r => BRIEFING_STATUSES.has(r.status));
  const running = run.isPending || watchlist.lastRun?.status === 'running' || runs.some(r => r.status === 'running');
  const knowledge = useQuery({
    queryKey: ['watchlist-companies', watchlist.id, watchlist.revision, latest?.id],
    queryFn: async () => requireApiData(await api.getWatchlistCompanies(watchlist.id)),
    refetchInterval: running ? 5000 : false,
  });
  const companies = companyStates(watchlist, briefing);
  const selected = companies.find(c => c.name === selectedName) ?? companies.find(c => c.findings.length) ?? companies[0];
  const history = historyPage === 1 ? recent : older;
  const earlier = (history.data ?? []).filter(r => r.status !== 'running' && (historyPage > 1 || r.id !== briefing?.id));
  const contextDetail = JSON.stringify({ watchlist, latest, briefing, running, selectedCompany: selected,
    savedCompany: knowledge.data?.find(company => company.name === selected?.name), baselineVersions: baselines.data,
    historyPage, history: history.data, retrievalErrors: {
      runs: recent.isError, companies: knowledge.isError, baselines: baselines.isError, history: history.isError,
    } });
  const contextSelectedName = selected?.name;
  useEffect(() => {
    if (!broadcastContext) return;
    setAthenaContext({ type: 'watchlist', title: watchlist.config.name, id: watchlist.id,
      ...(contextSelectedName ? { selectedId: contextSelectedName } : {}),
      detail: `Saved watchlist content currently in view:\n${contextDetail}` });
  }, [broadcastContext, contextDetail, watchlist.config.name, watchlist.id, contextSelectedName, setAthenaContext]);
  useEffect(() => {
    if (!focusTarget) return;
    const target = document.getElementById(focusTarget);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target?.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
    target?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- consume the target only after scrolling and focusing the rendered element
    setFocusTarget(null);
  }, [focusTarget]);
  const openFinding = (finding: Finding): void => {
    if (!briefing) return;
    const anchor = findingAnchor(briefing, finding);
    setSelectedName(finding.entity);
    toggleOpen(anchor, true);
    setFocusTarget(anchor);
  };
  return <section className="dw-detail" aria-label={watchlist.config.name}>
    <header className="dw-row"><div><h3>{watchlist.config.name}</h3>
      <p className="dw-hint">{watchlist.config.paused ? 'Paused' : `${watchlist.config.cadence === 'daily' ? 'Daily' : 'Weekly'} checks · next due ${date(watchlist.nextRunAt)}`}</p></div>
      <div className="dw-actions">
        <button type="button" className="dw-button" onClick={onEdit}>Edit watchlist</button>
        <button type="button" className="dw-button dw-button--primary" disabled={watchlist.config.paused || running}
          onClick={() => { if (!runPending.current) { runPending.current = true; run.mutate(); } }}>{running ? 'Monitoring…' : 'Run now'}</button>
      </div></header>
    {run.isError && <DataNotice title="Monitoring could not start" error={run.error} />}
    {recent.isError && <DataNotice title="Watchlist history unavailable" error={recent.error} onRetry={() => { void recent.refetch(); }} />}
    {knowledge.isError && <DataNotice title="Saved company knowledge unavailable" error={knowledge.error}
      onRetry={() => { void knowledge.refetch(); }} busy={knowledge.isFetching} />}
    <NowSection watchlist={watchlist} latest={latest} briefing={briefing} companies={companies} running={running}
      loading={recent.isLoading} onOpen={openFinding}>
    {selected && <CompanyBreakdown run={briefing} companies={companies} selected={selected} onSelect={setSelectedName}
      openIds={openIds} onToggle={toggleOpen} knowledge={knowledge.data} knowledgeLoading={knowledge.isLoading}
      knowledgeUnavailable={knowledge.isError} searchContext={watchlist.config.searchContext ?? ''} lastCheck={latest} />}
    </NowSection>
    {selected && <CompanyHistory key={`${watchlist.id}:${selected.name}`} watchlistId={watchlist.id} companyName={selected.name} />}
    <section className="dw-setup" aria-label="Monitoring setup and history">
      <h4>Monitoring setup and history</h4>
      <details className="dw-details"><summary>Monitoring brief</summary>
        <p className="dw-summary">{watchlist.config.question}</p>
        {watchlist.config.description && <p className="dw-hint">{watchlist.config.description}</p>}
        <dl className="dw-scope">
          <dt>Comparison criteria</dt><dd>{watchlist.config.criteria.join(' · ')}</dd>
          <dt>Companies and references</dt><dd>{watchlist.config.entities.map(e => `${e.name} (${relationshipLabel(e.relationship)})`).join(', ')}</dd>
          {watchlist.config.projectIds.length > 0 && <><dt>Linked workstreams</dt><dd>{watchlist.config.projectIds.map((id, i) => <React.Fragment key={id}>{i > 0 && ', '}<a href={`/projects?projectId=${encodeURIComponent(id)}`}>{id}</a></React.Fragment>)}</dd></>}
        </dl>
      </details>
      <details className="dw-details"><summary>Comparison context &amp; version history</summary>
        <p className="dw-pre">{watchlist.config.baseline.text || 'No manual comparison text. Athena uses saved workstream information.'}</p>
        {baselines.isError && <DataNotice title="Comparison history unavailable" error={baselines.error} />}
        {baselines.data?.map(b => <details className="dw-details" key={b.version}><summary>Version {b.version} · {date(b.createdAt)}</summary>
          <p className="dw-pre">{b.baseline.text}</p>
          {b.baseline.links.map(link => <a href={link} key={link} target="_blank" rel="noreferrer">{link}</a>)}
        </details>)}
      </details>
      {briefing && <details className="dw-details"><summary>Scope and sources of the check on {reportDate(briefing.startedAt)}</summary>
        <dl className="dw-scope">
          <dt>Monitoring question</dt><dd>{briefing.config.question}</dd>
          <dt>Comparison context · version {briefing.baselineVersion}</dt><dd className="dw-pre">{briefing.baseline.text || 'No manual comparison text was recorded.'}</dd>
          <dt>Coverage</dt><dd>
            {briefing.coverage.webSearches ? `${briefing.coverage.webSearches - (briefing.coverage.webFailures ?? 0)}/${briefing.coverage.webSearches} web searches succeeded. ` : ''}
            {(briefing.coverage.sourcesChecked ?? 0) > 0 && `${briefing.coverage.sourcesHealthy}/${briefing.coverage.sourcesChecked} Discover sources healthy. `}
            {briefing.coverage.uniqueEvents === undefined ? 'Event coverage was not recorded.' : `${count(briefing.coverage.uniqueEvents, 'unique event')}.`}
          </dd>
        </dl>
        {briefing.baseline.links.map(link => <a key={link} href={link} target="_blank" rel="noreferrer">{link}</a>)}
        {briefing.evidence.length > 0 && <ul className="dw-evidence" aria-label="All sources">{briefing.evidence.map(e => <li key={e.id}><a href={e.url} target="_blank" rel="noreferrer">{e.title}</a>
          <span className="dw-evidence__meta">{reportDate(e.publishedAt)}{e.syndicatedIds.length > 0 && ` · ${e.syndicatedIds.length} syndicated copies counted once`}</span>
        </li>)}</ul>}
      </details>}
      <details className="dw-details dw-history"><summary>Earlier checks{historyPage === 1 ? ` (${earlier.length}${runs.length === 100 ? '+' : ''})` : ''}</summary>
        {older.isError && <DataNotice title="Earlier checks unavailable" error={older.error} onRetry={() => { void older.refetch(); }} />}
        {history.isLoading && <p className="dw-hint" role="status">Loading earlier checks…</p>}
        {!history.isLoading && earlier.length === 0 && <p className="dw-hint">No earlier checks on this page.</p>}
        {earlier.map(r => <HistoryRun key={r.id} run={r} />)}
        {(historyPage > 1 || runs.length === 100) && <div className="dw-actions" aria-label="Watchlist history pages">
          <button type="button" className="dw-button" disabled={historyPage === 1 || history.isLoading} onClick={() => setHistoryPage(p => p - 1)}>Newer checks</button>
          <span className="dw-hint">History page {historyPage}</span>
          <button type="button" className="dw-button" disabled={history.data?.length !== 100 || history.isLoading} onClick={() => setHistoryPage(p => p + 1)}>Older checks</button>
        </div>}
      </details>
    </section>
  </section>;
};

export const DiscoverWatchlists: React.FC<{ athenaEnabled?: boolean; initialSelectedId?: string | null }> = ({ athenaEnabled = true, initialSelectedId = null }) => {
  const client = useQueryClient();
  const [selected, setSelected] = useState<string | null>(initialSelectedId);
  const [previousSelectedId, setPreviousSelectedId] = useState(initialSelectedId);
  if (previousSelectedId !== initialSelectedId) {
    setPreviousSelectedId(initialSelectedId);
    if (initialSelectedId) setSelected(initialSelectedId);
  }
  const [editing, setEditing] = useState<Watchlist | null | undefined>(undefined);
  const [editorContext, setEditorContext] = useState<AthenaPageContext | null>(null);
  const [draft, setDraft] = useState<WatchlistDraft | null>(null);
  const [draftReadError, setDraftReadError] = useState<Error | null>(null);
  const [savedName, setSavedName] = useState<string | null>(null);
  const [draftClearError, setDraftClearError] = useState<Error | null>(null);
  const saveDraftPending = useRef(false);
  const saveDraft = useMutation({
    mutationFn: async () => {
      if (!draft) throw new Error('No retained draft is available.');
      const input = watchlistInput(draft);
      const validation = watchlistValidation(input);
      if (validation) throw new Error(validation);
      const creationToken = watchlistCreationToken();
      let edit;
      try {
        edit = requireApiData(await api.acquireNewWatchlistEdit(creationToken));
      } catch (error) {
        const code = isAxiosError<{ error?: { code?: string } }>(error) ? error.response?.data?.error?.code : undefined;
        if (code !== 'WATCHLIST_EDIT_ACTIVE') throw error;
        if (!await confirmDialog('Take over this edit? Unsynchronised changes remain only in the other browser.',
          { title: 'Restore watchlist draft', confirmLabel: 'Take over' })) throw new Error('The existing edit was not taken over.');
        edit = requireApiData(await api.acquireNewWatchlistEdit(creationToken, true));
      }
      let created = false;
      try {
        if (edit.draft !== null && (JSON.stringify(edit.draft) !== JSON.stringify(draft) || edit.creationToken !== creationToken)) {
          throw new Error('The shared and browser drafts differ. Continue editing to review and preserve both before saving.');
        }
        const sequence = edit.sequence + 1;
        requireApiData(await api.saveWatchlistDraft('new', edit.token, draft, 0, sequence, creationToken));
        const result = requireApiData(await api.saveWatchlist(input, undefined, creationToken,
          { editToken: edit.token, draftSequence: sequence }));
        created = true;
        return result;
      } finally {
        if (!created) await api.releaseWatchlistEdit('new', edit.token).then(requireApiData);
      }
    },
    onSuccess: watchlist => {
      try {
        sessionStorage.removeItem(watchlistDraftKey(null));
        clearWatchlistCreationToken();
        setDraftClearError(null);
      } catch (error) {
        console.error('[watchlists] Saved draft could not be cleared:', error);
        setDraftClearError(new Error('The watchlist is saved, but its browser draft could not be cleared. Do not save it again.'));
      }
      setDraft(null);
      setSelected(watchlist.id);
      setSavedName(watchlist.config.name);
      client.setQueryData<Watchlist[]>(['watchlists'], previous => [watchlist, ...(previous ?? []).filter(item => item.id !== watchlist.id)]);
      void client.invalidateQueries({ queryKey: ['watchlists'] });
    },
    onSettled: () => { saveDraftPending.current = false; },
  });
  useEffect(() => {
    if (editing !== undefined) return;
    try {
      const raw = sessionStorage.getItem(watchlistDraftKey(null));
      const parsed: unknown = raw ? JSON.parse(raw) : null;
      if (raw && !isWatchlistDraft(parsed)) throw new Error('The retained watchlist draft could not be read. It has not been removed.');
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restore the browser draft after the editor closes
      setDraft(isWatchlistDraft(parsed) && (
        parsed.config.name.trim() || parsed.config.question.trim() || parsed.config.description.trim()
        || parsed.config.entities.some(entity => entity.name.trim()) || parsed.criteria.trim()
        || parsed.links.trim() || parsed.config.baseline.text.trim()
      ) ? parsed : null);
      setDraftReadError(null);
    } catch (error) {
      console.error('[watchlists] Retained draft could not be read:', error);
      setDraftReadError(error instanceof Error ? error : new Error('Could not read your retained watchlist draft.'));
    }
  }, [editing]);
  const lists = useQuery({ queryKey: ['watchlists'], queryFn: async () => requireApiData(await api.getWatchlists()) });
  const draftValidation = draft ? watchlistValidation(watchlistInput(draft)) : null;
  const active = selected ? lists.data?.find(w => w.id === selected) : lists.data?.[0];
  return <ReviewWorkspace storageKey="discover" label="Watchlists" athenaEnabled={athenaEnabled}
    context={editing !== undefined && editorContext ? editorContext : active ? { type: 'watchlist', title: active.config.name, id: active.id,
      detail: `Selected watchlist configuration and latest run state:\n${JSON.stringify(active)}` }
      : { type: 'discover', title: 'Watchlists', detail: 'No saved watchlist selected.' }}
    list={<section className="dw" aria-label="Discover Watchlists">
    <header className="dw-row"><div><h2>Watchlists</h2><p className="dw-hint">Follow your competitors and see what has changed.</p></div>
      <button type="button" className="dw-button dw-button--primary" disabled={saveDraft.isPending} onClick={() => { setSavedName(null); setEditing(null); }}>{draft ? 'Resume draft' : 'New watchlist'}</button></header>
    {savedName && <p className="dw-hint" role="status">Watchlist "{savedName}" saved.</p>}
    {draftReadError && <DataNotice title="Could not recover the watchlist draft" error={draftReadError} />}
    {draftClearError && <DataNotice title="Watchlist saved; draft cleanup failed" error={draftClearError} />}
    {draft && <section className="dw-draft" aria-label="Unsaved watchlist draft">
      <div className="dw-row"><h3>{draft.config.name.trim() || 'Untitled watchlist'} <span className="dw-draft__state">Unsaved draft</span></h3>
        <div className="dw-actions">
          <button type="button" className="dw-button" disabled={saveDraft.isPending} onClick={() => setEditing(null)}>Continue editing</button>
          {!draftValidation && <button type="button" className="dw-button dw-button--primary" disabled={saveDraft.isPending} onClick={() => {
            if (saveDraftPending.current) return;
            saveDraftPending.current = true;
            saveDraft.mutate();
          }}>{saveDraft.isPending ? 'Saving…' : 'Save watchlist'}</button>}
        </div></div>
      <p className="dw-hint">These entries are retained in this tab, but have not been saved as a watchlist.</p>
      {draftValidation && <p className="dw-field-error">Not saved. {draftValidation}</p>}
      {saveDraft.isError && <DataNotice title="Watchlist was not saved — your entries are retained" error={saveDraft.error} />}
      {draft.config.question && <p className="dw-summary">{draft.config.question}</p>}
      <div className="dw-entities">{draft.config.entities.filter(entity => entity.name.trim()).map((entity, index) =>
        <span className="dw-badge" key={index}>{entity.name}</span>)}</div>
    </section>}
    {lists.isError && <DataNotice title="Watchlists unavailable" error={lists.error} onRetry={() => { void lists.refetch(); }} />}
    {lists.isLoading && <p className="dw-hint" role="status">Loading watchlists…</p>}
    {lists.data && selected && !active && <p className="dw-hint" role="status">That watchlist is no longer available. Select another watchlist.</p>}
    {lists.data?.length === 0 && <p className="dw-empty">{draft ? 'No saved watchlists yet. Continue the draft above to finish saving it.' : 'No saved watchlists yet. Add competitors, a monitoring question and comparison criteria to create one.'}</p>}
    {lists.data?.map(watchlist => <ReviewItem key={watchlist.id} title={watchlist.config.name} selected={active?.id === watchlist.id}
      meta={`${watchlist.config.paused ? 'Paused' : watchlist.config.cadence === 'daily' ? 'Daily' : 'Weekly'}${watchlist.lastRun ? ` · ${STATUS[watchlist.lastRun.status]}` : ''}`}
      description={watchlist.config.question} onSelect={() => { setSelected(watchlist.id); }} />)}
    {editing !== undefined && <WatchlistForm existing={editing}
      latestRevision={editing ? lists.data?.find(watchlist => watchlist.id === editing.id)?.revision : undefined}
      onContextChange={setEditorContext}
      onSaved={watchlist => { setSelected(watchlist.id); setSavedName(watchlist.config.name); }}
      onClose={() => { setEditing(undefined); setEditorContext(null); }} />}
  </section>}
    detail={active ? <section className="dw"><WatchlistDetail key={active.id} watchlist={active} broadcastContext={athenaEnabled && editing === undefined} onEdit={() => setEditing(active)} /></section>
      : <p className="dw-empty">Select a saved watchlist to review its findings, evidence and history.</p>} />;
};
