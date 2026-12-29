import React, { useEffect, useRef, useState } from 'react';
import { Tooltip } from '@carbon/react';
import { Add, ApplicationWeb, DocumentImport, Erase, Launch, MagicWand, Pause, PlayFilled, PresentationFile, Recording, RecordingFilled, Renew, StopFilled, TextColor, Time, Upload, UserAvatar, View } from '@carbon/icons-react';
import type { BlockNoteEditor } from '@blocknote/core';
import type { editorSchema } from './editorSchema';
import { SCRIPT_COLOURS } from '../features/podcasts/scriptAnnotations';
import { SCRIPT_COLOUR_VALUES } from '../features/podcasts/scriptRichText';
import { chosenScriptTheme, DEFAULT_SCRIPT_PACE, groupScriptSections, scriptPace, scriptSectionLocked, SCRIPT_KINDS, SCRIPT_KIND_LABELS, SCRIPT_THEMES, SCRIPT_THEME_LABELS, scriptKind, scriptKindShows, splitScriptSectionTail, splitScriptTitle, type ScriptKind, type ScriptTheme } from '../../../knowledge-hub-backend/src/utils/scriptSections';
import { preserveScriptSelection } from './scriptSectionSelection';
import { markdownToNoteBlocks, plainTextToNoteBlocks } from './markdownToBlocks';
import { applyNoteEdits } from '../utils/noteEditApplier';
import { desktopErrorMessage, getDesktop, type RecordingState } from '../types/desktop';
import { desktopRecording, formatDuration, useDesktopRecording } from '../services/desktopRecording';
import { RecordingDialog } from './RecordingDialog';
import { scriptBackspace } from './scriptBackspace';
import { readSectionVisuals } from '../../../knowledge-hub-backend/src/utils/scriptVisuals';
import { useScriptVisualJobs } from './ScriptVisualJobs';
import { createScriptCueMarkerPlugin, scriptCueMarkerKey } from './scriptCueMarkers';
import { setScriptVideoMode, useScriptVideoState } from '../features/autocue/scriptVideoState';
import { ScriptStoryboard } from './ScriptStoryboard';

export type ScriptView = 'write' | 'storyboard';

type Editor = BlockNoteEditor<typeof editorSchema.blockSchema, typeof editorSchema.inlineContentSchema, typeof editorSchema.styleSchema>;

function ScriptToolButton({ title, disabled, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { title: string }): React.ReactElement {
  return <Tooltip className="kh-script-tools__action" description={title} align="bottom" autoAlign>
    <span tabIndex={disabled ? 0 : undefined} aria-label={disabled ? title : undefined} aria-disabled={disabled || undefined}>
      <button {...props} disabled={disabled} />
    </span>
  </Tooltip>;
}

/** Record in the Present flow: opens the source picker, then shows Stop with the elapsed time while recording. */
function RecordButton({ state, onOpen, onError }: {
  state: RecordingState | null; onOpen: () => void; onError: (message: string | null) => void;
}): React.ReactElement {
  const [now, setNow] = useState(() => Date.now());
  const live = state?.status === 'recording';
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => { setNow(Date.now()); }, 1000);
    return () => { window.clearInterval(timer); };
  }, [live]);
  if (state?.status === 'starting' || state?.status === 'stopping') {
    const label = state.status === 'starting' ? 'Starting recording…' : 'Saving recording…';
    return <ScriptToolButton type="button" className="kh-btn-ghost" title={label} aria-label={label} aria-busy disabled>
      <Renew size={18} aria-hidden="true" /></ScriptToolButton>;
  }
  if (live) {
    const elapsed = state.active?.startedAt ? formatDuration(now - state.active.startedAt) : '0:00';
    return <ScriptToolButton type="button" className="kh-btn-ghost kh-script-tools__record kh-script-tools__record--live"
      title={`Stop recording${state.active ? ` “${state.active.title}”` : ''}`} aria-label={`Stop recording, ${elapsed} recorded`}
      onClick={() => {
        onError(null);
        void desktopRecording()?.stop().catch((error: unknown) => { onError(desktopErrorMessage(error)); });
      }}><RecordingFilled size={18} aria-hidden="true" /><span className="kh-script-tools__record-time">{elapsed}</span></ScriptToolButton>;
  }
  return <ScriptToolButton type="button" className="kh-btn-ghost kh-script-tools__record" title="Record camera and screens" aria-label="Record"
    onClick={onOpen}><Recording size={18} aria-hidden="true" /></ScriptToolButton>;
}

export function ScriptTools({ editor, disabled, ready, noteId, title, save, view, onViewChange, onPresent, onPlayback, onOpenDemo, onOpenVisuals, onStopPresenting, onImportDemoPackage, demoAppName }: {
  editor: Editor; disabled: boolean; noteId: string; save: () => Promise<boolean>;
  /** The script's title, used to name its recording folders. */
  title?: string | undefined;
  /** Write edits the script text; Storyboard shows one card per section. The editor stays mounted in both. */
  view: ScriptView; onViewChange: (view: ScriptView) => void;
  /** The editor holds the latest saved script and can take changes. */
  ready: boolean;
  onPresent?: (() => void) | undefined; onStopPresenting?: (() => void) | undefined;
  onOpenDemo?: (() => Promise<void>) | undefined;
  onPlayback?: ((command: 'play' | 'pause') => Promise<void>) | undefined;
  onOpenVisuals?: (() => Promise<void>) | undefined;
  /** Imports a demo package zip as a new Script; the current note is unchanged. */
  onImportDemoPackage?: ((file: File) => Promise<void>) | undefined;
  /** Name of the application in this Script's imported demo manifest; absent for Turnaround scripts. */
  demoAppName?: string | undefined;
}): React.ReactElement {
  const demoName = demoAppName ?? 'Turnaround';
  const recorder = desktopRecording();
  const recordingState = useDesktopRecording();
  const [recordOpen, setRecordOpen] = useState(false);
  const demoPackageInput = useRef<HTMLInputElement>(null);
  const [importingDemo, setImportingDemo] = useState(false);
  const scriptFileInput = useRef<HTMLInputElement>(null);
  const [pendingScript, setPendingScript] = useState<{ name: string; blocks: unknown[] } | null>(null);
  const [selected, setSelected] = useState(false);
  const [colour, setColour] = useState('');
  const [sectionError, setSectionError] = useState<string | null>(null);
  const [openingVisuals, setOpeningVisuals] = useState(false);
  const [presenterLayout, setPresenterLayout] = useState(false);
  const [visualTheme, setVisualTheme] = useState<ScriptTheme>('carbon');
  const [hasVisuals, setHasVisuals] = useState(false);
  const [kind, setKind] = useState<ScriptKind>(() => scriptKind(editor.document));
  const shows = scriptKindShows(kind);
  const showsPresentation = shows.presentation;
  const visualJobs = useScriptVisualJobs({ editor, noteId, save, disabled, ready, automatic: showsPresentation });
  const designing = visualJobs.submitting || !!visualJobs.active;
  useEffect(() => {
    if (!showsPresentation) return;
    editor._tiptapEditor.registerPlugin(createScriptCueMarkerPlugin());
    return () => { editor._tiptapEditor.unregisterPlugin(scriptCueMarkerKey); };
  }, [editor, showsPresentation]);
  const [hasDemo, setHasDemo] = useState(false);
  const [openingDemo, setOpeningDemo] = useState(false);
  const [playbackBusy, setPlaybackBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const video = useScriptVideoState();
  const [videoBusy, setVideoBusy] = useState(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  useEffect(() => {
    const presentation = getDesktop()?.presentation;
    if (!presentation) return;
    let active = true;
    const receive = (state: import('../types/desktop').DesktopCommandState): void => {
      if (!active) return;
      setPlaying(state.presentation.noteId === noteId && state.presentation.status === 'playing');
      if (state.presentation.noteId === noteId && (state.error || state.presentation.error)) {
        setSectionError(state.error ?? state.presentation.error);
      }
    };
    const off = presentation.onState(receive);
    void presentation.state().then(receive).catch(error => {
      if (active) setSectionError(error instanceof Error ? error.message : 'Could not read playback state.');
    });
    return () => { active = false; off(); };
  }, [noteId]);
  const changeVideo = (mode: 'guide' | 'camera' | 'off'): void => {
    if (videoBusy) return;
    setVideoBusy(true); setVideoError(null);
    void setScriptVideoMode(noteId, mode).catch(error => {
      setVideoError(error instanceof Error ? error.message : 'Could not change presenter video mode.');
    }).finally(() => { setVideoBusy(false); });
  };
  useEffect(() => {
    const refresh = (): void => {
      setKind(scriptKind(editor.document));
      setHasDemo(editor.document.some(block => block.type === 'heading' && block.props.scriptSection && !!block.props.scriptDemo));
      try {
        const scenes = editor.document.filter(block => block.type === 'heading' && block.props.scriptSection)
          .flatMap(block => readSectionVisuals(block)?.scenes ?? []);
        setHasVisuals(scenes.length > 0);
        setPresenterLayout(scenes.length > 0 && scenes.every(scene => scene.presenterLayout));
        const shared = scenes[0]?.theme;
        // The theme chosen for the script wins, even while slides from the previous theme await their redesign.
        setVisualTheme(chosenScriptTheme(editor.document)
          ?? (scenes.length && shared && scenes.every(scene => scene.theme === shared) ? shared : 'carbon'));
      } catch (error) {
        setHasVisuals(false);
        setSectionError(error instanceof Error ? error.message : 'Could not read the visual layout.');
      }
    };
    refresh();
    return editor.onChange(refresh);
  }, [editor]);
  useEffect(() => {
    const element = editor._tiptapEditor.view.dom;
    const backspace = (event: KeyboardEvent): void => {
      if (disabled || !editor.isEditable || event.key !== 'Backspace' || event.isComposing
        || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const view = editor._tiptapEditor.view;
      if (scriptBackspace(view.state, transaction => { view.dispatch(transaction); })) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    element.addEventListener('keydown', backspace, true);
    return () => { element.removeEventListener('keydown', backspace, true); };
  }, [editor, disabled]);
  useEffect(() => {
    let active = true;
    let queued = false;
    const normalize = (): void => {
      if (!active || disabled) return;
      try {
        const current = editor.document;
        const { body, tail } = splitScriptSectionTail(current);
        const { body: sectionBody } = splitScriptTitle(body);
        if (sectionBody.length && sectionBody.every(block => block.type === 'heading' && block.props.scriptSection && block.children.length > 0)) return;
        const sections = groupScriptSections(body, (): Editor['document'][number] => ({
          id: crypto.randomUUID(), type: 'heading', props: {
            level: 2, isToggleable: false, scriptSection: true, scriptDirection: '', scriptVisuals: '', scriptDemo: '', scriptKind: '', scriptTheme: '', scriptLocked: false, scriptPace: 0,
            textColor: 'default', backgroundColor: 'default', textAlignment: 'left',
          }, content: [], children: [],
        })).map(section => section.type !== 'heading' || !section.props.scriptSection || section.children.length ? section : { ...section, children: [{
          id: crypto.randomUUID(), type: 'paragraph' as const,
          props: { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' as const },
          content: [], children: [],
        }] });
        const next = [...sections, ...tail];
        if (JSON.stringify(current) !== JSON.stringify(next)) {
          editor.transact(transaction => { preserveScriptSelection(transaction, () => { editor.replaceBlocks(current, next); }); });
        }
        setSectionError(null);
      } catch (err) {
        setSectionError(err instanceof Error ? err.message : 'Could not organise the script into sections.');
      }
    };
    const off = editor.onChange(() => {
      if (queued) return;
      queued = true;
      queueMicrotask(() => { queued = false; normalize(); });
    });
    queueMicrotask(normalize);
    return () => { active = false; off(); };
  }, [editor, disabled]);
  useEffect(() => {
    const refresh = (): void => {
      setSelected(editor.getSelectedText().length > 0);
      setColour(editor.getActiveStyles().textColor ?? '');
    };
    refresh();
    const offSelection = editor.onSelectionChange(refresh);
    const offChange = editor.onChange(refresh);
    return () => { offSelection(); offChange(); };
  }, [editor]);
  const chooseScriptFile = async (file: File): Promise<void> => {
    if (!/\.(md|markdown|txt)$/i.test(file.name)) throw new Error('Choose a Markdown (.md, .markdown) or text (.txt) file.');
    const text = await file.text();
    const blocks = /\.txt$/i.test(file.name) ? plainTextToNoteBlocks(text) : markdownToNoteBlocks(text);
    if (!blocks.length) throw new Error('The file is empty. The script was not changed.');
    setPendingScript({ name: file.name, blocks });
  };
  const replaceScript = (blocks: unknown[]): void => {
    // Keep the kind, theme and pace chosen for this script; the new sections take them.
    const kind = scriptKind(editor.document);
    const theme = chosenScriptTheme(editor.document);
    const pace = scriptPace(editor.document);
    editor.transact(() => {
      const { tail } = splitScriptSectionTail(editor.document);
      editor.replaceBlocks(editor.document, [...blocks, ...tail] as Parameters<Editor['replaceBlocks']>[1]);
      const current = editor.document;
      const split = splitScriptSectionTail(current);
      const sections = groupScriptSections(split.body, (): Editor['document'][number] => ({
        id: crypto.randomUUID(), type: 'heading', props: {
          level: 2, isToggleable: false, scriptSection: true, scriptDirection: '', scriptVisuals: '', scriptDemo: '', scriptKind: '', scriptTheme: '', scriptLocked: false, scriptPace: 0,
          textColor: 'default', backgroundColor: 'default', textAlignment: 'left',
        }, content: [], children: [],
      })).map(block => block.type === 'heading' && block.props.scriptSection
        ? { ...block, props: { ...block.props, scriptKind: kind === 'plain' ? '' : kind, scriptTheme: theme ?? '', scriptPace: pace === DEFAULT_SCRIPT_PACE ? 0 : pace } } : block);
      editor.replaceBlocks(current, [...sections, ...split.tail]);
    });
  };
  const storyboard = view === 'storyboard';
  return <>
  <div className="kh-script-tools kh-script-tools--sticky kh-script-tools--icons" role="group" aria-label="Script presentation, emphasis and delivery cues"
    data-script-view={view}>
    <div className="kh-script-tools__view" role="group" aria-label="Script view">
      {(['write', 'storyboard'] as const).map(item => <button key={item} type="button" className="kh-btn-ghost" aria-pressed={view === item}
        onClick={() => { if (view !== item) onViewChange(item); }}>{item === 'write' ? 'Write' : 'Storyboard'}</button>)}
    </div>
    <label className="kh-script-tools__style kh-script-tools__kind">Kind
      <select aria-label="Script kind" value={kind} disabled={disabled}
        onChange={event => {
          const next = SCRIPT_KINDS.find(item => item === event.target.value);
          try {
            if (!next) throw new Error('Choose a script kind.');
            // Only what is shown changes: saved visuals and demo cues stay in the note and return with their kind.
            for (const block of editor.document) {
              if (block.type === 'heading' && block.props.scriptSection) editor.updateBlock(block, { props: { ...block.props, scriptKind: next } });
            }
            setSectionError(null);
          } catch (error) {
            setSectionError(error instanceof Error ? error.message : 'Could not change the script kind.');
          }
        }}>
        {SCRIPT_KINDS.map(item => <option key={item} value={item}>{SCRIPT_KIND_LABELS[item]}</option>)}
      </select>
    </label>
    {shows.presentation && <>
    <ScriptToolButton type="button" className="kh-btn-ghost" title="Presenter layout: reserve space for your video"
      aria-label="Presenter layout" aria-pressed={presenterLayout} disabled={disabled || !hasVisuals}
      onClick={() => {
        try {
          const edits = editor.document.flatMap(block => {
            if (block.type !== 'heading' || !block.props.scriptSection) return [];
            const visuals = readSectionVisuals(block);
            return visuals?.scenes.length ? [{
              action: 'set_script_visuals' as const, sectionId: block.id,
              expectedVisuals: block.props.scriptVisuals,
              visuals: { ...visuals, scenes: visuals.scenes.map(scene => ({ ...scene, presenterLayout: !presenterLayout })) },
              summary: presenterLayout ? 'Use full-frame visuals' : 'Reserve presenter video space',
            }] : [];
          });
          const result = applyNoteEdits(editor, edits, { script: true });
          if (result.failed.length) throw new Error(result.failed.join('; '));
          setSectionError(null);
        } catch (error) {
          setSectionError(error instanceof Error ? error.message : 'Could not change the visual layout.');
        }
      }}><UserAvatar size={18} aria-hidden="true" /></ScriptToolButton>
    <label className="kh-script-tools__style kh-script-tools__theme">Theme
      <select aria-label="Visual theme" value={visualTheme} disabled={disabled || designing}
        title={designing ? 'Change the theme when Ariadne finishes the current visuals' : undefined}
        onChange={event => {
          const chosen = SCRIPT_THEMES.find(item => item === event.target.value) ?? 'carbon';
          const theme = chosen === 'carbon' ? undefined : chosen;
          try {
            let redesign = false;
            const edits = editor.document.flatMap(block => {
              if (block.type !== 'heading' || !block.props.scriptSection) return [];
              const visuals = readSectionVisuals(block);
              // A locked section keeps its approved slides through a theme change.
              if (!visuals?.scenes.length || scriptSectionLocked(block)) return [];
              redesign = true;
              // Pack layouts exist only in Imagine; those sections keep their slides until Ariadne redesigns them.
              if (theme !== 'imagine' && visuals.scenes.some(scene => scene.composition?.deck)) return [];
              return [{
                action: 'set_script_visuals' as const, sectionId: block.id,
                expectedVisuals: block.props.scriptVisuals,
                visuals: { ...visuals, scenes: visuals.scenes.map(scene => {
                  // Keep page HTML only while its theme is unchanged; a theme switch needs a fresh design.
                  const { theme: previous, svg, html, ...rest } = scene;
                  const kept = theme === previous && html ? { ...rest, html }
                    : theme === 'freeform' && previous === 'freeform' && svg ? { ...rest, svg } : rest;
                  return theme ? { ...kept, theme } : kept;
                }) },
                summary: `Use the ${SCRIPT_THEME_LABELS[chosen]} visual theme`,
              }];
            });
            const result = applyNoteEdits(editor, edits, { script: true });
            if (result.failed.length) throw new Error(result.failed.join('; '));
            // The choice is stored on the script as well as its slides, so it can be made before the first design
            // and is still there after a rewrite has replaced the sections.
            for (const block of editor.document) {
              if (block.type === 'heading' && block.props.scriptSection) editor.updateBlock(block, { props: { ...block.props, scriptTheme: chosen } });
            }
            setVisualTheme(chosen);
            setSectionError(null);
            // Every unlocked section is redesigned in the new theme; current slides stay until hers arrive and History keeps them.
            if (redesign) visualJobs.generate(chosen);
          } catch (error) {
            setSectionError(error instanceof Error ? error.message : 'Could not change the visual theme.');
          }
        }}>
        {SCRIPT_THEMES.map(item => <option key={item} value={item}>{SCRIPT_THEME_LABELS[item]}</option>)}
      </select>
    </label>
    <label className="kh-script-tools__style kh-script-tools__video">Video
      <select aria-label="Presenter video mode" value={video.mode}
        disabled={videoBusy || video.loading || (!presenterLayout && video.mode !== 'camera')}
        onChange={event => {
          const mode = event.target.value;
          if (mode === 'guide' || mode === 'camera' || mode === 'off') changeVideo(mode);
          else setVideoError('Choose Guide, Camera or Off.');
        }}>
        <option value="guide">Guide</option>
        <option value="camera" disabled={!getDesktop()?.presentation?.scriptVisualVideo || !video.available || video.noteId !== noteId}>Camera</option>
        <option value="off">Off</option>
      </select>
    </label>
    {video.mode === 'camera' && video.status === 'error' && <ScriptToolButton type="button" className="kh-btn-ghost"
      title="Retry camera" aria-label="Retry camera" disabled={videoBusy || !video.available || video.noteId !== noteId}
      onClick={() => { changeVideo('camera'); }}><Renew size={18} aria-hidden="true" /></ScriptToolButton>}
    </>}
    {onPresent && <ScriptToolButton type="button" className="kh-btn-ghost" title="Present" aria-label="Present"
      disabled={disabled} onClick={onPresent}><PresentationFile size={18} aria-hidden="true" /></ScriptToolButton>}
    {onPlayback && <ScriptToolButton type="button" className="kh-btn-ghost"
      title={playing ? 'Pause presentation' : 'Play presentation'} aria-label={playing ? 'Pause presentation' : 'Play presentation'}
      disabled={disabled || playbackBusy} onClick={() => {
        setPlaybackBusy(true); setSectionError(null);
        void onPlayback(playing ? 'pause' : 'play').catch(error => {
          setSectionError(error instanceof Error ? error.message : 'Could not control playback.');
        }).finally(() => { setPlaybackBusy(false); });
      }}>{playing ? <Pause size={18} aria-hidden="true" /> : <PlayFilled size={18} aria-hidden="true" />}</ScriptToolButton>}
    {shows.demo && onOpenDemo && <ScriptToolButton type="button" className="kh-btn-ghost"
      title={openingDemo ? `Opening ${demoName} demo…` : hasDemo ? `Open ${demoName} demo` : 'Set up demo cues in a script section first'}
      aria-label={`Open ${demoName} demo`} aria-busy={openingDemo} disabled={disabled || openingDemo || !hasDemo} onClick={() => {
        setOpeningDemo(true); setSectionError(null);
        void onOpenDemo().catch(error => { setSectionError(error instanceof Error ? error.message : 'Could not open the demo.'); })
          .finally(() => { setOpeningDemo(false); });
      }}>{openingDemo ? <Renew size={18} aria-hidden="true" /> : <ApplicationWeb size={18} aria-hidden="true" />}</ScriptToolButton>}
    {onImportDemoPackage && <>
      <ScriptToolButton type="button" className="kh-btn-ghost" title={importingDemo ? 'Importing demo package…' : 'Import demo package (.zip) as a new Script'}
        aria-label="Import demo package" aria-busy={importingDemo} disabled={importingDemo} onClick={() => { demoPackageInput.current?.click(); }}>
        {importingDemo ? <Renew size={18} aria-hidden="true" /> : <DocumentImport size={18} aria-hidden="true" />}</ScriptToolButton>
      <input ref={demoPackageInput} type="file" accept=".zip,application/zip" hidden tabIndex={-1} aria-hidden="true" onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        setImportingDemo(true); setSectionError(null);
        void onImportDemoPackage(file).catch(error => {
          setSectionError(error instanceof Error ? error.message : 'The demo package could not be imported. Nothing was changed.');
        }).finally(() => { setImportingDemo(false); });
      }} />
    </>}
    {onStopPresenting && <ScriptToolButton type="button" className="kh-btn-ghost" title="Stop presenting" aria-label="Stop presenting"
      onClick={onStopPresenting}><StopFilled size={18} aria-hidden="true" /></ScriptToolButton>}
    {recorder !== null && (onStopPresenting || (recordingState !== null && recordingState.status !== 'idle')) && <RecordButton
      state={recordingState} onOpen={() => { setRecordOpen(true); }} onError={setSectionError} />}
    {recordOpen && <RecordingDialog noteId={noteId} title={title?.trim() || 'Script'} onClose={() => { setRecordOpen(false); }} />}
    <ScriptToolButton type="button" className="kh-btn-ghost" title="Import a Markdown or text file to replace this script"
      aria-label="Import script file" disabled={disabled || !ready} onClick={() => { scriptFileInput.current?.click(); }}>
      <Upload size={18} aria-hidden="true" /></ScriptToolButton>
    <input ref={scriptFileInput} type="file" accept=".md,.markdown,.txt" hidden tabIndex={-1} aria-hidden="true" onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      setSectionError(null);
      void chooseScriptFile(file).catch(error => {
        setPendingScript(null);
        setSectionError(error instanceof Error ? error.message : 'The script file could not be read. The script was not changed.');
      });
    }} />
    {shows.presentation && <>
    <ScriptToolButton type="button" className="kh-btn-ghost" title={designing ? 'Ariadne is designing visuals…' : 'Generate visuals'}
      aria-label={designing ? 'Ariadne is designing visuals' : 'Generate visuals'} aria-busy={designing}
      disabled={disabled || designing} onClick={() => { visualJobs.generate(visualTheme); }}>{designing ? <Renew size={18} aria-hidden="true" /> : <MagicWand size={18} aria-hidden="true" />}</ScriptToolButton>
    <ScriptToolButton type="button" className="kh-btn-ghost" title={visualJobs.loading ? 'Loading visual results…' : 'Review visuals'}
      aria-label="Review visuals" disabled={!visualJobs.hasResult} onClick={visualJobs.review}><View size={18} aria-hidden="true" /></ScriptToolButton>
    <ScriptToolButton type="button" className="kh-btn-ghost" title={openingVisuals ? 'Opening browser visuals…' : 'Open browser visuals'} aria-label="Open browser visuals"
      aria-busy={openingVisuals} disabled={disabled || openingVisuals} onClick={() => {
      if (!onOpenVisuals) { setSectionError('Use an updated Athena Desktop to open the synchronised local browser output.'); return; }
      setOpeningVisuals(true);
      setSectionError(null);
      void onOpenVisuals().catch(error => { setSectionError(error instanceof Error ? error.message : 'Could not open browser visuals.'); })
        .finally(() => { setOpeningVisuals(false); });
    }}><Launch size={18} aria-hidden="true" /></ScriptToolButton>
    </>}
    <ScriptToolButton type="button" className="kh-btn-ghost" title="Add section" aria-label="Add section" disabled={disabled}
      onMouseDown={event => { event.preventDefault(); }}
      onClick={() => {
        try {
          const last = splitScriptSectionTail(editor.document).body.at(-1);
          if (!last) throw new Error('The script is not ready. Wait for its current section to load.');
          const [section] = editor.insertBlocks([{ type: 'heading',
            props: { level: 2, scriptSection: true, scriptDirection: '' }, content: '',
            children: [{ type: 'paragraph', content: '' }] }], last, 'after');
          if (!section) throw new Error('The new section could not be created.');
          if (!storyboard) { editor.setTextCursorPosition(section, 'start'); editor.focus(); }
          setSectionError(null);
        } catch (error) {
          setSectionError(error instanceof Error ? error.message : 'Could not add a script section.');
        }
      }}><Add size={18} aria-hidden="true" /></ScriptToolButton>
    {!storyboard && <>
    {SCRIPT_COLOURS.map(item => <ScriptToolButton key={item} type="button" className={`kh-btn-ghost kh-script-text--${item}`}
      title={`Colour selected text ${item}`}
      disabled={disabled || !selected} aria-label={`Colour selected text ${item}`} aria-pressed={colour === SCRIPT_COLOUR_VALUES[item]}
      onMouseDown={event => { event.preventDefault(); }}
      onClick={() => { editor.focus(); editor.addStyles({ textColor: SCRIPT_COLOUR_VALUES[item] }); setColour(SCRIPT_COLOUR_VALUES[item]); }}><TextColor size={18} aria-hidden="true" /></ScriptToolButton>)}
    <ScriptToolButton type="button" className="kh-btn-ghost" title="Clear colour" aria-label="Clear colour" disabled={disabled || !selected}
      onMouseDown={event => { event.preventDefault(); }}
      onClick={() => { editor.focus(); editor.removeStyles({ textColor: '' }); setColour(''); }}><Erase size={18} aria-hidden="true" /></ScriptToolButton>
    {(['pause', 'beat'] as const).map(cue => <ScriptToolButton key={cue} type="button" className="kh-btn-ghost" disabled={disabled}
      aria-label={cue === 'pause' ? 'Insert pause cue' : 'Insert beat cue'}
      title={`${cue === 'pause' ? 'Pause' : 'Beat'}: visual reminder only; scrolling continues.`} onMouseDown={event => { event.preventDefault(); }}
      onClick={() => {
        editor._tiptapEditor.commands.setTextSelection(editor._tiptapEditor.state.selection.to);
        editor.focus();
        editor.insertInlineContent([{ type: 'scriptCue', props: { cue } }]);
      }}>{cue === 'pause' ? <Pause size={18} aria-hidden="true" /> : <Time size={18} aria-hidden="true" />}</ScriptToolButton>)}
    </>}
  </div>
  <p className="kh-script-tools__hint" role="status">{visualJobs.status ?? 'Each card is a section. Titles are editor-only; the text inside each card is read on the autocue.'}</p>
  {presenterLayout && <p className="kh-script-tools__hint" role="status">{video.loading ? 'Reading video mode…'
    : video.mode === 'camera' ? video.status === 'active' ? 'Camera live in the audience output. No microphone audio is captured.'
      : video.status === 'requesting' ? 'Allow camera access in the audience browser.'
        : video.status === 'error' ? 'Camera unavailable. Retry or select Off.'
          : 'Waiting for the audience output and a Presenter-layout scene.'
      : video.mode === 'guide' ? 'Guide: align your video here in Premiere. For live sharing, select Camera or Off.'
        : 'Video off: the presenter area stays clear.'}
    {!getDesktop()?.presentation?.scriptVisualVideo && ' Live camera/output controls require an updated Athena Desktop.'}
    {getDesktop()?.presentation?.scriptVisualVideo && !video.available && ' Present the saved script with Presenter layout to enable Camera.'}
  </p>}
  {(videoError || video.error) && <p className="kh-script-section__error" role="alert">{videoError || video.error}</p>}
  {(visualJobs.error || visualJobs.loadError) && <p className="kh-script-section__error" role="alert">{visualJobs.error || visualJobs.loadError}</p>}
  {pendingScript && <div className="kh-script-tools__confirm" role="group" aria-label="Confirm script import">
    <p className="kh-script-tools__hint" role="status">Replace this script with “{pendingScript.name}”? Section visuals, demo cues and directions are replaced; History keeps the current version.</p>
    <button type="button" className="kh-btn-accent" disabled={disabled || !ready} onClick={() => {
      try {
        replaceScript(pendingScript.blocks);
        setPendingScript(null);
        setSectionError(null);
      } catch (error) {
        setSectionError(error instanceof Error ? error.message : 'Could not import the script. Use Undo to restore the previous text.');
      }
    }}>Replace script</button>
    <button type="button" className="kh-btn-ghost" onClick={() => { setPendingScript(null); }}>Cancel</button>
  </div>}
  {visualJobs.dialog}
  {sectionError && <p className="kh-script-section__error" role="alert">{sectionError}</p>}
  {storyboard && <ScriptStoryboard editor={editor} disabled={disabled} ready={ready} showsPresentation={showsPresentation} theme={visualTheme}
    designing={designing} regenerate={(theme, sectionId) => { visualJobs.generate(theme, sectionId); }}
    onEditInWrite={blockId => {
      onViewChange('write');
      // The editor becomes visible on the next frame; the cursor can only land once it is shown.
      requestAnimationFrame(() => {
        try {
          if (!editor.getBlock(blockId)) throw new Error('That paragraph is no longer in the script.');
          editor.setTextCursorPosition(blockId, 'start'); editor.focus();
        } catch (error) {
          setSectionError(error instanceof Error ? error.message : 'Could not open that paragraph in Write view.');
        }
      });
    }} />}
  </>;
}
