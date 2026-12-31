/**
 * components/library/OneDriveStatus.tsx — OneDrive (work tenant)
 * connection strip on the Library page: connect / reconnect, last sync,
 * document count, errors, and "Sync now". Makes an expired sign-in visible
 * instead of failing silently in the background.
 */
import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { api, API_BASE_URL } from '../../services/api';
import { requireApiData, describeApiError } from '../../services/apiError';
import { DataNotice } from '../DataNotice';

function ago(iso: string | null): string {
  if (iso === null) return 'never';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins.toString()}m ago`;
  const hours = Math.round(mins / 60);
  return hours < 24 ? `${hours.toString()}h ago` : `${Math.round(hours / 24).toString()}d ago`;
}

function redirectNotice(params: URLSearchParams): { kind: 'ok' | 'error'; text: string } | null {
  const result = params.get('onedrive');
  if (result === null) return null;
  return result === 'connected'
    ? { kind: 'ok', text: `OneDrive connected as ${params.get('account') ?? 'you'} — first sync started.` }
    : { kind: 'error', text: `OneDrive connection failed: ${params.get('reason') ?? 'unknown error'}` };
}

export const OneDriveStatus: React.FC = () => {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(() => redirectNotice(params));
  const [startingSync, setStartingSync] = useState(false);
  const redirect = params.toString();
  const [previousRedirect, setPreviousRedirect] = useState(redirect);
  if (redirect !== previousRedirect) {
    setPreviousRedirect(redirect);
    const next = redirectNotice(params);
    if (next) setNotice(next);
  }

  // Result of the sign-in redirect (?onedrive=connected|error).
  useEffect(() => {
    const result = params.get('onedrive');
    if (result === null) return;
    ['onedrive', 'account', 'reason'].forEach((k) => { params.delete(k); });
    setParams(params, { replace: true });
  }, [params, setParams]);

  const { data, isPending, error } = useQuery({
    queryKey: ['alliance-status'],
    queryFn: async () => requireApiData(await api.getAllianceStatus()),
    refetchInterval: (q) => (q.state.data?.syncRunning === true ? 5_000 : 60_000),
  });

  if (error) return <DataNotice title="OneDrive status is unavailable" error={error} />;
  if (isPending) return <p className="kh-integrations__description" role="status">Loading OneDrive connection...</p>;
  if (!data?.configured) return <p className="kh-integrations__description">OneDrive is not configured on the server. Microsoft sign-in is unavailable until the existing Alliance integration is configured.</p>;
  const connectHref = `${API_BASE_URL}/auth/alliance`;

  return (
    <div className={`onedrive-status${data.connected ? '' : ' onedrive-status--disconnected'}`} role="status">
      <span className={`onedrive-status__dot${data.connected ? ' onedrive-status__dot--ok' : ''}`} aria-hidden="true" />
      <span className="onedrive-status__label">OneDrive (Alliance)</span>
      {data.connected ? (
        <span className="onedrive-status__detail">
          {data.account} · {data.sync.documentCount} document{data.sync.documentCount === 1 ? '' : 's'} from /{data.root}
          {' · '}{data.syncRunning ? 'syncing…' : `synced ${ago(data.sync.lastSyncAt)}`}
        </span>
      ) : (
        <span className="onedrive-status__detail">{data.lastError ?? 'Not connected'}</span>
      )}
      {notice !== null && (
        <span className={`onedrive-status__notice onedrive-status__notice--${notice.kind}`}>{notice.text}</span>
      )}
      {notice === null && data.connected && data.sync.lastError && (
        // File-level problems from the last sync — not a connection problem.
        <span className="onedrive-status__notice onedrive-status__notice--warn" title={data.sync.lastError}>
          Last sync: {data.sync.lastError.split('; ').length} file issue{data.sync.lastError.split('; ').length === 1 ? '' : 's'} — {data.sync.lastError.slice(0, 120)}{data.sync.lastError.length > 120 ? '…' : ''}
        </span>
      )}
      <span className="onedrive-status__spacer" />
      {data.connected ? (
        <button
          type="button"
          className="kb-import-btn"
          disabled={data.syncRunning || startingSync}
          onClick={() => {
            setStartingSync(true); setNotice(null);
            void api.syncOneDrive().then(requireApiData)
              .then(() => { void qc.invalidateQueries({ queryKey: ['alliance-status'] }); void qc.invalidateQueries({ queryKey: ['integration-status'] }); })
              .catch((err: unknown) => setNotice({ kind: 'error', text: describeApiError(err) }))
              .finally(() => setStartingSync(false));
          }}
        >
          {data.syncRunning || startingSync ? 'Syncing…' : 'Sync now'}
        </button>
      ) : null}
      {/* Only needed when the sign-in has actually lapsed or was never made. */}
      {!data.connected && (
        <a className="kb-import-btn" href={connectHref}>{data.account !== null || data.lastError !== null ? 'Reconnect' : 'Connect OneDrive'}</a>
      )}
      {/* Signed in before chat uploads existed: one more sign-in grants permission to save files. */}
      {data.connected && !data.fileWrite && (
        <a className="kb-import-btn" href={connectHref} title="Reconnect to let documents attached in chat be saved to OneDrive">Allow chat uploads</a>
      )}
    </div>
  );
};
