import React from 'react';
import { defaultBlockSpecs, type BlockSpec } from '@blocknote/core';
import { createReactBlockSpec } from '@blocknote/react';
import { confirmDialog } from '../services/appDialogs';
import { requiredPromptGuidance, type WebPromptId } from '../services/promptGuidance';
import { preserveScriptSelection } from './scriptSectionSelection';
import { ScriptVisualPreview } from '../features/autocue/ScriptVisualPreview';
import { scriptKind, scriptKindShows } from '../../../knowledge-hub-backend/src/utils/scriptSections';
import { useAthenaContext } from '../context/AthenaContext';
import { getActiveNoteId } from '../utils/activeBlockNoteEditor';
import { readSectionVisuals, type VisualScriptBlock } from '../../../knowledge-hub-backend/src/utils/scriptVisuals';
import { readScriptDemo, scriptAppDemoFromPhrases, scriptDemoFromPhrases, scriptNavigationFromPhrase, scriptWalkthroughFromPhrases, TURNAROUND_ROUTES, type ScriptAppDemo, type ScriptDemo, type TurnaroundRoute } from '../../../knowledge-hub-backend/src/utils/scriptDemo';
import { appDemoActionLabel, sequenceAction, validateScriptAppDemo, type DemoManifest } from '../../../knowledge-hub-backend/src/utils/scriptDemoPackage';
import { useDemoManifest } from './demoManifestContext';
import { parseScriptDirection, SCRIPT_DIRECTION_LIMIT } from '../../../knowledge-hub-backend/src/utils/scriptDirections';

type HeadingProps = Omit<typeof defaultBlockSpecs.heading.config.propSchema, 'isToggleable'> & {
  isToggleable: NonNullable<typeof defaultBlockSpecs.heading.config.propSchema.isToggleable>;
};
const nativeHeading = defaultBlockSpecs.heading as BlockSpec<'heading', HeadingProps, 'inline'>;
const config = { ...nativeHeading.config, propSchema: { ...nativeHeading.config.propSchema,
  scriptSection: { default: false }, scriptDirection: { default: '' }, scriptVisuals: { default: '' }, scriptDemo: { default: '' }, scriptKind: { default: '' },
  scriptTheme: { default: '' }, scriptLocked: { default: false }, scriptPace: { default: 0 } } } as const;

const DEMO_LABELS = ['Open Scope list', 'Select Jobs', 'Open first job'];
const PILOT_PHRASES = ['Scope list', 'Jobs tab', 'Open one job'];

function AppWalkthroughCues({ plan, manifest, disabled, save, ask }: {
  plan: ScriptAppDemo; manifest: DemoManifest; disabled: boolean; save: (phrases: string[]) => void; ask: () => void;
}): React.JSX.Element {
  const [phrases, setPhrases] = React.useState(() => plan.actions.map(action => action.cue.quote));
  return <section className="kh-script-demo" contentEditable={false} aria-label={`${manifest.app.name} walkthrough actions`}>
    <div className="kh-script-demo__header"><strong>{manifest.app.name} walkthrough</strong>
      <button type="button" disabled={disabled} onClick={ask}>Ask Athena to adjust</button></div>
    <p>Each action runs in the {manifest.app.name} demo window when the prompter reaches its phrase. {manifest.targets.some(target => target.kind === 'button')
      ? 'It points, hovers, opens links, tabs and panels, closes notices, types and chooses declared values, and clicks the buttons the manifest declares, which can change the application\'s data. It never submits a form.'
      : 'It only points, hovers, opens links, tabs and panels, closes notices, and types or chooses declared values. It never submits anything.'}</p>
    {plan.actions.map((action, index) => <label key={index}>
      {index + 1}. {appDemoActionLabel(manifest, action)}
      {action.note && <span className="kh-script-demo__note">On screen: {action.note}</span>}
      <input value={phrases[index] ?? ''} maxLength={300} disabled={disabled} onChange={event => {
        const next = [...phrases]; next[index] = event.target.value; setPhrases(next);
      }} />
    </label>)}
    <button type="button" disabled={disabled || phrases.some(phrase => !phrase.trim())} onClick={() => save(phrases)}>Save walkthrough phrases</button>
  </section>;
}

function WalkthroughCues({ plan, disabled, save, ask }: {
  plan: Extract<ScriptDemo, { version: 3 }>; disabled: boolean; save: (phrases: string[]) => void; ask: () => void;
}): React.JSX.Element {
  const [phrases, setPhrases] = React.useState(() => plan.actions.map(action => action.cue.quote));
  return <section className="kh-script-demo" contentEditable={false} aria-label="Read-only walkthrough actions">
    <div className="kh-script-demo__header"><strong>Read-only walkthrough</strong>
      <button type="button" disabled={disabled} onClick={ask}>Ask Athena to adjust</button></div>
    <p>Scrolls, points and opens the specified content at these spoken phrases. Uses one linked work-order/job pair throughout; never records decisions or runs agents.</p>
    {plan.actions.map((action, index) => <label key={index}>
      {index + 1}. {action.action === 'navigate' ? `Open ${TURNAROUND_ROUTES[action.route].label}` : action.target.replace(/-/g, ' ')}
      {action.action === 'inspect' && action.selection && `: ${action.selection.jobId} / ${action.selection.workOrderId}`}
      <input value={phrases[index] ?? ''} maxLength={300} disabled={disabled} onChange={event => {
        const next = [...phrases]; next[index] = event.target.value; setPhrases(next);
      }} />
    </label>)}
    <button type="button" disabled={disabled || phrases.some(phrase => !phrase.trim())} onClick={() => save(phrases)}>Save walkthrough phrases</button>
  </section>;
}

function DemoCues({ plan, disabled, save, ask }: {
  plan: Extract<ScriptDemo, { version: 1 }>; disabled: boolean; save: (phrases: string[]) => void; ask: () => void;
}): React.JSX.Element {
  const [phrases, setPhrases] = React.useState(() => plan.actions.map(action => action.cue.quote));
  return <section className="kh-script-demo" contentEditable={false} aria-label="Turnaround demo cues">
    <div className="kh-script-demo__header"><strong>Turnaround demo</strong>
      <button type="button" onClick={ask}>Ask Athena to adjust</button></div>
    <p>Each action follows its phrase in the spoken script.</p>
    {phrases.map((phrase, index) => <label key={DEMO_LABELS[index]}>{DEMO_LABELS[index]}
      <input value={phrase} disabled={disabled} onChange={event => {
        const next = [...phrases]; next[index] = event.target.value; setPhrases(next);
      }} />
    </label>)}
    <button type="button" disabled={disabled} onClick={() => save(phrases)}>Save demo phrases</button>
  </section>;
}

function NavigationCue({ section, plan, disabled, save, ask }: {
  section: VisualScriptBlock; plan: Extract<ScriptDemo, { version: 2 }> | null;
  disabled: boolean; save: (route: TurnaroundRoute, phrase: string) => void; ask: () => void;
}): React.JSX.Element {
  const savedRoute = plan?.actions[0]?.route ?? '';
  const savedPhrase = plan?.actions[0]?.cue.quote ?? '';
  const [route, setRoute] = React.useState<string>(savedRoute);
  const [phrase, setPhrase] = React.useState(savedPhrase);
  const [previous, setPrevious] = React.useState(() => ({ id: section.id, source: plan?.source, route: savedRoute, phrase: savedPhrase }));
  if (previous.id !== section.id || previous.source !== plan?.source || previous.route !== savedRoute || previous.phrase !== savedPhrase) {
    setPrevious({ id: section.id, source: plan?.source, route: savedRoute, phrase: savedPhrase });
    setRoute(savedRoute);
    setPhrase(savedPhrase);
  }
  const id = React.useId();
  return <section className="kh-script-demo" contentEditable={false} aria-label="Screen navigation cue">
    <div className="kh-script-demo__header"><strong>Screen navigation</strong>
      <button type="button" disabled={disabled} onClick={ask}>Ask Athena to adjust</button></div>
    <p>Opens an allowlisted Turnaround screen after the exact spoken phrase. Sections without a saved cue remain manual.</p>
    <label htmlFor={`${id}-route`}>Screen</label>
    <select id={`${id}-route`} value={route} disabled={disabled} onChange={event => { setRoute(event.target.value); }}>
      <option value="">Choose a screen</option>
      {Object.entries(TURNAROUND_ROUTES).map(([key, value]) => <option key={key} value={key}>{value.label}</option>)}
    </select>
    <label htmlFor={`${id}-phrase`}>Exact spoken phrase</label>
    <input id={`${id}-phrase`} value={phrase} maxLength={300} disabled={disabled} onChange={event => { setPhrase(event.target.value); }} />
    <button type="button" disabled={disabled || !route || !phrase.trim()} onClick={() => save(route as TurnaroundRoute, phrase)}>Save navigation cue</button>
  </section>;
}

const sectionHeading = createReactBlockSpec(config, {
  render: function ScriptSectionHeading({ block, editor, contentRef }) {
    const [, refreshOrder] = React.useReducer((value: number) => value + 1, 0);
    const { openAthena, pageContext } = useAthenaContext();
    const manifest = useDemoManifest();
    React.useEffect(() => editor.onChange(() => { refreshOrder(); window.dispatchEvent(new Event('athena:script-visual-context')); }), [editor]);
    const siblings = editor.document.filter(item => item.type === 'heading' && item.props.scriptSection);
    const index = siblings.findIndex(item => item.id === block.id);
    const shows = scriptKindShows(scriptKind(editor.document));
    const [error, setError] = React.useState<string | null>(null);
    const promptRequest = React.useRef(0);
    React.useEffect(() => () => { promptRequest.current += 1; }, []);
    let pageOffset = 0;
    let totalScenes = 0;
    let visualError: string | null = null;
    let demo: ScriptDemo | null = null;
    let demoError: string | null = null;
    try { demo = readScriptDemo(block); }
    catch (err) { demoError = err instanceof Error ? err.message : 'Demo cues could not be read.'; }
    try {
      for (const [position, section] of siblings.entries()) {
        const count = readSectionVisuals(section)?.scenes.length ?? 0;
        if (position < index) pageOffset += count;
        totalScenes += count;
      }
    } catch (err) { visualError = err instanceof Error ? err.message : 'Presentation numbering could not be read.'; }
    const perform = (operation: () => void): void => {
      try {
        if (!editor.isEditable) throw new Error('Wait for the current note operation to finish before changing this section.');
        operation(); setError(null);
      }
      catch (err) { setError(err instanceof Error ? err.message : 'Could not change this section.'); }
    };
    const askWithGuidance = (id: WebPromptId, vars: Record<string, string>, inputExpected: boolean): void => {
      const noteId = getActiveNoteId();
      const context = pageContext;
      if (!noteId || !context || context.id !== noteId) {
        setError('Reopen the script before asking Athena about this section.');
        return;
      }
      const request = ++promptRequest.current;
      const section = JSON.stringify(editor.getBlock(block.id));
      void requiredPromptGuidance(id, vars).then(prompt => {
        if (request !== promptRequest.current) return;
        if (getActiveNoteId() !== noteId || JSON.stringify(editor.getBlock(block.id)) !== section) {
          setError('The script section changed while preparing the question. Review it and try again.');
          return;
        }
        openAthena(inputExpected ? `${prompt} ` : prompt, context);
      }).catch((err: unknown) => {
        if (request === promptRequest.current) setError(err instanceof Error ? err.message : 'Could not prepare the Athena question.');
      });
    };
    const move = (offset: number): void => perform(() => {
      const current = editor.document.filter(item => item.type === 'heading' && item.props.scriptSection);
      const from = current.findIndex(item => item.id === block.id);
      const section = current[from];
      const target = current[from + offset];
      if (!section || !target) throw new Error('The section order changed. Try again.');
      editor.transact(transaction => {
        preserveScriptSelection(transaction, () => {
          editor.removeBlocks([block.id]);
          editor.insertBlocks([section], target.id, offset < 0 ? 'before' : 'after');
        });
      });
    });
    return <div className="kh-script-section">
      <div className="kh-script-section__actions" contentEditable={false}>
        <span>Section {index + 1}</span>
        <button type="button" disabled={!editor.isEditable || index <= 0} onClick={() => move(-1)} aria-label="Move section up">Move up</button>
        <button type="button" disabled={!editor.isEditable || index < 0 || index === siblings.length - 1} onClick={() => move(1)} aria-label="Move section down">Move down</button>
        <button type="button" disabled={!editor.isEditable} onClick={() => {
          void confirmDialog('Remove this section and its spoken text? You can undo this change.', {
            title: 'Remove script section', confirmLabel: 'Remove', tone: 'danger',
          }).then(confirmed => {
            if (confirmed) perform(() => {
              const current = editor.getBlock(block.id);
              if (!current) throw new Error('This section is no longer available.');
              if (JSON.stringify(current) !== JSON.stringify(block)) throw new Error('This section changed while confirming. Review it before removing.');
              editor.removeBlocks([block.id]);
            });
          }).catch(err => { setError(err instanceof Error ? err.message : 'Could not confirm removal.'); });
        }}>Remove</button>
      </div>
      <div className="kh-script-section__title" ref={contentRef} role="textbox" aria-label="Section title (not spoken)" />
      <section className="kh-script-directions" contentEditable={false} aria-label="Presenter directions">
        <label htmlFor={`script-directions-${block.id}`}>Presenter directions (not spoken)
          <textarea id={`script-directions-${block.id}`} value={block.props.scriptDirection} maxLength={SCRIPT_DIRECTION_LIMIT}
            disabled={!editor.isEditable} onChange={event => {
              const direction = event.target.value;
              perform(() => {
                const current = editor.getBlock(block.id);
                if (!current || current.props.scriptDirection !== block.props.scriptDirection) {
                  throw new Error('Presenter directions changed. Review the current text before editing.');
                }
                editor.updateBlock(current, { props: { ...current.props, scriptDirection: parseScriptDirection(direction) } });
              });
            }} />
        </label>
        <div className="kh-script-directions__footer">
          <span>{block.props.scriptDirection.length.toLocaleString('en-GB')} / {SCRIPT_DIRECTION_LIMIT.toLocaleString('en-GB')} characters · autosaved with the note · excluded from the teleprompter</span>
        </div>
      </section>
      {shows.presentation && <ScriptVisualPreview section={block} presentationTitle={pageContext?.title ?? ''} pageOffset={pageOffset} totalScenes={totalScenes} ask={sceneId => {
        const noteId = getActiveNoteId();
        if (!noteId || !pageContext || pageContext.id !== noteId) { setError('Reopen the script before asking Athena to change its visuals.'); return; }
        askWithGuidance(block.props.scriptVisuals ? 'script-visuals-update' : 'script-visuals-create',
          { sectionId: block.id, scene: sceneId ? `, scene ${sceneId}` : '' }, !!block.props.scriptVisuals);
      }} />}
      {shows.demo && manifest && (demo?.version === 4 ? <AppWalkthroughCues key={block.props.scriptDemo} plan={demo} manifest={manifest} disabled={!editor.isEditable} save={phrases => perform(() => {
        const current = editor.getBlock(block.id);
        if (!current || current.props.scriptDemo !== block.props.scriptDemo) throw new Error('Walkthrough actions changed. Review them before saving.');
        const updated = scriptAppDemoFromPhrases(current, manifest.app.id, demo.actions.map((action, index) => ({ ...sequenceAction(action),
          ...(action.note !== undefined ? { note: action.note } : {}), phrase: phrases[index] })));
        const sections = editor.document.filter(item => item.type === 'heading' && item.props.scriptSection) as VisualScriptBlock[];
        validateScriptAppDemo(manifest, sections, { sectionId: current.id, actions: updated.actions });
        editor.updateBlock(current, { props: { ...current.props, scriptDemo: JSON.stringify(updated) } });
      })} ask={() => {
        const noteId = getActiveNoteId();
        if (!noteId || !pageContext || pageContext.id !== noteId) { setError('Reopen the script before asking Athena to adjust its walkthrough.'); return; }
        askWithGuidance('script-app-walkthrough-adjust', { appName: manifest.app.name, sectionId: block.id }, true);
      }} /> : <section className="kh-script-demo" contentEditable={false} aria-label={`${manifest.app.name} walkthrough`}>
        <div className="kh-script-demo__header"><strong>{manifest.app.name} walkthrough</strong>
          <button type="button" disabled={!editor.isEditable || !!demoError} onClick={() => {
            const noteId = getActiveNoteId();
            if (!noteId || !pageContext || pageContext.id !== noteId) { setError('Reopen the script before asking Athena to add walkthrough actions.'); return; }
            askWithGuidance('script-app-walkthrough-add', { appName: manifest.app.name, sectionId: block.id }, true);
          }}>Ask Athena to add actions</button></div>
        <p>{demo ? 'This section has Turnaround cues, which cannot run in an imported application demo. Ask Athena to replace them.'
          : `No walkthrough actions in this section. The ${manifest.app.name} demo stays where it is while this section is read.`}</p>
      </section>)}
      {shows.demo && !manifest && (demo?.version === 4 ? <p className="kh-script-section__error" role="alert" contentEditable={false}>
        This section has application walkthrough actions, but this Script has no imported demo manifest. Import the demo package again to present it.</p>
      : demo?.version === 3 ? <WalkthroughCues key={block.props.scriptDemo} plan={demo} disabled={!editor.isEditable} save={phrases => perform(() => {
        const current = editor.getBlock(block.id);
        if (!current || current.props.scriptDemo !== block.props.scriptDemo) throw new Error('Walkthrough actions changed. Review them before saving.');
        const actions = demo.actions.map((action, index) => ({ ...action, phrase: phrases[index] }));
        editor.updateBlock(current, { props: { ...current.props, scriptDemo: JSON.stringify(scriptWalkthroughFromPhrases(current, actions)) } });
      })} ask={() => {
        const noteId = getActiveNoteId();
        if (!noteId || !pageContext || pageContext.id !== noteId) { setError('Reopen the script before asking Athena to adjust its walkthrough.'); return; }
        askWithGuidance('script-walkthrough-adjust', { sectionId: block.id }, true);
      }} /> : demo?.version === 1 ? <DemoCues key={block.props.scriptDemo} plan={demo} disabled={!editor.isEditable} save={phrases => perform(() => {
        const current = editor.getBlock(block.id);
        if (!current || current.props.scriptDemo !== block.props.scriptDemo) throw new Error('Demo cues changed. Review them before saving again.');
        editor.updateBlock(current, { props: { ...current.props, scriptDemo: JSON.stringify(scriptDemoFromPhrases(current, phrases)) } });
      })} ask={() => {
        const noteId = getActiveNoteId();
        if (!noteId || !pageContext || pageContext.id !== noteId) { setError('Reopen the script before asking Athena to adjust its demo.'); return; }
        askWithGuidance('script-demo-adjust', { sectionId: block.id }, true);
      }} /> : <NavigationCue key={block.props.scriptDemo ?? block.id} section={block} plan={demo?.version === 2 ? demo : null}
        disabled={!editor.isEditable || !!demoError} save={(route, phrase) => perform(() => {
          const current = editor.getBlock(block.id);
          if (!current || current.props.scriptDemo !== block.props.scriptDemo) throw new Error('Screen navigation changed. Review the current cue before saving.');
          editor.updateBlock(current, { props: { ...current.props, scriptDemo: JSON.stringify(scriptNavigationFromPhrase(current, route, phrase)) } });
        })} ask={() => {
          const noteId = getActiveNoteId();
          if (!noteId || !pageContext || pageContext.id !== noteId) { setError('Reopen the script before asking Athena to adjust its navigation.'); return; }
          askWithGuidance('script-navigation-adjust', { sectionId: block.id }, true);
        }} />)}
      {shows.demo && !manifest && !demo && <section className="kh-script-demo" contentEditable={false} aria-label="Turnaround pilot cues">
        <div className="kh-script-demo__header"><strong>Turnaround demo</strong>
          <button type="button" disabled={!editor.isEditable || !!demoError} onClick={() => perform(() => {
            const current = editor.getBlock(block.id);
            if (!current || current.props.scriptDemo) throw new Error('Demo cues changed. Review them before setting up.');
            editor.updateBlock(current, { props: { ...current.props, scriptDemo: JSON.stringify(scriptDemoFromPhrases(current, PILOT_PHRASES)) } });
          })}>Set up pilot demo cues</button></div>
        <p>Link the pilot’s three read-only actions to this section’s spoken phrases.</p>
      </section>}
      {demoError && <p className="kh-script-section__error" role="alert" contentEditable={false}>{demoError}</p>}
      {visualError && <p className="kh-script-section__error" role="alert" contentEditable={false}>{visualError}</p>}
      {error && <p className="kh-script-section__error" role="alert" contentEditable={false}>{error}</p>}
    </div>;
  },
})();

type ScriptHeadingSpec = BlockSpec<'heading', typeof config.propSchema, 'inline'>;
type ScriptHeadingRender = NonNullable<ScriptHeadingSpec['implementation']['render']>;
type ScriptHeadingBlock = Parameters<ScriptHeadingRender>[0];
const nativeHeadingImplementation = nativeHeading.implementation as unknown as ScriptHeadingSpec['implementation'];
const renderNativeHeading = nativeHeadingImplementation.render;
const renderSectionHeading = sectionHeading.implementation.render as unknown as ScriptHeadingRender;
const exportNativeHeading = nativeHeadingImplementation.toExternalHTML;
if (!renderNativeHeading || !exportNativeHeading) throw new Error('The native heading renderer is unavailable.');

// The native wrapper validates every prop against the native heading schema and
// throws on any other prop, so it receives only the props that schema defines.
const nativePropNames = new Set(Object.keys(nativeHeading.config.propSchema));
const nativeBlock = (block: ScriptHeadingBlock): ScriptHeadingBlock => ({
  ...block,
  props: Object.fromEntries(Object.entries(block.props).filter(([name]) => nativePropNames.has(name))) as ScriptHeadingBlock['props'],
});

export const scriptHeadingSpec: ScriptHeadingSpec = {
  config,
  implementation: {
    ...nativeHeadingImplementation,
    render(block, editor) {
      return block.props.scriptSection
        ? renderSectionHeading.call(this, block, editor)
        : renderNativeHeading.call(this, nativeBlock(block), editor);
    },
    toExternalHTML(block, editor, context) {
      const output = exportNativeHeading.call(this, nativeBlock(block), editor, context);
      if (!output) throw new Error('Could not export this script section heading.');
      return output;
    },
  },
  ...(nativeHeading.extensions && { extensions: nativeHeading.extensions }),
};
