import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { InlineLoading, InlineNotification } from '@carbon/react';
import { useOpenChatLink } from '../chat/chatLinks';
import { useAthenaContext } from '../context/AthenaContext';
import { useMemoryEdits } from '../hooks/useMemoryEdits';
import { readMemoryDraft, removeMemoryDraftIfUnchanged, readNewMemoryDraft, writeNewMemoryDraft, removeNewMemoryDraft, removeNewMemoryDraftIfUnchanged } from '../hooks/memoryDraftStorage';
import { api } from '../services/api';
import { describeApiError, requireApiData } from '../services/apiError';
import { confirmDialog } from '../services/appDialogs';
import { PERSONAS } from '../components/athena/personas';
import type { Skill, SkillConfig } from '../types/skills';
import './skills.scss';

const emptyConfig = (): SkillConfig => ({ name: '', description: '', instructions: '', persona: null, personaDefault: false, automatic: true });

function SkillFields({ config, change, disabled = false }: { config: SkillConfig; change: (value: SkillConfig) => void; disabled?: boolean }): React.ReactElement {
  const contract = config.contract;
  return <fieldset className="kh-skills__form">
    <label>Name<input readOnly={disabled} value={config.name} onChange={event => change({ ...config, name: event.target.value })} /></label>
    <label>Description<textarea readOnly={disabled} rows={3} value={config.description} onChange={event => change({ ...config, description: event.target.value })} /></label>
    <label>Instructions<textarea readOnly={disabled} rows={18} value={config.instructions} onChange={event => change({ ...config, instructions: event.target.value })} /></label>
    <label>Associated persona<select disabled={disabled} value={config.persona ?? ''} onChange={event => change({ ...config, persona: event.target.value || null, personaDefault: event.target.value ? config.personaDefault : false })}>
      <option value="">None</option>{PERSONAS.map(persona => <option key={persona.id} value={persona.id}>{persona.label}</option>)}
    </select></label>
    <label className="kh-skills__check"><input type="checkbox" disabled={disabled} checked={config.automatic} onChange={event => change({ ...config, automatic: event.target.checked })} /> Activate automatically when relevant</label>
    <label className="kh-skills__check"><input type="checkbox" disabled={disabled || !config.persona} checked={config.personaDefault} onChange={event => change({ ...config, personaDefault: event.target.checked })} /> Apply by default for the associated persona</label>
    {contract && <>
      <label>Output template<textarea readOnly={disabled} rows={12} value={contract.template} onChange={event => {
        const template = event.target.value;
        const index = template.indexOf('## Build instruction');
        change({ ...config, contract: { ...contract, template, buildInstruction: index < 0 ? contract.buildInstruction : template.slice(index + '## Build instruction'.length).trim() } });
      }} /></label>
      <label>Build instruction<textarea readOnly={disabled} rows={6} value={contract.buildInstruction} onChange={event => {
        const buildInstruction = event.target.value;
        const index = contract.template.indexOf('## Build instruction');
        const template = index < 0 ? contract.template : `${contract.template.slice(0, index)}## Build instruction\n\n${buildInstruction}`;
        change({ ...config, contract: { ...contract, template, buildInstruction } });
      }} /></label>
      <label>Required section headings, one per line<textarea readOnly={disabled} rows={9} value={contract.headings.join('\n')} onChange={event => change({ ...config, contract: { ...contract, headings: event.target.value.split('\n') } })} /></label>
      <label>Required table rows, one per line<textarea readOnly={disabled} rows={9} value={contract.tableRows.join('\n')} onChange={event => change({ ...config, contract: { ...contract, tableRows: event.target.value.split('\n') } })} /></label>
    </>}
  </fieldset>;
}

export function SkillsPage(): React.ReactElement {
  const openChatLink = useOpenChatLink();
  const qc = useQueryClient();
  const { setOverlayAthenaContext } = useAthenaContext();
  const edits = useMemoryEdits();
  const query = useQuery({ queryKey: ['skill-catalogue'], queryFn: async () => requireApiData(await api.skillCatalogue()), refetchInterval: 5_000 });
  const shared = useQuery({ queryKey: ['memory-shared-drafts'], queryFn: async () => requireApiData(await api.sharedMemoryDrafts()), refetchInterval: 5_000 });
  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState<{ skill: Skill; config: SkillConfig; revision: number } | null>(null);
  const [creating, setCreating] = useState(false);
  const [newId, setNewId] = useState('');
  const [newConfig, setNewConfig] = useState<SkillConfig>(emptyConfig);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const selected = query.data?.skills.find(skill => skill.id === selectedId) ?? query.data?.skills[0];
  const refresh = (): void => {
    void qc.invalidateQueries({ queryKey: ['skill-catalogue'] });
    void qc.invalidateQueries({ queryKey: ['memory-shared-drafts'] });
  };
  useEffect(() => {
    setOverlayAthenaContext({ type: 'skills', title: selected ? `${selected.config.name} · Skills` : 'Skills',
      ...(selected ? { id: selected.id } : {}),
      detail: JSON.stringify({ selected: selected ? { id: selected.id, memoryId: selected.memoryId, name: selected.config.name,
        description: selected.config.description, revision: selected.revision, status: selected.status,
        editing: draft?.skill.id === selected.id, sharedDraft: shared.data?.drafts.some(item => item.memoryId === selected.memoryId) ?? null } : null,
        skills: query.data?.skills.map(item => ({ id: item.id, name: item.config.name, description: item.config.description, status: item.status })) ?? null,
        error: query.error ? describeApiError(query.error) : null,
        retrieval: 'Use read_skills with the selected id and all configuration offsets to retrieve the full saved configuration. Unsaved drafts are separate; use list_memories to read shared drafts. Use update_memory to propose a change with the current memory ID and revision; confirmation and draft protections apply.' }) });
    return () => setOverlayAthenaContext(null);
  }, [setOverlayAthenaContext, selected, draft, query.data, query.error, shared.data]);

  const open = async (skill: Skill): Promise<void> => {
    setError(null); setBusy(true);
    try {
      const local = readMemoryDraft(skill.memoryId);
      const restored = await edits.acquire(skill.memoryId, local?.token);
      const config = restored ? JSON.parse(restored.content) as SkillConfig : skill.config;
      if (draft?.skill.id === skill.id && JSON.stringify(config) !== JSON.stringify(draft.config)) {
        throw new Error('The recovered draft differs from this editor. Both have been retained; copy the current content before reopening.');
      }
      if (restored) edits.retain(skill.memoryId);
      setDraft({ skill, config, revision: restored?.revision ?? skill.revision });
    } catch (failure) { setError(describeApiError(failure)); }
    finally { setBusy(false); }
  };
  const change = (config: SkillConfig): void => {
    if (!draft) return;
    setDraft({ ...draft, config });
    const lease = edits.leases[draft.skill.memoryId];
    if (!lease?.valid) return;
    try {
      edits.retain(draft.skill.memoryId);
      edits.persist(draft.skill.memoryId, { content: JSON.stringify(config), scopeType: 'skill', scopeValue: draft.skill.id, revision: draft.revision, token: lease.token });
    } catch (failure) { setError(`Could not preserve the draft: ${describeApiError(failure)}`); }
  };
  const save = async (): Promise<void> => {
    if (!draft) return;
    const lease = edits.leases[draft.skill.memoryId];
    if (!lease?.valid) return;
    setError(null); setBusy(true);
    try {
      const pending = await edits.flush(draft.skill.memoryId);
      requireApiData(await api.updateMemory(draft.skill.memoryId, { content: JSON.stringify(draft.config), scopeType: 'skill',
        scopeValue: draft.skill.id, revision: draft.revision, editLease: lease.token, ...(pending?.sequence && { draftSequence: pending.sequence }) }));
      if (!removeMemoryDraftIfUnchanged(draft.skill.memoryId, pending)) throw new Error('The saved version succeeded but a newer local draft was retained.');
      edits.release(draft.skill.memoryId); setDraft(null); refresh();
    } catch (failure) { setError(describeApiError(failure)); }
    finally { setBusy(false); }
  };
  const cancel = async (): Promise<void> => {
    if (!draft) return;
    if (!await confirmDialog('Discard this skill draft?', { title: 'Discard draft', confirmLabel: 'Discard', tone: 'danger' })) return;
    setBusy(true);
    try { await edits.discard(draft.skill.memoryId); edits.release(draft.skill.memoryId); setDraft(null); }
    catch (failure) { setError(describeApiError(failure)); }
    finally { setBusy(false); }
  };
  const changeNew = (id: string, config: SkillConfig): void => {
    setNewId(id); setNewConfig(config);
    try { writeNewMemoryDraft('skills', { content: JSON.stringify(config), scopeType: 'skill', scopeValue: id }); }
    catch (failure) { setError(`Could not preserve the new skill draft: ${describeApiError(failure)}`); }
  };
  const beginNew = (): void => {
    try {
      const saved = readNewMemoryDraft('skills');
      setNewId(saved?.scopeValue ?? ''); setNewConfig(saved ? JSON.parse(saved.content) as SkillConfig : emptyConfig());
      setCreating(true);
    } catch (failure) { setError(describeApiError(failure)); }
  };
  const create = async (): Promise<void> => {
    setBusy(true); setError(null);
    try {
      const submitted = readNewMemoryDraft('skills');
      const skill = requireApiData(await api.createSkill(newId, newConfig));
      if (!removeNewMemoryDraftIfUnchanged('skills', submitted)) throw new Error('The skill was created, but a newer local draft was retained.');
      setCreating(false); setSelectedId(skill.id); refresh();
    } catch (failure) { setError(describeApiError(failure)); }
    finally { setBusy(false); }
  };
  const setStatus = async (skill: Skill): Promise<void> => {
    setBusy(true); setError(null);
    try {
      requireApiData(await api.updateMemory(skill.memoryId, { status: skill.status === 'active' ? 'paused' : 'active', revision: skill.revision }));
      refresh();
    } catch (failure) { setError(describeApiError(failure)); }
    finally { setBusy(false); }
  };
  return <section className="kh-skills" aria-label="Athena skills">
    <p className="kh-settings-description">Skills are configurable instructions Athena can use automatically or on request. Agents are separate.</p>
    {query.isLoading && <InlineLoading description="Loading skills…" />}
    {query.isError && <InlineNotification kind="error" title="Skills are unavailable" subtitle={describeApiError(query.error)} lowContrast hideCloseButton />}
    {(error || edits.statusError || edits.leaseError || shared.isError) && <InlineNotification kind="error" title="Skill configuration" subtitle={error ?? edits.statusError ?? edits.leaseError ?? describeApiError(shared.error)} lowContrast hideCloseButton />}
    <button type="button" className="kb-import-btn" disabled={busy || draft !== null} onClick={beginNew}>New skill</button>
    {creating ? <div className="kh-skills__detail">
      <h2>New skill</h2>
      <div className="kh-skills__form"><label>Skill ID<input value={newId} disabled={busy} onChange={event => changeNew(event.target.value, newConfig)} placeholder="lowercase-with-hyphens" /></label></div>
      <SkillFields config={newConfig} change={config => changeNew(newId, config)} disabled={busy} />
      <button type="button" className="kb-import-btn" disabled={busy || edits.active || !newId.trim() || !newConfig.name.trim() || !newConfig.description.trim() || !newConfig.instructions.trim()} onClick={() => { void create(); }}>Save skill</button>
      <button type="button" className="kb-import-btn" disabled={busy} onClick={() => { setCreating(false); }}>Close draft</button>
      <button type="button" className="kb-import-btn kb-import-btn--danger" disabled={busy} onClick={async () => {
        if (await confirmDialog('Discard the new skill draft?', { title: 'Discard draft', confirmLabel: 'Discard', tone: 'danger' })) {
          try { removeNewMemoryDraft('skills'); setCreating(false); } catch (failure) { setError(describeApiError(failure)); }
        }
      }}>Discard</button>
    </div> : query.data && <div className="kh-skills__layout">
      <nav className="kh-skills__agents" aria-label="Skills">{query.data.skills.map(skill => <button key={skill.id} type="button" aria-pressed={selected?.id === skill.id}
        disabled={draft !== null} onClick={() => setSelectedId(skill.id)}><strong>{skill.config.name}</strong><span>{skill.status}</span></button>)}</nav>
      {selected && <div className="kh-skills__detail">
        <h2>{selected.config.name}</h2><p>{selected.config.description}</p>
        {draft?.skill.id === selected.id ? <>
          {draft.revision !== selected.revision && <p role="alert">This skill changed since the draft began. Your draft is retained; resolve the conflict before saving.</p>}
          <SkillFields config={draft.config} change={change} disabled={busy || edits.active || !edits.leases[selected.memoryId]?.valid} />
          {!edits.leases[selected.memoryId]?.valid && <button type="button" className="kb-import-btn" disabled={busy || edits.active} onClick={() => {
            void open(draft.skill);
          }}>Restore edit protection</button>}
          <button type="button" className="kb-import-btn" disabled={busy || !edits.leases[selected.memoryId]?.valid || draft.revision !== selected.revision} onClick={() => { void save(); }}>Save</button>
          <button type="button" className="kb-import-btn" disabled={busy} onClick={() => { void cancel(); }}>Discard draft</button>
        </> : <>
          <p>Automatic: {selected.config.automatic ? 'on' : 'off'} · revision {selected.revision}</p>
          <button type="button" className="kb-import-btn" disabled={busy || edits.active || shared.isError} onClick={() => { void open(selected); }}>
            {shared.data?.drafts.some(item => item.memoryId === selected.memoryId) ? 'Resume draft' : 'Edit'}
          </button>
          <button type="button" className="kb-import-btn" disabled={busy || edits.active || shared.isError} onClick={() => { void setStatus(selected); }}>{selected.status === 'active' ? 'Pause' : 'Resume'}</button>
          <button type="button" className="kb-import-btn" disabled={selected.status !== 'active'} onClick={() => { openChatLink(`/chat?skill=${encodeURIComponent(selected.id)}`); }}>Use skill</button>
          <section><h3>Instructions</h3><pre className="kh-skills__instructions">{selected.config.instructions}</pre></section>
          {selected.config.contract && <section><h3>Output template</h3><pre className="kh-skills__instructions">{selected.config.contract.template}</pre></section>}
        </>}
      </div>}
    </div>}
  </section>;
}
