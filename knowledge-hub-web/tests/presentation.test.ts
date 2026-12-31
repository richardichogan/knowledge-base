import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { appDemoNeedsControls, parsePresentationBrand, presentationScript, requiresVisualAssets, requiresVisualCraft, requiresVisualMotion } from '../src/features/autocue/presentationScript';
import { canSendVoiceInterruption, isVoiceExitRequest, submitVoiceTranscript, spokenReply } from '../src/services/voiceTranscript';
import { parseScriptBullets, scriptSentenceLines } from '../src/features/podcasts/scriptFormatting';
import { episodeScriptText } from '../src/types/podcastEpisodes';
import { scriptRichDocument, scriptRichText } from '../src/features/podcasts/scriptRichText';
import { scriptAnnotationRuns, scriptInlineContent, scriptReadingText, spokenScriptText } from '../../knowledge-hub-backend/src/podcasts/scriptAnnotations';
import { annotatedPresentation } from '../src/features/podcasts/scriptAnnotations';
import { SCRIPT_COLOUR_VALUES } from '../src/features/podcasts/scriptRichText';
import { FREEFORM_HTML_LIMIT, freeformHtmlText, parseFreeformHtml } from '../../knowledge-hub-backend/src/utils/freeformHtml';
import { parseScriptVisuals, parseVisualArtwork, parseVisualComposition, scriptThemeOf, scriptVisualSource, visualSourceCurrent, VISUAL_ASSET_IDS, VISUAL_GRAMMAR, VISUAL_ICON_IDS, type VisualScriptBlock } from '../../knowledge-hub-backend/src/utils/scriptVisuals';
import { PRESENTATION_ASSET_IDS, parsePresentationAppDemo, parsePresentationVisuals, parsePresentationDemo } from '../../athena-desktop/src/elgatoProtocol';
import { parseScriptDemo, scriptDemoFromPhrases, scriptWalkthroughFromPhrases } from '../../knowledge-hub-backend/src/utils/scriptDemo';
import { buildDemoPackageNote } from '../../knowledge-hub-backend/src/utils/scriptDemoPackage';
import { strToU8, zipSync } from 'fflate';
import { readDemoPackageZip } from '../src/notes/demoPackageZip';
import { parseVisualDeck, visualDeckText } from '../../knowledge-hub-backend/src/utils/visualDeck';
import { evenColumns } from '../../athena-desktop/assets/visualDeck.js';
import { chosenScriptTheme, scriptKind, scriptKindShows } from '../../knowledge-hub-backend/src/utils/scriptSections';
import { VISUAL_ASSETS } from '../../athena-desktop/assets/visualAssets.js';
import { desktopVisualIssue, openPresentationVisuals, presentedVisualIssue, recordPresentedVisuals, visualAssetsIssue, visualBrandingIssue } from '../src/features/autocue/presentedVisuals';

test('opening browser visuals waits for presentation startup and checks the newly saved snapshot', async () => {
  const calls: string[] = [];
  let ready = false;
  recordPresentedVisuals('script', 'Old snapshot was stale');
  await openPresentationVisuals(async () => {
    calls.push('save and start');
    await Promise.resolve();
    ready = true;
    recordPresentedVisuals('script', null);
  }, () => presentedVisualIssue('script'), async () => {
    assert.ok(ready, 'The presentation must be ready before invoking presentation:visuals');
    calls.push('open visuals');
  });
  assert.deepEqual(calls, ['save and start', 'open visuals']);
});

test('opening visuals reports real startup, visual validation and browser failures without proceeding', async () => {
  let opened = false;
  const open = async (): Promise<void> => { opened = true; };
  await assert.rejects(openPresentationVisuals(async () => { throw new Error('Save failed'); },
    () => null, open), /Save failed/);
  assert.equal(opened, false);
  await assert.rejects(openPresentationVisuals(async () => {}, () => 'Visual cue is stale', open), /Visual cue is stale/);
  assert.equal(opened, false);
  await assert.rejects(openPresentationVisuals(async () => {}, () => null,
    async () => { throw new Error('Browser launch failed'); }), /Browser launch failed/);
});

test('both browser visuals controls start presenting rather than require an existing output', async () => {
  const tools = await readFile(new URL('../src/notes/ScriptTools.tsx', import.meta.url), 'utf8');
  const notes = await readFile(new URL('../src/notes/NotesPage.tsx', import.meta.url), 'utf8');
  const presenter = await readFile(new URL('../src/features/autocue/Presenter.tsx', import.meta.url), 'utf8');
  assert.match(tools, /void onOpenVisuals\(\)\.catch/);
  assert.match(notes, /openPresentationVisuals\(presentNote,/);
  assert.match(notes, /onOpenVisuals=\{openVisualsHandler\}/);
  assert.match(presenter, /openPresentationVisuals\(startPresentation,/);
  assert.doesNotMatch(presenter, /disabled=\{busy \|\| !connected \|\| !desktop.openVisuals\}/);
  assert.doesNotMatch(presenter, /disabled=\{[^}]*!desktop\.openVisuals/);
  assert.match(presenter, /Update Athena Desktop to open browser visuals/);
});

test('layered compositions preserve semantic links and reject unsafe geometry and impossible reveal order', () => {
  const node = { id: 'worker', kind: 'panel', x: 100, y: 300, width: 320, height: 240,
    label: 'Worker', detail: '', icon: 'worker', tone: 'teal', reveal: 0 };
  const composition = { label: '', imagePrompt: '', nodes: [node, { ...node, id: 'owner', x: 1000, reveal: 2 }],
    links: [{ from: 'worker', to: 'owner', label: 'Exception', tone: 'warning', reveal: 2, style: 'solid' }] };
  assert.deepEqual(parseVisualComposition(composition, 2), composition);
  assert.throws(() => parseVisualComposition({ ...composition, nodes: [{ ...node, width: 1500 }] }, 2), /geometry|area/);
  assert.throws(() => parseVisualComposition({ ...composition, nodes: [{ ...node, x: NaN }] }, 2), /geometry/);
  assert.throws(() => parseVisualComposition({ ...composition, nodes: [{ ...node, kind: 'html' }] }, 2), /node/);
  assert.throws(() => parseVisualComposition({ ...composition, nodes: [node, node] }, 2), /unique/);
  assert.throws(() => parseVisualComposition({ ...composition, links: [{ ...composition.links[0], reveal: 1 }] }, 2), /endpoints/);
  assert.throws(() => parseVisualComposition(composition, 1), /reveal/);
});

test('visual motion is typed, reversible by reveal index and backward compatible with existing compositions', () => {
  const node = { id: 'worker', kind: 'icon', x: 100, y: 300, width: 340, height: 240,
    label: 'Delegated work', detail: '', icon: 'worker', tone: 'teal', reveal: 0 };
  const base = { label: 'Workforce', imagePrompt: '', nodes: [node, { ...node, id: 'owner', x: 1000, reveal: 1 }],
    links: [{ from: 'worker', to: 'owner', label: 'Exception', tone: 'warning', reveal: 1, style: 'solid' }] };
  for (const entrance of ['fade', 'rise', 'left', 'right', 'scale', 'wipe']) {
    for (const emphasis of ['highlight', 'underline', 'strike']) {
      const composition = { ...base, nodes: [{ ...node, entrance, emphasis }, base.nodes[1]],
        links: [{ ...base.links[0], route: 'arc', motion: 'flow', fromPort: 'right', toPort: 'top' }] };
      assert.deepEqual(parseVisualComposition(composition, 1), composition);
    }
  }
  assert.deepEqual(parseVisualComposition(base, 1), base);
  assert.throws(() => parseVisualComposition({ ...base, nodes: [{ ...node, entrance: 'url(secret)' }] }, 1), /entrance/);
  assert.throws(() => parseVisualComposition({ ...base, nodes: [{ ...node, emphasis: 'html' }] }, 1), /emphasis/);
  assert.throws(() => parseVisualComposition({ ...base, links: [{ ...base.links[0], motion: 'forever' }] }, 1), /motion/);
  assert.throws(() => parseVisualComposition({ ...base, links: [{ ...base.links[0], route: 'javascript:run()' }] }, 1), /route/);
  assert.throws(() => parseVisualComposition({ ...base, links: [{ ...base.links[0], fromPort: 'middle' }] }, 1), /port/);
  assert.throws(() => parseVisualComposition({ ...base, links: [{ ...base.links[0], fromPort: ['right'] }] }, 1), /port/);
  assert.throws(() => parseVisualComposition({ ...base, links: [{ ...base.links[0], toPort: 'url(secret)' }] }, 1), /port/);
});

test('static header treatments and typographic titles round-trip without mixing images with animated subjects', () => {
  const section: VisualScriptBlock = { id: 'section', type: 'heading', props: { scriptSection: true }, children: [
    { id: 'spoken', type: 'paragraph', content: [{ text: 'Introduce responsible delegation.' }] },
  ] };
  const composition = { label: 'Delegation', imagePrompt: '', nodes: [], links: [] };
  const title = { id: 'opening', template: 'title', title: 'Responsibility stays human', subtitle: '',
    imageUrl: '', imageAlt: '', cue: { blockId: 'spoken', quote: '' }, items: [], composition };
  const pack = { version: 1, source: scriptVisualSource(section), scenes: [title] };
  assert.deepEqual(parseScriptVisuals(pack, section).scenes[0]?.composition, composition);
  assert.throws(() => parseVisualComposition(composition, 0), /nodes/);
  assert.throws(() => parseVisualComposition(composition, 1, true), /title-only/);
  for (const imageTreatment of ['full', 'blend']) {
    const header = { ...title, imageUrl: 'https://images.example/header.png', imageAlt: 'A clear responsibility boundary',
      composition: { ...composition, imageTreatment } };
    const stored = { ...pack, scenes: [header] };
    assert.deepEqual(parseScriptVisuals(stored, section).scenes[0]?.composition, header.composition);
    section.props!['scriptVisuals'] = JSON.stringify(stored);
    const result = presentationScript(JSON.stringify([section]), { script: true });
    assert.deepEqual(result.visuals[0]?.composition, header.composition);
    assert.equal(requiresVisualCraft(result.visuals), true);
    assert.throws(() => parseScriptVisuals({ ...pack, scenes: [{ ...header, template: 'concept' }] }, section), /header|image/i);
    assert.throws(() => parseScriptVisuals({ ...pack, scenes: [{ ...header, imageUrl: '' }] }, section), /image/i);
    assert.throws(() => parseScriptVisuals({ ...pack, scenes: [{ ...header, items: [
      { label: 'Build', detail: '', cue: { blockId: 'spoken', quote: '' } },
    ] }] }, section), /header image/i);
  }
  section.props!['scriptVisuals'] = JSON.stringify(pack);
  assert.equal(requiresVisualCraft(presentationScript(JSON.stringify([section]), { script: true }).visuals), true);
  assert.throws(() => parseScriptVisuals({ ...pack, scenes: [{ ...title,
    composition: { ...composition, imageTreatment: 'inset' },
  }] }, section), /image/i);
});

test('closing brand mark survives saved script and presentation parsing without branding other scenes', () => {
  const section: VisualScriptBlock = { id: 'section', type: 'heading', props: { scriptSection: true }, children: [
    { id: 'spoken', type: 'paragraph', content: [{ type: 'text', text: 'Put your AI strategy to work.' }] },
  ] };
  const scene = { id: 'close', template: 'close', title: 'Put your AI strategy to work', subtitle: '',
    cue: { blockId: 'spoken', quote: '' }, items: [], imageUrl: '', imageAlt: '',
    brandMark: 'ibm-8bar', composition: { label: 'Start with your business', imagePrompt: '', nodes: [], links: [] } };
  const pack = { version: 1, source: scriptVisualSource(section), scenes: [scene] };
  assert.equal(parseScriptVisuals(pack, section).scenes[0]?.brandMark, 'ibm-8bar');
  section.props!['scriptVisuals'] = JSON.stringify(pack);
  const prepared = presentationScript(JSON.stringify([section]), { script: true });
  assert.equal(prepared.visualIssue, null);
  assert.equal(prepared.visuals[0]?.brandMark, 'ibm-8bar');
  assert.equal(visualBrandingIssue(prepared.visuals, true), null);
  assert.match(visualBrandingIssue(prepared.visuals, false)!, /Update Athena Desktop/);
  assert.equal(visualBrandingIssue([], false), null);
  assert.equal(parsePresentationVisuals(prepared.visuals, prepared.text.length)?.[0]?.brandMark, 'ibm-8bar');
  for (const brandMark of ['html', 'https://example.com/logo.svg', null]) {
    assert.throws(() => parseScriptVisuals({ ...pack, scenes: [{ ...scene, brandMark }] }), /brand mark/);
    assert.throws(() => parsePresentationVisuals([{ ...prepared.visuals[0], brandMark }], prepared.text.length), /brand mark/);
  }
  assert.throws(() => parseScriptVisuals({ ...pack, scenes: [{ ...scene, template: 'title' }] }), /brand mark/);
  assert.throws(() => parsePresentationVisuals([{ ...prepared.visuals[0], template: 'title' }], prepared.text.length), /brand mark/);
  const { brandMark: _mark, ...unbranded } = scene;
  assert.equal(parseScriptVisuals({ ...pack, scenes: [unbranded] }).scenes[0]?.brandMark, undefined);
});

test('a script shows only the areas of its kind: chosen in Script tools, otherwise what it already uses', () => {
  const section = (props: Record<string, unknown>): { type: string; props: Record<string, unknown> } => ({ type: 'heading', props: { scriptSection: true, ...props } });
  assert.equal(scriptKind([section({})]), 'plain');
  assert.equal(scriptKind([section({}), section({ scriptVisuals: '{}' })]), 'presentation');
  assert.equal(scriptKind([section({ scriptVisuals: '{}' }), section({ scriptDemo: '{}' })]), 'presentation-demo');
  // A chosen kind hides saved areas rather than deleting them, and an unknown value falls back to what the script uses.
  assert.equal(scriptKind([section({ scriptKind: 'plain', scriptVisuals: '{}', scriptDemo: '{}' })]), 'plain');
  assert.equal(scriptKind([section({ scriptKind: 'slides', scriptDemo: '{}' })]), 'demo');
  assert.deepEqual(scriptKindShows('demo'), { presentation: false, demo: true });
});

test('a script is in the theme chosen in Script tools; one whose slides predate that choice is in their theme', () => {
  const section = (props: Record<string, unknown>): VisualScriptBlock => ({ id: 'section', type: 'heading', props: { scriptSection: true, ...props }, children: [
    { id: 'spoken', type: 'paragraph', content: [{ type: 'text', text: 'Put your AI strategy to work.' }] },
  ] });
  const slides = (theme?: string): string => JSON.stringify({ version: 1, source: scriptVisualSource(section({})), scenes: [{
    id: 'open', template: 'title', title: 'Put your AI strategy to work', subtitle: '', cue: { blockId: 'spoken', quote: '' },
    items: [], imageUrl: '', imageAlt: '', ...(theme && { theme }), composition: { label: 'Opening', imagePrompt: '', nodes: [], links: [] } }] });
  assert.equal(chosenScriptTheme([section({})]), undefined);
  assert.equal(chosenScriptTheme([section({ scriptTheme: 'neon' }), section({ scriptTheme: 'imagine' })]), 'imagine', 'an unknown value is not a choice');
  assert.equal(scriptThemeOf([section({})]), 'carbon');
  assert.equal(scriptThemeOf([section({ scriptTheme: 'imagine' })]), 'imagine', 'chosen before any slides exist');
  assert.equal(scriptThemeOf([section({}), section({ scriptVisuals: slides('keynote') })]), 'keynote', 'slides designed before the choice was stored keep their theme');
  assert.equal(scriptThemeOf([section({ scriptTheme: 'imagine', scriptVisuals: slides() })]), 'imagine', 'the choice applies while slides from the previous theme await their redesign');
});

test('the Imagine visual theme is stored, presented and gated on a Desktop that can draw it', () => {
  const section: VisualScriptBlock = { id: 'section', type: 'heading', props: { scriptSection: true }, children: [
    { id: 'spoken', type: 'paragraph', content: [{ type: 'text', text: 'Put your AI strategy to work.' }] },
  ] };
  const scene = { id: 'open', template: 'title', title: 'Put your AI strategy to work', subtitle: '',
    cue: { blockId: 'spoken', quote: '' }, items: [], imageUrl: '', imageAlt: '', theme: 'imagine',
    composition: { label: 'Imagine Enterprise', imagePrompt: '', nodes: [], links: [] } };
  const pack = { version: 1, source: scriptVisualSource(section), scenes: [scene] };
  assert.equal(parseScriptVisuals(pack, section).scenes[0]?.theme, 'imagine');
  assert.throws(() => parseScriptVisuals({ ...pack, scenes: [{ ...scene, theme: 'light' }] }, section), /visual theme/);
  section.props!['scriptVisuals'] = JSON.stringify(pack);
  const prepared = presentationScript(JSON.stringify([section]), { script: true });
  assert.equal(parsePresentationVisuals(prepared.visuals, prepared.text.length)?.[0]?.theme, 'imagine');
  assert.throws(() => parsePresentationVisuals([{ ...prepared.visuals[0], theme: 'light' }], prepared.text.length), /visual theme/);
  const current = { scriptVisuals: true, scriptVisualCompositions: true, scriptVisualMotion: true, scriptVisualCraft: true, scriptVisualThemes: true };
  assert.match(desktopVisualIssue(prepared.visuals, current)!, /Imagine visual theme/);
  assert.equal(desktopVisualIssue(prepared.visuals, { ...current, scriptVisualImagineTheme: true }), null);
});

test('a grid of equal items never leaves a part-filled row', () => {
  for (let count = 1; count <= 10; count++) {
    const columns = evenColumns(count);
    assert.equal(count % columns, 0, `${count} items in ${columns} columns`);
  }
  assert.deepEqual([3, 4, 5, 6, 8, 9].map(evenColumns), [3, 4, 5, 3, 4, 3]);
});

test('a brand pack carries only plain artwork data', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  const pack = { closingMark: '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1"/></svg>', closingMarkAlt: 'Mark', lockup: png,
    copyright: '\u00a9 {year} Example', library: { workshop: png } };
  assert.deepEqual(parsePresentationBrand(pack), pack);
  assert.equal(parsePresentationBrand(null), undefined);
  assert.throws(() => parsePresentationBrand({ ...pack, closingMark: '<svg onload="alert(1)"></svg>' }), /closingMark/);
  assert.throws(() => parsePresentationBrand({ ...pack, lockup: 'https://example.com/logo.png' }), /lockup/);
  assert.throws(() => parsePresentationBrand({ ...pack, library: { Workshop: png } }), /library/);
  assert.throws(() => parsePresentationBrand({ ...pack, script: 'x' }), /brand pack/);
});

test('master-deck layouts accept only library pictures and the surfaces that suit them', () => {
  const photos = (images: string[]): unknown => ({ layout: 'photos', images: images.map(image => ({ image, reveal: 0 })) });
  assert.equal(parseVisualDeck(photos(['workshop', 'operations', 'pairing', 'conversation']), 0).layout, 'photos');
  assert.throws(() => parseVisualDeck(photos(['workshop', 'workshop', 'pairing', 'conversation']), 0), /four different pictures/);
  assert.throws(() => parseVisualDeck({ layout: 'split', image: 'https://example.com/a.jpg', detail: '' }, 0), /library pictures/);
  const figures = { layout: 'figures', figures: [{ value: '87%', label: 'raising AI budgets', reveal: 1 }] };
  assert.equal(parseVisualDeck({ ...figures, surface: 'dark' }, 1).surface, undefined);
  assert.deepEqual(visualDeckText(parseVisualDeck(figures, 1), 0), []);
  assert.throws(() => parseVisualDeck({ layout: 'icons', items: [1, 2, 3].map(() => ({ title: 'Context', detail: '', reveal: 0 })) }, 0), /needs an icon/);
});

test('an Imagine deck layout is stored, presented full frame and builds on its cues; other themes refuse it', async () => {
  const section: VisualScriptBlock = { id: 'section', type: 'heading', props: { scriptSection: true }, children: [
    { id: 'spoken', type: 'paragraph', content: [{ type: 'text', text: 'We track two measures. First, five hundred badges. Second, fifteen champions.' }] },
  ] };
  const cue = (quote = ''): { blockId: string; quote: string } => ({ blockId: 'spoken', quote });
  const deck = { layout: 'kpis', cards: [
    { value: '500', label: 'Badges earned', detail: 'by 31 Mar 2027', reveal: 1 }, { value: '15', label: 'Active champions', detail: '', reveal: 2 }] };
  const scene = { id: 'kpis', template: 'statistic', title: 'How we will measure success', subtitle: '', cue: cue(), imageUrl: '', imageAlt: '',
    theme: 'imagine', presenterLayout: true,
    items: [{ label: 'Badges', detail: '', cue: cue('First,') }, { label: 'Champions', detail: '', cue: cue('Second,') }],
    composition: { label: 'Measures of success', imagePrompt: '', nodes: [], links: [], deck } };
  const pack = (value: unknown): unknown => ({ version: 1, source: scriptVisualSource(section), scenes: [value] });
  const stored = parseScriptVisuals(pack(scene), section).scenes[0]?.composition?.deck;
  assert.ok(stored);
  assert.deepEqual(visualDeckText(stored, 1), ['500', 'Badges earned', 'by 31 Mar 2027']);
  const { theme: _theme, ...carbon } = scene;
  assert.throws(() => parseScriptVisuals(pack(carbon), section), /only the Imagine theme/);
  assert.throws(() => parseScriptVisuals(pack({ ...scene, composition: { ...scene.composition,
    deck: { layout: 'kpis', cards: [{ ...deck.cards[0], reveal: 3 }] } } }), section), /reveal/);
  assert.throws(() => parseScriptVisuals(pack({ ...scene, composition: { ...scene.composition, deck: { layout: 'steps', heading: '',
    steps: Array.from({ length: 8 }, () => ({ text: Array(55).fill('word').join(' '), reveal: 0 })) } } }), section), /at most 80/);
  section.props!['scriptVisuals'] = JSON.stringify(pack(scene));
  const prepared = presentationScript(JSON.stringify([section]), { script: true });
  assert.equal(prepared.visualIssue, null);
  assert.deepEqual(parsePresentationVisuals(prepared.visuals, prepared.text.length)?.[0]?.composition?.deck, stored);
  assert.throws(() => parsePresentationVisuals([{ ...prepared.visuals[0], theme: 'keynote' }], prepared.text.length), /Imagine theme/);
  const copy = async (path: string): Promise<string> => (await readFile(new URL(path, import.meta.url), 'utf8'))
    .split('\n').filter(line => !line.startsWith('import type')).join('\n');
  assert.equal(await copy('../../athena-desktop/src/visualDeck.ts'), await copy('../../knowledge-hub-backend/src/utils/visualDeck.ts'));
});

test('older Desktop can present plain text and shows the branding error only when opening visuals', async () => {
  const issue = visualBrandingIssue([{ brandMark: 'ibm-8bar' }], false);
  let started = false, opened = false;
  await assert.rejects(openPresentationVisuals(async () => { started = true; }, () => issue,
    async () => { opened = true; }), /closing brand logo/);
  assert.equal(started, true);
  assert.equal(opened, false);
  const notes = await readFile(new URL('../src/notes/NotesPage.tsx', import.meta.url), 'utf8');
  const presenter = await readFile(new URL('../src/features/autocue/Presenter.tsx', import.meta.url), 'utf8');
  assert.match(notes, /visuals: desktopIssue \? \[\] : script.visuals/);
  assert.match(presenter, /visuals: desktopIssue \? \[\] : visuals/);
  assert.doesNotMatch(notes + presenter, /visualsUnsupported/);
  assert.doesNotMatch(notes + presenter, /if \([^;\n]*scriptVisual(?:s|Compositions|Motion|Craft|Branding|Assets)[^;\n]*throw/);
});

const FRAME_CUE = { blockId: 'spoken', quote: '' };
const framedScene = (composition: unknown, count = 3) => ({ id: 'framed', template: 'concept', title: 'Work becoming organised', subtitle: '',
  imageUrl: '', imageAlt: '', presenterLayout: true, at: 0, composition,
  items: Array.from({ length: count }, (_, index) => ({ label: `Step ${index + 1}`, detail: '', at: (index + 1) * 10 })) });
const framedPack = (composition: unknown, presenterLayout?: boolean, count = 3) => ({ version: 1, source: '', scenes: [{
  id: 'framed', template: 'concept', title: 'Work becoming organised', subtitle: '', cue: FRAME_CUE, imageUrl: '', imageAlt: '',
  ...(presenterLayout === undefined ? {} : { presenterLayout }), composition,
  items: Array.from({ length: count }, (_, index) => ({ label: `Step ${index + 1}`, detail: '', cue: FRAME_CUE })) }] });

test('framed scenes with drawn graphics, roles and build states survive the script, presentation and Desktop parsers unchanged', () => {
  const section: VisualScriptBlock = { id: 'section', type: 'heading', props: { scriptSection: true }, children: [
    { id: 'spoken', type: 'paragraph', content: [{ type: 'text', text: 'Strategy needs an operating model.' }] },
  ] };
  const composition = { label: 'Work becoming organised', imagePrompt: '', frame: 'around-presenter', nodes: [
    { id: 'pair', kind: 'asset', asset: 'workforce-pair', role: 'hero', x: 120, y: 250, width: 360, height: 372,
      label: 'One workforce', detail: '', icon: '', tone: 'teal', reveal: 1,
      states: [{ at: 2, focus: true }, { at: 3, x: 220, y: 300, scale: 0.8, opacity: 0.9 }] },
    { id: 'request', kind: 'panel', x: 560, y: 300, width: 280, height: 150, label: 'Request', detail: '', icon: 'document',
      tone: 'blue', reveal: 1, states: [{ at: 3, focus: true }] },
    { id: 'result', kind: 'panel', x: 900, y: 300, width: 280, height: 150, label: 'Result', detail: '', icon: 'check',
      tone: 'success', reveal: 2 },
    { id: 'time', kind: 'icon', role: 'secondary', x: 560, y: 520, width: 200, height: 220, label: 'Time', detail: '', icon: 'clock',
      tone: 'blue', reveal: 3 },
  ], links: [{ from: 'request', to: 'result', label: 'Handoff', tone: 'teal', reveal: 2, style: 'solid' }] };
  assert.deepEqual(parseVisualComposition(composition, 3, false, true), composition);
  const pack = { ...framedPack(composition, true), source: scriptVisualSource(section) };
  assert.deepEqual(parseScriptVisuals(pack, section).scenes[0]?.composition, composition);
  section.props!['scriptVisuals'] = JSON.stringify(pack);
  const prepared = presentationScript(JSON.stringify([section]), { script: true });
  assert.equal(prepared.visualIssue, null);
  assert.deepEqual(prepared.visuals[0]?.composition, composition);
  assert.equal(requiresVisualAssets(prepared.visuals), true);
  assert.deepEqual(parsePresentationVisuals(prepared.visuals, prepared.text.length)?.[0]?.composition, composition);
  assert.deepEqual(parsePresentationVisuals([framedScene(composition)], 40), [framedScene(composition)]);
});

test('drawn graphics, roles, build states and the presenter frame are rejected consistently by the script and Desktop parsers', () => {
  const hero = { id: 'hero', kind: 'asset', asset: 'foundation', role: 'hero', x: 120, y: 250, width: 300, height: 372,
    label: 'Operating model', detail: '', icon: '', tone: 'teal', reveal: 1 };
  const compose = (patch: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => (
    { label: '', imagePrompt: '', nodes: [{ ...hero, ...patch }], links: [], ...extra });
  const script = (composition: unknown) => parseVisualComposition(composition, 2, false, true);
  const desktop = (composition: unknown) => parsePresentationVisuals([framedScene(composition, 2)], 40);
  assert.equal(script(compose()).nodes[0]?.asset, 'foundation');
  assert.equal(desktop(compose())?.[0]?.composition?.nodes[0]?.asset, 'foundation');
  const rejected: Array<[string, Record<string, unknown>, RegExp, RegExp]> = [
    ['an unknown asset', { asset: 'dragon' }, /asset/, /asset/],
    ['an asset name on a panel', { kind: 'panel' }, /asset/, /asset/],
    ['an unknown role', { role: 'giant' }, /role/, /role/],
    ['a role on a text node', { kind: 'text', asset: undefined, role: 'hero' }, /role/, /role/],
    ['an unknown icon', { kind: 'icon', asset: undefined, role: undefined, icon: 'rocket' }, /icon/, /node type/],
    ['an empty state list', { states: [] }, /states need/, /composition states/],
    ['five states', { states: [2, 3, 4, 5, 6].map(at => ({ at, focus: true })) }, /states need/, /composition states/],
    ['a repeated state reveal', { states: [{ at: 2, focus: true }, { at: 2, focus: false }] }, /must increase/, /state order/],
    ['a state before the node appears', { states: [{ at: 1, focus: true }] }, /must increase/, /state order/],
    ['a state beyond the last item', { states: [{ at: 3, focus: true }] }, /geometry or reveal/, /geometry/],
    ['a fractional state reveal', { states: [{ at: 1.5, focus: true }] }, /whole item/, /reveal/],
    ['a state that changes nothing', { states: [{ at: 2 }] }, /must change/, /composition state\./],
    ['a non-boolean focus', { states: [{ at: 2, focus: 'yes' }] }, /take focus/, /composition focus/],
    ['focus on a text node', { kind: 'text', asset: undefined, role: undefined, states: [{ at: 2, focus: true }] }, /take focus/, /composition focus/],
    ['a scale beyond range', { states: [{ at: 2, scale: 3 }] }, /geometry or reveal/, /geometry/],
    ['an opacity beyond range', { states: [{ at: 2, opacity: 1.5 }] }, /geometry or reveal/, /geometry/],
    ['a state that moves out of the content area', { states: [{ at: 2, x: 1500 }] }, /outside the presentation content area/, /outside the stage/],
    ['a state that scales out of the content area', { states: [{ at: 2, scale: 1.4 }] }, /outside the presentation content area/, /outside the stage/],
  ];
  for (const [name, patch, scriptError, desktopError] of rejected) {
    assert.throws(() => script(compose(patch)), scriptError, `script parser: ${name}`);
    assert.throws(() => desktop(compose(patch)), desktopError, `Desktop parser: ${name}`);
  }
  assert.throws(() => script(compose({}, { frame: 'fullscreen' })), /frame/);
  assert.throws(() => desktop(compose({}, { frame: 'fullscreen' })), /frame/);
  const connected = (states: unknown) => ({ label: '', imagePrompt: '', nodes: [{ ...hero, states },
    { ...hero, id: 'other', kind: 'panel', asset: undefined, role: undefined, x: 600, width: 280, height: 150 }],
    links: [{ from: 'hero', to: 'other', label: '', tone: 'teal', reveal: 1, style: 'solid' }] });
  assert.throws(() => script(connected([{ at: 2, x: 200 }])), /connected/);
  assert.throws(() => desktop(connected([{ at: 2, x: 200 }])), /connected/);
  assert.equal(script(connected([{ at: 2, focus: true }])).links.length, 1);
  assert.equal(desktop(connected([{ at: 2, focus: true }]))?.[0]?.composition?.links.length, 1);
});

test('framed graphics must stay clear of the presenter video, including every build state, only on presenter scenes', () => {
  const hero = { id: 'hero', kind: 'asset', asset: 'foundation', x: 1100, y: 600, width: 300, height: 150,
    label: 'Operating model', detail: '', icon: '', tone: 'teal', reveal: 1 };
  const framed = (patch: Record<string, unknown> = {}) => ({ label: '', imagePrompt: '', frame: 'around-presenter',
    nodes: [{ ...hero, ...patch }], links: [] });
  assert.throws(() => parseVisualComposition(framed(), 2, false, true), /overlaps the presenter video/);
  assert.equal(parseVisualComposition(framed(), 2).nodes.length, 1);
  assert.equal(parseVisualComposition({ ...framed(), frame: undefined }, 2, false, true).nodes.length, 1);
  const travelling = { x: 600, y: 300, states: [{ at: 2, x: 1200, y: 600 }] };
  assert.throws(() => parseVisualComposition(framed(travelling), 2, false, true), /presenter video/);
  assert.equal(parseVisualComposition(framed({ x: 600, y: 300, states: [{ at: 2, x: 700 }] }), 2, false, true).nodes.length, 1);
  assert.throws(() => parseScriptVisuals(framedPack(framed(), true, 2)), /presenter video/);
  assert.equal(parseScriptVisuals(framedPack(framed(), false, 2)).scenes.length, 1);
  assert.equal(parseScriptVisuals(framedPack(framed(), undefined, 2)).scenes.length, 1);
});

test('plain presenting never depends on drawn-graphics support: only opening visuals reports an older Desktop', async () => {
  const node = { id: 'node', kind: 'panel', x: 120, y: 260, width: 300, height: 200, label: 'Node', detail: '', icon: 'worker',
    tone: 'teal', reveal: 1 };
  const visualsFor = (patch: Record<string, unknown> = {}, frame?: string) => parsePresentationVisuals([framedScene({
    label: '', imagePrompt: '', nodes: [{ ...node, ...patch }], links: [], ...(frame ? { frame } : {}) }, 2)], 40)!;
  assert.equal(requiresVisualAssets(visualsFor()), false);
  assert.equal(requiresVisualAssets([]), false);
  const drawn = visualsFor({ kind: 'asset', asset: 'system', icon: '' });
  const triggers: Record<string, ReturnType<typeof visualsFor>> = {
    'a drawn graphic': drawn,
    'a node role': visualsFor({ role: 'secondary' }),
    'a build state': visualsFor({ states: [{ at: 2, focus: true }] }),
    'the presenter frame': visualsFor({}, 'around-presenter'),
    ...Object.fromEntries(['clock', 'quality', 'coin', 'gauge'].map(icon => [`the ${icon} icon`, visualsFor({ icon })])),
  };
  for (const [name, visuals] of Object.entries(triggers)) {
    assert.equal(requiresVisualAssets(visuals), true, name);
    assert.equal(visualAssetsIssue(visuals, true), null, name);
    assert.match(visualAssetsIssue(visuals, false)!, /Update Athena Desktop to present the drawn graphics and build states/, name);
    assert.match(visualAssetsIssue(visuals, undefined)!, /drawn graphics/, name);
  }
  assert.equal(visualAssetsIssue(visualsFor(), false), null);
  assert.equal(visualAssetsIssue(undefined, false), null);
  const closing = parsePresentationVisuals([{ id: 'close', template: 'close', title: 'Put it to work', subtitle: '', imageUrl: '', imageAlt: '',
    brandMark: 'ibm-8bar', at: 0, items: [], composition: { label: '', imagePrompt: '', nodes: [], links: [] } }], 40)!;
  const both = [...drawn, ...closing];
  assert.match(desktopVisualIssue(both, {})!, /closing brand logo/);
  assert.match(desktopVisualIssue(both, { scriptVisualBranding: true })!, /drawn graphics/);
  assert.match(desktopVisualIssue(both, { scriptVisualBranding: true, scriptVisualAssets: true, scriptVisuals: true })!, /layered visuals/);
  assert.match(desktopVisualIssue(visualsFor(), {})!, /synchronised browser visuals/);
  assert.equal(desktopVisualIssue(visualsFor(), {
    scriptVisuals: true, scriptVisualCompositions: true, scriptVisualMotion: true, scriptVisualCraft: true,
  }), null);
  assert.equal(desktopVisualIssue(undefined, undefined), null);
  let started = false, opened = false;
  await assert.rejects(openPresentationVisuals(async () => { started = true; }, () => desktopVisualIssue(drawn, {}),
    async () => { opened = true; }), /drawn graphics and build states/);
  assert.equal(started, true);
  assert.equal(opened, false);
  const preload = await readFile(new URL('../../athena-desktop/src/preload.ts', import.meta.url), 'utf8');
  assert.match(preload, /scriptVisualAssets: true/);
});

test('every trusted drawing and icon is known to both parsers, the renderer library and the grammar Athena reads', () => {
  const ids = [...VISUAL_ASSET_IDS].sort();
  assert.deepEqual([...PRESENTATION_ASSET_IDS].sort(), ids);
  assert.deepEqual(Object.keys(VISUAL_ASSETS).sort(), ids);
  assert.deepEqual(Object.keys(VISUAL_GRAMMAR.assets).sort(), ids);
  assert.deepEqual(VISUAL_GRAMMAR.icons, VISUAL_ICON_IDS.filter(Boolean));
  const node = { id: 'node', kind: 'asset', asset: 'system', x: 120, y: 250, width: 240, height: 312, label: 'Node', detail: '', icon: '',
    tone: 'teal', reveal: 1 };
  const compose = (patch: Record<string, unknown>) => ({ label: '', imagePrompt: '', nodes: [{ ...node, ...patch }], links: [] });
  for (const asset of ids) {
    assert.doesNotThrow(() => parseVisualComposition(compose({ asset }), 1), asset);
    assert.doesNotThrow(() => parsePresentationVisuals([framedScene(compose({ asset }), 1)], 40), asset);
  }
  for (const icon of VISUAL_ICON_IDS) {
    const symbol = { kind: 'icon', asset: undefined, icon };
    assert.doesNotThrow(() => parseVisualComposition(compose(symbol), 1), `icon "${icon}"`);
    assert.doesNotThrow(() => parsePresentationVisuals([framedScene(compose(symbol), 1)], 40), `icon "${icon}"`);
  }
});

test('illustrated scenes retain bounded vector art and reject executable paths and invalid geometry', () => {
  const shape = { kind: 'path', x: 0, y: 0, width: 0, height: 0, radius: 0, d: 'M 800 200 L 1100 450 Z', tone: 'teal', opacity: 0.6 };
  const artwork = { description: 'A boundary around delegated work', shapes: [shape] };
  assert.deepEqual(parseVisualArtwork(artwork), artwork);
  assert.throws(() => parseVisualArtwork({ ...artwork, shapes: [{ ...shape, d: '<script>run()</script>' }] }), /path/);
  assert.throws(() => parseVisualArtwork({ ...artwork, shapes: [{ ...shape, x: Infinity }] }), /geometry/);
  assert.throws(() => parseVisualArtwork({ ...artwork, shapes: [{ ...shape, tone: 'url(secret)' }] }), /tone/);
  assert.throws(() => parseVisualArtwork({ ...artwork, shapes: Array(33).fill(shape) }), /32/);
});

test('visual source ignores editor formatting defaults but tracks spoken text and cue identities', () => {
  const section: VisualScriptBlock = { children: [{ id: 'spoken', type: 'paragraph', content: [{ text: 'Explain the idea.' }] }] };
  const source = scriptVisualSource(section);
  section.children![0]!.props = { textColor: 'default', backgroundColor: 'default', textAlignment: 'left' };
  section.children![0]!.content = [{ type: 'text', text: 'Explain the idea.', styles: {} }];
  assert.equal(scriptVisualSource(section), source);
  section.children![0]!.id = 'replacement';
  assert.notEqual(scriptVisualSource(section), source);
  section.children![0]!.id = 'spoken';
  section.children![0]!.content = [{ text: 'Explain a different idea.' }];
  assert.notEqual(scriptVisualSource(section), source);
  section.children![0]!.content = [{ type: 'noteMention', props: { noteId: 'original' } }];
  const linkedSource = scriptVisualSource(section);
  section.children![0]!.content = [{ type: 'noteMention', props: { noteId: 'replacement' } }];
  assert.notEqual(scriptVisualSource(section), linkedSource);
});

test('visual cues map exact script blocks into the presented text without copying headings or altering rich runs', () => {
  const section: VisualScriptBlock = { id: 'section', type: 'heading', props: { scriptSection: true }, content: [{ text: 'Not spoken' }], children: [
    { id: 'first', type: 'paragraph', content: [{ type: 'text', text: 'Explain the idea. ', styles: { bold: true } }, { type: 'text', text: 'Then connect it.' }] },
    { id: 'second', type: 'bulletListItem', content: [{ type: 'text', text: 'Show the result.' }] },
  ] };
  const visuals = { version: 1, source: scriptVisualSource(section), scenes: [{
    id: 'concept', template: 'concept', title: 'Connected thinking', subtitle: '', imageUrl: '', imageAlt: '', layout: 'split', presenterLayout: true,
    artwork: { description: 'Connected ideas', shapes: [{ kind: 'circle', x: 1100, y: 450, width: 0, height: 0, radius: 120, d: '', tone: 'teal', opacity: 0.5 }] },
    composition: { label: '', imagePrompt: '', nodes: [
      { id: 'connection', kind: 'icon', x: 100, y: 300, width: 350, height: 240, label: 'Connection', detail: '', tone: 'teal', icon: 'system', reveal: 1 },
      { id: 'result', kind: 'icon', x: 1000, y: 300, width: 350, height: 240, label: 'Result', detail: '', tone: 'success', icon: 'check', reveal: 2 },
    ], links: [{ from: 'connection', to: 'result', label: '', tone: 'teal', reveal: 2, style: 'solid' }] },
    cue: { blockId: 'first', quote: '' }, items: [
      { label: 'Connection', detail: '', cue: { blockId: 'first', quote: 'Then connect' } },
      { label: 'Result', detail: '', cue: { blockId: 'second', quote: 'Show the result' } },
    ],
  }] };
  const plain = presentationScript(JSON.stringify([section]), { script: true });
  section.props!['scriptVisuals'] = JSON.stringify(visuals);
  const result = presentationScript(JSON.stringify([section]), { script: true });
  assert.equal(result.text, plain.text);
  assert.deepEqual(result.runs, plain.runs);
  assert.equal(result.visuals[0]?.at, 0);
  assert.equal(result.visuals[0]?.layout, 'split');
  assert.equal(result.visuals[0]?.presenterLayout, true);
  assert.equal(requiresVisualMotion(result.visuals), true);
  assert.equal(requiresVisualMotion(result.visuals.map(scene => ({ ...scene, presenterLayout: false }))), false);
  assert.equal(requiresVisualMotion(result.visuals.map(scene => ({ ...scene, presenterLayout: false,
    composition: { ...scene.composition!, nodes: scene.composition!.nodes.map(node => ({ ...node, emphasis: 'highlight' as const })) },
  }))), true);
  assert.throws(() => parseScriptVisuals({ ...visuals, scenes: [{ ...visuals.scenes[0], presenterLayout: 'true' }] }, section), /presenter layout/);
  assert.deepEqual(result.visuals[0]?.artwork, visuals.scenes[0]?.artwork);
  assert.deepEqual(result.visuals[0]?.composition, visuals.scenes[0]?.composition);
  assert.equal(result.visuals[0]?.items[0]?.at, result.text.indexOf('Then connect'));
  assert.equal(result.visuals[0]?.items[1]?.at, result.text.indexOf('Show the result'));
  assert.equal(result.text.includes('Not spoken'), false);
  section.children![0]!.content = [{ text: 'The script changed.' }];
  const changed = presentationScript(JSON.stringify([section]), { script: true });
  assert.equal(changed.text.includes('The script changed.'), true);
  // A reworded cue keeps its visual at the start of its paragraph; untouched cues still follow their phrases.
  assert.equal(changed.visualIssue, null);
  assert.equal(changed.visuals[0]?.items[0]?.at, 0);
  assert.equal(changed.visuals[0]?.items[1]?.at, changed.text.indexOf('Show the result'));
});

test('visual cues survive blank lines and paragraph splits, and broken visuals never block presenting', () => {
  const spoken = (id: string, text: string): VisualScriptBlock => ({ id, type: 'paragraph', content: text ? [{ text }] : [] });
  const section: VisualScriptBlock = { id: 'section', type: 'heading', props: { scriptSection: true }, content: [{ text: 'Why' }], children: [
    spoken('first', 'Your AI strategy is not enough.'), spoken('second', 'Copilots, agents and automation can each help.'),
  ] };
  const visuals = { version: 1, source: scriptVisualSource(section), scenes: [{
    id: 'intro', template: 'concept', title: 'Operating model', subtitle: '', imageUrl: '', imageAlt: '',
    cue: { blockId: 'second', quote: '' }, items: [{ label: 'Help', detail: '', cue: { blockId: 'second', quote: 'each help' } }],
  }] };
  section.props!['scriptVisuals'] = JSON.stringify(visuals);
  // Enter at the start of a paragraph keeps its id on the new blank line and moves the text to a new block id.
  section.children = [spoken('first', 'Your AI strategy is not enough.'), spoken('second', ''), spoken('moved', 'Copilots, agents and automation can each\nhelp.')];
  assert.equal(visualSourceCurrent(visuals.source, section), true);
  assert.equal(parseScriptVisuals(visuals, section).scenes.length, 1);
  const result = presentationScript(JSON.stringify([section]), { script: true });
  assert.equal(result.visualIssue, null);
  assert.equal(result.visuals[0]?.at, result.text.indexOf('Copilots'));
  assert.equal(result.visuals[0]?.items[0]?.at, result.text.indexOf('each'));
  section.children = [spoken('first', 'Your AI strategy is not enough.'), spoken('moved', 'Copilots and agents can help.')];
  assert.equal(visualSourceCurrent(visuals.source, section), false);
  const stale = presentationScript(JSON.stringify([section]), { script: true });
  assert.equal(stale.text.includes('Copilots and agents can help.'), true);
  // A removed paragraph's visual follows the previous one: here, the start of the section.
  assert.equal(stale.visualIssue, null);
  assert.equal(stale.visuals[0]?.at, 0);
  assert.equal(stale.visuals[0]?.items[0]?.at, 0);
  section.children = [spoken('second', '')];
  const silent = presentationScript(JSON.stringify([section]), { script: true });
  assert.deepEqual(silent.visuals, []);
  assert.equal(silent.visualIssue, null);
});

test('Script autocue leaves a blank line between sentences and preserves authored blank lines', () => {
  const card = (id: string, children: VisualScriptBlock[]): VisualScriptBlock =>
    ({ id, type: 'heading', props: { level: 2, scriptSection: true }, content: [{ text: id }], children });
  const result = presentationScript(JSON.stringify([
    card('one', [
      { type: 'paragraph', content: [{ text: 'Explain the idea. Then connect it! Why? Mr. Smith paid £3.50 at 9 a.m. today.' }] },
      { type: 'paragraph', content: [{ text: 'Already split.\nNext line. ' }, { type: 'hardBreak' }, { text: 'After break.' }] },
      { type: 'paragraph', content: [{ text: '• Bullet one. Still bullet.\nPlain one. ' }, { text: 'Plain two.', styles: { bold: true } }] },
      { type: 'bulletListItem', content: [{ text: 'List one. List two.' }] },
      { type: 'paragraph', content: [{ text: '* * * . . .' }] },
    ]),
    card('two', [{ type: 'paragraph', content: [] }, { type: 'paragraph', content: [{ text: 'Second section.' }] }]),
    card('three', [{ type: 'paragraph', content: [{ text: 'Third section.' }] }]),
    card('four', [
      { type: 'paragraph', content: [{ text: 'Separate sentence.' }] },
      { type: 'paragraph', content: [{ text: 'Another sentence.\n\nAlready spaced.' }] },
      { type: 'paragraph', content: [] },
      { type: 'paragraph', content: [{ text: 'After an empty paragraph.' }] },
    ]),
  ]), { script: true });
  assert.equal(result.text, 'Explain the idea.\n\nThen connect it!\n\nWhy?\n\nMr. Smith paid £3.50 at 9 a.m. today.\n\n'
    + 'Already split.\n\nNext line.\n\nAfter break.\n\n• Bullet one. Still bullet.\nPlain one.\n\nPlain two.\n- List one. List two.\n* * * . . .\n'
    + '\nSecond section.\n\nThird section.\n\nSeparate sentence.\n\nAnother sentence.\n\nAlready spaced.\n\nAfter an empty paragraph.');
  assert.equal(result.runs.map(run => run.text).join(''), result.text);
  assert.deepEqual(result.runs.find(run => run.text === 'Plain two.')?.styles, ['bold']);
  assert.equal(presentationScript(JSON.stringify([{ type: 'paragraph', content: [{ text: 'One. Two.' }] }])).text, 'One. Two.');
});

test('visual cues follow sentence line breaks and carry their script section for the section pause', () => {
  const section = (id: string, text: string, quote: string): VisualScriptBlock => {
    const block: VisualScriptBlock = { id, type: 'heading', props: { scriptSection: true }, content: [{ text: id }],
      children: [{ id: `${id}-spoken`, type: 'paragraph', content: [{ text }] }] };
    block.props!['scriptVisuals'] = JSON.stringify({ version: 1, source: scriptVisualSource(block), scenes: [{
      id, template: 'concept', title: id, subtitle: '', imageUrl: '', imageAlt: '', cue: { blockId: `${id}-spoken`, quote: '' },
      items: [{ label: 'Point', detail: '', cue: { blockId: `${id}-spoken`, quote } }],
    }] });
    return block;
  };
  const result = presentationScript(JSON.stringify([
    section('first', 'Explain the idea.   Then connect it.', 'Then connect'),
    { type: 'heading', props: { scriptSection: true }, content: [{ text: 'No visuals' }], children: [{ type: 'paragraph', content: [{ text: 'Bridge.' }] }] },
    section('last', 'Close the loop. Show the result.', 'Show the result'),
  ]), { script: true });
  assert.equal(result.visualIssue, null);
  assert.equal(result.text, 'Explain the idea.\n\nThen connect it.\n\nBridge.\n\nClose the loop.\n\nShow the result.');
  assert.equal(result.visuals[0]?.items[0]?.at, result.text.indexOf('Then connect'));
  assert.equal(result.visuals[1]?.at, result.text.indexOf('Close the loop'));
  assert.equal(result.visuals[1]?.items[0]?.at, result.text.indexOf('Show the result'));
  assert.deepEqual(result.visuals.map(scene => scene.section), [0, 2]);
  assert.deepEqual(parsePresentationVisuals(result.visuals, result.text.length)?.map(scene => scene.section), [0, 2]);
  assert.throws(() => parsePresentationVisuals([{ ...result.visuals[0], section: -1 }], result.text.length), /section/);
});

test('walkthrough actions retain ordered shared cues and align with blank-line presentation offsets', () => {
  const section: VisualScriptBlock = { id: 'walkthrough', type: 'heading', props: { scriptSection: true },
    children: [
      { id: 'intro', type: 'paragraph', content: [{ text: 'Start here. Show the scope.' }] },
      { id: 'detail', type: 'paragraph', content: [{ text: 'Inspect the evidence.' }] },
    ] };
  const plan = scriptWalkthroughFromPhrases(section, [
    { action: 'navigate', route: 'overview', phrase: 'Start here.' },
    { action: 'inspect', target: 'plan-job-expand', phrase: 'Show the scope.',
      selection: { jobId: 'NPT2-TA-2027_SI-013', workOrderId: 'WO-50123' } },
    { action: 'inspect', target: 'scope-work-orders', phrase: 'Show the scope.' },
    { action: 'inspect', target: 'steward', phrase: 'Show the scope.' },
    { action: 'inspect', target: 'order-evidence', phrase: 'Inspect the evidence.' },
  ]);
  section.props!['scriptDemo'] = JSON.stringify(plan);
  const original = JSON.stringify(section);
  const result = presentationScript(JSON.stringify([section]), { script: true });
  assert.equal(result.demoIssue, null);
  assert.equal(result.text, 'Start here.\n\nShow the scope.\n\nInspect the evidence.');
  assert.deepEqual(result.demo.map(action => action.at), [0, result.text.indexOf('Show'), result.text.indexOf('Show'), result.text.indexOf('Show'), result.text.indexOf('Inspect')]);
  assert.deepEqual(parsePresentationDemo(result.demo, result.text.length), result.demo);
  assert.deepEqual(result.demo[1]?.action === 'inspect' && result.demo[1].selection,
    { jobId: 'NPT2-TA-2027_SI-013', workOrderId: 'WO-50123' });
  assert.equal(JSON.stringify(section), original);
  assert.throws(() => scriptWalkthroughFromPhrases(section, [
    { action: 'inspect', target: 'run-agent', phrase: 'Show the scope.' },
  ]), /approved read-only/);
  assert.throws(() => scriptWalkthroughFromPhrases(section, [
    { action: 'inspect', target: 'funnel', phrase: 'Inspect the evidence.' },
    { action: 'inspect', target: 'standing', phrase: 'Start here.' },
  ]), /narration order/);
  section.children![0]!.content = [{ text: 'Changed narration.' }];
  assert.throws(() => parseScriptDemo(plan, section), /no longer matches|script changed/);
});

test('an imported application walkthrough presents as a Desktop app demo only with its manifest and never mixed with Turnaround cues', () => {
  const built = buildDemoPackageNote({
    manifest: JSON.stringify({ schema: 'athena-demo-manifest/1', app: { id: 'acme', name: 'Acme', origin: 'https://acme.example' },
      start: { route: 'home' },
      routes: [{ id: 'home', label: 'Home', path: '/', ready: 'summary' }, { id: 'orders', label: 'Orders', path: '/orders?view=open', ready: 'grid' }],
      targets: [
        { id: 'summary', label: 'Summary', kind: 'point', route: 'home', description: 'Tiles' },
        { id: 'nav-orders', label: 'Orders link', kind: 'link', to: 'orders', description: 'Navigation' },
        { id: 'grid', label: 'Grid', kind: 'point', route: 'orders', description: 'Orders grid' },
        { id: 'search', label: 'Search', kind: 'search', route: 'orders', values: ['Contoso'], description: 'Search box' },
      ] }),
    script: '## Orders\n\nStart on the summary.\n\nNow open the orders and search for Contoso.\n',
    plan: JSON.stringify({ schema: 'athena-demo-plan/1', app: 'acme', title: 'Acme', sections: [{ title: 'Orders', actions: [
      { action: 'inspect', target: 'summary', phrase: 'summary' },
      { action: 'inspect', target: 'nav-orders', phrase: 'open the orders' },
      { action: 'type', target: 'search', value: 'Contoso', phrase: 'search for Contoso' },
    ] }] }),
  });
  const document = JSON.stringify(built.blocks);
  const result = presentationScript(document, { script: true, demoManifest: built.manifest });
  assert.equal(result.demoIssue, null);
  assert.deepEqual(result.demo, []);
  assert.deepEqual(result.appDemo?.actions, [
    { action: 'inspect', target: 'summary', at: result.text.indexOf('summary') },
    { action: 'inspect', target: 'nav-orders', at: result.text.indexOf('open the orders') },
    { action: 'type', target: 'search', value: 'Contoso', at: result.text.indexOf('search for Contoso') },
  ]);
  assert.equal(result.appDemo?.app.origin, 'https://acme.example');
  assert.deepEqual(parsePresentationAppDemo(result.appDemo, result.text.length), result.appDemo);
  assert.throws(() => parsePresentationAppDemo({ ...result.appDemo, actions: [{ action: 'inspect', target: 'summary', at: -1 }] }, result.text.length), /position/);
  assert.throws(() => parsePresentationAppDemo({ ...result.appDemo,
    routes: result.appDemo!.routes.map(route => ({ ...route, path: '/\\other.example/' })) }, result.text.length), /application origin/);
  assert.throws(() => parsePresentationAppDemo({ ...result.appDemo, actions: [{ action: 'inspect', target: 'grid', at: 0 }] }, result.text.length), /not on the current route/);
  assert.throws(() => parsePresentationAppDemo({ ...result.appDemo, actions: [{ action: 'navigate', route: 'orders', at: 0 },
    { action: 'type', target: 'search', value: 'Fabrikam', at: 1 }] }, result.text.length), /declared value/);
  assert.throws(() => parsePresentationAppDemo({ ...result.appDemo, app: { ...result.appDemo!.app, origin: 'http://acme.example' } }, result.text.length), /origin/);
  const missing = presentationScript(document, { script: true });
  assert.match(missing.demoIssue ?? '', /demo manifest imported with the Script/);
  assert.equal(missing.appDemo, null);
  const turnaround = { id: 'pilot', type: 'heading', props: { scriptSection: true }, children: [{ id: 'pilot-text', type: 'paragraph', content: [{ text: 'Scope list then Jobs tab then Open one job.' }] }] } as VisualScriptBlock;
  turnaround.props!['scriptDemo'] = JSON.stringify(scriptDemoFromPhrases(turnaround, ['Scope list', 'Jobs tab', 'Open one job']));
  const mixed = presentationScript(JSON.stringify([...built.blocks, turnaround]), { script: true, demoManifest: built.manifest });
  assert.match(mixed.demoIssue ?? '', /mixes Turnaround cues with an imported application demo/);
  assert.equal(mixed.appDemo, null);
  assert.deepEqual(mixed.demo, []);
});

test('an automated application demo keeps its setup, clicks, choices, text locators and on-screen notes for Desktop', () => {
  const built = buildDemoPackageNote({
    manifest: JSON.stringify({ schema: 'athena-demo-manifest/1', app: { id: 'acme', name: 'Acme', origin: 'https://acme.example' },
      start: { route: 'home' },
      routes: [{ id: 'home', label: 'Home', path: '/', ready: 'summary' }, { id: 'orders', label: 'Orders', path: '/orders', ready: 'grid' }],
      targets: [
        { id: 'summary', label: 'Summary', kind: 'point', route: 'home', description: 'Tiles' },
        { id: 'reset', label: 'Reset data', kind: 'button', route: 'home', after: 'reset-done', text: 'Reset data', within: 'summary', description: 'Resets the demo data' },
        { id: 'reset-done', label: 'Reset complete', kind: 'point', text: 'New run started', inDialog: true, description: 'Reset confirmation' },
        { id: 'nav-orders', label: 'Orders stage', kind: 'button', to: 'orders', text: 'Orders', withinLabel: 'Demo stages', description: 'Stage navigation' },
        { id: 'grid', label: 'Grid', kind: 'point', route: 'orders', description: 'Orders grid' },
        { id: 'region', label: 'Region', kind: 'choose', route: 'orders', values: ['North'], text: 'Region', first: true, description: 'Region filter' },
      ],
      setup: [{ action: 'inspect', target: 'reset' }] }),
    script: '## Orders\n\nStart on the summary.\n\nOpen the orders and pick the North region.\n',
    plan: JSON.stringify({ schema: 'athena-demo-plan/1', app: 'acme', title: 'Acme', sections: [{ title: 'Orders', actions: [
      { action: 'inspect', target: 'summary', phrase: 'summary', note: 'Live order health' },
      { action: 'inspect', target: 'nav-orders', phrase: 'Open the orders' },
      { action: 'type', target: 'region', value: 'North', phrase: 'pick the North region', note: 'Only North stock' },
    ] }] }),
  });
  const result = presentationScript(JSON.stringify(built.blocks), { script: true, demoManifest: built.manifest });
  assert.equal(result.demoIssue, null);
  const demo = result.appDemo!;
  assert.deepEqual(demo.setup, [{ action: 'inspect', target: 'reset' }]);
  assert.deepEqual(demo.actions, [
    { action: 'inspect', target: 'summary', at: result.text.indexOf('summary'), note: 'Live order health' },
    { action: 'inspect', target: 'nav-orders', at: result.text.indexOf('Open the orders') },
    { action: 'type', target: 'region', value: 'North', at: result.text.indexOf('pick the North region'), note: 'Only North stock' },
  ]);
  assert.deepEqual(demo.targets.filter(target => target.id !== 'summary' && target.id !== 'grid'), [
    { id: 'reset', kind: 'button', route: 'home', after: 'reset-done', text: 'Reset data', within: 'summary' },
    { id: 'reset-done', kind: 'point', text: 'New run started', inDialog: true },
    { id: 'nav-orders', kind: 'button', to: 'orders', text: 'Orders', withinLabel: 'Demo stages' },
    { id: 'region', kind: 'choose', route: 'orders', values: ['North'], text: 'Region', first: true },
  ]);
  assert.deepEqual(parsePresentationAppDemo(demo, result.text.length), demo);
  assert.equal(appDemoNeedsControls(demo), true);
  const plain = { ...demo, targets: demo.targets.filter(target => target.kind === 'point' && target.text === undefined) };
  delete plain.setup;
  assert.equal(appDemoNeedsControls(plain), false, 'on-screen notes alone run on older Desktop without their captions');
});

test('a demo package zip must hold exactly its three root files within 1 MB', () => {
  const files = { 'manifest.json': strToU8('{}'), 'script.md': strToU8('## A\n\nWords.'), 'plan.json': strToU8('{}') };
  assert.deepEqual(readDemoPackageZip(zipSync(files)), { manifest: '{}', script: '## A\n\nWords.', plan: '{}' });
  assert.throws(() => readDemoPackageZip(zipSync({ ...files, '__MACOSX/._manifest.json': strToU8('x') })), /Remove: __MACOSX/);
  assert.throws(() => readDemoPackageZip(zipSync({ 'pkg/manifest.json': files['manifest.json'], 'script.md': files['script.md'], 'plan.json': files['plan.json'] })), /no folders/);
  assert.throws(() => readDemoPackageZip(zipSync({ 'manifest.json': files['manifest.json'], 'script.md': files['script.md'] })), /missing plan\.json/);
  assert.throws(() => readDemoPackageZip(zipSync({ ...files, 'script.md': new Uint8Array(1_000_001) })), /larger than 1 MB/);
  assert.throws(() => readDemoPackageZip(strToU8('not a zip')), /readable \.zip/);
  const duplicate = zipSync({ ...files, 'extra.txt': strToU8('Different narration') }, { level: 0 });
  const extraName = strToU8('extra.txt');
  for (let offset = 0; offset <= duplicate.length - extraName.length; offset++) {
    if (extraName.every((byte, index) => duplicate[offset + index] === byte)) duplicate.set(strToU8('script.md'), offset);
  }
  assert.throws(() => readDemoPackageZip(duplicate), /exactly once/);
});

test('scene validation rejects unknown templates, ambiguous cues, wrong comparisons and out-of-order reveals', () => {
  const section = { children: [{ id: 'spoken', type: 'paragraph', content: [{ text: 'One then two then one.' }] }] };
  const scene = { id: 'scene', template: 'concept', title: 'Idea', subtitle: '', imageUrl: '', imageAlt: '',
    cue: { blockId: 'spoken', quote: '' }, items: [{ label: 'Part', detail: '', cue: { blockId: 'spoken', quote: 'two' } }] };
  const pack = { version: 1, source: scriptVisualSource(section), scenes: [scene] };
  assert.equal(parseScriptVisuals(pack, section).scenes[0]?.template, 'concept');
  assert.throws(() => parseScriptVisuals({ ...pack, scenes: [{ ...scene, template: 'html' }] }, section), /template/);
  assert.throws(() => parseScriptVisuals({ ...pack, scenes: [{ ...scene, template: 'comparison' }] }, section), /two sides/);
  assert.throws(() => parseScriptVisuals({ ...pack, scenes: [{ ...scene, cue: { blockId: 'missing', quote: '' } }] }, section), /existing spoken block/);
  assert.throws(() => parseScriptVisuals({ ...pack, scenes: [{ ...scene, cue: { blockId: 'spoken', quote: 'then' } }] }, section), /unique exact/);
  assert.throws(() => parseScriptVisuals({ ...pack, scenes: [{ ...scene, cue: { blockId: 'spoken', quote: 'one' },
    items: [{ ...scene.items[0], cue: { blockId: 'spoken', quote: 'One' } }] }] }, section), /order/);
  assert.throws(() => parseScriptVisuals({ ...pack, scenes: [{ ...scene, imageUrl: 'javascript:alert(1)' }] }, section), /HTTPS/);
});

test('standalone script emphasis styles target BlockNote inline colour attributes, not only block colours', async () => {
  const styles = await readFile(new URL('../src/styles/global.scss', import.meta.url), 'utf8');
  for (const value of Object.values(SCRIPT_COLOUR_VALUES)) {
    assert.ok(styles.includes(`[data-style-type="textColor"][data-value="${value}"]`),
      `Missing inline editor styling for ${value}`);
  }
});

test('standalone script controls stay sticky within the existing editor scroll area', async () => {
  const tools = await readFile(new URL('../src/notes/ScriptTools.tsx', import.meta.url), 'utf8');
  const styles = await readFile(new URL('../src/styles/global.scss', import.meta.url), 'utf8');
  assert.ok(tools.includes('kh-script-tools kh-script-tools--sticky'));
  assert.match(styles, /&--sticky\s*\{\s*position: sticky;\s*top: 0;/);
  assert.ok(tools.includes('editor.onSelectionChange(refresh)'));
});

test('podcast sentence spacing leaves a blank line between sentences, preserving versions and links', () => {
  const text = 'Welcome to the podcast. Here is the running order.\r\n\r\nDiscuss version 5.4 and Microsoft 365. See https://example.com/news.\nKeep this deliberate break.';
  const expected = 'Welcome to the podcast.\n\nHere is the running order.\n\nDiscuss version 5.4 and Microsoft 365.\n\nSee https://example.com/news.\n\nKeep this deliberate break.';
  assert.equal(scriptSentenceLines(text), expected);
  assert.equal(scriptSentenceLines(expected), expected);
  assert.equal(scriptSentenceLines('  '), '');
});

test('podcast Elgato export separates sentences without altering stored cards or adding bullet items', () => {
  const cards = [{ id: 'card', title: 'Enterprise use', synopsis: 'Start here. Then explain the impact.\n\nThis part is optional.',
    bullets: ['First feature. Its constraint.', 'A possible enterprise use.'] }];
  const original = JSON.stringify(cards);
  assert.equal(episodeScriptText('Welcome. Recorded as live.', cards),
    'Welcome.\n\nRecorded as live.\n\nTopic 1\n\nStart here.\n\nThen explain the impact.\n\nThis part is optional.');
  assert.equal(JSON.stringify(cards), original);
});

test('podcast presentation numbers topics in current order without including full titles', () => {
  const cards = [
    { id: 'second', title: 'A very long second topic title', synopsis: 'Second topic script.', bullets: [] },
    { id: 'first', title: 'A very long first topic title', synopsis: 'First topic script.', bullets: ['Key point.'] },
    { id: 'untitled', title: '', synopsis: 'Untitled topic script.', bullets: [] },
  ];
  assert.equal(episodeScriptText('', cards),
    'Topic 1\n\nSecond topic script.\n\nTopic 2\n\nFirst topic script.\n\nTopic 3\n\nUntitled topic script.');
  assert.equal(episodeScriptText('Intro only.', []), 'Intro only.');
});

test('podcast bullet continuation lines round-trip without becoming extra bullet points', () => {
  const bullets = ['A feature.\n\nIts constraint.', 'A possible enterprise use.'];
  const displayed = bullets.map(item => `• ${item}`).join('\n\n');
  assert.deepEqual(parseScriptBullets(displayed, displayed.length), { bullets, caret: displayed.length });
  const continuationCaret = displayed.indexOf('constraint') + 4;
  assert.equal(parseScriptBullets(displayed, continuationCaret).caret, continuationCaret);
  const pasted = '- First.\nContinuation.\n- Second.';
  assert.deepEqual(parseScriptBullets(pasted, pasted.length).bullets, ['First.\nContinuation.', 'Second.']);
  const continuation = '• A feature.\n';
  assert.deepEqual(parseScriptBullets(continuation, continuation.length), { bullets: ['A feature.\n'], caret: continuation.length });
  assert.deepEqual(parseScriptBullets('• ', 2), { bullets: [''], caret: 2 });
  assert.deepEqual(parseScriptBullets('', 0), { bullets: [], caret: 0 });
});

test('visual script documents round-trip saved emphasis and cues without displaying annotation syntax', () => {
  const saved = 'A [colour=teal]focus[/colour] now[pause]\n\nNext [colour=pink]point[/colour][beat]';
  const doc = scriptRichDocument(saved);
  assert.equal(scriptRichText(doc), saved);
  assert.equal(JSON.stringify(doc).includes('[colour='), false);
  assert.equal(JSON.stringify(doc).includes('[pause]'), false);
  assert.equal(scriptRichText(doc, 3, 8, false), 'focus');
  assert.equal(scriptRichText(doc, 12, 13, false), '[pause]');
  assert.equal(scriptRichText(doc, 3, 8), '[colour=teal]focus[/colour]');
  const changed = structuredClone(doc);
  const focus = changed.content![0]!.content![1]!;
  focus.marks = [{ type: 'scriptColour', attrs: { colour: 'yellow' } }];
  assert.match(scriptRichText(changed), /\[colour=yellow\]focus\[\/colour\]/);
  focus.marks = [];
  assert.match(scriptRichText(changed), /^A focus now\[pause\]/);
  assert.equal(scriptRichText(scriptRichDocument(scriptRichText(changed))), scriptRichText(changed));
  assert.throws(() => scriptRichDocument('[colour=teal]Unclosed'), /Close each/);
});

test('rich bullet editing keeps markers outside emphasis and retains continuation paragraphs', () => {
  const bullets = ['A [colour=yellow]feature[/colour].\n\nIts constraint.[pause]', 'A second point.[beat]'];
  const saved = bullets.map(item => `• ${item}`).join('\n\n');
  const doc = scriptRichDocument(saved, true);
  assert.equal(doc.content![0]!.type, 'bulletList');
  assert.equal(doc.content![0]!.content!.length, 2);
  assert.equal(scriptRichText(doc), saved);
  assert.deepEqual(parseScriptBullets(scriptRichText(doc), 0).bullets, bullets);
  assert.equal(scriptRichText(scriptRichDocument('', true)), '• ');
  assert.equal(scriptRichText(scriptRichDocument('One\nline\n\nAnother')), 'One\nline\n\nAnother');
});

test('script title, chapter and section blocks round-trip without exposing Markdown in the editor', () => {
  const script = '# My script\n\nOpening words.[pause]\n\n## Chapter one\n\n'
    + '[colour=teal]Important[/colour] words.\n\n### Detail\n\nClosing words.';
  const doc = scriptRichDocument(script);
  assert.deepEqual(doc.content!.map(block => block.type),
    ['heading', 'paragraph', 'heading', 'paragraph', 'heading', 'paragraph']);
  assert.deepEqual(doc.content!.filter(block => block.type === 'heading').map(block => block.attrs?.['level']), [1, 2, 3]);
  assert.equal(scriptRichText(doc), script);
  assert.equal(scriptRichText(scriptRichDocument(scriptRichText(doc))), script);
  assert.equal(doc.content![0]!.content![0]!.text, 'My script');
  assert.equal(scriptRichText(doc, 1, 3, false), 'My');
  assert.equal(scriptRichText(scriptRichDocument('## Chapter\nSpoken words.')), '## Chapter\n\nSpoken words.');
  const bullets = '• ## Supporting section\n\nKeep these words.';
  assert.equal(scriptRichText(scriptRichDocument(bullets, true)), bullets);
});

test('standalone Script autocue omits heading labels but preserves their child and following spoken content', () => {
  const document = JSON.stringify([
    { type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: 'Not spoken title' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Opening words.' }] },
    { type: 'heading', props: { level: 2 }, content: [{ type: 'text', text: 'Not spoken chapter' }],
      children: [{ type: 'paragraph', content: scriptInlineContent('[colour=teal]Nested words[/colour][pause]') }] },
    { type: 'heading', props: { level: 3 }, content: [{ type: 'text', text: 'Not spoken section' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Closing words.' }] },
  ]);
  const result = presentationScript(document, { script: true });
  assert.equal(result.text, 'Opening words.\n\nNested wordsPAUSE\n\nClosing words.');
  assert.ok(result.runs.some(run => run.text === 'Nested words' && run.styles.includes('colour-teal')));
  assert.ok(result.runs.some(run => run.styles.includes('cue-pause')));
  assert.equal(result.text.includes('Not spoken'), false);
  assert.equal(presentationScript(document).text.includes('Not spoken title'), true);
  assert.equal(presentationScript(JSON.stringify([
    { type: 'heading', content: [{ type: 'text', text: 'Only a title' }] },
  ]), { script: true }).text, '');
});

test('Script cards speak each body once without their rich titles or delivery directions', () => {
  const result = presentationScript(JSON.stringify([
    { id: 'opening', type: 'heading', props: { level: 2, scriptSection: true, scriptDirection: 'Never read this direction' },
      content: [{ type: 'text', text: 'Never read this title', styles: { bold: true } }],
      children: [{ id: 'body', type: 'paragraph', content: [
        { type: 'link', href: 'https://example.com/project', content: [{ type: 'text', text: 'Imagine', styles: { textColor: '#f1c21b' } }] },
        ...scriptInlineContent(' is ready.[pause]'),
      ] }] },
    { id: 'closing', type: 'heading', props: { level: 1, scriptSection: true, scriptDirection: 'Quietly' },
      content: [{ type: 'text', text: 'Closing title' }], children: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Thank you.' }] },
      ] },
  ]), { script: true });
  assert.equal(result.text, 'Imagine is ready.PAUSE\n\nThank you.');
  assert.ok(result.runs.some(run => run.text === 'Imagine' && run.styles.includes('colour-yellow')));
  assert.equal(result.text.includes('Never read'), false);
  assert.equal(result.text.includes('Quietly'), false);
});

test('podcast headings are editor-only even with sentence punctuation, colour spans and bullet continuations', () => {
  const script = '[colour=teal]# Title. Do not speak this.\n\nSpeak these words.[/colour][pause]\n\n## Chapter label\n\nContinue here.';
  const spoken = spokenScriptText(script);
  assert.equal(spoken.includes('Title'), false);
  assert.equal(spoken.includes('Chapter'), false);
  assert.match(spoken, /Speak these words/);
  assert.match(spoken, /Continue here/);
  const runs = annotatedPresentation(scriptReadingText(script));
  assert.ok(runs.runs.some(run => run.text.includes('Speak these words.') && run.styles.includes('colour-teal')));
  assert.ok(runs.runs.some(run => run.styles.includes('cue-pause')));
  const episode = episodeScriptText('# Episode title\n\nWelcome.', [{
    id: 'one', title: 'Saved card title', synopsis: '## Section. Editor only.\n\nActual story.',
    bullets: ['### Supporting label\n\nSpoken supporting point.', '## No spoken material'],
  }]);
  assert.equal(episode, 'Welcome.\n\nTopic 1\n\nActual story.');
});

test('standalone native script emphasis and atomic cues use the existing Elgato run protocol', () => {
  const content = scriptInlineContent('Begin [colour=teal]clearly[/colour][pause] then [colour=pink]finish[/colour][beat].');
  const result = presentationScript(JSON.stringify([{ type: 'paragraph', content }]));
  assert.equal(result.text, 'Begin clearlyPAUSE then finishBEAT.');
  assert.ok(result.runs.some(run => run.text === 'clearly' && run.styles.includes('colour-teal')));
  assert.ok(result.runs.some(run => run.text === 'finish' && run.styles.includes('colour-pink')));
  assert.deepEqual(result.runs.find(run => run.text === 'PAUSE')?.styles, ['cue-pause']);
  assert.deepEqual(result.runs.find(run => run.text === 'BEAT')?.styles, ['cue-beat']);
  assert.equal(result.text.includes('[colour'), false);
  assert.deepEqual(scriptAnnotationRuns('[colour=teal]One [colour=plain]plain[/colour] teal[/colour]')
    .map(run => [run.text, run.colour]), [['One ', 'teal'], ['plain', undefined], [' teal', 'teal']]);
});
test('desktop speech selects the available panel, restores earlier handlers and waits for a revealed panel', async () => {
  const bundled = await build({
    stdin: { contents: "export { useDesktopCommand, runDesktopCommand } from './desktopCommands'; export { cleanups } from 'react';",
      resolveDir: fileURLToPath(new URL('../src/services', import.meta.url)) },
    bundle: true, write: false, platform: 'node', format: 'cjs',
    plugins: [{ name: 'command-hook-fixture', setup(builder) {
      builder.onResolve({ filter: /^react$/ }, () => ({ path: 'react', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents:
        'export const cleanups = []; export const useRef = value => ({ current: value }); export const useLayoutEffect = effect => { effect(); }; export const useEffect = effect => { cleanups.push(effect()); };' }));
    } }],
  });
  const module = { exports: {} };
  runInNewContext(bundled.outputFiles[0]!.text, { module, exports: module.exports, setTimeout, Date });
  const { useDesktopCommand: register, runDesktopCommand: run, cleanups } = module.exports as {
    useDesktopCommand: (command: 'speak', handler: () => Promise<void>, available?: () => boolean) => void;
    runDesktopCommand: (command: 'speak') => Promise<void>;
    cleanups: (() => void)[];
  };
  const calls: string[] = [];
  let visible = false;
  try {
    register('speak', async () => { calls.push('current'); });
    register('speak', async () => { calls.push('preserved'); }, () => visible);
    await run('speak');
    assert.deepEqual(calls, ['current']);
    visible = true;
    await run('speak');
    assert.deepEqual(calls, ['current', 'preserved']);
    cleanups.pop()!();
    await run('speak');
    assert.equal(calls.at(-1), 'current');
    cleanups.pop()!();
    visible = false;
    register('speak', async () => { calls.push('revealed'); }, () => visible);
    const pending = run('speak');
    visible = true;
    await pending;
    assert.equal(calls.at(-1), 'revealed');
    register('speak', async () => { throw new Error('Microphone access failed'); });
    await assert.rejects(run('speak'), /Microphone access failed/);
  } finally { for (const cleanup of cleanups) cleanup(); }
});

test('voice submission sends through the composer exactly once, preserving the combined draft if blocked', async () => {
  let draft = 'Current draft';
  const sent: string[] = [];
  await submitVoiceTranscript(' new dictation ', draft, true, value => { draft = value; }, async value => { sent.push(value); });
  assert.deepEqual(sent, ['Current draft\nnew dictation']);
  await assert.rejects(submitVoiceTranscript('next dictation', draft, false, value => { draft = value; }, async () => { assert.fail('Must not send while busy'); }), /in your draft/);
  assert.equal(draft, 'Current draft\nnew dictation\nnext dictation');
  await assert.rejects(submitVoiceTranscript(' ', draft, true, () => assert.fail(), async () => assert.fail()), /No speech/);
  await assert.rejects(submitVoiceTranscript('retained speech', '', true, value => { draft = value; },
    async () => { throw new Error('Send failed'); }), /Send failed/);
  assert.equal(draft, 'retained speech');
});

test('voice interruptions cannot replay the previous action or auto-send unconfirmed or edited drafts', () => {
  const speech = 'Wait\nUse the other document';
  assert.equal(canSendVoiceInterruption(true, speech, speech), true);
  assert.equal(canSendVoiceInterruption(false, speech, speech), false);
  assert.equal(canSendVoiceInterruption(true, `Save a note\n${speech}`, speech), false);
  assert.equal(canSendVoiceInterruption(true, 'Edited while stopping', speech), false);
  assert.equal(canSendVoiceInterruption(true, '', ''), false);
});

test('spoken replies mention approvals waiting on screen', () => {
  assert.equal(spokenReply(' Done. ', 0), 'Done.');
  assert.equal(spokenReply('Drafted it.', 1), 'Drafted it. There is an approval waiting for you on screen.');
  assert.equal(spokenReply('', 2), 'There are 2 approvals waiting for you on screen.');
});

test('short spoken or typed requests end the voice conversation without ordinary voice mentions', () => {
  for (const text of ['you need to exit the voice conversation.', 'End voice mode', 'stop listening', 'Turn off voice chat please']) {
    assert.equal(isVoiceExitRequest(text), true, text);
  }
  for (const text of ['The voice of the customer matters', 'Stop. What did the voice agent say about pricing in the last workshop we ran together?', '']) {
    assert.equal(isVoiceExitRequest(text), false, text);
  }
});

test('presentation scripts preserve nested order, inline links, lists and table text', () => {
  const blocks = [
    { type: 'heading', content: [{ text: 'Opening' }] },
    { type: 'paragraph', content: [{ text: 'A ' }, { type: 'link', content: [{ text: 'linked phrase' }] }],
      children: [{ type: 'bulletListItem', content: [{ text: 'Nested' }] }] },
    { type: 'numberedListItem', content: [{ text: 'First' }] },
    { type: 'numberedListItem', content: [{ text: 'Second' }] },
    { type: 'table', content: { type: 'tableContent', rows: [{ cells: [[{ text: 'A' }], { type: 'tableCell', content: [{ text: 'B' }] }] }] } },
    { type: 'image', props: { caption: 'Caption' } },
  ];
  const original = JSON.stringify(blocks);
  const result = presentationScript(original);
  assert.equal(result.text, 'Opening\nA linked phrase\n  - Nested\n1. First\n2. Second\nA | B\nCaption');
  assert.equal(result.warnings.length, 1);
  assert.equal(JSON.stringify(blocks), original);
});
test('presentation spacing follows authored empty blocks and hard breaks without extra blank lines', () => {
  const result = presentationScript(JSON.stringify([
    { type: 'paragraph', content: [{ text: 'First' }, { type: 'hardBreak' }, { text: 'Second' }] },
    { type: 'paragraph', content: [] },
    { type: 'paragraph', content: [{ text: 'Third\r\nFourth\n\nFifth' }] },
    { type: 'paragraph', content: [] },
  ]));
  assert.equal(result.text, 'First\nSecond\n\nThird\nFourth\n\nFifth\n');
  assert.equal(result.runs.map(run => run.text).join(''), result.text);
});
test('presentation includes linked names in paragraphs, nested links and tables with inherited emphasis', () => {
  const document = JSON.stringify([
    { type: 'heading', content: [{ type: 'entityMention', props: { entityType: 'project', entityId: 'hidden' } }] },
    { type: 'paragraph', content: [
      { text: 'Introducing ' },
      { type: 'link', styles: { bold: true, textColor: '#3ddbd9' }, content: [
        { type: 'entityMention', props: { entityType: 'project', entityId: 'imagine' } },
      ] },
      { text: ' and ' },
      { type: 'noteMention', props: { noteId: 'notes' } },
    ] },
    { type: 'table', content: { rows: [{ cells: [[
      { type: 'entityMention', props: { entityType: 'company', entityId: 'company' } },
    ]] }] } },
  ]);
  const seen: unknown[] = [];
  const result = presentationScript(document, { script: true, resolveMention: value => {
    seen.push(value);
    const item = value as { props: { entityId?: string; noteId?: string } };
    return item.props.entityId === 'imagine' ? 'Imagine' : item.props.noteId ? 'Supporting notes' : 'Company';
  } });
  assert.equal(result.text, 'Introducing Imagine and Supporting notes\nCompany');
  assert.deepEqual(result.runs.find(run => run.text === 'Imagine')?.styles, ['bold', 'colour-teal']);
  assert.equal(seen.length, 3);
  assert.throws(() => presentationScript(document, { script: true }), /resolve a linked name/);
});

test('presentation preparation awaits linked-name retrieval and propagates lookup failures', async () => {
  const bundled = await build({
    entryPoints: [fileURLToPath(new URL('../src/features/autocue/preparePresentationScript.ts', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'cjs',
    plugins: [{ name: 'presentation-link-fixture', setup(builder) {
      builder.onResolve({ filter: /notes\/linkLabels$/ }, () => ({ path: 'labels', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: `
        let title;
        export async function prepareEntityLinkExport(blocks) {
          await Promise.resolve();
          if (blocks[0].props?.fail) throw new Error('Link lookup failed');
          title = 'Imagine';
        }
        export function inlineText() { return title; }
      ` }));
    } }],
  });
  const module = { exports: {} as { preparePresentationScript: (json: string) => Promise<{ text: string }> } };
  runInNewContext(bundled.outputFiles[0]!.text, { module, exports: module.exports });
  const content = [{ type: 'paragraph', content: [
    { type: 'entityMention', props: { entityType: 'project', entityId: 'imagine' } },
  ] }];
  assert.equal((await module.exports.preparePresentationScript(JSON.stringify(content))).text, 'Imagine');
  await assert.rejects(module.exports.preparePresentationScript(JSON.stringify([
    { ...content[0], props: { fail: true } },
  ])), /Link lookup failed/);
});
test('presentation retains inline formatting, heading emphasis, list markers and literal text safely', () => {
  const result = presentationScript(JSON.stringify([
    { type: 'heading', content: [{ text: 'Heading' }] },
    { type: 'bulletListItem', content: [
      { text: '<img src=x onerror=alert(1)>', styles: { bold: true, italic: true, textColor: 'red' } },
      { text: ' more', styles: { underline: true, strike: true, code: true } },
    ], children: [{ type: 'checkListItem', props: { checked: true }, content: [{ text: 'Nested', styles: { italic: true } }] }] },
    { type: 'codeBlock', content: [{ text: 'literal()' }] },
  ]));
  assert.equal(result.text, 'Heading\n- <img src=x onerror=alert(1)> more\n  [x] Nested\nliteral()');
  assert.deepEqual(result.runs.find(run => run.text === 'Heading')?.styles, ['bold']);
  assert.deepEqual(result.runs.find(run => run.text.startsWith('<img'))?.styles, ['bold', 'italic']);
  assert.deepEqual(result.runs.find(run => run.text === ' more')?.styles, ['underline', 'strike', 'code']);
  assert.deepEqual(result.runs.find(run => run.text === 'Nested')?.styles, ['italic']);
  assert.deepEqual(result.runs.find(run => run.text === 'literal()')?.styles, ['code']);
  assert.equal(result.runs.map(run => run.text).join(''), result.text);
});
test('presentation extraction rejects malformed, excessively large and unsupported documents', () => {
  assert.throws(() => presentationScript('{'));
  assert.throws(() => presentationScript('{}'), /block document/);
  assert.throws(() => presentationScript('[null]'), /invalid block/);
  assert.throws(() => presentationScript(JSON.stringify([{ type: 'table', content: { rows: [{}] } }])), /unsupported table/);
  assert.throws(() => presentationScript(JSON.stringify([{ content: 'a'.repeat(500_001) }])), /500,000/);
  assert.equal(presentationScript('[]').text, '');
});

test('a Freeform slide page is accepted only when self-contained and on the shared theme', async () => {
  const page = '<!doctype html><style>h1{font:800 200px var(--display);color:var(--accent)}</style><h1>The gap is at the handoff.</h1>'
    + '<svg xmlns="http://www.w3.org/2000/svg"><path id="a" d="M0 0h9"/><use href="#a"/></svg>'
    + '<script>window.reveal=function(step){document.body.dataset.step=String(step)}</script>';
  assert.equal(parseFreeformHtml(page), page);
  assert.equal(freeformHtmlText(page), 'The gap is at the handoff.');
  const body = (extra: string): string => page.replace('<h1>', `${extra}<h1>`);
  assert.throws(() => parseFreeformHtml(page.replace('window.reveal=', 'window.show=')), /window\.reveal/);
  assert.throws(() => parseFreeformHtml(body('<img src="https://example.com/a.png">')), /<img>/);
  assert.throws(() => parseFreeformHtml(body('<style>@import "a.css";</style>')), /outside itself/);
  assert.throws(() => parseFreeformHtml(body('<p style="background:url(//example.com/a)">x</p>')), /outside itself/);
  assert.throws(() => parseFreeformHtml(body('<p onclick="go()">x</p>')), /handler/);
  assert.throws(() => parseFreeformHtml(page.replace('document.body', 'fetch("/x");document.body')), /reaches outside/);
  assert.throws(() => parseFreeformHtml(page.replace('document.body', 'window.parent.postMessage(1,"*");document.body')), /reaches outside/);
  assert.throws(() => parseFreeformHtml(page.replace('var(--accent)', '#C8F65A')), /theme variables/);
  assert.throws(() => parseFreeformHtml(page + ' '.repeat(FREEFORM_HTML_LIMIT)), /under/);
  // Athena Desktop validates the same pages with its own copy of the check.
  const copy = (path: string): Promise<string> => readFile(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
  assert.equal(await copy('../../athena-desktop/src/freeformHtml.ts'), await copy('../../knowledge-hub-backend/src/utils/freeformHtml.ts'));
});
