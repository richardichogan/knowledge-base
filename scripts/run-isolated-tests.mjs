import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertionScripts, backend, web, isolatedTestSelection } from './isolated-test-files.mjs';
import { checkSummaries, emptyCounts } from './isolated-test-reporter.mjs';
import { isolatedEnvironment } from './isolated-environment.mjs';

const { frontend, selectedTests, bundledTests, registered } = isolatedTestSelection(process.argv.slice(2));
console.log(`Isolated ${frontend ? 'web' : 'backend'} files: ${selectedTests.length + bundledTests.length} selected of ${registered} registered.`);

const env = isolatedEnvironment();
const home = env.HOME;
const reporter = new URL('./isolated-test-reporter.mjs', import.meta.url).href;
const totals = emptyCounts();
const directTimeout = 300_000;
const bundleTimeout = 30_000;
let completed = 0;
let scripts = 0;
const selected = selectedTests.length + bundledTests.length;
process.once('exit', () => {
  console.log(`Isolated files: ${completed}/${selected} confirmed complete (${scripts} assertion scripts). Confirmed cases: ${JSON.stringify(totals)}`);
  if (completed !== selected) {
    console.error('Unverified: incomplete isolated run. Counts exclude interrupted or inconsistent batches.');
    process.exitCode = 1;
  }
});

function run(files, input) {
  const bundled = input !== undefined;
  const standalone = files.length === 1 && assertionScripts.has(files[0]);
  const args = bundled ? [] : ['--import', 'tsx/esm'];
  const summary = resolve(home, `summary-${completed}.jsonl`);
  if (!standalone) {
    if (!bundled) args.push('--test', `--test-timeout=${directTimeout}`);
    args.push('--test-reporter=tap', '--test-reporter-destination=stdout',
      `--test-reporter=${reporter}`, `--test-reporter-destination=${summary}`);
  }
  const result = spawnSync(process.execPath, [...args, ...(bundled ? ['-'] : files)], {
    cwd: bundled ? web : backend, env, input,
    stdio: bundled ? ['pipe', 'inherit', 'inherit'] : 'inherit',
    // Node's per-test timeout cannot interrupt a blocked event loop or an unclosed handle.
    timeout: bundled ? bundleTimeout : directTimeout * files.length,
  });
  if (result.error) throw result.error;
  if (result.signal) throw new Error(`Isolated run interrupted by ${result.signal}`);
  if (result.status !== 0) process.exitCode = 1;
  if (standalone) {
    if (result.status !== 0) return;
    scripts++;
  } else {
    const report = checkSummaries(files.map(file => resolve(bundled ? web : backend, file)), readFileSync(summary, 'utf8'), bundled);
    if (!report.success) process.exitCode = 1;
    for (const key of Object.keys(totals)) totals[key] += report.totals[key];
  }
  completed += files.length;
}

const cases = selectedTests.filter(file => !assertionScripts.has(file));
if (cases.length) run(cases);
for (const file of selectedTests) if (assertionScripts.has(file)) run([file]);

if (bundledTests.length) {
  // UI imports need Vite's env replacement and a stylesheet stub. Keep the
  // bundle in memory so isolated runs never leave generated test files behind.
  const require = createRequire(resolve(web, 'package.json'));
  const { build } = require('esbuild');
  for (const entry of bundledTests) {
    console.log(`Bundled web test: ${entry}`);
    const bundle = await build({
      absWorkingDir: web,
      entryPoints: [entry],
      bundle: true,
      write: false,
      platform: 'node',
      format: 'cjs',
      external: ['esbuild'],
      define: { 'import.meta.env': '{}', 'import.meta.url': JSON.stringify(pathToFileURL(resolve(web, entry)).href) },
      loader: { '.scss': 'empty' },
      plugins: [{
        name: 'vite-raw-assets',
        setup(build) {
          build.onResolve({ filter: /\?raw$/ }, args => ({
            path: resolve(args.resolveDir, args.path.slice(0, -4)),
            namespace: 'raw-asset',
          }));
          build.onLoad({ filter: /.*/, namespace: 'raw-asset' }, async ({ path }) => ({
            contents: await readFile(path, 'utf8'),
            loader: 'text',
          }));
        },
      }],
    });
    run([entry], bundle.outputFiles[0].text);
  }
}
