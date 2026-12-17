import { readFileSync } from 'node:fs';
import type { SuiteContext, TestContext } from 'node:test';
import { getDb } from '../../src/db/db.js';

// Read the shipped seed as fixture data, without executing migration SQL.
const seed = readFileSync(new URL('../../src/db/migrations/204_content_prompt_guidance.sql', import.meta.url), 'utf8');
const guidance = new Map([...seed.matchAll(/\$prompt\$([\s\S]*?)\$prompt\$, 'feature', '([^']+)', 'active'/g)]
  .map(match => [match[2]!, match[1]!]));

export function useBlogGuidance(t: TestContext | SuiteContext): void {
  if (!('mock' in t)) throw new Error('Blog guidance must be scoped to a test.');
  t.mock.method(getDb(), 'query', async (sql: string, values: string[]) => {
    if (!sql.includes('SELECT content FROM athena_memories')) throw new Error(`Unexpected query: ${sql}`);
    const content = guidance.get(values[0]!);
    return { rows: content ? [{ content }] : [] };
  });
}
