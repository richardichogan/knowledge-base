import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import '../src/agents/specialists/scriptVisuals.js';
import { agentPauseKey, checkAgentLoop, loopPauses, resolvePause } from '../src/goals/loopBreaker.js';
import { queueScriptVisuals } from '../src/services/scriptVisualJobs.js';
import { SCRIPT_VISUAL_SPECIALIST } from '../src/utils/scriptVisualJobs.js';
import { imagineCueSheet, imaginePlanSchema, readImaginePlan, type ImagineHtmlDesignRequest } from '../src/services/imagineHtmlDesign.js';
import { scriptVisualSource, visualCueResolver, visualSourceBlocks } from '../src/utils/scriptVisuals.js';
import { layoutVisualPattern } from '../src/utils/visualPatterns.js';
import { expandVisualRecipe } from '../src/utils/visualRecipes.js';
import type { VisualNode, VisualPatternSubject } from '../src/types/visualComposition.js';

const section = { id: 'intro', children: [
  { id: 'first', content: 'Two partners. Contoso has the first.' },
  { id: 'second', content: 'Microsoft runs the platform. Microsoft runs the platform.' },
] };
const blocks = visualSourceBlocks(section);

test('a mixed hub centres both unequal columns on the focus without compressing the second asset gap', () => {
  const subjects: VisualPatternSubject[] = ['core', 'a', 'b', 'c', 'd', 'e'].map(id =>
    ({ id, label: id, detail: '', tone: 'teal', reveal: 0 }));
  subjects[4]!.asset = 'agent';
  subjects[5]!.asset = 'owner';
  const { nodes } = layoutVisualPattern({ type: 'hub', kind: 'panel', focus: 'core', subjects }, []);
  const centre = (node: VisualNode) => node.y + node.height / 2;
  const focus = centre(nodes[0]!);
  assert.ok(Math.abs(centre(nodes[2]!) - focus) <= 1);
  const [first, last] = nodes.slice(4);
  assert.equal(last!.y - first!.y - first!.height, 48);
  // Asset connectors anchor at the graphic centre, not halfway down the captioned box.
  assert.ok(Math.abs((first!.y + last!.y) / 2 + 100 - focus) <= 1);
  for (const [i, a] of nodes.entries()) {
    for (const b of nodes.slice(i + 1)) {
      assert.ok(Math.max(b.x - a.x - a.width, a.x - b.x - b.width, b.y - a.y - a.height, a.y - b.y - b.height) >= 24);
    }
  }
});

test('four cycle stages flank the centre in order and the closing link follows the ring', () => {
  const subjects: VisualPatternSubject[] = ['core', 'a', 'b', 'c', 'd'].map(id =>
    ({ id, label: id, detail: '', tone: 'blue', reveal: 0 }));
  const { nodes, links } = layoutVisualPattern({ type: 'cycle', kind: 'panel', focus: 'core', subjects },
    [{ from: 'd', to: 'a', label: '', reveal: 0, tone: 'blue', style: 'solid', fromPort: 'bottom' }]);
  assert.deepEqual(nodes.slice(1).map(n => [Math.sign(n.x + n.width / 2 - 800), Math.sign(n.y + n.height / 2 - 520)]),
    [[1, -1], [1, 1], [-1, 1], [-1, -1]]);
  assert.equal(links[0]?.route, 'arc');
  assert.equal(links[0]?.fromPort, undefined);
});

test('gather keeps each peer visible before and after its cue and reserves space for the focus', () => {
  const subjects = ['agent', 'system', 'automation', 'owner'].map(asset => ({ asset, label: asset, tone: 'teal' }));
  const focus = { label: 'Outcome', asset: 'outcome', tone: 'success', reveal: 2 };
  for (const count of [2, 3, 4]) {
    const recipe = { type: 'gather', subjects: subjects.slice(0, count), focus, caption: 'Separate systems', gatherAt: 1 };
    const { nodes } = expandVisualRecipe(recipe, 2);
    const peers = nodes.slice(0, count);
    assert.ok(peers.every(n => n.reveal === 0 && n.states?.[0]?.at === 1 && n.states[0].y === 368 && n.y !== 368));
    assert.deepEqual(nodes.find(n => n.id === 'gather-caption')?.states, [{ at: 1, opacity: 0 }]);
    const row = [...peers.map(n => ({ ...n, x: n.states![0]!.x! })), nodes[count]!].sort((a, b) => a.x - b.x);
    assert.ok(row.every((n, i) => n.x >= 80 && n.x + n.width <= 1520 && (!i || row[i - 1]!.x + row[i - 1]!.width <= n.x)));
    assert.throws(() => expandVisualRecipe({ ...recipe, focus: { ...focus, asset: 'agent' } }, 2), /different asset/);
  }
});

test('unpack aligns the last step with its parts and rejects early opening or reversed cues', () => {
  const steps = ['worker', 'coin', 'person'].map((icon, reveal) => ({ icon, label: icon, tone: 'blue', reveal }));
  const open = { title: 'Decision', reveal: 3, parts: ['A', 'B', 'C', 'D'] };
  const recipe = { type: 'unpack', steps, open };
  const { nodes, links } = expandVisualRecipe(recipe, 3);
  assert.deepEqual(nodes.slice(0, 3).map(n => n.x), [80, 480, 880]);
  assert.equal(links.at(-1)?.from, 'step-3');
  assert.equal(links.at(-1)?.to, 'unpack-box');
  assert.deepEqual(nodes.filter(n => n.id.startsWith('part-')).map(n => [n.x, n.y, n.reveal]),
    [[888, 568, 3], [1200, 568, 3], [888, 680, 3], [1200, 680, 3]]);
  assert.throws(() => expandVisualRecipe({ ...recipe, open: { ...open, reveal: 2 } }, 3), /open reveal/);
  assert.throws(() => expandVisualRecipe({ ...recipe, steps: [...steps].reverse() }, 3), /step 2 reveal/);
});

test('the serialized Imagine schema defines every required property, including id on kept slides', () => {
  const sceneItems = (repair: boolean) =>
    JSON.parse(JSON.stringify(imaginePlanSchema(4, repair))).schema.properties.scenes.items;
  const fresh = sceneItems(false);
  const [redesigned, kept] = sceneItems(true).anyOf;
  assert.deepEqual(redesigned, fresh);
  for (const branch of [fresh, fresh.properties.items.items, redesigned, kept]) {
    assert.deepEqual(branch.required, Object.keys(branch.properties));
  }
  assert.equal(fresh.properties.id.type, 'string');
  assert.deepEqual(kept.properties.id, fresh.properties.id);
  assert.deepEqual(kept.properties.html.enum, ['keep']);
});

test('nine failed sections and a saved pause do not block visual requests or replay an old job', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(await readFile(new URL('../src/db/migrations/110_agent_jobs.sql', import.meta.url), 'utf8'));
    await pg.exec(`
      ALTER TABLE agent_jobs ADD assignment_id uuid, ADD protocol_version integer, ADD origin_trace_id uuid;
      CREATE TABLE agent_assignments (id uuid, subject_type text, subject_id text, status text);
      CREATE TABLE notes (id text, content text, status text);
      CREATE TABLE sync_state (source text PRIMARY KEY, last_cursor text, last_sync_at timestamptz, item_count int, updated_at timestamptz);
      INSERT INTO agent_jobs(id, specialist, subject_type, subject_id, status, worker_pool, error)
      SELECT gen_random_uuid(), 'script-visual-designer', 'script-visuals', 'deck', 'failed', 'test', 'Bad cue' FROM generate_series(1,9);
    `);
    const query = pg.query.bind(pg);
    const db = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool;
    const script = { ...section, type: 'heading', props: { scriptSection: true, scriptTheme: 'imagine' } };
    const content = JSON.stringify({ title: 'Deck', contentType: 'script', contentJson: JSON.stringify([script]) });
    await pg.query("INSERT INTO notes VALUES ('deck', $1, 'active')", [content]);
    const first = await queueScriptVisuals(db, 'deck', '', { requestedBy: 'app' });
    assert.equal(first.status, 'queued');
    await pg.exec("UPDATE agent_jobs SET status='failed' WHERE status='queued'");
    const key = agentPauseKey(SCRIPT_VISUAL_SPECIALIST, 'script-visuals', 'deck');
    const other = { kind: 'agent', key: agentPauseKey('other', 'note', 'deck'), specialist: 'other', status: 'open' };
    const pauses = [{ kind: 'agent', key, specialist: SCRIPT_VISUAL_SPECIALIST, status: 'open' }, other];
    await pg.query("INSERT INTO sync_state(source,last_cursor) VALUES ('agent-loop-breaker',$1)", [JSON.stringify({ pauses })]);
    assert.deepEqual(await loopPauses(db), [other]);
    assert.equal((await checkAgentLoop(db, { specialist: 'other', specialistName: 'Other', subjectType: 'note',
      subjectId: 'deck', subjectTitle: 'Deck' }))?.key, other.key);
    await assert.rejects(resolvePause(db, key, 'resumed'), /no longer exists/);
    const next = await queueScriptVisuals(db, 'deck', '', { requestedBy: 'chat', conversationId: 'chat' });
    assert.equal(next.status, 'queued');
    const repeat = await queueScriptVisuals(db, 'deck', '', { requestedBy: 'app' });
    assert.equal(repeat.status, 'already_running');
    assert.equal(repeat.job.id, next.job.id);
    assert.deepEqual((await pg.query('SELECT status,count(*)::int AS n FROM agent_jobs GROUP BY status ORDER BY status')).rows,
      [{ status: 'failed', n: 10 }, { status: 'queued', n: 1 }]);
    assert.deepEqual((await pg.query('SELECT content FROM notes')).rows, [{ content }]);
  } finally { await pg.close(); }
});

const request: ImagineHtmlDesignRequest = {
  section, source: scriptVisualSource(section), blocks, spokenBlocks: blocks, instruction: '',
  opening: false, closing: false, outline: [], neighbours: { previous: null, next: null },
  priorScenes: [], supportingContext: [], existing: null, targetedSceneEdit: false,
};
const { cues, script } = imagineCueSheet(blocks);
const scene = {
  id: 'partners', template: 'concept', title: 'Two partners', subtitle: '', cueIndex: 0,
  visualSummary: 'A split stage', items: [{ label: 'Contoso', detail: '', cueIndex: 2 }],
  html: '<style>.mark{color:#0F62FE;background:#fff}</style><div class="mark">Contoso</div>'
    + '<svg><path stroke="#161616"/></svg><script>window.reveal = function(step){}</script>',
};

test('Imagine cues are exact, unique playback positions even with repeated spoken phrases', () => {
  const resolve = visualCueResolver(section);
  assert.match(script[0]!.textWithCueIndices, /\[0\]Two/);
  assert.match(script[0]!.textWithCueIndices, /\[1\]the/);
  assert.ok(cues.some(cue => cue.blockId === 'second' && cue.quote === ''));
  assert.ok(!cues.some(cue => cue.quote === 'Microsoft runs the platform.'));
  for (const cue of cues) assert.ok(resolve(cue));
  const plan = readImaginePlan({ scenes: [{ ...scene, cueIndex: 1, items: [{ ...scene.items[0]!, cueIndex: 1 }],
    visualSummary: 'x'.repeat(241) }] }, request, cues);
  const slide = plan.scenes[0]!;
  assert.deepEqual(slide.items[0]!.cue, { blockId: 'first', quote: 'the first.' });
  assert.equal(resolve(slide.items[0]!.cue)?.offset, 'Two partners. Contoso has '.length);
  assert.ok(slide.visualSummary!.length <= 240);
  assert.equal(slide.html, scene.html.replace('#0F62FE', 'var(--accent)').replace('#fff', 'var(--surface)').replace('#161616', 'var(--text)'));
  assert.equal(plan.source, request.source);
});

test('one correction receives colour, cue, template and item problems together without relaxing the sandbox', () => {
  const bad = { ...scene, template: 'other', html: scene.html.replace('#fff', '#ff00ff'), cueIndex: 3,
    items: [...scene.items, { label: '', detail: '', cueIndex: 999 }] };
  const unsafe = { ...scene, id: 'unsafe', html: scene.html + '<img src="https://example.org/">' };
  assert.throws(() => readImaginePlan({ scenes: [bad, unsafe] }, request, cues), (error: Error) => {
    for (const problem of ['colour value', 'precedes', 'invalid cueIndex', 'invalid template', 'item 2 label', 'uses <img>']) {
      assert.ok(error.message.includes(problem), error.message);
    }
    return true;
  });
});

test('a measured repair preserves the unaffected page, the presenter setting and the original scene order', () => {
  const second = { ...scene, id: 'platform', cueIndex: cues.length - 1, items: [] };
  const existing = readImaginePlan({ scenes: [scene, second] }, request, cues);
  for (const slide of existing.scenes) slide.presenterLayout = true;
  const repair = { ...request, existing, targetedSceneEdit: true, renderedIssues: [{ sceneId: 'platform', issue: 'Overflow' }] };
  const keep = { id: scene.id, html: 'keep' };
  const fixed = readImaginePlan({ scenes: [keep, { ...second, html: second.html.replace('Contoso', 'Microsoft') }] }, repair, cues);
  assert.deepEqual(fixed.scenes[0], existing.scenes[0]);
  assert.equal(fixed.scenes[1]!.presenterLayout, true);
  assert.match(fixed.scenes[1]!.html!, /Microsoft/);
  assert.throws(() => readImaginePlan({ scenes: [scene, second] }, repair, cues), /must use html:"keep"/);
  assert.throws(() => readImaginePlan({ scenes: [second, keep] }, repair, cues), /existing order/);
});
