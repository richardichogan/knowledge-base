import { readFileSync } from 'node:fs';
import type { TestContext } from 'node:test';
import type { Pool } from 'pg';
import type { ChatGuidance } from '../../src/ai/contextBuilder.js';

// Read the shipped seeds as fixture data, without executing migration SQL.
const seeds = ['212_chat_recovery_guidance.sql', '221_chat_core_prompt_guidance.sql', '223_editorial_rewrites_and_headlines.sql', '224_chat_delivery.sql',
  '256_capability_catalogue_guidance.sql', '257_tool_usage_guidance.sql', '258_discover_and_correction_guidance.sql', '259_runtime_capability_guidance.sql', '260_think_navigation_guidance.sql',
  '262_chat_working_state.sql', '263_chat_rolling_summary_structure.sql', '264_chat_unread_item_repair.sql', '266_chat_core_guidance.sql', '268_guidance_precedence.sql',
  '269_chat_tool_result_placeholder.sql', '270_chat_page_budget.sql', '271_chat_situational_wording.sql', '272_document_reader_digest.sql']
  .map(file => readFileSync(new URL(`../../src/db/migrations/${file}`, import.meta.url), 'utf8')).join('\n');
const dialogueSeeds = readFileSync(new URL('../../src/db/migrations/248_dialogue_prompt_guidance.sql', import.meta.url), 'utf8');
export const chatCoreSeeds = new Map([...seeds.matchAll(/\$prompt\$([\s\S]*?)\$prompt\$, 'feature', '([^']+)', 'active'/g)]
  .map(match => [match[2]!, match[1]!]));
for (const match of dialogueSeeds.matchAll(/\('([^']+)', \$prompt\$([\s\S]*?)\$prompt\$\)/g)) {
  chatCoreSeeds.set(match[1]!, match[2]!);
}
// Later migrations that rewrite shipped wording in place, in order; each statement must find its seed's shipped text.
// Entries seeded outside this fixture's migrations are skipped.
const updates = ['265_chat_guidance_conditions.sql', '266_chat_core_guidance.sql', '268_guidance_precedence.sql']
  .map(file => readFileSync(new URL(`../../src/db/migrations/${file}`, import.meta.url), 'utf8')).join('\n');
const lf = (text: string): string => text.replace(/\r\n/g, '\n');
for (const match of updates.matchAll(/SET content = \$new\$([\s\S]*?)\$new\$,[\s\S]*?scope_value = '([^']+)'[\s\S]*?AND content = \$old\$([\s\S]*?)\$old\$;/g)) {
  const [, next, id, old] = match;
  if (!chatCoreSeeds.has(id!)) continue;
  if (lf(chatCoreSeeds.get(id!) ?? '') !== lf(old!)) throw new Error(`The shipped seed for ${id} no longer matches its update.`);
  chatCoreSeeds.set(id!, next!);
}

/** Shipped chat guidance for assembleMessages/buildAiContext. */
export function chatCoreGuidance(): ChatGuidance {
  return Object.fromEntries(chatCoreSeeds) as ChatGuidance;
}

/**
 * Answers a feature-guidance read (loadChatGuidance or promptGuidance) with the seeded rows, or returns undefined
 * so the caller's own query mock handles everything else.
 */
export function chatCoreGuidanceRows(sql: string, values?: readonly unknown[]): { rows: Array<{ scope_value: string; content: string }> } | undefined {
  if (!sql.includes('FROM athena_memories') || !/\bscope_type\s*=\s*'feature'/.test(sql)) return undefined;
  const ids = Array.isArray(values?.[0]) ? values[0] as string[] : [String(values?.[0])];
  const rows = [...new Set(ids)].filter(id => chatCoreSeeds.has(id)).map(id => ({ scope_value: id, content: chatCoreSeeds.get(id)! }));
  return rows.length > 0 ? { rows } : undefined;
}

/** A database that answers only shipped guidance reads, for code that reads its wording from settings. */
export function seededGuidanceDb(): Pool {
  return { query: async (sql: string, values?: unknown[]) => chatCoreGuidanceRows(sql, values) ?? { rows: [] } } as unknown as Pool;
}

/** Combines shipped guidance with test rows; explicit test guidance overrides its seed. */
export function mockChatQuery(
  tracker: TestContext['mock'],
  db: Pool,
  handler: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }>,
) {
  return tracker.method(db, 'query', async (sql: string, values?: unknown[]) => {
    const seeded = chatCoreGuidanceRows(sql, values);
    const result = await handler(sql, values);
    if (!seeded) return result;
    const guidance = new Map(seeded.rows.map(row => [row.scope_value, row]));
    const otherRows: unknown[] = [];
    for (const row of result.rows) {
      if (row !== null && typeof row === 'object' && 'scope_value' in row && typeof row.scope_value === 'string'
        && 'content' in row && typeof row.content === 'string') {
        guidance.set(row.scope_value, { scope_value: row.scope_value, content: row.content });
      } else {
        otherRows.push(row);
      }
    }
    return { ...result, rows: [...guidance.values(), ...otherRows] };
  });
}
