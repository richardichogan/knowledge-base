import { spawn } from 'node:child_process';
import { resolve, join } from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { isolatedEnvironment } from './isolated-environment.mjs';
import { browserSelection } from './browser-fixtures.mjs';

const web = resolve(import.meta.dirname, '../knowledge-hub-web');
const journeys = browserSelection(process.argv.slice(2));
// Locally, default to Playwright's headless Chromium shell: it is windowless and never asks for the Keychain.
if (!process.env.TODAY_BROWSER_PATH) {
  const cache = process.platform === 'darwin' ? join(homedir(), 'Library/Caches/ms-playwright') : join(homedir(), '.cache/ms-playwright');
  const shells = existsSync(cache) ? readdirSync(cache).filter(name => name.startsWith('chromium_headless_shell-')).sort().reverse() : [];
  for (const shell of shells) {
    const dir = join(cache, shell);
    const candidate = readdirSync(dir).map(sub => join(dir, sub, 'chrome-headless-shell')).find(existsSync);
    if (candidate) { process.env.TODAY_BROWSER_PATH = candidate; break; }
  }
}
const browserPath = process.env.TODAY_BROWSER_PATH;
if (!browserPath) throw new Error('Set TODAY_BROWSER_PATH to an installed Chromium browser executable');
const env = isolatedEnvironment();
const reservation = createServer();
reservation.listen(5197, '127.0.0.1');
await once(reservation, 'listening');
await new Promise((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
const vite = spawn(process.execPath, [resolve(web, 'node_modules/vite/bin/vite.js'), '--config', 'tests/vite.fixture.config.ts',
  '--mode', 'test', '--host', '127.0.0.1', '--port', '5197', '--strictPort'], { cwd: web, env, stdio: ['ignore', 'inherit', 'inherit'] });
let started = false;
try {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (vite.exitCode !== null) throw new Error('Isolated Vite fixture server exited before readiness');
    try {
      const response = await fetch('http://127.0.0.1:5197/tests/navigation.html');
      if (response.ok) { started = true; break; }
    } catch { /* bounded startup wait */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!started) throw new Error('Fixture server did not become ready');
  const failures = [];
  for (const { mode, page, diagram } of journeys) {
    const fixtureUrl = `http://127.0.0.1:5197/tests/${page}`;
    const child = spawn(process.execPath, [resolve(web, diagram ? 'tests/run-diagram-browser.mjs' : 'tests/run-today-browser.mjs')], {
      cwd: web, stdio: 'inherit',
      env: { ...env, TODAY_BROWSER_PATH: browserPath, ATHENA_BROWSER_CHECKS: mode,
        TODAY_FIXTURE_URL: fixtureUrl,
        ...(process.env.TODAY_ARTIFACT_DIR ? { TODAY_ARTIFACT_DIR: resolve(process.env.TODAY_ARTIFACT_DIR, mode) } : {}),
        ...(process.env.DIAGRAM_ARTIFACT_DIR ? { DIAGRAM_ARTIFACT_DIR: resolve(web, process.env.DIAGRAM_ARTIFACT_DIR) } : {}),
        DIAGRAM_FIXTURE_URL: fixtureUrl },
    });
    const [code] = await once(child, 'exit');
    if (code !== 0) {
      const failure = `${mode} browser checks failed (${code})`;
      console.error(failure);
      failures.push(failure);
    }
  }
  if (failures.length > 0) throw new Error(failures.join('\n'));
} finally {
  if (vite.exitCode === null) {
    const exited = once(vite, 'exit');
    vite.kill();
    await exited;
  }
}
