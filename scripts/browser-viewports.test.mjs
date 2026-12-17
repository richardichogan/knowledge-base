import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { browserModes, browserSelection } from './browser-fixtures.mjs';
import { test } from 'node:test';
import { browserWidths } from './browser-viewports.mjs';

test('mobile browser coverage is exclusively for the dedicated chat journey', () => {
  assert.deepEqual(browserWidths('chat'), [390]);
  for (const mode of [...browserModes.filter(name => name !== 'chat'), undefined]) {
    assert.deepEqual(browserWidths(mode), [1440], `${mode ?? 'default'} must remain desktop-only`);
  }
});

test('every fixture page has a runner or an explicit manual disposition', async () => {
  const root = new URL('../knowledge-hub-web/tests/', import.meta.url);
  const files = (await readdir(root)).filter(name => name.endsWith('.html'));
  const journeys = browserSelection([`--modes=${browserModes.join(',')}`]);
  const covered = new Set(journeys.map(({ page }) => page.split('?')[0]));
  const manual = ['atlas.html', 'athena-motion.html', 'auth-redirect.html', 'script-visuals.html', 'spelling-menu.html'];
  assert.deepEqual([...covered, ...manual].sort(), files.sort());
  const runners = await Promise.all(['run-today-browser.mjs', 'run-diagram-browser.mjs'].map(name => readFile(new URL(name, root), 'utf8')));
  for (const { mode, diagram } of journeys) {
    if (mode === 'today' || mode === 'diagram') continue;
    assert.ok(runners[Number(diagram)].includes(`ATHENA_BROWSER_CHECKS === '${mode}'`), `No dispatch for ${mode}`);
  }
});

test('browser selection isolates live journeys and sends shared pages to the right view', () => {
  for (const args of [['--modes=auth-live'], ['--modes=chat,chat'], ['--modes='], ['--modes=today', 'chat']]) {
    assert.throws(() => browserSelection(args));
  }
  assert.deepEqual(browserSelection(['--modes=chat,think-search,mural,diagram-appearance']), [
    { mode: 'chat', page: 'navigation.html?chat-only=1', diagram: false },
    { mode: 'think-search', page: 'today.html?compare=think', diagram: false },
    { mode: 'mural', page: 'diagram.html', diagram: false },
    { mode: 'diagram-appearance', page: 'diagram.html', diagram: true },
  ]);
});

test('both browser runners use the shared viewport policy', async () => {
  for (const runner of ['run-today-browser.mjs', 'run-diagram-browser.mjs']) {
    const source = await readFile(new URL(`../knowledge-hub-web/tests/${runner}`, import.meta.url), 'utf8');
    assert.match(source, /for \(const width of browserWidths\(/);
    assert.ok(!source.includes('[1440, 390]') && !source.includes('[1440, 1024, 390]'));
  }
});

test('mobile chat checks never navigate to non-chat application pages', async () => {
  const source = await readFile(new URL('../knowledge-hub-web/tests/navigation.browser.tsx', import.meta.url), 'utf8');
  for (const name of ['runChatChecks', 'runChatResetChecks', 'verifyChatReload']) {
    const start = source.indexOf(`async function ${name}(`);
    assert.notEqual(start, -1, name);
    const end = source.indexOf('\n}', start);
    assert.ok(end > start, name);
    const chat = source.slice(start, end);
    const destinations = [...chat.matchAll(/\bgo\(([^)]*)\)/g)].map(match => match[1]);
    assert.ok(destinations.length > 0, name);
    assert.ok(destinations.every(path => path === "'/chat'" || path === "'/_chat-remount'"), name);
    assert.doesNotMatch(chat, /\brun(?:Navigation|DataReliability|NoteRestoreMotion|EmbeddedChat|ProjectPicker)Checks\(/);
  }
  assert.match(source, /has\('chat-only'\) \? '\/_chat-remount' : '\/'/);
});
