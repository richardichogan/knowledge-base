import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewSlideFit } from './slideFit.mjs';

const deckScene = (id, title, deck) => ({ id, title, theme: 'imagine', template: 'concept', subtitle: '', items: [],
  imageUrl: '', imageAlt: '', composition: { label: '', imagePrompt: '', nodes: [], links: [], deck } });
const rows = labels => ({ layout: 'cards', direction: 'rows', groups: [{ label: '', cards: labels.map(([title, detail = '']) =>
  ({ title, detail, kicker: '', meta: '', reveal: 0 })) }] });

test('the rendered worker checks whole words on cards and icons, and the tops of mixed-height stage headings', async () => {
  const labels = ['Industry processes', 'Applications', 'Data', 'Security', 'Organisational change'];
  const scenes = [
    deckScene('why-us', 'We already work across operations and technology.', rows(labels.map(label => [label]))),
    deckScene('qualification', 'Look for recurring work where delays or failures matter.', {
      ...rows([['Exception backlog', 'Unresolved cases accumulate'], ['Repeated follow-ups', 'Teams chase one another for updates'],
        ['Case reconstruction', 'Experienced staff piece together the history'], ['Inconsistent decisions', 'People see different fragments of the record']]),
      intro: 'Several participants, one identifiable outcome', footnote: { lead: '', text: 'Ask for a recent example.', reveal: 0 },
    }),
    deckScene('icon-labels', 'We already work across operations and technology.', { layout: 'icons', items: labels.map((title, i) =>
      ({ title, detail: '', icon: ['worker', 'system', 'document', 'check', 'person'][i], reveal: 0 })) }),
    deckScene('how-to-sell', 'Start with the client’s work.', { layout: 'stages', stages: [
      ['Understand the work', 'What problem needs solving?'], ['Test the fit', 'Is this a suitable opportunity?'],
      ['Explain the offer', 'How could Imagine Enterprise help?'],
    ].map(([title, heading]) => ({ title, heading, bullets: [], reveal: 0 })) }),
    { id: 'hidden-overflow', theme: 'freeform', title: 'Broken word', template: 'concept', items: [],
      html: '<style>h1{width:3ch;overflow-wrap:anywhere}</style><h1>reconstruction</h1><script>window.reveal=function(){}</script>' },
  ];
  const { slides } = await reviewSlideFit(scenes, new AbortController().signal);
  assert.deepEqual(slides.slice(0, 4), scenes.slice(0, 4).map(({ id }) => ({ id, issue: null })));
  // The text stays inside this narrow box: scrollWidth alone would approve it.
  assert.match(slides[4].issue, /"reconstruction" breaks across lines/);
});

test('a split slide needs a full-bleed library picture and room for all its copy', async () => {
  const deck = { layout: 'split', image: 'operations', detail: '',
    callout: { lead: 'Start here:', text: 'Trace one exception across teams.', place: 'top', reveal: 0 },
    footnote: { lead: 'Next step', text: 'Identify the owner of the last handoff.', reveal: 0 } };
  const scene = { ...deckScene('in-practice', 'Follow the handoffs from the first report of an exception to the person who can resolve it.', deck),
    subtitle: 'Use the records from one example to distinguish the documented process from the work people actually do.' };
  const noPhoto = deckScene('missing-photo', scene.title, { ...deck, image: 'unavailable' });
  const overfull = { ...scene, id: 'overfull', title: Array(12).fill(scene.title).join(' ') };
  const { slides } = await reviewSlideFit([scene, noPhoto, overfull], new AbortController().signal);
  assert.deepEqual(slides[0], { id: scene.id, issue: null });
  assert.match(slides[1].issue, /missing its library picture/);
  assert.ok(slides[2].issue, 'A heading that crowds the callouts or footer cannot be marked ready.');
});

test('Imagine HTML slides retain their master and check every reveal against the master and camera-safe areas', async () => {
  const scene = { id: 'imagine-page', theme: 'imagine', template: 'concept', title: 'The point is clear', subtitle: '',
    items: [{ label: 'First beat' }, { label: 'Second beat' }], presenterLayout: true,
    html: '<style>body{font-family:var(--body)}#late{display:none;position:absolute;left:120px;top:20px;font-size:36px}</style>'
      + '<p id="late">Late headline collision</p><script>window.reveal=function(step){document.querySelector("#late").style.display=step===2?"block":"none"}</script>' };
  const { slides } = await reviewSlideFit([scene], new AbortController().signal);
  assert.match(slides[0].issue, /build step 2:.*Imagine content area reserved by the slide master/);
});

test('Imagine HTML text is kept out of the presenter-video safe area', async () => {
  const scene = { id: 'camera-page', theme: 'imagine', template: 'concept', title: 'The point is clear', subtitle: '',
    items: [{ label: 'First beat' }], presenterLayout: true,
    html: '<style>p{position:absolute;left:1310px;top:680px;font-size:36px}</style>'
      + '<p>Camera collision</p><script>window.reveal=function(){}</script>' };
  const { slides } = await reviewSlideFit([scene], new AbortController().signal);
  assert.match(slides[0].issue, /presenter-video safe area/);
});
