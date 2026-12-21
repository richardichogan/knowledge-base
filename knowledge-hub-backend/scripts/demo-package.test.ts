import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getDb } from '../src/db/db.js';
import { importDemoPackage } from '../src/services/noteRecords.js';
import { appDemoActionLabel, buildDemoPackageNote, validateScriptAppDemo } from '../src/utils/scriptDemoPackage.js';
import { parseScriptDemo, readScriptDemo, type ScriptDemo, type ScriptNavigationDemo } from '../src/utils/scriptDemo.js';
import type { VisualScriptBlock } from '../src/utils/scriptVisuals.js';

const manifest = {
  schema: 'athena-demo-manifest/1',
  app: { id: 'acme-orders', name: 'Acme Orders', origin: 'http://localhost:5173' },
  start: { route: 'home' },
  routes: [
    { id: 'home', label: 'Home', path: '/', ready: 'home-summary' },
    { id: 'orders', label: 'Open orders', path: '/orders?view=open', ready: 'orders-table' },
  ],
  targets: [
    { id: 'nav-orders', label: 'Orders link', kind: 'link', to: 'orders', description: 'Orders item in the navigation' },
    { id: 'home-summary', label: 'Summary tiles', kind: 'point', route: 'home', description: 'KPI tiles' },
    { id: 'orders-table', label: 'Orders table', kind: 'point', route: 'orders', description: 'Open orders grid' },
    { id: 'orders-tab-late', label: 'Late tab', kind: 'tab', route: 'orders', description: 'Late orders tab' },
    { id: 'orders-search', label: 'Search orders', kind: 'search', route: 'orders', values: ['Contoso', ''], description: 'Search box' },
  ],
};
const script = '## Opening\n\nTake a planner called Sam.\n\n## Finding late orders\n\nLet\'s open the orders list.\nEverything at risk sits under the late tab.\n';
const plan = {
  schema: 'athena-demo-plan/1', app: 'acme-orders', title: 'Acme Orders: late orders',
  sections: [
    { title: 'Opening', directions: 'Camera only.', actions: [] },
    { title: 'Finding late orders', actions: [
      { action: 'inspect', target: 'nav-orders', phrase: 'open the orders list' },
      { action: 'inspect', target: 'orders-tab-late', phrase: 'under the late tab' },
      { action: 'type', target: 'orders-search', value: 'Contoso', phrase: 'under the late tab' },
    ] },
  ],
};
let ids = 0;
const build = (overrides: { manifest?: unknown; script?: string; plan?: unknown } = {}): ReturnType<typeof buildDemoPackageNote> =>
  buildDemoPackageNote({ manifest: JSON.stringify(overrides.manifest ?? manifest), script: overrides.script ?? script,
    plan: JSON.stringify(overrides.plan ?? plan) }, () => `block-${++ids}`);
const withActions = (actions: unknown[]): unknown => ({ ...plan, sections: [plan.sections[0], { ...plan.sections[1], actions }] });

test('a valid demo package becomes a titled Script whose sections carry directions and anchored application walkthroughs', () => {
  const built = build();
  assert.equal(built.title, 'Acme Orders: late orders');
  assert.equal(built.sections, 2);
  assert.equal(built.actions, 3);
  assert.deepEqual(built.manifest.app, manifest.app);
  const [title, opening, late] = built.blocks;
  assert.equal(title?.props?.['level'], 1);
  assert.equal(opening?.props?.['scriptSection'], true);
  assert.equal(opening?.props?.['scriptKind'], 'demo');
  assert.equal(opening?.props?.['scriptDirection'], 'Camera only.');
  assert.equal(opening?.props?.['scriptDemo'], '');
  assert.equal((late?.children?.[0]?.content as Array<{ text: string }>)[0]?.text,
    'Let\'s open the orders list. Everything at risk sits under the late tab.');
  const demo = readScriptDemo(late!);
  assert.equal(demo?.version, 4);
  assert.deepEqual(demo?.version === 4 && demo.actions.map(action => [action.action, action.cue.quote]), [
    ['inspect', 'open the orders list'], ['inspect', 'under the late tab'], ['type', 'under the late tab'],
  ]);
  const sections = built.blocks.filter(block => block.props?.['scriptSection']);
  assert.doesNotThrow(() => validateScriptAppDemo(built.manifest, sections));
});

test('a missing manifest update rejects the entire import and never launches note processing', async t => {
  const pool = getDb();
  const events: string[] = [];
  const outside = t.mock.method(pool, 'query', async () => assert.fail('unexpected post-commit work'));
  t.mock.method(pool, 'connect', async () => ({
    query: async (sql: string, values?: unknown[]) => {
      if (sql.includes('WITH targets AS')) return { rows: [] };
      if (sql.includes('INSERT INTO notes')) {
        events.push('insert');
        return { rows: [{ id: 'note', content: values?.[0], status: 'active', project_id: null }] };
      }
      if (sql.includes('SET demo_manifest')) {
        events.push('manifest');
        return { rows: [], rowCount: 0 };
      }
      events.push(sql);
      return { rows: [] };
    },
    release() { events.push('release'); },
  }));
  await assert.rejects(importDemoPackage(pool, { manifest: JSON.stringify(manifest), script, plan: JSON.stringify(plan) }),
    /manifest could not be saved/);
  assert.deepEqual(events, ['BEGIN', 'insert', 'manifest', 'ROLLBACK', 'release']);
  assert.equal(outside.mock.callCount(), 0);
});

test('a demo package that breaks the contract is rejected with the rule it broke', () => {
  assert.throws(() => build({ manifest: { ...manifest, schema: 'athena-demo-manifest/2' } }), /schema/);
  assert.throws(() => build({ manifest: { ...manifest, app: { ...manifest.app, origin: 'http://example.com' } } }), /origin/);
  assert.throws(() => build({ manifest: { ...manifest, app: { ...manifest.app, origin: 'http://localhost:5173/app' } } }), /exact origin/);
  assert.throws(() => build({ manifest: { ...manifest, targets: [...manifest.targets, { id: 'save', label: 'Save', kind: 'drag', description: 'Save' }] } }), /kind/);
  assert.throws(() => build({ manifest: { ...manifest, targets: [...manifest.targets, { id: 'save', label: 'Save', kind: 'button', description: 'Save' }] } }), /either "to"/);
  assert.throws(() => build({ manifest: { ...manifest, targets: manifest.targets.map(target => target.id === 'nav-orders' ? { ...target, to: undefined } : target) } }), /missing to/);
  assert.throws(() => build({ script: '# Title\n\n## Opening\n\nWords.' }), /#/);
  assert.throws(() => build({ plan: { ...plan, app: 'other-app' } }), /app\.id/);
  assert.throws(() => build({ plan: { ...plan, sections: [plan.sections[0]] } }), /exactly 2 section/);
  assert.throws(() => build({ plan: withActions([{ action: 'inspect', target: 'orders-table', phrase: 'not in the narration' }]) }), /exactly once/);
  assert.throws(() => build({ plan: withActions([{ action: 'inspect', target: 'orders-table', phrase: 'under the late tab' }]) }), /on route "orders", but the demo is on "home"/);
  assert.throws(() => build({ plan: withActions([
    { action: 'inspect', target: 'nav-orders', phrase: 'open the orders list' },
    { action: 'type', target: 'orders-search', value: 'Fabrikam', phrase: 'under the late tab' },
  ]) }), /not one of the declared values/);
  assert.throws(() => build({ plan: withActions([
    { action: 'inspect', target: 'nav-orders', phrase: 'open the orders list' },
    { action: 'type', target: 'orders-tab-late', value: 'Contoso', phrase: 'under the late tab' },
  ]) }), /only search and choose targets accept a value/);
  assert.throws(() => build({ plan: withActions([
    { action: 'inspect', target: 'orders-tab-late', phrase: 'under the late tab' },
    { action: 'inspect', target: 'nav-orders', phrase: 'open the orders list' },
  ]) }), /narration order/);
});

test('buttons, choices, text locators, setup and on-screen notes follow the same route rules', () => {
  const driven = { ...manifest,
    targets: [...manifest.targets,
      { id: 'nav-open-orders', label: 'Open orders button', kind: 'button', text: 'Orders', withinLabel: 'Main navigation', to: 'orders', description: 'Navigation button' },
      { id: 'orders-approve', label: 'Approve', kind: 'button', route: 'orders', text: 'Approve', within: 'orders-table', first: true, after: 'gone', description: 'First approval' },
      { id: 'orders-reset', label: 'Reset', kind: 'button', route: 'home', text: 'Reset data', after: 'reset-confirm', description: 'Opens the reset dialog' },
      { id: 'reset-confirm', label: 'Confirm reset', kind: 'point', route: 'home', text: 'Confirm reset', inDialog: true, description: 'Dialog button' },
      { id: 'orders-status', label: 'Status', kind: 'choose', route: 'orders', text: 'Status', values: ['Late'], description: 'Status dropdown' },
    ],
    setup: [{ action: 'inspect', target: 'orders-reset' }] };
  const built = build({ manifest: driven, plan: withActions([
    { action: 'inspect', target: 'nav-open-orders', phrase: 'open the orders list', note: 'Every open order' },
    { action: 'type', target: 'orders-status', value: 'Late', phrase: 'under the late tab' },
    { action: 'inspect', target: 'orders-approve', phrase: 'under the late tab' },
  ]) });
  assert.deepEqual(built.manifest.setup, [{ action: 'inspect', target: 'orders-reset' }]);
  assert.deepEqual(built.manifest.targets.find(target => target.id === 'orders-approve'),
    { id: 'orders-approve', label: 'Approve', kind: 'button', description: 'First approval', route: 'orders', after: 'gone', text: 'Approve', within: 'orders-table', first: true });
  const demo = readScriptDemo(built.blocks[2]!);
  assert.ok(demo?.version === 4);
  assert.equal(demo.actions[0]?.note, 'Every open order');
  assert.equal(demo.actions[1]?.note, undefined);
  assert.equal(appDemoActionLabel(built.manifest, { action: 'inspect', target: 'orders-approve' }), 'Click Approve');
  assert.equal(appDemoActionLabel(built.manifest, { action: 'type', target: 'orders-status', value: 'Late' }), 'Choose "Late" in Status');

  const target = (extra: object): unknown => ({ ...driven, targets: [...driven.targets, { id: 'extra', label: 'Extra', kind: 'point', description: 'Extra', ...extra }] });
  assert.throws(() => build({ manifest: target({ within: 'orders-table' }) }), /needs "text"/);
  assert.throws(() => build({ manifest: target({ text: 'A', within: 'orders-table', inDialog: true }) }), /only one of/);
  assert.throws(() => build({ manifest: target({ text: 'A', first: false }) }), /first must be true/);
  assert.throws(() => build({ manifest: target({ kind: 'button', to: 'orders', after: 'gone' }) }), /either "to"/);
  assert.throws(() => build({ manifest: target({ kind: 'button', after: 'missing' }) }), /unknown target "missing"/);
  assert.throws(() => build({ manifest: target({ kind: 'button', after: 'extra' }) }), /cannot reveal itself/);
  assert.throws(() => build({ manifest: target({ kind: 'button', route: 'home', after: 'orders-table' }) }), /another route/);
  const oneWay = (extra: object): unknown => target({ kind: 'button', route: 'orders', text: 'Prepare', after: 'gone', ...extra });
  assert.equal(build({ manifest: oneWay({ doneWhen: 'orders-table' }) }).manifest.targets.find(item => item.id === 'extra')?.doneWhen, 'orders-table');
  assert.throws(() => build({ manifest: oneWay({ after: undefined, to: 'home', doneWhen: 'orders-table' }) }), /only for a button whose result stays/);
  assert.throws(() => build({ manifest: oneWay({ doneWhen: 'missing' }) }), /doneWhen refers to unknown target "missing"/);
  assert.throws(() => build({ manifest: oneWay({ doneWhen: 'gone' }) }), /doneWhen refers to unknown target "gone"/);
  assert.throws(() => build({ manifest: oneWay({ doneWhen: 'extra' }) }), /not the button itself/);
  assert.throws(() => build({ manifest: oneWay({ doneWhen: 'home-summary' }) }), /another route/);
  assert.throws(() => build({ manifest: target({ doneWhen: 'orders-table' }) }), /unsupported field\(s\): doneWhen/);
  assert.throws(() => build({ manifest: oneWay({ route: undefined, doneWhen: 'orders-table' }),
    plan: withActions([{ action: 'inspect', target: 'extra', phrase: 'open the orders list' }]) }), /shows its result with "orders-table", which is on route "orders"/);
  assert.throws(() => build({ manifest: { ...driven, targets: [...driven.targets, { id: 'gone', label: 'Gone', kind: 'point', description: 'Gone' }] } }), /reserved/);
  assert.throws(() => build({ manifest: { ...driven, setup: [{ action: 'inspect', target: 'orders-approve' }] } }), /setup\[0\]: target "orders-approve" is on route "orders"/);
  assert.throws(() => build({ manifest: { ...driven, setup: [{ action: 'inspect', target: 'orders-reset', phrase: 'x' }] } }), /unsupported field/);
  assert.throws(() => build({ manifest: driven, plan: withActions([
    { action: 'inspect', target: 'nav-open-orders', phrase: 'open the orders list', note: '' },
  ]) }), /note must not be empty/);
});

test('saved application walkthroughs go stale with the narration and stay inside the imported manifest', () => {
  const built = build();
  const late = built.blocks[2]!;
  const sections = built.blocks.filter(block => block.props?.['scriptSection']);
  const demo = readScriptDemo(late);
  assert.ok(demo?.version === 4);
  const routeless: VisualScriptBlock = { ...late, props: { ...late.props, scriptDemo: JSON.stringify({ ...demo, actions: [
    { ...demo.actions[1]!, target: 'orders-table' },
  ] }) } };
  assert.throws(() => validateScriptAppDemo(built.manifest, [sections[0]!, routeless]), /on route "orders", but the demo is on "home"/);
  const changed: VisualScriptBlock = { ...late, children: [{ id: 'other', type: 'paragraph', content: [{ type: 'text', text: 'New words.', styles: {} }], children: [] }] };
  assert.throws(() => parseScriptDemo(late.props!['scriptDemo'], changed), /no longer matches|script changed/);
});

test('walkthroughs allow simultaneous actions but pilot cues must advance, including across paragraphs', () => {
  const section = build({ script: script.replace('Everything', '\nEverything') }).blocks[2]!;
  const demo = readScriptDemo(section);
  assert.ok(demo?.version === 4);
  const [first, second] = demo.actions;
  assert.ok(first && second && first.cue.blockId !== second.cue.blockId);
  const action: ScriptNavigationDemo['actions'][number] = { action: 'navigate', route: 'overview', cue: first.cue };
  const later = { ...action, cue: second.cue };
  for (const version of [3, 4]) {
    const parse = (actions: unknown[]): ScriptDemo => parseScriptDemo({ ...demo, version, actions }, section);
    assert.deepEqual(parse([action, action, later]).actions, [action, action, later]);
    assert.throws(() => parse([later, action]), /narration order/);
    assert.throws(() => parse([{ ...action, cue: { ...first.cue, quote: 123 } }]), /Invalid walkthrough phrase/);
    assert.throws(() => parse(Array(25).fill(action)), /1–24/);
  }
  assert.throws(() => parseScriptDemo({ version: 1, source: demo.source, actions: [
    { action: 'scope-list', cue: first.cue }, { action: 'jobs', cue: first.cue }, { action: 'first-job', cue: second.cue },
  ] }, section), /action order/);
});

test('the server rejects packages exceeding the UTF-8 byte budget before constructing a note', () => {
  let allocated = 0;
  assert.throws(() => buildDemoPackageNote({
    manifest: JSON.stringify(manifest).padEnd(150_000),
    script: script.replace('Take a planner called Sam.', `${'\u4e00'.repeat(3500)}\n\n`.repeat(80).trim()),
    plan: JSON.stringify(plan).padEnd(100_000),
  }, () => `unexpected-${++allocated}`), /larger than 1 MB/);
  assert.equal(allocated, 0);
});
