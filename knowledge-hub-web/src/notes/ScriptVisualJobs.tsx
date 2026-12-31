import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import type { BlockNoteEditor } from '@blocknote/core';
import type { editorSchema } from './editorSchema';
import { api } from '../services/api';
import { describeApiError, requireApiData } from '../services/apiError';
import { rememberAgentJob, useAgentJobFinished, useAgentJobs } from '../services/agentJobStore';
import { requestCompletionNotifications } from '../chat/completionNotification';
import { AppDialog } from '../components/AppDialog';
import { ScriptVisualPreview } from '../features/autocue/ScriptVisualPreview';
import { applyNoteEdits } from '../utils/noteEditApplier';
import { getActiveBlockNoteEditor, getActiveNoteId, NoteActionNotReady, runNoteAction } from '../utils/activeBlockNoteEditor';
import { parseScriptVisualJobResult, scriptVisualJobEdits, scriptVisualResultOutdated, SCRIPT_VISUAL_SPECIALIST, type ScriptVisualJobResult } from '../../../knowledge-hub-backend/src/utils/scriptVisualJobs';
import { visualSpokenText, readSectionVisuals } from '../../../knowledge-hub-backend/src/utils/scriptVisuals';
import { mergeEmptyScriptSections } from '../../../knowledge-hub-backend/src/utils/scriptSections';
import { preserveScriptSelection } from './scriptSectionSelection';
import type { AgentJob } from '../types/agentJobs';

type Editor = BlockNoteEditor<typeof editorSchema.blockSchema, typeof editorSchema.inlineContentSchema, typeof editorSchema.styleSchema>;

const SETTLED_KEY = 'athena-script-visuals-settled:';
// One job per section, so a long script settles many results.
const SETTLED_LIMIT = 300;
const NOT_READY_RETRIES = 10;
const RETRY_MS = 1500;

/** Results this browser has put into the script, or found it could not. Each is placed at most once, so an undo in History sticks. */
function readSettled(noteId: string): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(`${SETTLED_KEY}${noteId}`) ?? '[]');
    return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []);
  } catch { return new Set(); }
}
function writeSettled(noteId: string, id: string): void {
  try {
    const ids = [...readSettled(noteId)].filter(item => item !== id);
    ids.push(id);
    localStorage.setItem(`${SETTLED_KEY}${noteId}`, JSON.stringify(ids.slice(-SETTLED_LIMIT)));
  } catch { /* Without storage, the in-memory record still stops a repeat while the script is open. */ }
}

export function useScriptVisualJobs({ editor, noteId, save, disabled, ready, automatic }: {
  editor: Editor; noteId: string; save: () => Promise<boolean>; disabled: boolean;
  /** The editor holds the latest saved script and can take changes. */
  ready: boolean;
  /** The script shows slides, so Ariadne's newest result is put into the page without a second step. */
  automatic: boolean;
}) {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const linkedId = params.get('visualJobId');
  const [reviewId, setReviewId] = useState<string | null>(linkedId);
  const [submitting, setSubmitting] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const applyingRef = useRef(false);
  // Results whose placement was tried here; a failure is reported once, not retried on every render.
  const [attempted, setAttempted] = useState(() => new Set<string>());
  // Results started or seen running here: only these explain why they could not be placed.
  const watchedRef = useRef(new Set<string>());
  const retriesRef = useRef({ id: '', count: 0 });
  const [lastSettlement, setLastSettlement] = useState<{ noteId: string; id: string } | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [revision, setRevision] = useState(0);
  const live = useAgentJobs(noteId);
  const key = ['script-visual-jobs', noteId, linkedId];
  const query = useQuery({
    queryKey: key,
    queryFn: async () => {
      const jobs = requireApiData(await api.listScriptVisualJobs(noteId));
      if (linkedId && !jobs.some(job => job.id === linkedId)) jobs.unshift(requireApiData(await api.getAgentJob(linkedId)));
      return jobs;
    },
    refetchInterval: 15_000,
  });
  const refresh = useCallback((job: AgentJob): void => {
    if (job.specialist === SCRIPT_VISUAL_SPECIALIST) void qc.invalidateQueries({ queryKey: ['script-visual-jobs', noteId] });
  }, [qc, noteId]);
  useAgentJobFinished(noteId, refresh);
  const [reviewSource, setReviewSource] = useState({ noteId, linkedId });
  if (reviewSource.noteId !== noteId || reviewSource.linkedId !== linkedId) {
    setReviewSource({ noteId, linkedId });
    setReviewId(linkedId);
    setError(null);
  }
  useEffect(() => editor.onChange(() => { setRevision(value => value + 1); }), [editor]);
  const merged = new Map((query.data ?? []).map(job => [job.id, job]));
  for (const job of live.jobs) merged.set(job.id, job);
  const jobs = [...merged.values()].filter(job => job.specialist === SCRIPT_VISUAL_SPECIALIST && job.subjectId === noteId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const active = jobs.find(job => job.status === 'running' || job.status === 'queued');
  const completed = jobs.filter(job => job.status === 'done');
  const selected = jobs.find(job => job.id === reviewId);
  let result: ScriptVisualJobResult | null = null;
  let conflict: string | null = null;
  let editCount = 0;
  let scriptEdited = false;
  try {
    if (selected?.status === 'done') {
      result = parseScriptVisualJobResult(selected.result, noteId);
      editCount = scriptVisualJobEdits(result, editor.document).length;
      scriptEdited = scriptVisualResultOutdated(result, editor.document);
    }
  } catch (failure) { conflict = describeApiError(failure); }
  useEffect(() => { window.dispatchEvent(new Event('athena:script-visual-context')); }, [reviewId, selected?.status, conflict, revision]);
  useEffect(() => () => { window.dispatchEvent(new Event('athena:script-visual-context')); }, []);
  // Ids only: the job list is rebuilt on every render.
  const running = jobs.filter(job => job.status === 'running' || job.status === 'queued').map(job => job.id).join(',');
  useEffect(() => { if (running) for (const id of running.split(',')) watchedRef.current.add(id); }, [running]);
  // Each section is its own job. A finished result goes into the page once, oldest first, through the same checks as
  // Apply, unless a newer request covers the same section. Results from before sections were separate jobs carry no
  // sections and cover the whole script. A result is judged only once the editor holds the latest saved script.
  const overlaps = (a: AgentJob, b: AgentJob): boolean => !a.scopes?.length || !b.scopes?.length || a.scopes.some(id => b.scopes?.includes(id));
  const superseded = (job: AgentJob): boolean => jobs.some(other => other.id !== job.id && other.status !== 'failed'
    && other.createdAt > job.createdAt && overlaps(job, other));
  const sectionTitle = (job: AgentJob): string => {
    const id = job.scopes?.length === 1 ? job.scopes[0] : undefined;
    const block = id ? editor.document.find(item => item.id === id) : undefined;
    const title = block ? visualSpokenText(block.content).trim() : '';
    return title || (job.scopes?.length === 1 ? 'Removed section' : 'Whole script');
  };
  const settled = useMemo(() => {
    const ids = readSettled(noteId);
    if (lastSettlement?.noteId === noteId) ids.add(lastSettlement.id);
    return ids;
  }, [noteId, lastSettlement]);
  const newest = automatic ? [...completed].reverse()
    .find(job => !settled.has(job.id) && !attempted.has(job.id) && !superseded(job)) : undefined;
  // With nothing left to place, the newest result says whether the script holds Ariadne's slides.
  const target = newest ?? completed[0];
  const newestId = target?.id;
  const newestResult = target?.result;
  const evaluation = useMemo(() => {
    if (!newestId) return null;
    let parsed: ScriptVisualJobResult;
    try { parsed = parseScriptVisualJobResult(newestResult, noteId); } catch { return null; }
    try { return { edits: scriptVisualJobEdits(parsed, editor.document).length, blocked: false }; }
    catch { return { edits: 0, blocked: true }; }
    // The document is read live; `revision` marks each change to it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newestId, newestResult, noteId, editor, revision, ready]);
  const unsettled = !!newest && !!evaluation;
  const waiting = unsettled && !evaluation.blocked && evaluation.edits > 0;
  const candidateId = unsettled && ready && !disabled ? newest.id : null;
  useEffect(() => {
    const job = completed.find(item => item.id === candidateId);
    if (!job) return;
    let timer: number | undefined;
    const again = (): void => { timer = window.setTimeout(() => { setRetryTick(value => value + 1); }, RETRY_MS); };
    const settle = (): void => {
      setAttempted(current => new Set(current).add(job.id));
      writeSettled(noteId, job.id);
      setLastSettlement({ noteId, id: job.id });
    };
    if (applyingRef.current) { again(); return () => { window.clearTimeout(timer); }; }
    let pending: ScriptVisualJobResult;
    let count: number;
    try {
      pending = parseScriptVisualJobResult(job.result, noteId);
      count = scriptVisualJobEdits(pending, editor.document).length;
    } catch (failure) {
      settle();
      // An older result that no longer fits simply stays in Review; one started or watched here says why.
      if (watchedRef.current.has(job.id)) setError(`Ariadne's slides for “${sectionTitle(job)}” were not added to the script: ${describeApiError(failure)} Open Review visuals to see them.`);
      return;
    }
    if (!count) { settle(); return; }
    // Reserve the editor and expose the in-progress state before starting the action.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    applyingRef.current = true; setApplying(true); setError(null);
    void runNoteAction(noteId, true, () => {
      const outcome = applyNoteEdits(editor, scriptVisualJobEdits(pending, editor.document), { script: true });
      if (outcome.failed.length) throw new Error(outcome.failed.join('; '));
    }).then(settle)
      .catch((failure: unknown) => {
        // The editor registers just after it opens, and note operations run one at a time: wait rather than give up.
        const tries = retriesRef.current.id === job.id ? retriesRef.current.count : 0;
        if (failure instanceof NoteActionNotReady && tries < NOT_READY_RETRIES) {
          retriesRef.current = { id: job.id, count: tries + 1 };
          again();
          return;
        }
        setAttempted(current => new Set(current).add(job.id));
        setError(`Ariadne's slides for “${sectionTitle(job)}” were not added to the script: ${describeApiError(failure)}`);
      })
      .finally(() => { applyingRef.current = false; setApplying(false); });
    return () => { window.clearTimeout(timer); };
    // The job list is rebuilt on every render; the chosen result's id is what decides this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidateId, retryTick]);
  const close = (): void => {
    if (applyingRef.current) return;
    setReviewId(null); setError(null);
    if (linkedId) {
      const next = new URLSearchParams(params);
      next.delete('visualJobId');
      setParams(next, { replace: true });
    }
  };
  /** Queues the whole script, or only `sectionId` (a Storyboard card's Regenerate). Locked sections are skipped by the server. */
  const generate = (theme?: string, sectionId?: string): void => {
    if (submittingRef.current || active || disabled) return;
    submittingRef.current = true; setSubmitting(true); setError(null);
    requestCompletionNotifications();
    void (async () => {
      // Breaks and title cards without spoken text can't carry a slide, so they join the next spoken section first.
      const current = editor.document;
      const merged = mergeEmptyScriptSections(current);
      if (merged !== current) editor.transact(transaction => { preserveScriptSelection(transaction, () => { editor.replaceBlocks(current, merged); }); });
      if (!await save()) throw new Error('Save the current script successfully before queuing visuals.');
      if (getActiveNoteId() !== noteId || getActiveBlockNoteEditor() !== editor) throw new Error('The open script changed. No visual job was queued.');
      if (sectionId && !editor.document.some(block => block.id === sectionId)) throw new Error('That section was merged into the next spoken section. Regenerate the merged card instead.');
      const queued = requireApiData(await api.queueScriptVisuals(noteId, theme === 'freeform'
        ? 'Design every requested section as Freeform slides in the shared Freeform theme: tell the story and golden thread visually, one bold statement per slide, built in step with the narration. Include a distinct opening title for the first script section only. Preserve the spoken script.'
        : theme === 'imagine'
        ? ''
        : 'Design fresh visuals for the requested sections using structured Carbon patterns (cycle, tree, tiers, converge, flow, compare, hub, branch, stack) with drawn graphics, icons, panels or tiered blocks that best explain each section\'s concepts, varying the pattern across sections. Use sparse labels, not the talk track. Do not mix static images into animated scenes. Imagery is optional and only for a purposeful separate full-screen or blended static header. Include a distinct opening title for the first script section only. Preserve the spoken script.', sectionId));
      if (queued.status === 'needs_confirmation') throw new Error(queued.message);
      for (const job of queued.jobs ?? [queued.job]) { rememberAgentJob(job); watchedRef.current.add(job.id); }
      if (queued.failed?.length) setError(`Ariadne could not start ${queued.failed.length === 1 ? 'one section' : `${queued.failed.length} sections`}: ${queued.failed.map(item => `“${item.section}” (${item.error})`).join('; ')}`);
      await qc.invalidateQueries({ queryKey: ['script-visual-jobs', noteId] });
    })().catch(failure => { setError(describeApiError(failure)); })
      .finally(() => { submittingRef.current = false; setSubmitting(false); });
  };
  const apply = (): void => {
    if (!result || applyingRef.current || disabled || conflict || !editCount) return;
    const pending = result;
    applyingRef.current = true; setApplying(true); setError(null);
    void runNoteAction(noteId, true, () => {
      const edits = scriptVisualJobEdits(pending, editor.document);
      const outcome = applyNoteEdits(editor, edits, { script: true });
      if (outcome.failed.length) throw new Error(outcome.failed.join('; '));
    }).then(() => { setRevision(value => value + 1); })
      .catch(failure => { setError(describeApiError(failure)); })
      .finally(() => { applyingRef.current = false; setApplying(false); });
  };
  // The request in progress: every job created since the oldest one still running.
  const activeJobs = jobs.filter(job => job.status === 'running' || job.status === 'queued');
  const batchStart = activeJobs.at(-1)?.createdAt;
  const batch = batchStart ? jobs.filter(job => job.createdAt >= batchStart) : [];
  const batchDone = batch.filter(job => job.status === 'done').length;
  const failedNow = jobs.filter(job => job.status === 'failed' && !superseded(job));
  const firstFailed = failedNow[0];
  const failedLine = failedNow.length === 1 && firstFailed
    ? `Ariadne could not finish “${sectionTitle(firstFailed)}”: ${firstFailed.error ?? 'Open Background work for details.'}`
    : failedNow.length ? `Ariadne could not finish ${failedNow.length} sections: ${failedNow.map(job => `“${sectionTitle(job)}”`).join(', ')}. Open Background work for details.` : '';
  const retryHint = failedNow.length ? ' Ask Athena to redesign a section, or generate again.' : '';
  // A result that no longer fits the page (restyled, edited or for removed sections) gets no line: claiming it is missing would mislead.
  const status = submitting ? 'Saving the script and queuing Ariadne…'
    : active ? `Ariadne is working in Background work. ${batch.length > 1
      ? `${batchDone} of ${batch.length} sections done.${failedNow.length ? ` ${failedNow.length} could not be finished.` : ''}`
      : active.progress.at(-1) ?? 'Waiting for a worker.'} You can keep editing or leave this screen.${automatic ? ` ${batch.length > 1 ? 'Each section\'s slides go into the script as soon as it is done.' : 'Her slides go into the script when she finishes.'}` : ''}`
      : failedNow.length ? `${failedLine}${retryHint}`
        : !evaluation || !ready ? null
          : (applying && !reviewId) || waiting ? 'Adding Ariadne\'s slides to the script…'
            : evaluation.blocked ? null
              : !evaluation.edits ? `Ariadne's newest slides are in the script.${completed.length > 1 ? ' Review visuals keeps her earlier results.' : ''}`
                : 'Ariadne\'s newest slides are not in the script. Open Review visuals to apply them.';
  const review = (): void => { setError(null); setReviewId(completed[0]?.id ?? linkedId ?? null); };
  const dialog = reviewId ? <AppDialog title="Review Ariadne visuals" wide onClose={close}
    actions={<>
      <button type="button" className="kh-dialog__button" disabled={applying} onClick={close}>Close</button>
      <button type="button" className="kh-dialog__button kh-dialog__button--primary" disabled={disabled || applying || !result || !!conflict || !editCount}
        onClick={apply}>{applying ? 'Saving visuals…' : result && !conflict && !editCount ? 'Matches current visuals' : 'Apply visuals'}</button>
    </>}>
    <div className="kh-script-visual-review" data-visual-job={reviewId}
      data-visual-job-status={selected?.status ?? 'loading'} data-visual-job-conflict={conflict ?? ''}>
      <p>These are Ariadne's saved results.{automatic ? ' Her newest result goes into your script when she finishes.' : ''} Apply puts the selected result into the script, replacing only the requested section visuals unless they changed since that request. Spoken text and unrelated work are preserved.</p>
      {completed.length > 1 && <label>Saved result
        <select value={selected?.status === 'done' ? selected.id : ''} disabled={applying} onChange={event => { setReviewId(event.target.value); setError(null); }}>
          {selected?.status !== 'done' && <option value="">Choose a completed result</option>}
          {completed.map(job => <option key={job.id} value={job.id}>{sectionTitle(job)} · {new Date(job.createdAt).toLocaleString('en-GB')}</option>)}
        </select>
      </label>}
      {query.isPending && <p role="status">Loading saved visual results…</p>}
      {query.isError && <p role="alert">{describeApiError(query.error)} <button type="button" className="kh-btn-ghost" onClick={() => { void query.refetch(); }}>Retry</button></p>}
      {!query.isPending && !query.isError && !selected && <p role="alert">This result is not available for the open script.</p>}
      {selected && selected.status !== 'done' && <p role={selected.status === 'failed' ? 'alert' : 'status'}>
        {selected.status === 'failed' ? selected.error : selected.progress.at(-1) ?? 'Waiting for Ariadne to finish. You can close this review and keep working.'}</p>}
      {conflict && <p role="alert">{conflict}</p>}
      {error && <p role="alert">{error}</p>}
      {result && !conflict && !editCount && <p role="status">This result already matches the open editor. It will not be applied again.</p>}
      {result && !conflict && editCount > 0 && scriptEdited && <p role="status">The script was edited after this result was designed. You can still apply it; a visual whose phrase changed appears at the start of its paragraph.</p>}
      {result && result.skipped.length > 0 && <p role="status">Not designed, because {result.skipped.length === 1 ? 'it has' : 'they have'} no spoken text: {result.skipped.map(name => `“${name}”`).join(', ')}.</p>}
      {result && result.sections.map((draft, index) => {
        // Presentation-global numbering: the draft's scene counts stand in for the sections it regenerates,
        // so the closing brand mark only lands on the true final slide, exactly as it will after Apply.
        const drafts = new Map(result.sections.map(entry => [entry.section.id, entry.visuals.scenes.length]));
        const counts = editor.document.filter(item => item.type === 'heading' && item.props.scriptSection).map(item => {
          if (drafts.has(item.id)) return { id: item.id, count: drafts.get(item.id) ?? 0 };
          try { return { id: item.id, count: readSectionVisuals(item)?.scenes.length ?? 0 }; }
          catch { return { id: item.id, count: 0 }; }
        });
        const position = counts.findIndex(entry => entry.id === draft.section.id);
        const pageOffset = position < 0 ? 0 : counts.slice(0, position).reduce((sum, entry) => sum + entry.count, 0);
        const totalScenes = position < 0 ? 0 : counts.reduce((sum, entry) => sum + entry.count, 0);
        return <section key={draft.section.id} className="kh-script-visual-review__section">
          <h3>{visualSpokenText(draft.section.content) || `Section ${index + 1}`}</h3>
          <ScriptVisualPreview proposed pageOffset={pageOffset} totalScenes={totalScenes}
            section={{ ...draft.section, props: { ...draft.section.props, scriptVisuals: JSON.stringify(draft.visuals) } }} />
        </section>;
      })}
    </div>
  </AppDialog> : null;
  return { generate, review, dialog, active, submitting, error, status, hasResult: completed.length > 0, loading: query.isPending,
    loadError: query.isError ? describeApiError(query.error) : null };
}
