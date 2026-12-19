import { readFileSync } from 'node:fs';
import type { ChatGuidance } from '../../src/ai/contextBuilder.js';

// Read the shipped seeds as fixture data, without executing migration SQL.
const seeds = ['221_chat_core_prompt_guidance.sql', '223_editorial_rewrites_and_headlines.sql', '224_chat_delivery.sql']
  .map(file => readFileSync(new URL(`../../src/db/migrations/${file}`, import.meta.url), 'utf8')).join('\n');
export const chatCoreSeeds = new Map([...seeds.matchAll(/\$prompt\$([\s\S]*?)\$prompt\$, 'feature', '([^']+)', 'active'/g)]
  .map(match => [match[2]!, match[1]!]));

/** Shipped chat guidance for assembleMessages/buildAiContext. */
export function chatCoreGuidance(): ChatGuidance {
  return Object.fromEntries(chatCoreSeeds) as ChatGuidance;
}

/**
 * Answers a feature-guidance read (loadChatGuidance or promptGuidance) with the seeded rows, or returns undefined
 * so the caller's own query mock handles everything else.
 */
export function chatCoreGuidanceRows(sql: string, values?: readonly unknown[]): { rows: Array<{ scope_value: string; content: string }> } | undefined {
  if (!sql.includes('FROM athena_memories') || !sql.includes("scope_type='feature'")) return undefined;
  const ids = Array.isArray(values?.[0]) ? values[0] as string[] : [String(values?.[0])];
  return { rows: [...new Set(ids)].filter(id => chatCoreSeeds.has(id)).map(id => ({ scope_value: id, content: chatCoreSeeds.get(id)! })) };
}
