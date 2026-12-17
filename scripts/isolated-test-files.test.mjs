import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { isolatedTestFiles, isolatedTestSelection } from './isolated-test-files.mjs';
import report, { checkSummaries } from './isolated-test-reporter.mjs';
import { isolatedEnvironment } from './isolated-environment.mjs';

test('fixture children inherit system paths but not application settings or Node preload hooks', () => {
  const env = isolatedEnvironment({
    Path: 'system-path', HOME: 'real-home', USERPROFILE: 'real-profile', NODE_ENV: 'production',
    DATABASE_URL: 'live-url', VITE_API_URL: 'live-api', DOTENV_CONFIG_PATH: 'real-env',
    NODE_OPTIONS: '--require=local-hook', GH_TOKEN: 'fixture-only',
  });
  assert.ok('Path' in env && env.Path === 'system-path');
  assert.notEqual(env.HOME, 'real-home');
  assert.equal(env.USERPROFILE, env.HOME);
  assert.equal(env.NODE_ENV, 'test');
  assert.equal(new URL(env.DATABASE_URL).host, '127.0.0.1:1');
  assert.equal(env.DOTENV_CONFIG_PATH, resolve(env.HOME, '__isolated_tests_no_dotenv__'));
  for (const name of ['VITE_API_URL', 'NODE_OPTIONS', 'GH_TOKEN']) assert.ok(!(name in env));
});

test('invalid selectors cannot accidentally run the full suite', () => {
  for (const args of [['people.test.ts'], ['--test-file', 'people.test.ts'], ['--test-file=a', '--test-file=b']]) {
    assert.throws(() => isolatedTestSelection(args), /Usage/);
  }
  assert.deepEqual(isolatedTestSelection(['--frontend', '--test-file=auth-session.test.mjs']).selectedTests,
    ['../knowledge-hub-web/tests/auth-session.test.mjs']);
});

test('a targeted filename cannot select a longer filename ending in the same text', () => {
  const { selectedTests } = isolatedTestFiles(false, 'connections.test.ts');
  assert.deepEqual(selectedTests, ['scripts/connections.test.ts']);
  assert.throws(() => isolatedTestFiles(false, ''), /Expected one/);
  assert.throws(() => isolatedTestFiles(false, 'missing.test.ts'), /Expected one/);
});

test('Windows web paths select the correct execution environment without loading the tests', () => {
  const bundled = isolatedTestFiles(true, '.\\tests\\diagram-metadata.test.tsx');
  assert.deepEqual(bundled.selectedTests, []);
  assert.deepEqual(bundled.bundledTests, ['tests/diagram-metadata.test.tsx']);
  const direct = isolatedTestFiles(true, 'tests\\liveNoteLinks.test.ts');
  assert.deepEqual(direct.selectedTests, ['../knowledge-hub-web/tests/liveNoteLinks.test.ts']);
  assert.deepEqual(direct.bundledTests, []);
});

test('file completion uses structured outcomes, never TAP-like console output or a successful fallback', async () => {
  const file = resolve('direct.test.ts');
  const counts = { tests: 3, passed: 1, failed: 0, skipped: 1, cancelled: 0, todo: 1 };
  const events = [
    { type: 'test:stdout', data: { message: '# pass 99' } },
    { type: 'test:pass', data: { file, name: file } },
    { type: 'test:summary', data: { file, counts, success: true } },
    { type: 'test:summary', data: { counts, success: true } },
  ];
  const lines = [];
  for await (const line of report(events)) lines.push(line);
  assert.equal(lines.length, 2);
  assert.deepEqual(checkSummaries([file], lines.join('')), {
    success: true, totals: { passed: 1, failed: 0, skipped: 1, cancelled: 0, todo: 1 },
  });
  assert.throws(() => checkSummaries([file], lines[1]), /Missing test summaries/);
  assert.throws(() => checkSummaries([file], lines[0]), /Missing aggregate/);
  assert.throws(() => checkSummaries([file], lines[0] + lines.join('')), /duplicate/);
  assert.throws(() => checkSummaries([file], lines[0] + JSON.stringify({
    success: true, counts: { ...counts, passed: 2, tests: 4 },
  })), /mismatched/);
});

test('in-memory bundles must report cases and cannot hide a cancellation behind exit status', () => {
  const files = ['tests/example.test.tsx'];
  const counts = { tests: 1, passed: 0, failed: 0, skipped: 0, cancelled: 1, todo: 0 };
  const summary = JSON.stringify({ file: '-', success: false, counts });
  assert.equal(checkSummaries(files, summary, true).success, false);
  assert.throws(() => checkSummaries(files, '', true), /Missing test summaries/);
  assert.throws(() => checkSummaries(files, JSON.stringify({ success: true, counts: { ...counts, tests: 0 } }), true), /Inconsistent/);
});
