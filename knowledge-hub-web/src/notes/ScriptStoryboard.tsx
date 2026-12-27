import React, { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Draggable, Edit, Locked, Renew, Unlocked } from '@carbon/icons-react';
import type { BlockNoteEditor } from '@blocknote/core';
import type { editorSchema } from './editorSchema';
import { DEFAULT_SCRIPT_PACE, formatScriptDuration, MAX_SCRIPT_PACE, MIN_SCRIPT_PACE, scriptPace, scriptSecondsFor, scriptSectionLocked, scriptSectionWordCount, splitScriptSectionTail } from '../../../knowledge-hub-backend/src/utils/scriptSections';
import { readSectionVisuals, type ScriptVisuals } from '../../../knowledge-hub-backend/src/utils/scriptVisuals';
import css from '../../../athena-desktop/assets/visuals.css?raw';
import { createVisualRenderer, type VisualRenderer } from '../../../athena-desktop/assets/visuals.js';
import displayFont from '../../../athena-desktop/assets/fonts/bricolage-grotesque-latin-opsz-normal.woff2?url';
import bodyFont from '../../../athena-desktop/assets/fonts/dm-sans-latin-opsz-normal.woff2?url';
import { useVisualBrand } from '../features/autocue/visualBrand';
import { useScriptVideoState } from '../features/autocue/scriptVideoState';
import { useAthenaContext } from '../context/AthenaContext';
import { applyNoteEdits } from '../utils/noteEditApplier';
import { preserveScriptSelection } from './scriptSectionSelection';

type Editor = BlockNoteEditor<typeof editorSchema.blockSchema, typeof editorSchema.inlineContentSchema, typeof editorSchema.styleSchema>;
type Block = Editor['document'][number];
type Scene = ScriptVisuals['scenes'][number];

function blockText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((item: unknown) => {
    if (typeof item !== 'object' || item === null) return '';
    const { type, text, content: nested, props } = item as { type?: string; text?: unknown; content?: unknown; props?: { cue?: unknown } };
    if (type === 'scriptCue') return `[${typeof props?.cue === 'string' ? props.cue : 'cue'}]`;
    return typeof text === 'string' ? text : blockText(nested);
  }).join('');
}

/** A paragraph of unstyled text only, which the card can rewrite without losing colour, cues or links. */
function plainParagraph(block: Block): boolean {
  return block.type === 'paragraph' && !block.children.length && Array.isArray(block.content)
    && block.content.every(item => item.type === 'text' && !Object.keys(item.styles).length);
}

/** One scene at its final build state, drawn by the same renderer the audience output uses. */
function SceneThumbnail({ scene, page, total, title }: { scene: Scene; page: number; total: number; title: string }): React.JSX.Element {
  const frame = useRef<HTMLDivElement>(null);
  const renderer = useRef<VisualRenderer | null>(null);
  const brand = useVisualBrand();
  const video = useScriptVideoState();
  useEffect(() => {
    const host = frame.current;
    if (!host) return;
    const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    const styles = document.createElement('style');
    styles.textContent = css.replaceAll('100vh', '100cqh').replaceAll('position: fixed', 'position: absolute');
    const root = document.createElement('div');
    root.className = 'visual-root';
    const stage = document.createElement('main');
    const status = document.createElement('p');
    status.hidden = true;
    root.append(stage, status);
    shadow.replaceChildren(styles, root);
    renderer.current = createVisualRenderer(stage, status, root, { freeformFonts: { display: displayFont, body: bodyFont } });
    return () => { renderer.current?.dispose(); renderer.current = null; shadow.replaceChildren(); };
  }, []);
  useEffect(() => { renderer.current?.setBrand(brand); }, [brand]);
  useEffect(() => {
    renderer.current?.({ scene, revealed: scene.items.length, error: null, presentationTitle: title, page, total, video, animate: false });
  }, [scene, page, total, title, video]);
  return <div ref={frame} className="kh-script-storyboard__thumb" role="img"
    aria-label={[`Slide ${page.toString()} of ${total.toString()}`, scene.title, scene.subtitle, scene.visualSummary].filter(Boolean).join('. ')} />;
}

function NarrationParagraph({ editor, block, disabled, onError }: {
  editor: Editor; block: Block; disabled: boolean; onError: (message: string | null) => void;
}): React.JSX.Element {
  const saved = blockText(block.content);
  const [draft, setDraft] = useState(saved);
  const editing = useRef(false);
  useEffect(() => { if (!editing.current) setDraft(saved); }, [saved]);
  const commit = (): void => {
    editing.current = false;
    if (draft === saved) return;
    try {
      const current = editor.getBlock(block.id);
      if (!current || !plainParagraph(current) || blockText(current.content) !== saved) {
        throw new Error('This paragraph changed in Write view. Your edit was not saved; review the current text.');
      }
      editor.updateBlock(current, { content: draft });
      onError(null);
    } catch (error) {
      setDraft(saved);
      onError(error instanceof Error ? error.message : 'Could not save the narration.');
    }
  };
  return <textarea className="kh-script-storyboard__narration" value={draft} disabled={disabled} rows={Math.max(2, Math.ceil(draft.length / 90))}
    aria-label="Narration paragraph" placeholder="Narration"
    onFocus={() => { editing.current = true; }} onBlur={commit}
    onChange={event => { setDraft(event.target.value); }}
    onKeyDown={event => {
      if (event.key === 'Escape') { editing.current = false; setDraft(saved); event.currentTarget.blur(); }
    }} />;
}

export function ScriptStoryboard({ editor, disabled, ready, showsPresentation, theme, regenerate, designing, onEditInWrite }: {
  editor: Editor; disabled: boolean; ready: boolean; showsPresentation: boolean; theme: string;
  regenerate: (theme: string, sectionId: string) => void; designing: boolean;
  onEditInWrite: (blockId: string) => void;
}): React.JSX.Element {
  const { pageContext } = useAthenaContext();
  const [, setTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null);
  useEffect(() => editor.onChange(() => { setTick(value => value + 1); }), [editor]);
  const pace = scriptPace(editor.document);
  // The draft follows the saved pace whenever the saved pace changes (including Athena's edits).
  const [draftState, setDraftState] = useState({ pace, value: String(pace) });
  const paceDraft = draftState.pace === pace ? draftState.value : String(pace);
  const setPaceDraft = (value: string): void => { setDraftState({ pace, value }); };
  const locked = disabled || !editor.isEditable;
  const sections = splitScriptSectionTail(editor.document).body.filter(block => block.type === 'heading' && block.props.scriptSection);
  const visualErrors: string[] = [];
  const cards = sections.map(section => {
    let scenes: Scene[] = [];
    try { scenes = showsPresentation ? readSectionVisuals(section)?.scenes ?? [] : []; }
    catch (failure) { visualErrors.push(failure instanceof Error ? failure.message : 'A section\'s visuals could not be read.'); }
    const words = scriptSectionWordCount(section);
    return { section, scenes, words, seconds: scriptSecondsFor(words, pace) };
  });
  const offsets = cards.map((_, index) => cards.slice(0, index).reduce((total, card) => total + card.scenes.length, 0));
  const totalScenes = cards.reduce((total, card) => total + card.scenes.length, 0);
  const totalSeconds = cards.reduce((total, card) => total + card.seconds, 0);
  const perform = (operation: () => void, fallback: string): void => {
    try {
      if (!editor.isEditable) throw new Error('Wait for the current note operation to finish before changing the storyboard.');
      operation(); setError(null);
    } catch (failure) { setError(failure instanceof Error ? failure.message : fallback); }
  };
  const move = (id: string, targetId: string, after: boolean): void => perform(() => {
    if (id === targetId) return;
    const section = editor.getBlock(id);
    if (!section || !editor.getBlock(targetId)) throw new Error('The section order changed. Try again.');
    editor.transact(transaction => {
      preserveScriptSelection(transaction, () => {
        editor.removeBlocks([id]);
        editor.insertBlocks([section], targetId, after ? 'after' : 'before');
      });
    });
  }, 'Could not move this section.');
  const savePace = (): void => {
    const next = Number(paceDraft);
    if (next === pace) return;
    if (!Number.isInteger(next) || next < MIN_SCRIPT_PACE || next > MAX_SCRIPT_PACE) {
      setError(`Choose a whole number of words per minute from ${MIN_SCRIPT_PACE.toString()} to ${MAX_SCRIPT_PACE.toString()}.`);
      return;
    }
    perform(() => {
      const result = applyNoteEdits(editor, [{ action: 'set_script_storyboard', pace: next, expectedPace: pace, summary: `Set speaking pace to ${next.toString()} wpm` }], { script: true });
      if (result.failed.length) throw new Error(result.failed.join('; '));
    }, 'Could not change the speaking pace.');
  };
  const toggleLock = (section: Block): void => perform(() => {
    const current = scriptSectionLocked(section);
    const result = applyNoteEdits(editor, [{
      action: 'set_script_storyboard', sectionId: section.id, locked: !current, expectedLocked: current,
      summary: current ? 'Unlock section visuals' : 'Lock section visuals',
    }], { script: true });
    if (result.failed.length) throw new Error(result.failed.join('; '));
  }, 'Could not change the section lock.');
  return <section className="kh-script-storyboard" aria-label="Storyboard">
    <div className="kh-script-storyboard__header">
      <label className="kh-script-storyboard__pace">Pace
        <input type="number" inputMode="numeric" min={MIN_SCRIPT_PACE} max={MAX_SCRIPT_PACE} step={5} value={paceDraft} disabled={locked}
          aria-describedby="kh-script-storyboard-pace-unit"
          onChange={event => { setPaceDraft(event.target.value); }} onBlur={savePace}
          onKeyDown={event => { if (event.key === 'Enter') savePace(); if (event.key === 'Escape') setPaceDraft(String(pace)); }} />
        <span id="kh-script-storyboard-pace-unit">wpm{pace === DEFAULT_SCRIPT_PACE ? ' (default)' : ''}</span>
      </label>
      <p className="kh-script-storyboard__total" aria-live="polite">
        <strong>{formatScriptDuration(totalSeconds)}</strong> total · {sections.length.toString()} {sections.length === 1 ? 'section' : 'sections'}
        {showsPresentation ? ` · ${totalScenes.toString()} ${totalScenes === 1 ? 'slide' : 'slides'}` : ''}
      </p>
    </div>
    {error && <p className="kh-script-section__error" role="alert">{error}</p>}
    {visualErrors.length > 0 && <p className="kh-script-section__error" role="alert">{visualErrors[0]}</p>}
    {!sections.length ? <p className="kh-script-tools__hint" role="status">
      {ready ? 'No sections yet. Use Add section, or write the script in Write view.' : 'Loading the script…'}</p>
      : <ol className="kh-script-storyboard__cards">
        {cards.map(({ section, scenes, words, seconds }, index) => {
          const sectionLocked = scriptSectionLocked(section);
          const offset = offsets[index] ?? 0;
          const title = blockText(section.content).trim() || 'Untitled section';
          const drop = dropTarget?.id === section.id ? dropTarget : null;
          return <li key={section.id} data-section-id={section.id}
            className={['kh-script-storyboard__card', sectionLocked ? 'kh-script-storyboard__card--locked' : '',
              dragging === section.id ? 'kh-script-storyboard__card--dragging' : '',
              drop ? `kh-script-storyboard__card--drop-${drop.after ? 'after' : 'before'}` : ''].filter(Boolean).join(' ')}
            onDragOver={event => {
              if (!dragging || dragging === section.id) return;
              event.preventDefault();
              const box = event.currentTarget.getBoundingClientRect();
              setDropTarget({ id: section.id, after: event.clientY > box.top + box.height / 2 });
            }}
            onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(null); }}
            onDrop={event => {
              event.preventDefault();
              const id = event.dataTransfer.getData('application/x-athena-script-section') || dragging;
              if (id && drop) move(id, section.id, drop.after);
              setDragging(null); setDropTarget(null);
            }}>
            <div className="kh-script-storyboard__card-header">
              <span className="kh-script-storyboard__handle" draggable={!locked} role="img" aria-label="Drag to reorder"
                title={locked ? undefined : 'Drag to reorder'}
                onDragStart={event => {
                  event.dataTransfer.setData('application/x-athena-script-section', section.id);
                  event.dataTransfer.effectAllowed = 'move';
                  setDragging(section.id);
                }}
                onDragEnd={() => { setDragging(null); setDropTarget(null); }}><Draggable size={16} aria-hidden="true" /></span>
              <span className="kh-script-storyboard__index">{(index + 1).toString()}</span>
              <h3 className="kh-script-storyboard__title">{title}</h3>
              <span className="kh-script-storyboard__meta">{words.toString()} {words === 1 ? 'word' : 'words'} · {formatScriptDuration(seconds)}</span>
              <div className="kh-script-storyboard__actions">
                <button type="button" className="kh-btn-ghost" aria-label={`Move “${title}” up`} title="Move up"
                  disabled={locked || index === 0} onClick={() => { const target = sections[index - 1]; if (target) move(section.id, target.id, false); }}>
                  <ArrowUp size={16} aria-hidden="true" /></button>
                <button type="button" className="kh-btn-ghost" aria-label={`Move “${title}” down`} title="Move down"
                  disabled={locked || index === sections.length - 1} onClick={() => { const target = sections[index + 1]; if (target) move(section.id, target.id, true); }}>
                  <ArrowDown size={16} aria-hidden="true" /></button>
                {showsPresentation && <>
                  <button type="button" className="kh-btn-ghost" aria-label={`Regenerate visuals for “${title}”`}
                    title={sectionLocked ? 'Unlock this section to regenerate its visuals' : designing ? 'Ariadne is designing visuals…' : 'Regenerate visuals'}
                    disabled={locked || sectionLocked || designing} aria-busy={designing}
                    onClick={() => { regenerate(theme, section.id); }}><Renew size={16} aria-hidden="true" /></button>
                  <button type="button" className="kh-btn-ghost kh-script-storyboard__lock" aria-label={`Lock visuals for “${title}”`} aria-pressed={sectionLocked}
                    title={sectionLocked ? 'Locked: regeneration and theme changes skip this section' : 'Lock these visuals'}
                    disabled={locked} onClick={() => { toggleLock(section); }}>
                    {sectionLocked ? <Locked size={16} aria-hidden="true" /> : <Unlocked size={16} aria-hidden="true" />}</button>
                </>}
              </div>
            </div>
            {showsPresentation && (scenes.length
              ? <div className="kh-script-storyboard__thumbs">
                {scenes.map((scene, position) => <SceneThumbnail key={scene.id} scene={scene} page={offset + position + 1}
                  total={totalScenes} title={pageContext?.title ?? ''} />)}
              </div>
              : <p className="kh-script-tools__hint">No visuals yet{sectionLocked ? '. Unlock this section to generate them.' : '. Regenerate to have Ariadne design them.'}</p>)}
            <div className="kh-script-storyboard__body">
              {section.children.map(child => plainParagraph(child)
                ? <NarrationParagraph key={child.id} editor={editor} block={child} disabled={locked} onError={setError} />
                : <div key={child.id} className="kh-script-storyboard__formatted">
                  <p>{blockText(child.content) || ' '}</p>
                  <button type="button" className="kh-btn-ghost" onClick={() => { onEditInWrite(child.id); }}>
                    <Edit size={16} aria-hidden="true" /> Edit in Write</button>
                </div>)}
            </div>
          </li>;
        })}
      </ol>}
  </section>;
}
