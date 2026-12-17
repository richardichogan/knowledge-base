import { resolve } from 'node:path';

const outcomes = ['passed', 'failed', 'skipped', 'cancelled', 'todo'];
export const emptyCounts = () => Object.fromEntries(outcomes.map(key => [key, 0]));

// Keep the normal TAP output separate. A process exit or a file-level TAP
// fallback is not proof that the child reported its last test.
export default async function* report(events) {
  for await (const { type, data } of events) {
    if (type === 'test:summary') {
      yield `${JSON.stringify({ file: data.file, counts: data.counts, success: data.success })}\n`;
    }
  }
}

export function checkSummaries(files, output, stdin = false) {
  const missing = new Set(files.map(file => resolve(file)));
  const totals = emptyCounts();
  let root;
  let success = true;
  for (const line of output.split('\n')) {
    if (!line) continue;
    const { file, counts, success: passed } = JSON.parse(line);
    if (root || typeof passed !== 'boolean' || !outcomes.every(key => Number.isSafeInteger(counts[key]) && counts[key] >= 0)
        || counts.tests !== outcomes.reduce((n, key) => n + counts[key], 0)) {
      throw new Error('Inconsistent isolated test summary');
    }
    success &&= passed === true && counts.failed === 0 && counts.cancelled === 0;
    if (!stdin && file === undefined) {
      root = counts;
      continue;
    }
    // The in-memory web bundle is the only input to its process.
    const path = stdin ? resolve(files[0]) : resolve(file);
    if (!counts.tests || !missing.delete(path)) throw new Error(`Empty, duplicate or unexpected test summary: ${path}`);
    for (const key of outcomes) totals[key] += counts[key];
  }
  if (missing.size) throw new Error(`Missing test summaries: ${[...missing].join(', ')}`);
  if (!stdin && (!root || outcomes.some(key => root[key] !== totals[key]))) {
    throw new Error('Missing aggregate summary or mismatched file and aggregate outcomes');
  }
  return { totals, success };
}
