import type { Pool } from 'pg';
import { getProjectContextItems, getRagItems, getContentItemsByIds } from '../db/queries.js';
import { isFoundryIqEnabled, retrieveContentItemIds } from './foundryIqClient.js';

// ── search_knowledge_base ───────────────────────────────────────────────────

/**
 * Resolves the ranked item set for search_knowledge_base. Combines two
 * sources rather than preferring one exclusively:
 *   - Postgres FTS (getRagItems) — covers everything in content_items,
 *     including notes/tasks-adjacent content, which is NOT indexed into
 *     Foundry IQ (only uploaded documents go through foundryIqIndexer.ts).
 *   - Foundry IQ (Azure AI Search agentic/semantic retrieval) — catches
 *     paraphrased/semantically-related documents that literal FTS keyword
 *     matching structurally cannot (e.g. a question about "approved LLM
 *     list" won't lexically match a note that says "model governance
 *     constraints").
 * Previously Foundry IQ results, when present, were returned exclusively —
 * which silently dropped any FTS-only matches (i.e. all notes) whenever
 * Foundry IQ found even one loosely-relevant document. Merging avoids that:
 * FTS results are listed first (higher precision, direct term match), then
 * topped up with any additional Foundry IQ matches not already present.
 */
export async function getKnowledgeBaseItems(db: Pool, query: string, limit: number, projectId = ''): Promise<Awaited<ReturnType<typeof getRagItems>>> {
  // A project filter ranks that project first but never hides real matches
  // elsewhere: what the user refers to is often filed under another client (e.g.
  // feedback from a project meeting discussed in a client chat).
  const [scoped, everywhere] = await Promise.all([
    projectId === '' ? Promise.resolve([]) : getRagItems(db, query, limit, projectId),
    getRagItems(db, query, limit),
  ]);
  const directMatches = projectId === '' ? everywhere : interleaveUnique(everywhere, scoped);
  let combined = directMatches;

  if (isFoundryIqEnabled()) {
    try {
      const ids = await retrieveContentItemIds(query, projectId === '' ? limit : Math.max(limit * FOUNDRY_PROJECT_OVERFETCH, FOUNDRY_MIN_FETCH));
      if (ids.length > 0) {
        const items = await getContentItemsByIds(db, ids);
        const filtered = projectId === '' ? items : items.filter((item) => item.projectContext === projectId);
        const seen = new Set(combined.map((item) => item.id));
        combined = [...combined, ...filtered.filter((item) => !seen.has(item.id))];
      }
    } catch (err) {
      console.error('Foundry IQ retrieval failed, continuing with Postgres FTS results only:', err);
    }
  }

  if (projectId === '' || combined.length >= Math.min(MIN_DIRECT_MATCHES, limit)) return combined.slice(0, limit);

  const overviewItems = await getProjectContextItems(db, projectId, limit);
  const seen = new Set(combined.map((item) => item.id));
  return [
    ...combined,
    ...overviewItems.filter((item) => !seen.has(item.id)),
  ].slice(0, limit);
}

export function interleaveUnique<T extends { id: string }>(first: T[], second: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (let i = 0; i < Math.max(first.length, second.length); i++) {
    for (const item of [first[i], second[i]]) {
      if (item !== undefined && !seen.has(item.id)) { seen.add(item.id); out.push(item); }
    }
  }
  return out;
}
const FOUNDRY_PROJECT_OVERFETCH = 5;
const FOUNDRY_MIN_FETCH = 40;
const MIN_DIRECT_MATCHES = 3;
