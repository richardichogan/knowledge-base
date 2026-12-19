import { readFileSync } from 'node:fs';
import type { SuiteContext, TestContext } from 'node:test';
import { getDb } from '../../src/db/db.js';

// Read the shipped seeds as fixture data, without executing migration SQL.
const seeds = ['204_content_prompt_guidance.sql', '218_content_ai_prompt_guidance.sql', '221_chat_core_prompt_guidance.sql', '223_editorial_rewrites_and_headlines.sql']
  .map(file => readFileSync(new URL(`../../src/db/migrations/${file}`, import.meta.url), 'utf8')).join('\n');
const guidance = new Map([...seeds.matchAll(/\$prompt\$([\s\S]*?)\$prompt\$, 'feature', '([^']+)', 'active'/g)]
  .map(match => [match[2]!, match[1]!]));

export function useBlogGuidance(t: TestContext | SuiteContext, overrides?: ReadonlyMap<string, string>): void {
  if (!('mock' in t)) throw new Error('Blog guidance must be scoped to a test.');
  t.mock.method(getDb(), 'query', async (sql: string, values: string[]) => {
    if (!sql.includes('SELECT content FROM athena_memories')) throw new Error(`Unexpected query: ${sql}`);
    const content = overrides?.get(values[0]!) ?? guidance.get(values[0]!);
    return { rows: content ? [{ content }] : [] };
  });
}
