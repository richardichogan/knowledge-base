import { readFileSync } from 'node:fs';
import type { TestContext } from 'node:test';
import type { Pool } from 'pg';
import type { PGlite } from '@electric-sql/pglite';

// Read the shipped seeds as fixture data, without executing migration SQL.
const seeds = readFileSync(new URL('../../src/db/migrations/217_operations_knowledge_prompt_guidance.sql', import.meta.url), 'utf8');
export const operationsGuidance = new Map([...seeds.matchAll(/\$prompt\$([\s\S]*?)\$prompt\$, 'feature', '([^']+)', 'active'/g)]
  .map(match => [match[2]!, match[1]!]));

async function guidanceRows(sql: string, values: string[]): Promise<{ rows: Array<{ content: string }> }> {
  if (!sql.includes('SELECT content FROM athena_memories')) throw new Error(`Unexpected query: ${sql}`);
  const content = operationsGuidance.get(values[0]!);
  return { rows: content ? [{ content }] : [] };
}

export const operationsGuidanceDb = { query: guidanceRows } as unknown as Pool;

export async function seedOperationsGuidance(pg: PGlite): Promise<void> {
  for (const [scope, content] of operationsGuidance) {
    await pg.query(`INSERT INTO athena_memories(kind,status,scope_type,scope_value,content)
      VALUES('instruction','active','feature',$1,$2)`, [scope, content]);
  }
}

export function useOperationsGuidance(t: TestContext, db: Pool): void {
  t.mock.method(db, 'query', guidanceRows);
}
