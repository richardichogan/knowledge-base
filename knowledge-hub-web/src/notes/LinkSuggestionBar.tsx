import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../services/api';
import { requireApiData } from '../services/apiError';
import { ENTITY_LINK_LABELS, type EntityLinkTarget, type NoteName, type NoteNames } from './entityLinks';
import { linkOccurrences, type Editor, type LiveNoteLinks, type Suggestion } from './liveNoteLinks';
import { openLinkPreview } from './linkPreview';

const HIGHLIGHT = 'kh-link-suggest';
const IDLE_MS = 800;

function targetKey(target: EntityLinkTarget): string { return `${target.type}:${target.id}`; }

function highlightMatches(editor: Editor, suggestions: Suggestion[]): () => void {
  const css = CSS as typeof CSS & { highlights?: Map<string, unknown> };
  const browser = window as Window & { Highlight?: new (...ranges: Range[]) => unknown };
  const registry = css.highlights;
  if (!registry || !browser.Highlight) return () => {};
  const ranges = suggestions.flatMap(s => s.matches).map(match => {
    const from = editor._tiptapEditor.view.domAtPos(match.from);
    const to = editor._tiptapEditor.view.domAtPos(match.to);
    const range = document.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
    return range;
  });
  registry.set(HIGHLIGHT, new browser.Highlight(...ranges));
  return () => { registry.delete(HIGHLIGHT); };
}

export function LinkSuggestionBar({ editor, noteId, disabled, links, revision, decide }: {
  editor: Editor; noteId: string; disabled: boolean; links: LiveNoteLinks; revision: number;
  decide: (action: 'create' | 'dismiss', candidate: NoteName, view: NoteNames) => Promise<void>;
}): React.ReactElement | null {
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const dismissed = useRef(new Set<string>());
  const [busy, setBusy] = useState<string | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const retryScan = useRef(false);
  const scan = useQuery({
    queryKey: ['note-names', noteId, revision],
    enabled: links.live && !disabled,
    queryFn: async () => {
      const retrying = retryScan.current;
      retryScan.current = false;
      const result = requireApiData(await api.noteNames(noteId, retrying));
      if (!result || result.revision !== revision) throw new Error('The saved note changed. Reopen it to refresh names.');
      return result;
    },
    refetchInterval: query => query.state.data?.status === 'pending' && !query.state.error ? 3_000 : false,
    retry: false,
  });
  const view = links.live && !scan.error ? scan.data : undefined;
  const failed = links.live && (view?.status === 'failed' || scan.isError);
  const act = async (action: 'create' | 'dismiss', candidate: NoteName): Promise<void> => {
    if (!view || busy || disabled) return;
    setBusy(candidate.name);
    setDecisionError(null);
    try {
      await decide(action, candidate, view);
      if (action === 'dismiss') await scan.refetch();
    } catch (reason) {
      console.error('[note names] Decision failed:', reason);
      setDecisionError(reason instanceof Error ? reason.message : 'Could not confirm this suggestion. Refresh the note and try again.');
      void scan.refetch();
      setRetry(value => value + 1);
    } finally { setBusy(null); }
  };

  useEffect(() => {
    if (disabled) return;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = (): void => {
      const current = ++generation;
      clearTimeout(timer);
      setSuggestions([]);
      timer = setTimeout(() => {
        if (editor._tiptapEditor.view.composing) { schedule(); return; }
        void links.inspect(() => true, () => current === generation).then(result => {
          if (current !== generation) return;
          setError(null);
          setSuggestions(result.suggestions.filter(s => !dismissed.current.has(targetKey(s.target))));
        }).catch((reason: unknown) => {
          if (current !== generation) return;
          console.error('[note links] Suggestions unavailable:', reason);
          setError('Link suggestions could not load. Your writing is unchanged.');
        });
      }, IDLE_MS);
    };
    schedule();
    const unsubscribe = editor.onChange(schedule);
    return () => { generation++; clearTimeout(timer); unsubscribe(); };
  }, [editor, noteId, disabled, retry, links]);

  useEffect(() => {
    if (disabled) return;
    return highlightMatches(editor, suggestions);
  }, [editor, suggestions, disabled]);

  if ((disabled && !busy) || (!suggestions.length && !error && !decisionError && !busy && !failed && !view?.candidates.length && view?.status !== 'pending')) return null;
  return <div className="note-link-suggest" role="region" aria-label="Unlinked mentions" aria-busy={!!busy}>
    {error && <span role="alert">{error} <button type="button" onClick={() => { setRetry(value => value + 1); }}>Retry</button></span>}
    {decisionError && <span role="alert">{decisionError}</span>}
    {failed && <span role="alert">{scan.error?.message ?? 'Athena could not check for new people or organisations.'}{' '}
      <button type="button" disabled={scan.isFetching} onClick={() => { retryScan.current = true; void scan.refetch(); }}>Retry</button></span>}
    {view?.status === 'pending' && <span role="status" className="note-link-suggest__label">Checking for new people and organisations…</span>}
    {view?.candidates.map(candidate => <span key={candidate.name} className="note-link-suggest__item">
      <span><strong>{candidate.name}</strong> · {candidate.type === 'company' ? 'Organisation' : 'Person'}</span>
      <button type="button" disabled={!!busy} aria-label={`Create ${candidate.name}`} onClick={() => { void act('create', candidate); }}>
        {busy === candidate.name ? 'Saving…' : 'Create'}</button>
      <button type="button" disabled={!!busy} aria-label={`Dismiss ${candidate.name}`} onClick={() => { void act('dismiss', candidate); }}>Dismiss</button>
    </span>)}
    {suggestions.length > 0 && <span className="note-link-suggest__label">{suggestions.some(s => s.target.requiresClarification) ? 'Clarify link targets' : 'Unlinked mentions'}</span>}
    {suggestions.map(({ target, matches }) => <span key={targetKey(target)} className="note-link-suggest__item">
      <span><Link to={target.href} title={`Preview ${ENTITY_LINK_LABELS[target.type]}: ${target.title} (${target.href})`}
        onClick={event => {
          if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && openLinkPreview(target)) event.preventDefault();
        }}><strong>{target.title}</strong></Link> · {ENTITY_LINK_LABELS[target.type]} · {matches.length}×</span>
      <button type="button" onClick={() => { linkOccurrences(editor, target, false); }}>Link</button>
      {matches.length > 1 && <button type="button" onClick={() => { linkOccurrences(editor, target, true); }}>Link all</button>}
      <button type="button" aria-label={`Dismiss ${ENTITY_LINK_LABELS[target.type]} ${target.title}`} onClick={() => {
        dismissed.current.add(targetKey(target));
        setSuggestions(previous => previous.filter(s => targetKey(s.target) !== targetKey(target)));
      }}>Dismiss</button>
    </span>)}
  </div>;
}
