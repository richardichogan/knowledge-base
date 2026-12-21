import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchNote, fetchNotesPage } from '../../notes/noteStorage';
import { nextNotesPage } from '../../notes/noteListState';
import { desktopErrorMessage, getDesktop, type DesktopCommand, type DesktopCommandState, type PresentationDisplay } from '../../types/desktop';
import { appDemoNeedsControls, isWorkforceDemo } from './presentationScript';
import { preparePresentationScript } from './preparePresentationScript';
import { openPresentationVisuals, desktopVisualIssue } from './presentedVisuals';
import { authSession } from '../../services/authSession';
import { api } from '../../services/api';
import { requireApiData } from '../../services/apiError';
import { episodeScriptText } from '../../types/podcastEpisodes';
import { annotatedPresentation } from '../podcasts/scriptAnnotations';
import './presenter.scss';
import { visualBrand } from './visualBrand';

export function Presenter(): React.JSX.Element {
  const queryClient = useQueryClient();
  const desktop = getDesktop()?.presentation;
  const expired = useSyncExternalStore(authSession.subscribe, authSession.isExpired);
  const [state, setState] = useState<DesktopCommandState | null>(null);
  const [displays, setDisplays] = useState<(PresentationDisplay & { preferred?: boolean; preferredDemo?: boolean })[]>([]);
  const [displayId, setDisplayId] = useState('');
  const [demoDisplayId, setDemoDisplayId] = useState('');
  const [noteId, setNoteId] = useState(new URLSearchParams(window.location.search).get('noteId') ?? '');
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [demoOpening, setDemoOpening] = useState(false);
  const [opacity, setOpacity] = useState(100);
  const busyRef = useRef(false);
  const notes = useInfiniteQuery({
    queryKey: ['presentation-notes', search], queryFn: ({ pageParam }) => fetchNotesPage(pageParam, { q: search }),
    initialPageParam: 1, getNextPageParam: nextNotesPage, enabled: desktop !== undefined,
  });
  const note = useQuery({ queryKey: ['presentation-note', noteId], queryFn: () => fetchNote(noteId), enabled: !!noteId && !!desktop });
  const episode = useQuery({
    queryKey: ['presentation-episode', noteId],
    queryFn: async () => requireApiData(await api.getPodcastEpisode(noteId)),
    enabled: !!desktop && note.data?.contentType === 'podcast-episode',
  });
  const linkedId = episode.data?.scriptNoteId;
  const linkedScript = useQuery({
    queryKey: ['presentation-linked-script', linkedId],
    queryFn: async () => {
      const saved = linkedId ? await fetchNote(linkedId) : null;
      if (!saved || saved.contentType !== 'script') throw new Error('The linked podcast script is unavailable.');
      return saved;
    },
    enabled: !!desktop && note.data?.contentType === 'podcast-episode' && !!linkedId,
  });
  const presentationNote = note.data?.contentType === 'podcast-episode' ? linkedScript.data : note.data;
  const preparedScript = useQuery({
    queryKey: ['presentation-script', presentationNote?.id, presentationNote?.contentJson, presentationNote?.contentType, presentationNote?.demoManifest?.app.id],
    queryFn: () => {
      if (!presentationNote) throw new Error('Choose a saved note before presenting.');
      return preparePresentationScript(presentationNote.contentJson, { script: presentationNote.contentType === 'script', demoManifest: presentationNote.demoManifest ?? null });
    },
    enabled: !!desktop && !!presentationNote,
  });
  const { script, scriptError } = useMemo(() => {
    try {
      if (note.data?.contentType === 'podcast-episode' && !linkedId) {
        return { script: episode.data ? { ...annotatedPresentation(episodeScriptText(episode.data.scriptIntro, episode.data.scriptCards)), warnings: [] } : null,
          scriptError: episode.error?.message ?? null };
      }
      return { script: linkedScript.error || preparedScript.error ? null : preparedScript.data ?? null,
        scriptError: linkedScript.error?.message ?? preparedScript.error?.message ?? null };
    }
    catch (err) { return { script: null, scriptError: err instanceof Error ? err.message : 'Could not read this script.' }; }
  }, [note.data, episode.data, episode.error, linkedId, linkedScript.error, preparedScript.data, preparedScript.error]);
  const annotationUnsupported = !!script?.runs.some(run => run.styles.some(style => style.startsWith('colour-') || style.startsWith('cue-')))
    && !desktop?.scriptAnnotations;
  const visualScenes = script && 'visuals' in script ? script.visuals : undefined;
  const demo = script && 'demo' in script ? script.demo : [];
  const appDemo = script && 'appDemo' in script ? script.appDemo : null;
  const demoIssue = script && 'demoIssue' in script ? script.demoIssue : null;
  const workforceDemo = isWorkforceDemo(demo);
  const workforceUnsupported = workforceDemo && !desktop?.scriptDemoWorkforce;
  const appDemoControls = !!appDemo && appDemoNeedsControls(appDemo);
  const appDemoUnsupported = !!appDemo && (!desktop?.scriptAppDemo || (appDemoControls && !desktop?.appDemoControls));
  const appName = presentationNote?.demoManifest?.app.name;
  const demoLabel = appName ? `${appName} demo` : workforceDemo ? 'Workforce Intelligence demo' : 'Turnaround demo';
  const outputDemo = workforceUnsupported ? [] : demo;
  const outputAppDemo = appDemoUnsupported ? null : appDemo;
  const desktopIssue = desktopVisualIssue(visualScenes, desktop);
  const streamDeckPlayRequired = !import.meta.env.DEV && (demo.length > 0 || !!appDemo);
  const [demoOrigins, setDemoOrigins] = useState<string[] | null>(null);
  useEffect(() => {
    if (!desktop?.demoOrigins) return;
    let active = true;
    void desktop.demoOrigins().then(origins => { if (active) setDemoOrigins(origins); })
      .catch(err => { if (active) setError(desktopErrorMessage(err)); });
    return () => { active = false; };
  }, [desktop, demoOpening]);

  async function action(fn: () => Promise<unknown>, message?: string): Promise<void> {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError(null); setNotice(null);
    try { await fn(); if (message) setNotice(message); }
    catch (err) { setError(desktopErrorMessage(err)); }
    finally { busyRef.current = false; setBusy(false); }
  }
  async function refreshDisplays(): Promise<void> {
    if (!desktop) return;
    const available = await desktop.displays();
    setDisplays(available);
    setDisplayId(previous => available.some(d => String(d.id) === previous) ? previous : '');
  }
  useEffect(() => {
    if (!desktop) return;
    let active = true;
    const off = desktop.onState(value => { if (active) setState(value); });
    const offNote = desktop.onNote(value => { if (active) setNoteId(value); });
    void Promise.all([desktop.state(), desktop.displays()]).then(([value, available]) => {
      if (!active) return;
      setState(value); setDisplays(available);
      const preferred = available.find(display => display.preferred && !display.primary);
      if (preferred) setDisplayId(String(preferred.id));
      const preferredDemo = available.find(display => display.preferredDemo && !display.primary);
      if (preferredDemo) setDemoDisplayId(String(preferredDemo.id));
      if (!new URLSearchParams(window.location.search).has('noteId') && value.presentation.noteId) setNoteId(value.presentation.noteId);
    }).catch(err => { if (active) setError(desktopErrorMessage(err)); });
    return () => {
      active = false; off(); offNote();
      void (desktop.release ? desktop.release() : desktop.close()).catch(err => { console.error('[Presentation] Could not close output:', err); });
    };
  }, [desktop]);
  useEffect(() => {
    if (!expired || !desktop) return;
    void desktop.close().catch(err => { setError(desktopErrorMessage(err)); });
  }, [desktop, expired]);
  const command = (value: DesktopCommand): void => {
    if (desktop) void action(() => desktop.command({ id: crypto.randomUUID(), command: value, issuedAt: Date.now() }));
  };
  const playback = state?.presentation;
  const [syncedOpacity, setSyncedOpacity] = useState(playback?.opacity);
  if (syncedOpacity !== playback?.opacity) { setSyncedOpacity(playback?.opacity); setOpacity(playback?.opacity ?? 100); }
  const expiredMessage = expired && desktop ? 'Sign in again before presenting. The output has been closed.' : null;
  const connected = playback?.displayId !== null && !!playback?.sessionId && playback?.status !== 'disconnected';
  const rows = notes.data?.pages.flatMap(page => page.items) ?? [];
  const selected = note.data;
  const currentListed = rows.some(item => item.id === noteId);
  const canStart = !expired && !!selected && !!script?.text.trim() && !!displayId
    && !note.isFetching && !episode.isFetching && !linkedScript.isFetching && !preparedScript.isFetching
    && !note.error && !episode.error && !linkedScript.error && !preparedScript.error && !annotationUnsupported;
  const startPresentation = async (): Promise<void> => {
    if (!desktop || !canStart || !selected || !script) throw new Error('Choose a saved script and an available output display before presenting.');
    if (!connected || playback?.noteId !== selected.id || playback?.displayId !== Number(displayId)) {
      const visuals = 'visuals' in script ? script.visuals : undefined;
      const brand = visuals?.length && !desktopIssue ? await visualBrand() : null;
      await desktop.start({ noteId: selected.id, title: selected.title, text: script.text, runs: script.runs, ...(visuals ? { visuals: desktopIssue ? [] : visuals } : {}), ...(brand ? { brand } : {}), ...(outputDemo.length && (desktop.scriptDemoInspection || !demo.some(action => action.action === 'inspect')) ? { demo: outputDemo } : {}), ...(outputAppDemo ? { appDemo: outputAppDemo } : {}), displayId: Number(displayId) });
    }
  };
  const play = (): void => {
    if (!desktop || !canStart) return;
    void action(async () => {
      await startPresentation();
      await desktop.command({ id: crypto.randomUUID(), command: 'play', issuedAt: Date.now() });
    });
  };
  const saveOpacity = (value: number): void => {
    if (desktop && value !== (playback?.opacity ?? 100)) {
      void action(() => desktop.options({ mirror: playback?.mirror ?? false, flip: playback?.flip ?? false, opacity: value }));
    }
  };
  if (!desktop) return <main className="kh-presenter"><h1>Presentation</h1><p>Open this view in an updated Athena Desktop to use a separate display and Stream Deck.</p><a href="/think">Return to Think</a></main>;
  return <main className="kh-presenter">
    <header className="kh-presenter__header">
      <div><h1>Presentation</h1><p>Keep your controls here. Put your words on the Prompter.</p></div>
      <span className="kh-presenter__status" role="status">{playback?.status ?? 'Connecting'}</span>
    </header>
    {(expiredMessage || error || state?.error || playback?.error) && <p className="kh-presenter__error" role="alert">{expiredMessage ?? error ?? state?.error ?? playback?.error}</p>}
    {notice && <p className="kh-presenter__notice" role="status">{notice}</p>}
    <div className="kh-presenter__layout">
      <section className="kh-presenter__script" aria-labelledby="script-title">
        <h2 id="script-title">Script</h2>
        <label>Find a Think note<input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search notes" /></label>
        <label>Note<select value={noteId} onChange={e => setNoteId(e.target.value)}>
          <option value="">Choose a note</option>
          {selected && !currentListed && <option value={selected.id}>{selected.title}</option>}
          {rows.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></label>
        {notes.isPending && <p role="status">Loading notes...</p>}
        {notes.error && <p className="kh-presenter__error" role="alert">{notes.error.message} <button onClick={() => { void notes.refetch(); }}>Retry</button></p>}
        {notes.hasNextPage && <button disabled={notes.isFetchingNextPage} onClick={() => { void notes.fetchNextPage(); }}>Load more notes</button>}
        {notes.isFetchNextPageError && <p className="kh-presenter__error" role="alert">Could not load more notes. Retry Load more notes.</p>}
        {(note.isFetching || episode.isFetching || linkedScript.isFetching || preparedScript.isFetching) && <p role="status">Loading script...</p>}
        {(note.error || scriptError) && <p className="kh-presenter__error" role="alert">{note.error?.message ?? scriptError}</p>}
        {script?.warnings.map(warning => <p key={warning}>{warning}</p>)}
        <h3>{selected?.title ?? 'No note selected'}</h3>
        <p className="kh-presenter__preview">{script?.text.trim() ? script.runs.map((run, index) =>
          <span key={index} className={run.styles.map(style => `kh-presenter__text--${style}`).join(' ')}>{run.text}</span>)
          : selected?.contentType === 'script' && script
            ? 'No spoken text to present. Script headings are editor-only; add spoken text beneath them.'
            : 'Choose a saved note with text to see its script here.'}</p>
        <p>The output uses a saved snapshot. Edits will not change a live presentation.</p>
        {annotationUnsupported && <p className="kh-presenter__error" role="alert">Update Athena Desktop to present script colours and visual delivery cues.</p>}
      </section>
      <aside className="kh-presenter__controls" aria-label="Presenter controls">
        <button type="button" disabled={busy || !canStart} onClick={() => {
          if (!desktop.openVisuals) {
            void action(async () => { throw new Error('Update Athena Desktop to open browser visuals.'); });
            return;
          }
          void action(() => openPresentationVisuals(startPresentation,
            () => (script && 'visualIssue' in script ? script.visualIssue : null) ?? desktopIssue, () => desktop.openVisuals!()));
        }}>Open browser visuals</button>
        <section>
          <h2>{demoLabel}</h2>
          <p>{appDemoControls
            ? `Open the demo separately, then sign in if prompted. ${appDemo?.setup?.length ? 'Its setup runs before the audience sees it, then Athena' : 'Athena'} makes every click and choice at the saved script cues.`
            : 'Open the read-only demo separately, then sign in if prompted. Its actions follow the saved script cues.'}</p>
          {demoIssue && <p className="kh-presenter__error" role="alert">{demoIssue}</p>}
          {workforceUnsupported && <p className="kh-presenter__error" role="alert">Update Athena Desktop to open the Workforce Intelligence walkthrough. Plain presenting remains available.</p>}
          {appDemoUnsupported && <p className="kh-presenter__error" role="alert">{desktop.scriptAppDemo
            ? `Update Athena Desktop to run the ${demoLabel}'s clicks and setup. Plain presenting remains available.`
            : `Update Athena Desktop to open the ${demoLabel}. Plain presenting remains available.`}</p>}
          {!desktop.openDemo && <p>Update Athena Desktop to use the {demoLabel}.</p>}
          <label>Demo display<select value={demoDisplayId} disabled={busy} onChange={event => {
            const previous = demoDisplayId, next = event.target.value;
            setDemoDisplayId(next);
            if (desktop.setDemoDisplay) void action(async () => {
              try {
                await desktop.setDemoDisplay!(next ? Number(next) : null);
                setDisplays(await desktop.displays());
              } catch (err) { setDemoDisplayId(previous); throw err; }
            });
          }}>
            <option value="">Choose a separate display</option>
            {displays.map(display => <option key={display.id} value={display.id} disabled={display.primary || String(display.id) === displayId}>{display.label} - {display.width} x {display.height}</option>)}
          </select></label>
          <button type="button" disabled={busy || !canStart || !desktop.openDemo || !(demo.length || appDemo) || !!demoIssue || workforceUnsupported || appDemoUnsupported || !demoDisplayId || demoDisplayId === displayId}
            onClick={() => { void action(async () => {
              setDemoOpening(true);
              try {
                if (demo.some(action => action.action === 'inspect') && !desktop.scriptDemoInspection) throw new Error('Update Athena Desktop to use the scripted scrolling, pointing and record selection.');
                if (!selected || !script) throw new Error(`Choose a saved script before opening the ${demoLabel}.`);
                await desktop.openDemo!({ noteId: selected.id, title: selected.title, text: script.text, runs: script.runs,
                  ...(visualScenes ? { visuals: visualScenes } : {}), ...(appDemo ? { appDemo } : demo.length ? { demo } : {}),
                  displayId: Number(displayId), demoDisplayId: Number(demoDisplayId) });
              } finally { setDemoOpening(false); }
            }, import.meta.env.DEV
              ? 'Demo loaded and ready. Use the on-screen Play button to begin.'
              : 'Demo loaded and ready. Press Play on the paired Stream Deck to begin.'); }}>
            {demoOpening ? 'Waiting for demo…' : `Open ${demoLabel}`}
          </button>
          {demoOpening && <p className="kh-presenter__notice" role="status">{appDemo ? `${appDemo.setup?.length ? `Running the ${appName ?? 'application'} demo setup, then waiting` : 'Waiting'} for ${appName ?? 'the application'} to show its start screen. Approve its address if Athena asks.`
            : workforceDemo ? 'Waiting for the Turnaround workforce to finish loading.' : 'Waiting for the NPT2 Overview and scope data to finish loading.'} Playback stays paused.</p>}
          {desktop.demoOrigins && <div className="kh-presenter__origins">
            <h3>Approved demo addresses</h3>
            <p>HTTPS applications you allowed the demo window to open on this PC. Local addresses never need approval.</p>
            {demoOrigins === null ? <p role="status">Loading approved addresses…</p>
              : !demoOrigins.length ? <p>No HTTPS demo addresses approved yet. Athena asks the first time a demo opens one.</p>
              : <ul className="kh-presenter__origin-list">{demoOrigins.map(origin => <li key={origin}>
                <span>{origin}</span>
                <button type="button" disabled={busy} aria-label={`Remove approval for ${origin}`} onClick={() => {
                  void action(async () => { setDemoOrigins(await desktop.removeDemoOrigin!(origin)); }, `Removed ${origin}. Athena will ask again before opening it.`);
                }}>Remove</button>
              </li>)}</ul>}
          </div>}
        </section>
        <section>
          <h2>Output display</h2>
          <label>Display<select value={displayId} disabled={busy} onChange={event => {
            const previous = displayId;
            const next = event.target.value;
            setDisplayId(next);
            if (desktop.setDisplay) void action(async () => {
              try {
                await desktop.setDisplay!(next ? Number(next) : null);
                setDisplays(await desktop.displays());
              } catch (err) { setDisplayId(previous); throw err; }
            });
          }}>
            <option value="">Confirm your output display</option>
            {displays.map(display => <option key={display.id} value={display.id} disabled={display.primary}>{display.label} - {display.width} x {display.height}{display.primary ? ' (presenter controls)' : ''}{display.preferred ? ' (previous)' : ''}</option>)}
          </select></label>
          <div className="kh-presenter__row">
            <button disabled={busy} onClick={() => { void action(refreshDisplays); }}>Refresh displays</button>
            <button disabled={!displayId || busy} onClick={() => { void action(() => desktop.identify(Number(displayId))); }}>Identify</button>
          </div>
          <button className="kh-presenter__primary" disabled={!canStart || busy} onClick={() => {
            if (!selected || !script) return;
            void action(async () => {
              const brand = visualScenes?.length ? await visualBrand() : null;
              await desktop.start({ noteId: selected.id, title: selected.title, text: script.text, runs: script.runs,
                ...(visualScenes ? { visuals: visualScenes } : {}), ...(brand ? { brand } : {}), ...(outputDemo.length ? { demo: outputDemo } : {}), ...(outputAppDemo ? { appDemo: outputAppDemo } : {}), displayId: Number(displayId) });
            }, 'Script opened, paused and ready.');
          }}>Open script on display</button>
          <button disabled={!selected || busy} onClick={() => { void action(async () => {
            if (connected) await desktop.command({ id: crypto.randomUUID(), command: 'pause', issuedAt: Date.now() });
            const refreshed = await note.refetch();
            if (refreshed.error) throw refreshed.error;
            if (!refreshed.data) throw new Error('Could not reload the saved note.');
            if (refreshed.data?.contentType === 'podcast-episode') {
              const nextEpisode = await episode.refetch();
              if (nextEpisode.error) throw nextEpisode.error;
              if (nextEpisode.data?.scriptNoteId) {
                const linked = await fetchNote(nextEpisode.data.scriptNoteId);
                if (!linked || linked.contentType !== 'script') throw new Error('The linked podcast script is unavailable.');
                queryClient.setQueryData(['presentation-linked-script', nextEpisode.data.scriptNoteId], linked);
              }
            } else {
              const nextScript = await preparePresentationScript(refreshed.data.contentJson, { script: refreshed.data.contentType === 'script', demoManifest: refreshed.data.demoManifest ?? null });
              queryClient.setQueryData(['presentation-script', refreshed.data.id, refreshed.data.contentJson, refreshed.data.contentType, refreshed.data.demoManifest?.app.id], nextScript);
            }
          }, 'Preview reloaded. Open script on display to replace the paused output.'); }}>Reload saved script</button>
        </section>
        <section>
          <h2>Playback</h2>
          <p>{playback?.title || 'No output script loaded'}</p>
          {streamDeckPlayRequired && <p>Press Play on the paired Stream Deck to start this walkthrough.</p>}
          <div className="kh-presenter__row">
            <button disabled={!canStart || busy || streamDeckPlayRequired || (playback?.status === 'playing' && playback.noteId === noteId)} onClick={play}>Play</button>
            <button disabled={!connected || busy || playback?.status !== 'playing'} onClick={() => command('pause')}>Pause</button>
            <button disabled={!connected || busy} onClick={() => command('stop')}>Stop &amp; reset</button>
          </div>
          <label>Reading progress<progress value={playback?.progress ?? 0} max={1} /></label>
          <div className="kh-presenter__adjust">
            <span>Speed <strong>{playback?.speed ?? 80} px/s</strong></span>
            <button disabled={!connected || busy || (playback?.speed ?? 80) <= 10} onClick={() => command('slower')} aria-label="Slower">-</button>
            <button disabled={!connected || busy || (playback?.speed ?? 80) >= 300} onClick={() => command('faster')} aria-label="Faster">+</button>
          </div>
          <div className="kh-presenter__adjust">
            <span>Text size <strong>{playback?.fontSize ?? 64} px</strong></span>
            <button disabled={!connected || busy || (playback?.fontSize ?? 64) <= 24} onClick={() => command('text-smaller')} aria-label="Smaller text">-</button>
            <button disabled={!connected || busy || (playback?.fontSize ?? 64) >= 96} onClick={() => command('text-larger')} aria-label="Larger text">+</button>
          </div>
          <label className="kh-presenter__check"><input type="checkbox" checked={playback?.mirror ?? false} disabled={busy} onChange={e => {
            void action(() => desktop.options({ mirror: e.target.checked, flip: playback?.flip ?? false }));
          }} />Mirror horizontally</label>
          <label className="kh-presenter__check"><input type="checkbox" checked={playback?.flip ?? false} disabled={busy} onChange={e => {
            void action(() => desktop.options({ mirror: playback?.mirror ?? false, flip: e.target.checked }));
          }} />Flip vertically</label>
          {desktop.present && <label>Output opacity ({opacity}%)
            <input type="range" min={20} max={100} step={5} value={opacity} disabled={busy}
              onChange={e => setOpacity(Number(e.target.value))}
              onPointerUp={e => saveOpacity(Number(e.currentTarget.value))}
              onKeyUp={e => saveOpacity(Number(e.currentTarget.value))}
              onBlur={e => saveOpacity(Number(e.currentTarget.value))} />
          </label>}
          <p>The passage at the reading guide is highlighted; surrounding text is dimmed. Pause and Beat are visual reminders only.
            No presentation microphone is used.</p>
        </section>
        <section>
          <h2>Stream Deck</h2>
          <p>Stream Deck connection and pairing settings are managed in Integrations.</p>
          <Link className="kh-presenter__integration-link" to="/integrations?integration=stream-deck">Stream Deck settings</Link>
          <p>Athena Desktop must be running. Press Speak to Athena once to record; press it again to transcribe and send your message, including any existing draft.</p>
        </section>
      </aside>
    </div>
  </main>;
}
