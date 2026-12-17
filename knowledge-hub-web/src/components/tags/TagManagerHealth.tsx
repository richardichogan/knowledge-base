/**
 * components/tags/TagManagerHealth.tsx
 * Health tab — renders the latest weekly taxonomy drift report and provides
 * Delete (underused tags) and Suggest Split (overused tags) quick actions.
 */
import React, { useState, useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { InlineLoading, InlineNotification } from '@carbon/react';
import { api } from '../../services/api';
import { confirmDialog, alertDialog } from '../../services/appDialogs';
import { useProjects } from '../../hooks/useProjects';

export const TagManagerHealth: React.FC = () => {
  const qc = useQueryClient();
  const { data: projects = [] } = useProjects();
  const allDocRepos = projects.flatMap((project) => project.githubRepos);
  const { data, isPending, isError } = useQuery({
    queryKey: ['taxonomy-health'],
    queryFn:  () => api.getHealthReport(),
    staleTime: 5 * 60 * 1000,
  });

  const report = data?.success ? data.data : null;
  const [splitResults, setSplitResults] = useState<Record<string, string[]>>({});
  const [busyId, setBusyId]             = useState<string | null>(null);
  const [isRetagging, setIsRetagging]   = useState(false);
  const [retagProgress, setRetagProgress] = useState<{ done: number; total: number; running: boolean } | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [isDocRetagging, setIsDocRetagging]   = useState(false);
  const [docRetagProgress, setDocRetagProgress] = useState<{ done: number; total: number; running: boolean } | null>(null);
  const docPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const startPolling = (): void => {
    if (pollRef.current) return;
    pollRef.current = setInterval(() => {
      void api.getRetagStatus().then((res) => {
        if (!res.success) return;
        setRetagProgress(res.data);
        if (!res.data.running) {
          setIsRetagging(false);
          clearInterval(pollRef.current!);
          pollRef.current = null;
        }
      }, () => { /* a failed poll is retried on the next tick */ });
    }, 2000);
  };

  const startDocPolling = (): void => {
    if (docPollRef.current) return;
    docPollRef.current = setInterval(() => {
      void api.getDocRetagStatus().then((res) => {
        if (!res.success) return;
        setDocRetagProgress(res.data);
        if (!res.data.running) {
          setIsDocRetagging(false);
          clearInterval(docPollRef.current!);
          docPollRef.current = null;
        }
      }, () => { /* a failed poll is retried on the next tick */ });
    }, 2000);
  };

  useEffect(() => () => {
    if (pollRef.current) clearInterval(pollRef.current);
    if (docPollRef.current) clearInterval(docPollRef.current);
  }, []);

  const handleDelete = async (tagId: string): Promise<void> => {
    if (!await confirmDialog('Delete this tag? This cannot be undone.', { title: 'Delete tag', confirmLabel: 'Delete', tone: 'danger' })) return;
    setBusyId(tagId);
    try {
      await api.deleteTag(tagId);
      void qc.invalidateQueries({ queryKey: ['taxonomy'] });
      void qc.invalidateQueries({ queryKey: ['taxonomy-health'] });
    } catch { void alertDialog('Could not delete this tag. Please try again.', { title: 'Delete failed', tone: 'danger' }); }
    finally { setBusyId(null); }
  };

  const handleSuggestSplit = async (tagId: string): Promise<void> => {
    setBusyId(tagId);
    try {
      const res = await api.suggestTagSplit(tagId);
      if (res.success) {
        setSplitResults((prev) => ({ ...prev, [tagId]: res.data.suggestions }));
      }
    } catch { /* silently fail */ }
    finally { setBusyId(null); }
  };

  if (isPending) return <InlineLoading description="Loading health report…" />;

  return (
    <div className="tag-health">
      {(isError || !report) ? (
        <InlineNotification kind="warning" title="No health report available yet."
          subtitle="It is generated weekly. Run npm run taxonomy:health manually to generate one now."
          lowContrast hideCloseButton />
      ) : (
        <>
          <p className="tag-health__generated">Generated: {report.generatedAt ?? 'unknown'}</p>
          <pre className="tag-health__report">{report.content}</pre>
          <p className="tag-health__note">Use Delete on underused tags and Suggest Split on overused tags listed above.</p>
          {Object.entries(splitResults).map(([id, suggestions]) => (
            <div key={id} className="tag-health__split-result">
              <strong>Split suggestions:</strong>
              <ul>{suggestions.map((s) => <li key={s}>{s}</li>)}</ul>
            </div>
          ))}
        </>
      )}
      <div className="tag-health__actions">
        <button
          type="button"
          className="tag-health__action-btn"
          disabled={busyId !== null}
          onClick={() => { void qc.invalidateQueries({ queryKey: ['taxonomy-health'] }); }}
        >
          ↻ Refresh report
        </button>
        <button
          type="button"
          className="tag-health__action-btn tag-health__action-btn--primary"
          disabled={isRetagging}
          onClick={() => {
            setIsRetagging(true);
            setRetagProgress(null);
            void api.triggerRetag(true).then((res) => {
              if (res.success) {
                setRetagProgress({ done: 0, total: res.data.queued, running: true });
                startPolling();
              } else {
                setIsRetagging(false);
              }
            }).catch(() => { setIsRetagging(false); });
          }}
        >
          {isRetagging ? 'Running…' : '⟳ Backfill all tags'}
        </button>
        {retagProgress !== null && (
          <p className="tag-health__retag-status">
            {retagProgress.running
              ? `${retagProgress.done} / ${retagProgress.total} processed…`
              : `✓ Done — ${retagProgress.done} items tagged`}
          </p>
        )}
        <button
          type="button"
          className="tag-health__action-btn tag-health__action-btn--primary"
          disabled={isDocRetagging}
          onClick={() => {
            setIsDocRetagging(true);
            setDocRetagProgress(null);
            void api.triggerDocRetag(allDocRepos).then((res) => {
              if (res.success) {
                setDocRetagProgress({ done: 0, total: res.data.queued, running: true });
                startDocPolling();
              } else {
                setIsDocRetagging(false);
              }
            }).catch(() => { setIsDocRetagging(false); });
          }}
        >
          {isDocRetagging ? 'Running…' : '⟳ Backfill document tags'}
        </button>
        {docRetagProgress !== null && (
          <p className="tag-health__retag-status">
            {docRetagProgress.running
              ? `${docRetagProgress.done} / ${docRetagProgress.total} docs processed…`
              : `✓ Done — ${docRetagProgress.done} documents tagged`}
          </p>
        )}
      </div>
    </div>
  );
};
