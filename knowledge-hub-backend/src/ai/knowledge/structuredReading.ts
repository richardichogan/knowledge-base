import type { ReadingOptions } from './documentReading.js';

interface StructuredReadingOptions extends Pick<ReadingOptions, 'summarise' | 'reduce' | 'signal' | 'onProgress'> {
  purpose: string;
  guidance?: string;
  maxChars: number;
  read: (cursor?: string) => Promise<unknown>;
  metadataOnly: boolean;
}

const REDUCTION_GROUP_SIZE = 2;

function pageResult(value: unknown): { items: unknown[]; total: number; nextCursor: string | undefined } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('The structured query returned an invalid result.');
  }
  const page = value as Record<string, unknown>;
  if (page.status !== 'ok' || 'error' in page || page.partial === true || page.truncated === true
    || !Array.isArray(page.items) || typeof page.total !== 'number' || !Number.isSafeInteger(page.total)
    || page.total < 0 || page.totalExact !== true
    || typeof page.hasMore !== 'boolean') {
    throw new Error(typeof page.error === 'string' ? page.error : 'The structured query did not return a valid page and exact total.');
  }
  if (page.hasMore) {
    if (typeof page.nextCursor !== 'string' || !page.nextCursor.trim() || !page.items.length) {
      throw new Error('The structured query did not advance to its next page.');
    }
    return { items: page.items, total: page.total, nextCursor: page.nextCursor };
  }
  if (page.nextCursor != null) throw new Error('The final structured query page still has a cursor.');
  return { items: page.items, total: page.total, nextCursor: undefined };
}

/** Drain the actual cursor chain before answering; condense oversized results without dropping pages. */
export async function readStructuredResult(options: StructuredReadingOptions): Promise<Record<string, unknown>> {
  const pages: unknown[][] = [];
  const cursors = new Set<string>();
  const ids = new Set<string>();
  let cursor: string | undefined;
  let total: number | undefined;
  if (!Number.isFinite(options.maxChars) || options.maxChars <= 0) {
    throw new Error('No answer context is available for the structured query.');
  }
  do {
    options.signal?.throwIfAborted();
    const page = pageResult(await options.read(cursor));
    options.signal?.throwIfAborted();
    if (total !== undefined && total !== page.total) {
      throw new Error('The matching records changed during retrieval. Run the query again before answering.');
    }
    total = page.total;
    for (const item of page.items) {
      if (typeof item !== 'object' || item === null || Array.isArray(item) || !('id' in item)
        || typeof item.id !== 'string' || !item.id.trim() || ids.has(item.id)) {
        throw new Error('The structured query returned a duplicate or invalid record.');
      }
      ids.add(item.id);
    }
    cursor = page.nextCursor;
    if (cursor === undefined ? ids.size !== total : ids.size >= total) {
      throw new Error('The matching record count does not agree with the exact total.');
    }
    if (cursor !== undefined) {
      if (cursors.has(cursor)) throw new Error('The structured query did not advance to its next page.');
      cursors.add(cursor);
    }
    pages.push(page.items);
    options.onProgress?.(`Reading matching records (${ids.size} retrieved)`);
  } while (cursor !== undefined);
  options.signal?.throwIfAborted();

  const coverage = {
    pagesRead: pages.length, recordsRead: ids.size, complete: true,
    source: options.metadataOnly ? 'Activity metadata only; original record bodies have not been read.' : 'Structured task fields.',
  };
  const result = { status: 'ok', total, totalExact: true, hasMore: false, nextCursor: null, coverage };
  const direct = { ...result, items: pages.flat() };
  if (JSON.stringify(direct).length <= options.maxChars) return direct;
  if (!ids.size) throw new Error('The structured query result does not fit the available answer context.');
  const purpose = [options.purpose, coverage.source, options.guidance].filter(Boolean).join('\n');
  let summaries: string[] = [];
  let memory = '';
  for (const [index, page] of pages.entries()) {
    options.signal?.throwIfAborted();
    options.onProgress?.(`Reviewing matching records (page ${index + 1} of ${pages.length})`);
    const step = await options.summarise(JSON.stringify(page), memory, purpose);
    if (!step.summary.trim() || !step.memory.trim()) throw new Error('The structured query page synthesis was empty.');
    summaries.push(step.summary);
    memory = step.memory;
  }
  while (summaries.length > 1) {
    const reduced: string[] = [];
    for (let index = 0; index < summaries.length; index += REDUCTION_GROUP_SIZE) {
      options.signal?.throwIfAborted();
      const batch = summaries.slice(index, index + REDUCTION_GROUP_SIZE);
      const summary = batch.length === 1 ? batch[0]! : await options.reduce(batch, purpose);
      if (!summary.trim()) throw new Error('The structured query synthesis was empty.');
      reduced.push(summary);
      options.onProgress?.('Combining findings across the complete query');
    }
    summaries = reduced;
  }
  const condensed = { ...result, summary: summaries[0], derived: true,
    note: 'Every returned page was processed. This is a condensed survey, not verbatim records or a read of original article bodies.' };
  if (JSON.stringify(condensed).length > options.maxChars) {
    throw new Error('The complete query synthesis does not fit the available answer context.');
  }
  options.signal?.throwIfAborted();
  return condensed;
}
