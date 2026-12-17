/**
 * features/build/buildShared.tsx — helpers shared by the Build page and the
 * "Send to Build" entry points on Think notes and Athena outputs.
 */
import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { isAxiosError } from 'axios';
import { api, type BuildSpecWithTasks } from '../../services/api';
import type { AthenaMemory } from '../../types';
import type { ApiResponse } from '../../types/apiResponse';
import { AppDialog } from '../../components/AppDialog';
import { BlockingProgress } from '../../components/BlockingProgress';
import { createMemoryImplementationSpec } from './memoryBuildSpec';

const REPO_LIST_STALE_MS = 5 * 60_000;

export function describeBuildError(err: unknown): string {
  if (isAxiosError(err)) {
    const body = err.response?.data as { error?: { message?: unknown } } | undefined;
    return typeof body?.error?.message === 'string' ? body.error.message : err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

export function unwrap<T>(r: ApiResponse<T>): T {
  if (!r.success) throw new Error(r.error.message);
  return r.data;
}

/** GitHub repos already connected to Knowledge Hub — offered as suggestions. */
export function useGithubRepos(): string[] {
  const { data = [] } = useQuery({
    queryKey: ['build-repos'],
    queryFn: async () => {
      const r = await api.getRepoProjectMappingConfig();
      return r.success ? r.data.repos.filter((x) => x.provider === 'github').map((x) => x.repoFullName) : [];
    },
    staleTime: REPO_LIST_STALE_MS,
  });
  return data;
}

export const RepoField: React.FC<{ value: string; repos: string[]; onChange: (v: string) => void; disabled?: boolean; listId?: string }> = ({
  value, repos, onChange, disabled = false, listId = 'build-repo-options',
}) => (
  <label className="build-field">
    <span className="build-field__label">Repository</span>
    <input className="build-input" spellCheck={false} list={listId} value={value} placeholder="owner/name" disabled={disabled}
      onChange={(e) => { onChange(e.target.value.trim()); }} />
    <datalist id={listId}>{repos.map((r) => <option key={r} value={r} />)}</datalist>
  </label>
);

type Source = { kind: 'note'; noteId: string } | { kind: 'output'; outputId: string }
  | { kind: 'memory'; memory: Pick<AthenaMemory, 'id' | 'revision' | 'kind' | 'content' | 'scopeType' | 'scopeValue' | 'status'> };

const REPO_PATTERN = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const REPO_DEBOUNCE_MS = 400;
const BRANCH_LIST_STALE_MS = 60_000;

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => { setDebounced(value); }, ms);
    return () => { clearTimeout(t); };
  }, [value, ms]);
  return debounced;
}

/**
 * Target branch dropdown (the build's integration branch is cut from it and merged back into it), filled from the chosen repo's branches (default first).
 * An empty value is replaced with the repo's default branch once loaded. Falls
 * back to a free-text input if the branches can't be listed.
 */
export const BranchField: React.FC<{ repo: string; value: string; onChange: (v: string) => void; disabled?: boolean }> = ({
  repo, value, onChange, disabled = false,
}) => {
  const debouncedRepo = useDebounced(repo, REPO_DEBOUNCE_MS);
  const enabled = REPO_PATTERN.test(debouncedRepo) && debouncedRepo === repo;
  const { data, isFetching, isError } = useQuery({
    queryKey: ['build-branches', debouncedRepo],
    queryFn: async () => unwrap(await api.listBuildBranches(debouncedRepo)),
    enabled,
    staleTime: BRANCH_LIST_STALE_MS,
    retry: false,
  });

  useEffect(() => {
    if (enabled && data !== undefined && value === '' && !disabled) onChange(data.defaultBranch);
  }, [enabled, data, value, disabled, onChange]);

  if (isError) {
    return (
      <label className="build-field">
        <span className="build-field__label">Target branch</span>
        <input className="build-input" spellCheck={false} value={value} placeholder="main" disabled={disabled} title="Couldn't list branches for this repository"
          onChange={(e) => { onChange(e.target.value.trim()); }} />
      </label>
    );
  }

  const branches = enabled && data !== undefined ? data.branches : [];
  const options = value !== '' && !branches.includes(value) ? [value, ...branches] : branches;
  const placeholder = !REPO_PATTERN.test(repo) ? 'Choose a repository first' : isFetching || !enabled ? 'Loading branches…' : 'No branches';
  return (
    <label className="build-field">
      <span className="build-field__label">Target branch</span>
      <select className="build-select" value={value} disabled={disabled || options.length === 0}
        onChange={(e) => { onChange(e.target.value); }}>
        {options.length === 0 && <option value="">{placeholder}</option>}
        {options.map((b) => <option key={b} value={b}>{b}{data !== undefined && b === data.defaultBranch ? ' (default)' : ''}</option>)}
      </select>
    </label>
  );
};

/** Asks which repo to build in, creates the spec, then opens it on the Build page. */
export const SendToBuildDialog: React.FC<{ source: Source; onClose: () => void }> = ({ source, onClose }) => {
  const repos = useGithubRepos();
  const navigate = useNavigate();
  const [repo, setRepo] = useState('');
  const [baseBranch, setBaseBranch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = (): void => {
    setBusy(true); setError(null);
    const branch = baseBranch.trim() !== '' ? { baseBranch: baseBranch.trim() } : {};
    const req: Promise<ApiResponse<BuildSpecWithTasks>> = source.kind === 'note'
      ? api.createBuildSpecFromNote({ noteId: source.noteId, repo, ...branch })
      : source.kind === 'output'
        ? api.createBuildSpecFromOutput({ outputId: source.outputId, repo, ...branch })
        : (() => {
          const draft = createMemoryImplementationSpec(source.memory);
          return api.createBuildSpec({
            title: draft.title,
            repo,
            specMarkdown: draft.specMarkdown,
            ...branch,
            autoMerge: false,
            useWorkBranch: true,
          });
        })();
    void req.then((r) => { const spec = unwrap(r); onClose(); navigate(`/build?spec=${spec.id}`); })
      .catch((e: unknown) => { setError(describeBuildError(e)); })
      .finally(() => { setBusy(false); });
  };

  return (
    <AppDialog title={source.kind === 'memory' ? 'Implement this entry' : 'Send to Build'} onClose={() => { if (!busy) onClose(); }}
      actions={<>
        <button type="button" className="kh-dialog__button" disabled={busy} onClick={() => { if (!busy) onClose(); }}>Cancel</button>
        <button type="button" className="kh-dialog__button kh-dialog__button--primary" disabled={busy || repo === ''} onClick={send}>{busy ? 'Creating…' : source.kind === 'memory' ? 'Create Build draft' : 'Create spec'}</button>
      </>}>
      <BlockingProgress message={busy ? 'Creating build spec...' : null} />
      <p className="kh-dialog__intro">
        {source.kind === 'memory'
          ? 'Creates a reviewable Build draft. The implementation agent must first check for an exact existing code control; otherwise it will implement the smallest code-backed enforcement. This does not change the saved entry or start any work.'
          : `Creates a build spec from this ${source.kind === 'note' ? 'note' : 'output'}. You can review it and decompose it into agent tasks before anything is sent to GitHub.`}
      </p>
      {source.kind === 'memory' && <div className="build-memory-source">
        <p className="build-memory-source__meta">Active {source.memory.kind} · {source.memory.scopeType}{source.memory.scopeValue ? `: ${source.memory.scopeValue}` : ''} · revision {source.memory.revision}</p>
        <p className="build-memory-source__content">{source.memory.content}</p>
      </div>}
      <div className="build-send-dialog__fields">
        <RepoField value={repo} repos={repos} onChange={(r) => { setRepo(r); setBaseBranch(''); }} listId="build-send-repo-options" />
        <BranchField repo={repo} value={baseBranch} onChange={setBaseBranch} />
      </div>
      {error !== null && <p className="kh-dialog__error" role="alert">{error}</p>}
    </AppDialog>
  );
};
