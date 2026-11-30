import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { InlineLoading, InlineNotification } from '@carbon/react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAthenaContext } from '../context/AthenaContext';
import { api } from '../services/api';
import { describeApiError, requireApiData } from '../services/apiError';
import './skills.scss';

export function SkillsPage(): React.ReactElement {
  const location = useLocation();
  const navigate = useNavigate();
  const { setAthenaContext } = useAthenaContext();
  const [selectedId, setSelectedId] = useState('athena');
  const query = useQuery({ queryKey: ['skills'], queryFn: async () => requireApiData(await api.listSkills()), refetchInterval: 5_000 });
  const selected = query.data?.skills.find(skill => skill.id === selectedId);

  useEffect(() => {
    setAthenaContext({ type: 'skills', title: selected ? `${selected.name} · Skills` : 'Skills',
      ...(selected ? { id: selected.id } : {}),
      detail: JSON.stringify({ selected: selected ? { ...selected,
        instructions: selected.instructions.slice(0, 10).map(item => ({ ...item, content: item.content.slice(0, 800),
          contentLength: item.content.length, truncated: item.content.length > 800 })),
        instructionCount: selected.instructions.length,
        scheduledPrompts: selected.scheduledPrompts?.slice(0, 10).map(item => ({ ...item, prompt: item.prompt.slice(0, 800),
          promptLength: item.prompt.length, truncated: item.prompt.length > 800 })) ?? null,
        scheduledPromptCount: selected.scheduledPrompts?.length ?? null,
        operationalPrompts: selected.operationalPrompts?.map(prompt => ({ ...prompt,
          instructions: prompt.instructions.slice(0, 10).map(item => ({ ...item, content: item.content.slice(0, 800),
            contentLength: item.content.length, truncated: item.content.length > 800 })),
          instructionCount: prompt.instructions.length })) ?? null } : null,
        loading: query.isLoading, error: query.error ? describeApiError(query.error) : null,
        retrieval: 'Use read_skills for actual specialists, capabilities, saved agent guidance, operational guidance and scheduled prompts. Use list_memories for full guidance and update_memory to propose operational changes, or manage_scheduled_jobs for scheduled prompts. Code-defined execution and approval safeguards remain in code.' }) });
    return () => setAthenaContext(null);
  }, [setAthenaContext, selected, query.isLoading, query.error]);

  return <section className="kh-skills" aria-label="Athena skills">
    <p className="kh-settings-description">Athena’s specialists and capabilities. Copilot developer skills are managed separately.</p>
    {query.isLoading && <InlineLoading description="Loading skills…" />}
    {query.isError && <div className="kh-skills__error"><InlineNotification kind="error" title="Skills are unavailable" subtitle={describeApiError(query.error)} lowContrast hideCloseButton />
      <button type="button" className="kb-import-btn" onClick={() => { void query.refetch(); }}>Retry</button></div>}
    {query.data && <div className="kh-skills__layout">
      <nav className="kh-skills__agents" aria-label="Athena agents">{query.data.skills.map(skill =>
        <button key={skill.id} type="button" aria-pressed={selectedId === skill.id} onClick={() => setSelectedId(skill.id)}>
          <strong>{skill.name}</strong><span>{skill.title}</span>
        </button>)}</nav>
      {selected && <div className="kh-skills__detail">
        <h2>{selected.name}</h2><p>{selected.title}</p>
        <section><h3>Specialists</h3>
          {selected.specialists.length ? <ul>{selected.specialists.map(specialist =>
            <li key={specialist.id}><strong>{specialist.name}</strong><p>{specialist.description}</p></li>)}</ul> : <p>No registered background specialists.</p>}
        </section>
        <section><h3>Capabilities</h3><ul>{selected.capabilities.map(capability =>
          <li key={capability}>{capability.replace(/-/g, ' ')}</li>)}</ul></section>
        <section><h3>Agent instructions</h3>
          {selected.instructions.length ? <ul>{selected.instructions.map(instruction =>
            <li key={instruction.id}><p>{instruction.content}</p><span>{instruction.status}</span></li>)}</ul> : <p>No agent-specific instructions.</p>}
          <button type="button" className="kb-import-btn" onClick={() => {
            navigate(`/instructions?agent=${encodeURIComponent(selected.id)}`, { state: location.state });
          }}>Manage instructions</button>
        </section>
        <section><h3>Scheduled prompts</h3>
          {selected.scheduledPrompts === undefined ? <p>Scheduled prompts are not available from this backend.</p>
            : selected.scheduledPrompts.length ? <ul>{selected.scheduledPrompts.map(job =>
            <li key={job.id}><strong>{job.name}</strong><p>{job.prompt || 'No saved prompt.'}</p><span>{job.enabled ? 'Enabled' : 'Paused'} · revision {job.revision}</span>
              <button type="button" className="kb-import-btn" onClick={() => navigate(`/jobs?jobId=${encodeURIComponent(job.id)}&tab=schedules`, { state: location.state })}>Open in Jobs</button>
            </li>)}</ul> : <p>No scheduled prompts for this agent.</p>}
        </section>
        <section><h3>Operational guidance</h3>
          {selected.operationalPrompts?.length ? <ul>{selected.operationalPrompts.map(prompt =>
            <li key={prompt.id}><strong>{prompt.name}</strong>
              {prompt.instructions.length ? prompt.instructions.map(instruction =>
                <p key={instruction.id}>{instruction.content} <span>· {instruction.status} · revision {instruction.revision}</span></p>)
                : <p>Built-in default: {prompt.defaultGuidance}</p>}
              <button type="button" className="kb-import-btn" onClick={() =>
                navigate(`/instructions?feature=${encodeURIComponent(prompt.id)}`, { state: location.state })}>Manage guidance</button>
            </li>)}</ul> : <p>No operational guidance managed for this agent yet.</p>}
          <p>When no guidance is active, the built-in default applies. The output contract remains in code.</p>
        </section>
        <p className="kh-skills__note">{query.data.note}</p>
      </div>}
    </div>}
  </section>;
}
