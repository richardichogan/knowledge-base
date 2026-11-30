import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { InlineLoading } from '@carbon/react';
import { api, type IntegrationStatus } from '../services/api';
import { requireApiData, describeApiError } from '../services/apiError';
import { useAthenaContext } from '../context/AthenaContext';
import { getDesktop } from '../types/desktop';
import { useLocalSyncStatus, LocalFoldersPanel } from '../components/library/LocalFoldersPanel';
import { OneDriveStatus } from '../components/library/OneDriveStatus';
import { ConnectionTokens } from '../components/ConnectionTokens';
import { MuralIntegration } from '../components/MuralIntegration';
import { ShareEmailSettings } from '../components/ShareEmailSettings';
import { EmailAccountConnections } from '../components/EmailAccountConnections';
import { StreamDeckIntegration } from '../components/StreamDeckIntegration';
import { ProjectsModal } from '../components/ProjectsModal';
import { PageHeader } from '../components/PageHeader';
import { AppDialog } from '../components/AppDialog';
import { DataNotice } from '../components/DataNotice';
import { integrationCategory, type IntegrationCategory } from '../../../knowledge-hub-backend/src/types/integrations';
import './integrations.scss';

type IntegrationRow = Omit<IntegrationStatus, 'status'> & { status: IntegrationStatus['status'] | 'Desktop only' | 'Enabled' | 'Disabled' | 'Syncing' | 'Loading' | 'Unavailable' };
const CATEGORIES: ReadonlyArray<{ id: IntegrationCategory; label: string }> = [
  { id: 'api', label: 'API' }, { id: 'mcp', label: 'MCP' }, { id: 'other', label: 'Other' },
];

function McpEndpointSettings({ id, endpoint }: { id: string; endpoint: string }): React.JSX.Element {
  const [value, setValue] = useState(endpoint);
  const [base, setBase] = useState(endpoint);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const qc = useQueryClient();
  const inputId = `mcp-endpoint-${id}`;
  useEffect(() => {
    if (endpoint !== base && value === base) {
      setValue(endpoint);
      setBase(endpoint);
    }
  }, [endpoint, base, value]);
  async function save(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(null); setMessage(null);
    try {
      const saved = requireApiData(await api.updateMcpEndpoint(id, value, base));
      await qc.cancelQueries({ queryKey: ['integration-status'] });
      qc.setQueryData<IntegrationStatus[]>(['integration-status'], rows => rows?.map(row =>
        row.id === id || (id.startsWith('tavily') && row.id.startsWith('tavily'))
          ? { ...row, details: { ...row.details, endpoint: saved.endpoint } } : row));
      setValue(saved.endpoint);
      setBase(saved.endpoint);
      setMessage('Endpoint saved. New requests use it automatically.');
      await qc.invalidateQueries({ queryKey: ['integration-status'] });
    } catch (err) {
      setError(describeApiError(err));
      await qc.invalidateQueries({ queryKey: ['integration-status'] });
    } finally {
      setBusy(false);
    }
  }
  return <section className="connection-tokens">
    <h3>MCP configuration</h3>
    <p className="connection-tokens__intro">Only official provider hosts are accepted. Do not include credentials in the endpoint.
      {id.startsWith('tavily') && ' Both Tavily accounts use this endpoint.'}</p>
    <form className="connection-tokens__form" onSubmit={event => { void save(event); }}>
      <label htmlFor={inputId}>Endpoint URL</label>
      <input id={inputId} type="url" required disabled={busy} value={value}
        aria-describedby={error ? `${inputId}-error` : undefined}
        onChange={event => { setValue(event.target.value); setMessage(null); }} />
      {endpoint !== base && <div className="connection-tokens__error" role="alert">
        <p>The saved endpoint changed to {endpoint}. Your edit has been kept.</p>
        <div className="connection-tokens__actions">
          <button type="button" className="connection-tokens__button" disabled={busy} onClick={() => {
            setValue(endpoint); setBase(endpoint); setError(null);
          }}>Use saved endpoint</button>
          <button type="button" className="connection-tokens__button" disabled={busy} onClick={() => {
            setBase(endpoint); setError(null);
          }}>Keep my edit</button>
        </div>
      </div>}
      <div className="connection-tokens__actions">
        <button type="submit" className="connection-tokens__button connection-tokens__button--primary" disabled={busy || !value.trim() || endpoint !== base}>
          {busy ? 'Saving...' : 'Save endpoint'}
        </button>
      </div>
    </form>
    {error && <p id={`${inputId}-error`} className="connection-tokens__error" role="alert">{error}</p>}
    {message && <p className="connection-tokens__message" role="status">{message}</p>}
  </section>;
}

export function IntegrationsPage(): React.JSX.Element {
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('integration');
  const qc = useQueryClient();
  const { setAthenaContext } = useAthenaContext();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const desktop = getDesktop();
  const local = useLocalSyncStatus();
  const query = useQuery({
    queryKey: ['integration-status'], queryFn: async () => requireApiData(await api.getIntegrations()),
    refetchInterval: 60_000,
  });
  const folders = useQuery({
    queryKey: ['integration-folders'], enabled: !!desktop,
    queryFn: async () => {
      if (!desktop) throw new Error('Local folders require Athena Desktop.');
      return { device: await desktop.device(), folders: await desktop.listFolders() };
    },
  });
  const pairing = useQuery({
    queryKey: ['stream-deck-status'], enabled: !!desktop?.presentation, refetchInterval: 10_000,
    queryFn: async () => {
      if (!desktop?.presentation) throw new Error('Stream Deck requires Athena Desktop.');
      return desktop.presentation.pairingStatus();
    },
  });
  const tagMappings = useQuery({
    queryKey: ['repo-mappings'], enabled: selectedId === 'repo-mappings',
    queryFn: async () => requireApiData(await api.getRepoMappings()),
  });
  const filingMappings = useQuery({
    queryKey: ['repo-project-mapping-config'], enabled: selectedId === 'repo-mappings',
    queryFn: async () => requireApiData(await api.getRepoProjectMappingConfig()),
  });
  const rows: IntegrationRow[] = [...(query.data ?? []).map(row => ({ ...row, category: row.category ?? integrationCategory(row.id) })), {
    id: 'local-folders', category: 'other', system: 'Local folders', connection: folders.data?.device.deviceName ?? 'Athena Desktop',
    status: !desktop ? 'Desktop only' : folders.isError ? 'Unavailable' : folders.isPending ? 'Loading'
      : local.error ? 'Error' : local.running ? 'Syncing' : folders.data?.folders.length ? 'Configured' : 'Not configured',
    lastActivityAt: local.lastSyncAt, activityKind: 'sync', error: local.error ?? (folders.isError ? describeApiError(folders.error) : null),
    details: { folders: folders.data?.folders ?? [], sync: local },
  }, {
    id: 'stream-deck', category: 'other', system: 'Stream Deck', connection: 'Athena Desktop local bridge',
    status: !desktop?.presentation ? 'Desktop only' : pairing.isError ? 'Unavailable' : pairing.isPending ? 'Loading'
      : pairing.data?.error ? 'Error' : pairing.data?.enabled ? 'Enabled' : 'Disabled',
    lastActivityAt: null, activityKind: 'use', error: pairing.data?.error ?? (pairing.isError ? describeApiError(pairing.error) : null),
    details: { enabled: pairing.data?.enabled ?? null, pluginConnection: 'Not recorded', lastUsage: 'Not recorded',
      browserCanInspectDesktop: !!desktop?.presentation },
  }];
  const selected = rows.find(row => row.id === selectedId);
  const requestedCategory = CATEGORIES.find(category => category.id === params.get('category'))?.id ?? 'api';
  const activeCategory = selected?.category ?? (selectedId && selectedId !== 'repo-mappings' ? integrationCategory(selectedId) : requestedCategory);
  const visibleRows = rows.filter(row => row.category === activeCategory);
  const contextDetail = JSON.stringify({
    state: query.isPending ? 'loading' : query.isError ? 'error' : 'ready',
    error: query.isError ? describeApiError(query.error) : null,
    selectedId, activeCategory, visibleIntegrations: visibleRows, integrations: rows,
    repositoryMappings: selectedId === 'repo-mappings' ? {
      tagMappings: tagMappings.data ?? null, workstreamFiling: filingMappings.data ?? null,
      loading: tagMappings.isPending || filingMappings.isPending,
      error: tagMappings.error ? describeApiError(tagMappings.error) : filingMappings.error ? describeApiError(filingMappings.error) : null,
      setup: 'User-operated. Use read_integrations with id repo-mappings for saved mappings; tag mappings and workstream filing are distinct.',
    } : null,
    retrieval: 'Use read_integrations for current server configuration. Local folder and Stream Deck state above is from the active desktop bridge; the server cannot inspect it. Credentials are never returned. Configured/Enabled does not prove connectivity. Unknown usage is Not recorded.',
  });
  useEffect(() => {
    setAthenaContext({ type: 'integrations', title: selected?.system ?? 'Integrations',
      ...(selectedId ? { id: selectedId } : {}), detail: contextDetail });
    return () => setAthenaContext(null);
  }, [setAthenaContext, selected?.system, selectedId, contextDetail]);

  function select(id: string | null): void {
    const next = new URLSearchParams(params);
    if (id) next.set('integration', id);
    else {
      next.delete('integration');
      if (selected) next.set('category', selected.category);
    }
    setParams(next, { replace: true });
    if (!id) {
      void qc.invalidateQueries({ queryKey: ['integration-status'] });
      void qc.invalidateQueries({ queryKey: ['integration-folders'] });
    }
  }
  function selectCategory(category: IntegrationCategory): void {
    const next = new URLSearchParams(params);
    next.set('category', category);
    next.delete('integration');
    setParams(next, { replace: true });
  }
  function onTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number): void {
    let target: number;
    if (event.key === 'ArrowRight') target = (index + 1) % CATEGORIES.length;
    else if (event.key === 'ArrowLeft') target = (index + CATEGORIES.length - 1) % CATEGORIES.length;
    else if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = CATEGORIES.length - 1;
    else return;
    event.preventDefault();
    selectCategory(CATEGORIES[target]!.id);
    tabRefs.current[target]?.focus();
  }
  const credential = selected && query.data?.some(row => row.id === selected.id)
    && !['onedrive', 'mural', 'share-email', 'learn-mcp', 'github-mcp'].includes(selected.id) && !selected.id.startsWith('email:');

  return <main className="page-root kh-integrations">
    <PageHeader title="Integrations" subtitle="Connections, configuration and recorded sync or usage."
      actions={<button type="button" className="connection-tokens__button" onClick={() => select('repo-mappings')}>Repository mappings</button>} />
    <div className="kh-integrations__body">
      <p className="kh-integrations__description">Configured credentials do not confirm a live connection. Last activity shows recorded sync or use, never when a credential was updated.</p>
      {query.isPending && <InlineLoading description="Loading integrations..." />}
      {query.isError && <DataNotice title="Integration status is unavailable" error={query.error} onRetry={() => { void query.refetch(); }} />}
      <div className="kh-integrations__tabs" role="tablist" aria-label="Integration categories">
        {CATEGORIES.map((category, index) => <button key={category.id} type="button" role="tab"
          id={`integration-tab-${category.id}`} aria-controls="integration-category-panel"
          aria-selected={activeCategory === category.id} tabIndex={activeCategory === category.id ? 0 : -1}
          ref={node => { tabRefs.current[index] = node; }}
          onKeyDown={event => onTabKeyDown(event, index)} onClick={() => selectCategory(category.id)}>
          {category.label}
        </button>)}
      </div>
      <div id="integration-category-panel" role="tabpanel" aria-labelledby={`integration-tab-${activeCategory}`}>
      <div className="kh-integrations__columns" aria-hidden="true"><span>System</span><span>Connection</span><span>Status</span><span>Last sync / use</span></div>
      <ul className="kh-integrations__list" aria-label={`${CATEGORIES.find(category => category.id === activeCategory)?.label ?? ''} integrations`}>
        {visibleRows.map(row => <li key={row.id}>
          <button type="button" className={`kh-integrations__row${row.error ? ' kh-integrations__row--error' : ''}`}
            onClick={() => select(row.id)} aria-haspopup="dialog">
            <span className="kh-integrations__system">{row.system}</span>
            <span className="kh-integrations__connection">{row.connection}</span>
            <span className="kh-integrations__status">{row.status}</span>
            <span className="kh-integrations__time">{row.lastActivityAt
              ? <><span>{row.activityKind === 'sync' ? 'Sync' : 'Use'}</span> <time dateTime={row.lastActivityAt}>{new Date(row.lastActivityAt).toLocaleString()}</time></>
              : 'Not recorded'}</span>
          </button>
        </li>)}
      </ul>
      {!query.isPending && !query.isError && visibleRows.length === 0 && <p className="kh-integrations__description">No integrations in this category.</p>}
      </div>
    </div>
    {selectedId === 'repo-mappings' ? <ProjectsModal open onClose={() => select(null)} /> : selectedId && <AppDialog
      title={selected?.system ?? 'Integration'} onClose={() => select(null)} settings
      actions={<button type="button" className="kh-dialog__button" onClick={() => select(null)}>Done</button>}>
      <div className="kh-integrations__details">
        {!selected && (query.isPending ? <InlineLoading description="Loading connection..." />
          : <DataNotice title="Connection could not be loaded" error={query.error ?? new Error('This integration is not available in the current configuration.')} />)}
        {selected?.error && <p className="kh-integrations__error" role="alert">{selected.error}</p>}
        {selected?.id === 'onedrive' && <OneDriveStatus />}
        {selected?.id === 'mural' && <MuralIntegration />}
        {selected?.id === 'share-email' && <ShareEmailSettings />}
        {selected?.id === 'local-folders' && (desktop ? <LocalFoldersPanel />
          : <p className="kh-integrations__description">Open Integrations in Athena Desktop to choose folders and manage local sync. This browser cannot access folders on your PC.</p>)}
        {selected?.id === 'stream-deck' && <StreamDeckIntegration />}
        {selected?.id === 'bluesky' && <p className="kh-integrations__description">Account: {String(selected.details.account)}. Public post search is read-only.</p>}
        {selected?.id === 'clarity' && <p className="kh-integrations__description">Data Export API: {String(selected.details.endpoint)}. Configuring a token does not verify the connection or site tagging.</p>}
        {(selected?.id === 'learn-mcp' || selected?.id === 'github-mcp') && <p className="kh-integrations__description">{String(selected.details.description)}</p>}
        {selected && ['learn-mcp', 'tavily', 'tavily-backup', 'github-mcp'].includes(selected.id) && typeof selected.details.endpoint === 'string'
          && <McpEndpointSettings key={selected.id} id={selected.id} endpoint={selected.details.endpoint} />}
        {selected?.id === 'github-mcp' && <ConnectionTokens connectionId="github" />}
        {selected?.id.startsWith('email:') && <EmailAccountConnections accountId={selected.id.slice('email:'.length)} />}
        {credential && <ConnectionTokens connectionId={selected.id} />}
      </div>
    </AppDialog>}
  </main>;
}
