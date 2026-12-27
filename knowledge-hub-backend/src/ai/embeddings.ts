/**
 * Shared Azure OpenAI embeddings helper — used by foundryIqIndexer.ts (whole
 * document indexing into Azure AI Search) and contextBuilder.ts (semantic
 * excerpt selection for long documents currently in view). Kept as a single
 * module so both call sites share the same deployment/endpoint config and
 * batching behaviour instead of duplicating the fetch logic.
 */

import { env } from '../config/env.js';
import { recordAiUsage, tokenUsageFrom, type TokenUsage } from './aiUsage.js';
import { recordAiInteraction } from './aiLedger.js';
import { AI_REQUEST_TIMEOUT_MS } from '../config/constants.js';
import { ConfigurationError } from '../types/errors.js';

const EMBEDDING_API_VERSION = '2024-06-01';

function embeddingConnection(): { endpoint: string | undefined; apiKey: string | undefined } {
  const endpoint = env.AZURE_OPENAI_EMBEDDING_ENDPOINT;
  const apiKey = env.AZURE_OPENAI_EMBEDDING_API_KEY;
  if (Boolean(endpoint) !== Boolean(apiKey)) {
    throw new ConfigurationError('Both AZURE_OPENAI_EMBEDDING_ENDPOINT and AZURE_OPENAI_EMBEDDING_API_KEY must be configured together');
  }
  return endpoint && apiKey
    ? { endpoint, apiKey }
    : { endpoint: env.AZURE_OPENAI_ENDPOINT, apiKey: env.AZURE_OPENAI_API_KEY };
}

/** True when the Azure OpenAI embedding deployment is configured. */
export function isEmbeddingConfigured(): boolean {
  const { endpoint, apiKey } = embeddingConnection();
  return Boolean(endpoint && apiKey);
}

/**
 * Embeds a batch of texts in a single request (Azure OpenAI's embeddings
 * endpoint accepts an `input` array natively) and returns vectors in the
 * same order as the input.
 */
export async function embedBatch(texts: string[], signal?: AbortSignal): Promise<number[][]> {
  if (texts.length === 0) return [];
  const startedAt = Date.now();
  let usage: TokenUsage | undefined;
  try {
    signal?.throwIfAborted();
    const { endpoint, apiKey } = embeddingConnection();
    if (!endpoint || !apiKey) throw new ConfigurationError('Azure OpenAI embedding endpoint and API key');
    const res = await fetch(
      `${endpoint.replace(/\/+$/, '')}/openai/deployments/${env.AZURE_OPENAI_EMBEDDING_DEPLOYMENT}/embeddings?api-version=${EMBEDDING_API_VERSION}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'api-key': apiKey },
        body: JSON.stringify({ input: texts }),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(AI_REQUEST_TIMEOUT_MS)]) : AbortSignal.timeout(AI_REQUEST_TIMEOUT_MS),
      },
    );
    if (!res.ok) throw new Error(`Embedding request failed: ${res.status} ${await res.text()}`);
    const data = (await res.json()) as { data: { index: number; embedding: number[] }[]; usage?: Record<string, unknown> };
    usage = tokenUsageFrom(data.usage);
    const byIndex = new Map(data.data.map((d) => [d.index, d.embedding]));
    const vectors = texts.map((_, i) => {
      const embedding = byIndex.get(i);
      if (!embedding) throw new Error(`Embedding response missing vector for input ${String(i)}`);
      return embedding;
    });
    recordAiUsage({ feature: 'embeddings', slot: 'embeddings', deployment: env.AZURE_OPENAI_EMBEDDING_DEPLOYMENT, api: 'chat', durationMs: Date.now() - startedAt, ok: true, ...usage });
    // Inputs are kept in full; vectors are not, as they carry no decision to learn from.
    recordAiInteraction({ feature: 'embeddings', deployment: env.AZURE_OPENAI_EMBEDDING_DEPLOYMENT, api: 'embeddings', request: { input: texts },
      response: { vectors: vectors.length, dimensions: vectors[0]?.length ?? 0, usage: data.usage }, durationMs: Date.now() - startedAt });
    return vectors;
  } catch (error) {
    recordAiUsage({ feature: 'embeddings', slot: 'embeddings', deployment: env.AZURE_OPENAI_EMBEDDING_DEPLOYMENT, api: 'chat',
      durationMs: Date.now() - startedAt, ok: false,
      error: signal?.aborted ? 'Cancelled: embedding request stopped' : error instanceof Error ? error.message : String(error), ...usage });
    recordAiInteraction({ feature: 'embeddings', deployment: env.AZURE_OPENAI_EMBEDDING_DEPLOYMENT, api: 'embeddings', request: { input: texts }, error, durationMs: Date.now() - startedAt });
    throw error;
  }
}

/** Embeds a single text — convenience wrapper around embedBatch. */
export async function embed(text: string, signal?: AbortSignal): Promise<number[]> {
  const [vector] = await embedBatch([text], signal);
  if (!vector) throw new Error('Embedding response contained no vector');
  return vector;
}

/** Cosine similarity between two equal-length vectors. */
export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    normA += a[i]! * a[i]!;
    normB += b[i]! * b[i]!;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
