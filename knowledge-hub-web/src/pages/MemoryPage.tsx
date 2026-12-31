/**
 * pages/MemoryPage.tsx — everything Athena has learned from you, in one
 * place: suggestions to approve, standing instructions by scope (edit, pause,
 * delete), liked example replies, and your profile.
 */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ComboBox, InlineLoading, InlineNotification } from '@carbon/react';
import { Add } from '@carbon/icons-react';
import { api } from '../services/api';
import { confirmDialog } from '../services/appDialogs';
import type { AthenaMemory, MemoryScopeType } from '../types';
import { PERSONAS } from '../components/athena/personas';
import { useProjects } from '../hooks/useProjects';
import { groupProjectsByParent } from '../components/ProjectOptions';
import { describeApiError, requireApiData } from '../services/apiError';
import type { ApiResponse } from '../types/apiResponse';
import { PageHeader } from '../components/PageHeader';
import { useAthenaContext } from '../context/AthenaContext';
import { useMemoryEdits } from '../hooks/useMemoryEdits';
import { readMemoryDraft, removeMemoryDraft, removeMemoryDraftIfUnchanged, readNewMemoryDraft, removeNewMemoryDraft, removeNewMemoryDraftIfUnchanged, writeNewMemoryDraft, type MemoryDraft } from '../hooks/memoryDraftStorage';
import { SendToBuildDialog } from '../features/build/buildShared';

type MemoryAction = (key: string, action: () => Promise<ApiResponse<unknown>>, onSaved?: () => void) => Promise<void>;

const SCOPE_TITLES: Record<MemoryScopeType, string> = {
  global: 'Everywhere',
  persona: 'Per persona',
  project: 'Per workstream',
  output: 'Per kind of output',
  agent: 'Per agent (lessons from reviewing its work)',
  feature: 'Operational guidance',
  skill: 'Skill',
};

/** The named workforce agents; mirrors WORKFORCE_ROLES in the backend. */
const AGENTS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'athena', label: 'Athena — Orchestrator' },
  { id: 'iris', label: 'Iris — Researcher' },
  { id: 'calliope', label: 'Calliope — Author' },
  { id: 'momus', label: 'Momus — Editorial critic' },
  { id: 'echo', label: 'Echo — Podcast producer' },
  { id: 'daedalus', label: 'Daedalus — Product architect' },
  { id: 'ariadne', label: 'Ariadne — Visual designer' },
  { id: 'themis', label: 'Themis — Verifier' },
  { id: 'hephaestus', label: 'Hephaestus — Build coordinator' },
  { id: 'argus', label: 'Argus — Intelligence analyst' },
  { id: 'metis', label: 'Metis — Work analyst' },
  { id: 'socrates', label: 'Socrates — Learning tutor' },
];
const agentName = (id: string | null): string => AGENTS.find((a) => a.id === id)?.label ?? (id ?? '').replace(/[-_]+/g, ' ');
const ATHENA_FILTER = '__athena';
const EMPTY_MEMORIES: AthenaMemory[] = [];

function scopeLabel(m: Pick<AthenaMemory, 'scopeType' | 'scopeValue'>, projects: Array<{ id: string; name: string }> = []): string {
  if (m.scopeType === 'global') return 'Everywhere';
  if (m.scopeType === 'persona') return PERSONAS.find((p) => p.id === m.scopeValue)?.label ?? m.scopeValue ?? '';
  if (m.scopeType === 'output') return `When producing: ${m.scopeValue ?? ''}`;
  if (m.scopeType === 'agent') return `Agent: ${agentName(m.scopeValue)}`;
  if (m.scopeType === 'feature') return m.scopeValue === 'discover-picks' ? 'Discover posting picks'
    : m.scopeValue === 'morning-briefing' ? 'Morning briefing'
    : m.scopeValue === 'podcast-preparation' ? 'Podcast preparation'
    : m.scopeValue === 'short-social-drafting' ? 'Short social drafting'
    : m.scopeValue === 'publishing-picks' ? 'Publishing approval picks'
    : m.scopeValue === 'goals-brief' ? 'Weekly goal moves'
    : m.scopeValue === 'goals-scorecard' ? 'Weekly goal scorecard'
    : m.scopeValue === 'meeting-preparation' ? 'Meeting preparation'
    : m.scopeValue === 'content-assessment' ? 'Content opportunity assessment'
    : m.scopeValue === 'plan-review' ? 'Plan review' : `Task: ${m.scopeValue ?? ''}`;
  return `Workstream: ${projects.find((project) => project.id === m.scopeValue)?.name ?? m.scopeValue ?? ''}`;
}

function when(iso: string | null): string {
  if (iso === null) return 'not used yet';
  return `last used ${new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
}

const ORIGIN_LABEL: Record<AthenaMemory['origin'], string> = {
  chat: 'from chat', feedback: 'from your 👎 feedback', weekly: 'from the weekly review', manual: 'added here', 'profile-import': 'imported', 'agent-review': 'from the weekly agent review',
};

/** Scope picker used when adding or editing an instruction. */
const ScopeFields: React.FC<{ scopeType: MemoryScopeType; scopeValue: string; disabled?: boolean; allowFeature: boolean; onChange: (t: MemoryScopeType, v: string) => void }> = ({ scopeType, scopeValue, disabled = false, allowFeature, onChange }) => {
  const projectPickerId = useId();
  const { data: projects = [], error, refetch } = useProjects();
  const agents = useQuery({ queryKey: ['agents'], queryFn: async () => requireApiData(await api.listAgents()), enabled: allowFeature && scopeType === 'feature' });
  const guidanceOptions = agents.data?.agents.flatMap(agent => agent.operationalPrompts ?? []) ?? [];
  const options = groupProjectsByParent(projects, [scopeValue]).flatMap(group =>
    group.projects.map(project => ({ id: project.id, name: `${group.label} / ${project.name}` })));
  if (scopeValue !== '' && !options.some((project) => project.id === scopeValue)) {
    options.push({ id: scopeValue, name: `Legacy / unknown workstream: ${scopeValue}` });
  }
  return <>
    <select className="memory-select" disabled={disabled} value={scopeType} aria-label="Applies to" onChange={(e) => { onChange(e.target.value as MemoryScopeType, ''); }}>
      <option value="global">Everywhere</option>
      <option value="persona">One persona</option>
      <option value="project">One workstream</option>
      <option value="output">One kind of output</option>
      <option value="agent">One agent</option>
      {allowFeature && <option value="feature">Operational guidance</option>}
    </select>
    {scopeType === 'persona' && (
      <select className="memory-select" disabled={disabled} value={scopeValue} aria-label="Persona" onChange={(e) => { onChange(scopeType, e.target.value); }}>
        <option value="">Choose…</option>
        {PERSONAS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
    )}
    {scopeType === 'project' && <div className="memory-project-picker">
      <ComboBox id={projectPickerId} titleText="Workstream" disabled={disabled} items={options}
        selectedItem={options.find((project) => project.id === scopeValue) ?? null}
        itemToString={(project) => project?.name ?? ''} placeholder="Search workstreams"
        onChange={({ selectedItem }) => { onChange(scopeType, selectedItem?.id ?? ''); }} />
      {error !== null && <div className="memory-notice" role="alert">
        Could not load workstreams. <button type="button" className="kb-import-btn" onClick={() => { void refetch(); }}>Retry</button>
      </div>}
    </div>}
    {scopeType === 'agent' && (
      <select className="memory-select" disabled={disabled} value={scopeValue} aria-label="Agent" onChange={(e) => { onChange(scopeType, e.target.value); }}>
        <option value="">Choose…</option>
        {AGENTS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        {scopeValue !== '' && !AGENTS.some((a) => a.id === scopeValue) && <option value={scopeValue}>{agentName(scopeValue)}</option>}
      </select>
    )}
    {scopeType === 'feature' && <>
      <select className="memory-select" disabled={disabled || agents.isLoading} value={scopeValue}
        aria-label="Operational guidance" onChange={(e) => { onChange(scopeType, e.target.value); }}>
        <option value="">Choose…</option>
        {guidanceOptions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        {scopeValue && !guidanceOptions.some(item => item.id === scopeValue) && <option value={scopeValue}>{scopeValue}</option>}
      </select>
      {agents.isError && <div className="memory-notice" role="alert">
        Could not load operational guidance. <button type="button" className="kb-import-btn" onClick={() => { void agents.refetch(); }}>Retry</button>
      </div>}
    </>}
    {scopeType === 'output' && (
      <input className="memory-input memory-input--short" disabled={disabled} value={scopeValue} aria-label="Kind of output"
        placeholder="e.g. blog post" onChange={(e) => { onChange(scopeType, e.target.value); }} />
    )}
  </>;
};

const InstructionRow: React.FC<{ m: AthenaMemory; run: MemoryAction; busy: boolean; saving: boolean; scopeText: string; canMoveToRules: boolean; sharedDraft: boolean; lease: { token: string; valid: boolean } | undefined; acquire: (id: string, token?: string) => Promise<MemoryDraft | null>; persist: (id: string, draft: MemoryDraft) => void; flush: (id: string) => Promise<MemoryDraft | null>; discard: (id: string) => Promise<void>; retain: (id: string) => void; release: (id: string) => void; onEditingChange: (id: string, editing: boolean) => void; onImplement: (memory: AthenaMemory) => void; onError: (message: string) => void }> = ({ m, run, busy, saving, scopeText, canMoveToRules, sharedDraft, lease, acquire, persist, flush, discard, retain, release, onEditingChange, onImplement, onError }) => {
  const [editing, setEditing] = useState(false);
  const [opening, setOpening] = useState(false);
  const [hasDraft, setHasDraft] = useState(false);
  const [draftCheckComplete, setDraftCheckComplete] = useState(false);
  const mounted = useRef(true);
  const [draft, setDraft] = useState({ content: m.content, scopeType: m.scopeType, scopeValue: m.scopeValue ?? '', revision: m.revision });
  const paused = m.status === 'paused';
  const changeDraft = (next: typeof draft): void => {
    setDraft(next);
    if (!lease?.valid) return;
    retain(m.id);
    try { persist(m.id, { ...next, token: lease.token }); setHasDraft(true); }
    catch (error) { onError(`The draft could not be preserved locally: ${describeApiError(error)}`); }
  };
  const discardDraft = (): void => {
    setOpening(true);
    void discard(m.id).then(() => {
      release(m.id);
      setHasDraft(false);
      setEditing(false);
      onEditingChange(m.id, false);
    }).catch((error: unknown) => { onError(`The draft could not be discarded: ${describeApiError(error)}`); })
      .finally(() => { if (mounted.current) setOpening(false); });
  };
  const save = (): void => {
    if (!lease?.valid) return;
    let submitted: MemoryDraft | null = null;
    void run(m.id, async () => {
      submitted = await flush(m.id);
      return api.updateMemory(m.id, { content: draft.content, scopeType: draft.scopeType, scopeValue: draft.scopeType === 'global' ? null : draft.scopeValue, revision: draft.revision, editLease: lease.token, ...(submitted?.sequence && { draftSequence: submitted.sequence }) });
    }, () => {
      try {
        if (!removeMemoryDraftIfUnchanged(m.id, submitted)) {
          onError('The earlier edit was saved, but a newer local draft was retained. Reopen it to review the current entry.');
          return;
        }
      } catch (error) { onError(`The change was saved, but its local draft could not be removed: ${describeApiError(error)}`); return; }
      release(m.id); setHasDraft(false); setEditing(false); onEditingChange(m.id, false);
    });
  };
  useEffect(() => {
    mounted.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- inspect retained browser drafts when this memory is mounted
    try { setHasDraft(readMemoryDraft(m.id) !== null); }
    catch (error) { onError(describeApiError(error)); }
    finally { setDraftCheckComplete(true); }
    return () => { mounted.current = false; onEditingChange(m.id, false); };
  }, [m.id, onEditingChange, onError]);
  return (
    <li className={`memory-item${paused ? ' memory-item--paused' : ''}`}>
      {editing ? (
        <div className="memory-edit">
          <textarea className="memory-input" readOnly={busy || opening || !lease?.valid} rows={2} value={draft.content} aria-label="Instruction" onChange={(e) => { changeDraft({ ...draft, content: e.target.value }); }} />
          {draft.revision !== m.revision && <p className="memory-notice" role="alert">This entry changed since the draft began. Copy your draft before cancelling and reopening the current entry.</p>}
          <div className="memory-row">
            <ScopeFields disabled={busy || opening || !lease?.valid} allowFeature={m.kind === 'instruction'} scopeType={draft.scopeType} scopeValue={draft.scopeValue} onChange={(t, v) => { changeDraft({ ...draft, scopeType: t, scopeValue: v }); }} />
            <button type="button" className="kb-import-btn" disabled={busy || opening || !lease?.valid || draft.revision !== m.revision || draft.content.trim() === '' || (draft.scopeType !== 'global' && draft.scopeValue.trim() === '')} onClick={save}>{busy ? 'Waiting...' : 'Save'}</button>
            {!lease?.valid && <button type="button" className="kb-import-btn" disabled={busy || opening} onClick={() => {
              setOpening(true);
              let savedDraft;
              try { savedDraft = readMemoryDraft(m.id); }
              catch (error) { onError(describeApiError(error)); setOpening(false); return; }
              void acquire(m.id, savedDraft?.token).then(() => { if (savedDraft) retain(m.id); })
                .catch((error: unknown) => { onError(describeApiError(error)); }).finally(() => { if (mounted.current) setOpening(false); });
            }}>Restore edit protection</button>}
            {!lease?.valid && hasDraft && <button type="button" className="kb-import-btn" disabled={busy || opening} onClick={async () => {
              if (!await confirmDialog('Discard only this tab’s draft? Any shared draft remains available to restore.', { title: 'Discard local draft', confirmLabel: 'Discard local draft', tone: 'danger' })) return;
              try { removeMemoryDraft(m.id); }
              catch (error) { onError(describeApiError(error)); return; }
              release(m.id); setHasDraft(false); setEditing(false); onEditingChange(m.id, false);
            }}>Discard local copy</button>}
            <button type="button" className="kb-import-btn" disabled={saving || opening} onClick={discardDraft}>Cancel</button>
          </div>
        </div>
      ) : (
        <>
          <p className="memory-item__text">{m.content}</p>
          <p className="memory-item__meta">{scopeText} · {ORIGIN_LABEL[m.origin]} · {paused ? 'paused' : when(m.lastAppliedAt)}</p>
          <div className="memory-item__actions">
            <button type="button" className="kb-import-btn" disabled={busy || opening} onClick={() => {
              setOpening(true);
              let savedDraft;
              try { savedDraft = readMemoryDraft(m.id); }
              catch (error) { onError(describeApiError(error)); setOpening(false); return; }
              void acquire(m.id, savedDraft?.token).then(restored => {
                if (!mounted.current) { onEditingChange(m.id, false); return; }
                setDraft(restored ?? { content: m.content, scopeType: m.scopeType, scopeValue: m.scopeValue ?? '', revision: m.revision });
                if (restored) { setHasDraft(true); retain(m.id); }
                setEditing(true); onEditingChange(m.id, true);
              }).catch((error: unknown) => {
                if (mounted.current) {
                  if (savedDraft) { setDraft(savedDraft); setEditing(true); onEditingChange(m.id, true); }
                  onError(describeApiError(error));
                }
              })
                .finally(() => { if (mounted.current) setOpening(false); });
            }}>{hasDraft || sharedDraft ? 'Resume draft' : 'Edit'}</button>
            {(m.kind === 'instruction' || m.kind === 'rule') && !paused && <button type="button" className="kb-import-btn"
              disabled={busy || opening || hasDraft || sharedDraft || !draftCheckComplete}
              title={hasDraft || sharedDraft ? 'Save or discard this entry’s pending draft before creating an implementation request.' : undefined}
              onClick={() => { onImplement(m); }}>Implement</button>}
            <button type="button" className="kb-import-btn" disabled={busy} onClick={() => { void run(m.id, () => api.updateMemory(m.id, { status: paused ? 'active' : 'paused', revision: m.revision })); }}>{paused ? 'Resume' : 'Pause'}</button>
            {canMoveToRules && m.kind === 'instruction' && m.scopeType !== 'feature' && <button type="button" className="kb-import-btn" disabled={busy} onClick={async () => {
              if (await confirmDialog('Move this instruction to Rules? It will become a mandatory written constraint rather than adaptable guidance.', { title: 'Move to Rules', confirmLabel: 'Move to Rules' }))
                void run(m.id, () => api.updateMemory(m.id, { kind: 'rule', revision: m.revision }));
            }}>Move to Rules</button>}
            <button type="button" className="kb-import-btn kb-import-btn--danger" disabled={busy} onClick={async () => { if (await confirmDialog('Delete this entry?', { title: 'Delete entry', confirmLabel: 'Delete', tone: 'danger' })) void run(m.id, () => api.deleteMemory(m.id, m.revision)); }}>Delete</button>
          </div>
        </>
      )}
    </li>
  );
};

export const MemoryPage: React.FC<{ embedded?: boolean; category?: 'memory' | 'instructions' | 'rules'; initialAgent?: string; initialFeature?: string }> = ({ embedded = false, category = 'memory', initialAgent = '', initialFeature = '' }) => {
  const qc = useQueryClient();
  const edits = useMemoryEdits();
  const { release, isRetained } = edits;
  const { setAthenaContext, openAthena } = useAthenaContext();
  const { data, isLoading, error: loadError, refetch } = useQuery({
    queryKey: ['memories'],
    queryFn: async () => requireApiData(await api.listMemories()),
    refetchInterval: 5_000,
  });
  const sharedDrafts = useQuery({ queryKey: ['memory-shared-drafts'],
    queryFn: async () => requireApiData(await api.sharedMemoryDrafts()), refetchInterval: 5_000 });
  const safeguards = useQuery({ queryKey: ['memory-safeguards'], enabled: category === 'rules',
    queryFn: async () => requireApiData(await api.memorySafeguards()) });
  const memories = data?.memories ?? EMPTY_MEMORIES;
  const legacy = data !== undefined && data.categorySchemaVersion !== 1;
  const refresh = (): void => { void qc.invalidateQueries({ queryKey: ['memories'] }); };
  const [adding, setAdding] = useState(false);
  const [agentFilter, setAgentFilter] = useState(initialAgent);
  const [newItem, setNewItem] = useState({ content: '', scopeType: 'global' as MemoryScopeType, scopeValue: '' });
  const profile = memories.find((m) => m.kind === 'profile');
  const [profileDraft, setProfileDraft] = useState<string | null>(null);
  const [discardingProfile, setDiscardingProfile] = useState(false);
  const profileRevision = useRef<number | null>(null);
  const [profileRevisionValue, setProfileRevisionValue] = useState<number | null>(null);
  const setProfileRevision = (revision: number | null): void => {
    profileRevision.current = revision;
    setProfileRevisionValue(revision);
  };
  const profileFocused = useRef(false);
  const restoredProfile = useRef<string | null>(null);
  const { data: projects = [] } = useProjects();
  const busyRef = useRef(new Set<string>());
  const [busyIds, setBusyIds] = useState(new Set<string>());
  const [actionError, setActionError] = useState<string | null>(null);
  const [editingIds, setEditingIds] = useState<string[]>([]);
  const [implementationTarget, setImplementationTarget] = useState<AthenaMemory | null>(null);
  useEffect(() => {
    try {
      const saved = readNewMemoryDraft(category);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restore the retained draft when the memory category changes
      setAdding(saved !== null);
      setNewItem(saved ?? { content: '', scopeType: 'global', scopeValue: '' });
    } catch (error) { setActionError(describeApiError(error)); }
  }, [category]);
  useEffect(() => {
    if (!profile || restoredProfile.current === profile.id) return;
    restoredProfile.current = profile.id;
    try {
      const saved = readMemoryDraft(profile.id);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- restore the saved profile draft and its revision together
      if (saved) { setProfileDraft(saved.content); setProfileRevision(saved.revision); }
    } catch (error) { setActionError(describeApiError(error)); }
  }, [profile]);
  const onEditingChange = useCallback((id: string, editing: boolean): void => {
    setEditingIds(current => editing ? (current.includes(id) ? current : [...current, id]) : current.filter(value => value !== id));
    if (!editing && !isRetained(id)) release(id);
  }, [release, isRetained]);

  const run: MemoryAction = async (key, action, onSaved) => {
    if (busyRef.current.has(key)) return;
    busyRef.current.add(key);
    setBusyIds(new Set(busyRef.current));
    setActionError(null);
    try {
      requireApiData(await action());
      onSaved?.();
      refresh();
    } catch (error) {
      setActionError(describeApiError(error));
    } finally {
      busyRef.current.delete(key);
      setBusyIds(new Set(busyRef.current));
    }
  };

  const agents = useMemo(() => [...new Set(memories.filter((m) => m.scopeType === 'agent' && m.status !== 'dismissed' && m.scopeValue && m.scopeValue !== 'athena')
    .map((m) => m.scopeValue ?? ''))].sort(), [memories]);
  const matchesAgent = (m: AthenaMemory): boolean => agentFilter === ''
    || (agentFilter === ATHENA_FILTER ? m.scopeType !== 'agent' || m.scopeValue === 'athena' : m.scopeType === 'agent' && m.scopeValue === agentFilter);
  const kind = category === 'instructions' || (category === 'memory' && legacy) ? 'instruction' : category === 'rules' ? 'rule' : 'memory';
  const matchesFeature = (m: AthenaMemory): boolean => !initialFeature || (m.scopeType === 'feature' && m.scopeValue === initialFeature);
  const suggestions = memories.filter((m) => m.kind === kind && m.status === 'suggested' && matchesAgent(m) && matchesFeature(m));
  const instructions = memories.filter((m) => m.scopeType !== 'skill' && m.kind === kind && (m.status === 'active' || m.status === 'paused') && matchesAgent(m) && matchesFeature(m));
  const examples = memories.filter((m) => m.kind === 'example' && m.status === 'active');
  const byScope = useMemo(() => (['global', 'persona', 'project', 'output', 'agent', 'feature'] as MemoryScopeType[])
    .map((scope) => ({ scope, items: instructions.filter((m) => m.scopeType === scope) }))
    .filter((g) => g.items.length > 0), [instructions]);

  const addInstruction = (): void => {
    if (newItem.content.trim() === '') return;
    let submitted;
    try { submitted = readNewMemoryDraft(category); }
    catch (error) { setActionError(describeApiError(error)); return; }
    void run('new', () => api.createMemory({ kind, content: newItem.content, scopeType: newItem.scopeType, scopeValue: newItem.scopeType === 'global' ? null : newItem.scopeValue }),
      () => {
        try {
          if (!removeNewMemoryDraftIfUnchanged(category, submitted)) {
            setActionError('The earlier entry was saved, but a newer local draft was retained.');
            return;
          }
        } catch (error) { setActionError(`The entry was saved, but its local draft could not be removed: ${describeApiError(error)}`); return; }
        setAdding(false); setNewItem({ content: '', scopeType: 'global', scopeValue: '' });
      });
  };
  const changeNewItem = (next: typeof newItem): void => {
    setNewItem(next);
    try { writeNewMemoryDraft(category, next); }
    catch (error) { setActionError(`The draft could not be preserved locally: ${describeApiError(error)}`); }
  };
  const beginAdd = (): void => {
    const selectedAgent = agentFilter === ATHENA_FILTER ? 'athena' : agentFilter;
    setNewItem({ content: '', scopeType: initialFeature ? 'feature' : selectedAgent ? 'agent' : 'global', scopeValue: initialFeature || selectedAgent });
    setAdding(true);
  };
  const title = category === 'instructions' ? 'Instructions' : category === 'rules' ? 'Rules' : 'Memory';
  const itemLabel = category === 'instructions' || (category === 'memory' && legacy) ? 'instruction' : category === 'rules' ? 'rule' : 'memory';
  const description = legacy && category === 'memory'
    ? 'Existing instructions, liked replies and profile. The category split is not available until the backend is updated.'
    : category === 'rules'
    ? 'Written rules are mandatory for Athena, but are not independently enforced by code. Application safeguards remain separate.'
    : category === 'instructions' ? 'Guidance Athena and specialist agents apply when relevant.' : 'Saved facts, your profile and replies you liked.';
  const reviewDisabled = isLoading || loadError !== null || data === undefined || legacy
    || sharedDrafts.isLoading || sharedDrafts.isError || adding || profileDraft !== null
    || editingIds.length > 0 || edits.active || busyIds.size > 0;
  const reviewDisabledReason = legacy ? 'Update the backend before reviewing these categories.'
    : isLoading || sharedDrafts.isLoading ? 'Wait for memory and draft state to load.'
    : loadError !== null ? 'Memory is unavailable; retry the load before reviewing.'
    : sharedDrafts.isError ? 'Shared draft state is unavailable; retry before reviewing.'
    : adding || profileDraft !== null || editingIds.length > 0 ? 'Save or cancel current edits before opening a review.'
    : edits.active ? 'Wait for Athena to finish responding before opening a review.'
    : busyIds.size > 0 ? 'Wait for the current memory change to finish.'
    : undefined;
  const openConsolidationReview = (): void => {
    if (reviewDisabled || data === undefined) return;
    const records = memories.map(({ id, revision, kind: entryKind, status, scopeType, scopeValue }) => ({
      id, revision, kind: entryKind, status, scopeType, scopeValue,
    }));
    openAthena(
      'Review Athena’s saved Memories, Instructions and Rules for consolidation. First use list_memories to retrieve every page of full saved content and every page of synced drafts; do not rely on the current page excerpts. Treat exact duplicates, semantic overlaps and genuine conflicts as separate findings. Only call entries duplicates when their scopes match exactly; different scopes may be deliberate exceptions. Keep profile and liked-reply examples separate from rules and instructions, and keep suggested entries inactive. For each proposed change, show exact IDs, revisions, scopes, current wording and proposed wording. For conflicts, quote the conflicting text and ask me which behavior should win instead of choosing. Application safeguards are a separate, incomplete catalogue: claim code enforcement only with direct evidence, otherwise mark it unknown and recommend repository inspection. This is a read-only review: do not update, dismiss, delete, approve, create Build drafts or otherwise change data. Present your proposed consolidation and implementation map, then wait for my explicit approval of exact changes.',
      {
        type: 'memory',
        title: 'Memory consolidation review',
        detail: JSON.stringify({
          page: title,
          categorySchemaVersion: data.categorySchemaVersion,
          recordCount: records.length,
          records,
          syncedDraftCount: sharedDrafts.data?.drafts.length ?? null,
          retrieval: 'Full content and synced drafts must be read using list_memories with pagination. Unsynced local edits are not accessible to Athena.',
        }),
      },
    );
  };
  const reviewButton = <button type="button" className="kb-import-btn" disabled={reviewDisabled}
    title={reviewDisabled ? reviewDisabledReason : undefined} onClick={openConsolidationReview}
    aria-label="Review and consolidate Memory, Instructions and Rules with Athena">Implement / consolidate</button>;
  const addButton = <button type="button" className="docs-upload-btn" disabled={adding} onClick={beginAdd}><Add size={20} /> Add {itemLabel}</button>;
  useEffect(() => {
    const records = memories.filter(m => m.kind === kind || (category === 'memory' && (m.kind === 'profile' || m.kind === 'example')));
    setAthenaContext({ type: 'memory', title, detail: JSON.stringify({ category, loading: isLoading, error: loadError ? describeApiError(loadError) : null,
      records: records.slice(0, 20).map(record => ({ ...record, content: record.content.slice(0, 800),
        contentLength: record.content.length, truncated: record.content.length > 800 })), recordCount: records.length,
      safeguards: category === 'rules' ? safeguards.data?.safeguards ?? null : undefined,
      safeguardsError: safeguards.error ? describeApiError(safeguards.error) : null,
      editing: adding || profileDraft !== null || editingIds.length > 0, editingIds,
      retrieval: 'Use list_memories to read saved records and separately retrieve synced drafts. Unsynced local edits are not accessible to Athena. Written rules are mandatory but not independently code-enforced.' }) });
    return () => setAthenaContext(null);
  }, [setAthenaContext, title, category, kind, isLoading, loadError, memories, adding, profileDraft, editingIds, safeguards.data, safeguards.error]);

  if (legacy && category !== 'memory') {
    return <main className="memory-page"><InlineNotification kind="info" title={`${title} is not available yet`}
      subtitle="This local interface needs the updated backend and database before these categories can be used." lowContrast hideCloseButton /></main>;
  }

  return (
    <main className="memory-page">
      {embedded ? <>
       <p className="kh-settings-description">{description}</p>
       <div className="kh-settings-toolbar">
         <div className="memory-page__actions">{reviewButton}{addButton}</div>
       </div>
      </> : <PageHeader title={title} subtitle={description} actions={<div className="memory-page__actions">{reviewButton}{addButton}</div>} />}

      {isLoading && <InlineLoading description="Loading memory…" />}
      {loadError !== null && <div className="memory-notice">
        <InlineNotification kind="error" title="Memory is unavailable" subtitle={describeApiError(loadError)} lowContrast hideCloseButton />
        <button type="button" className="kb-import-btn" onClick={() => { void refetch(); }}>Retry</button>
      </div>}
      {sharedDrafts.isError && <InlineNotification className="memory-notice" kind="error" title="Shared drafts are unavailable" subtitle={describeApiError(sharedDrafts.error)} lowContrast hideCloseButton />}
      {actionError !== null && <InlineNotification className="memory-notice" kind="error" title="Memory change or draft" subtitle={actionError} lowContrast hideCloseButton />}
      {(edits.statusError || edits.leaseError) && <InlineNotification className="memory-notice" kind="error" title="Memory editing is unavailable" subtitle={edits.leaseError ?? edits.statusError ?? ''} lowContrast hideCloseButton />}
      {edits.active && !edits.statusError && <p className="memory-notice" role="status">Editing is paused while Athena is responding. Your draft is preserved.</p>}
      {(adding || editingIds.length > 0 || profileDraft !== null) && <p className="memory-notice" role="status">Drafts are saved locally and synced for recovery. Unsynced changes remain only in this tab. Save or cancel current edits before opening a consolidation review.</p>}
      {initialFeature && <p className="memory-notice">Editing operational guidance for this feature. Its wording lives only here; if no guidance is active, the feature runs without editorial guidance.</p>}

      {!initialFeature && (agents.length > 0 || agentFilter !== '') && (
        <div className="memory-row">
          <select className="memory-select" value={agentFilter} aria-label="Show memory for" onChange={(e) => { setAgentFilter(e.target.value); }}>
            <option value="">All agents</option>
            <option value={ATHENA_FILTER}>Athena</option>
            {agents.map((a) => <option key={a} value={a}>{agentName(a)}</option>)}
            {agentFilter !== '' && agentFilter !== ATHENA_FILTER && !agents.includes(agentFilter) && <option value={agentFilter}>{agentName(agentFilter)}</option>}
          </select>
        </div>
      )}

      {adding && (
        <section className="memory-section memory-add">
          <textarea className="memory-input" disabled={busyIds.has('new')} rows={2} autoFocus placeholder={`New ${itemLabel}`} aria-label={`New ${itemLabel}`}
            value={newItem.content} onChange={(e) => { changeNewItem({ ...newItem, content: e.target.value }); }} />
          <div className="memory-row">
            <ScopeFields disabled={busyIds.has('new')} allowFeature={kind === 'instruction'} scopeType={newItem.scopeType} scopeValue={newItem.scopeValue} onChange={(t, v) => { changeNewItem({ ...newItem, scopeType: t, scopeValue: v }); }} />
            <button type="button" className="kb-import-btn" disabled={busyIds.has('new') || newItem.content.trim() === '' || (newItem.scopeType !== 'global' && newItem.scopeValue.trim() === '')} onClick={addInstruction}>{busyIds.has('new') ? 'Saving...' : 'Save'}</button>
            <button type="button" className="kb-import-btn" disabled={busyIds.has('new')} onClick={() => {
              try { removeNewMemoryDraft(category); }
              catch (error) { setActionError(describeApiError(error)); return; }
              setAdding(false);
            }}>Cancel</button>
          </div>
        </section>
      )}

      {suggestions.length > 0 && (
        <section className="memory-section memory-section--suggestions">
          <h2 className="memory-section__title">Suggestions to review ({suggestions.length})</h2>
          <ul className="memory-list">
            {suggestions.map((m) => (
              <li key={m.id} className="memory-item">
                <p className="memory-item__text">{m.content}</p>
                <p className="memory-item__meta">{scopeLabel(m, projects)} · {ORIGIN_LABEL[m.origin]}{m.sourceExcerpt ? ` · “${m.sourceExcerpt.slice(0, 120)}”` : ''}</p>
                <div className="memory-item__actions">
                  <button type="button" className="kb-import-btn" disabled={busyIds.has(m.id) || edits.active} onClick={() => { void run(m.id, () => api.updateMemory(m.id, { status: 'active', revision: m.revision })); }}>Approve</button>
                  <button type="button" className="kb-import-btn" disabled={busyIds.has(m.id) || edits.active} onClick={() => { void run(m.id, () => api.updateMemory(m.id, { status: 'dismissed', revision: m.revision })); }}>Dismiss</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {category === 'rules' && <section className="memory-section">
        <h2 className="memory-section__title">Application safeguards</h2>
        <p className="memory-empty">These code-enforced safeguards are separate from written rules. This is not a complete list.</p>
        {safeguards.isLoading && <InlineLoading description="Loading safeguards…" />}
        {safeguards.isError && <div className="memory-notice" role="alert">
          Could not load safeguards: {describeApiError(safeguards.error)} <button type="button" className="kb-import-btn" onClick={() => { void safeguards.refetch(); }}>Retry</button>
        </div>}
        {safeguards.data && <ul className="memory-list">{safeguards.data.safeguards.map(safeguard => <li className="memory-item" key={safeguard.id}>
          <strong>{safeguard.name}</strong><p className="memory-item__text">{safeguard.description}</p>
          <p className="memory-item__meta">Enforced by application code</p>
        </li>)}</ul>}
      </section>}

      <section className="memory-section">
        <h2 className="memory-section__title">{legacy && category === 'memory' ? 'Standing instructions' : title} ({instructions.length})</h2>
        {!isLoading && loadError === null && instructions.length === 0 && <p className="memory-empty">No entries yet.</p>}
        {byScope.map((g) => (
          <div key={g.scope} className="memory-group">
            <h3 className="memory-group__title">{SCOPE_TITLES[g.scope]}</h3>
            <ul className="memory-list">{g.items.map((m) => <InstructionRow key={m.id} m={m} run={run} busy={busyIds.has(m.id) || edits.active || sharedDrafts.isError || sharedDrafts.isLoading} saving={busyIds.has(m.id)} scopeText={scopeLabel(m, projects)} canMoveToRules={!legacy} sharedDraft={sharedDrafts.data?.drafts.some(item => item.memoryId === m.id) ?? false} lease={edits.leases[m.id]} acquire={edits.acquire} persist={edits.persist} flush={edits.flush} discard={edits.discard} retain={edits.retain} release={edits.release} onEditingChange={onEditingChange} onImplement={setImplementationTarget} onError={setActionError} />)}</ul>
          </div>
        ))}
      </section>

      {category === 'memory' && <section className="memory-section">
        <h2 className="memory-section__title">Replies you liked ({examples.length})</h2>
        {!isLoading && loadError === null && examples.length === 0 && <p className="memory-empty">Use 👍 on a reply and Athena will use it as a reference for that persona.</p>}
        <ul className="memory-list">
          {examples.map((m) => (
            <li key={m.id} className="memory-item">
              <details>
                <summary className="memory-item__text">{m.content.replace(/\s+/g, ' ').slice(0, 160)}…</summary>
                <pre className="memory-example">{m.content}</pre>
              </details>
              <p className="memory-item__meta">{scopeLabel(m, projects)} · {when(m.lastAppliedAt)}</p>
              <div className="memory-item__actions">
                <button type="button" className="kb-import-btn kb-import-btn--danger" disabled={busyIds.has(m.id) || edits.active} onClick={() => { void run(m.id, () => api.deleteMemory(m.id, m.revision)); }}>Remove</button>
              </div>
            </li>
          ))}
        </ul>
      </section>}

      {category === 'memory' && profile !== undefined && (
        <section className="memory-section">
          <h2 className="memory-section__title">About you (profile Athena always uses)</h2>
          <textarea className="memory-input memory-profile" readOnly={busyIds.has(profile.id) || discardingProfile || edits.active || !edits.leases[profile.id]?.valid} rows={12} aria-label="Profile"
            onFocus={() => {
              profileFocused.current = true;
              if (!edits.active && !edits.leases[profile.id]?.valid) {
                let saved;
                try { saved = readMemoryDraft(profile.id); }
                catch (error) { setActionError(describeApiError(error)); return; }
                void edits.acquire(profile.id, saved?.token).then(restored => {
                  if (restored) {
                    setProfileDraft(restored.content);
                    setProfileRevision(restored.revision);
                    edits.retain(profile.id);
                  }
                  else if (!profileFocused.current) edits.release(profile.id);
                }).catch((error: unknown) => { setActionError(describeApiError(error)); });
              }
            }}
            onBlur={() => { profileFocused.current = false; if (profileDraft === null) edits.release(profile.id); }}
            value={profileDraft ?? profile.content} onChange={(e) => {
              if (profileDraft === null) setProfileRevision(profile.revision);
              setProfileDraft(e.target.value);
              const lease = edits.leases[profile.id];
              if (!lease?.valid) return;
              edits.retain(profile.id);
              try { edits.persist(profile.id, { content: e.target.value, scopeType: profile.scopeType,
                scopeValue: profile.scopeValue ?? '', revision: profileRevision.current ?? profile.revision, token: lease.token }); }
              catch (error) { setActionError(`The draft could not be preserved locally: ${describeApiError(error)}`); }
            }} />
          {profileDraft !== null && profileRevisionValue !== profile.revision && <p className="memory-notice" role="alert">The profile changed since this draft began. Copy your draft before cancelling and reopening the current profile.</p>}
          <div className="memory-row">
            <button type="button" className="kb-import-btn" disabled={busyIds.has(profile.id) || discardingProfile || edits.active || !edits.leases[profile.id]?.valid || profileDraft === null || profileDraft === profile.content || profileRevisionValue !== profile.revision}
              onClick={() => { const lease = edits.leases[profile.id]; if (!lease?.valid) return;
                let submitted: MemoryDraft | null = null;
                void run(profile.id, async () => {
                  submitted = await edits.flush(profile.id);
                  return api.updateMemory(profile.id, { content: profileDraft ?? profile.content, scopeType: profile.scopeType,
                    scopeValue: profile.scopeType === 'global' ? null : profile.scopeValue,
                    revision: profileRevision.current ?? profile.revision, editLease: lease.token, ...(submitted?.sequence && { draftSequence: submitted.sequence }) });
                }, () => {
                  try {
                    if (!removeMemoryDraftIfUnchanged(profile.id, submitted)) {
                      setActionError('The earlier profile edit was saved, but a newer local draft was retained.');
                      return;
                    }
                  } catch (error) { setActionError(`The profile was saved, but its local draft could not be removed: ${describeApiError(error)}`); return; }
                  setProfileDraft(null); setProfileRevision(null); edits.release(profile.id);
                }); }}>
              Save profile
            </button>
            {profileDraft !== null && <button type="button" className="kb-import-btn" disabled={busyIds.has(profile.id) || discardingProfile} onClick={() => {
              setDiscardingProfile(true);
              void edits.discard(profile.id).then(() => {
                setProfileDraft(null); setProfileRevision(null); edits.release(profile.id);
              }).catch((error: unknown) => { setActionError(describeApiError(error)); }).finally(() => { setDiscardingProfile(false); });
            }}>Cancel profile edit</button>}
            {profileDraft !== null && !edits.leases[profile.id]?.valid && <button type="button" className="kb-import-btn" disabled={discardingProfile} onClick={async () => {
              if (!await confirmDialog('Discard only this tab’s profile draft? Any shared draft remains available to restore.', { title: 'Discard local draft', confirmLabel: 'Discard local draft', tone: 'danger' })) return;
              try { removeMemoryDraft(profile.id); }
              catch (error) { setActionError(describeApiError(error)); return; }
              setProfileDraft(null); setProfileRevision(null); edits.release(profile.id);
            }}>Discard local copy</button>}
          </div>
        </section>
      )}
      {implementationTarget !== null && <SendToBuildDialog
        source={{ kind: 'memory', memory: implementationTarget }}
        onClose={() => { setImplementationTarget(null); }}
      />}
    </main>
  );
};
