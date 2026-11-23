import type { ReadingOptions } from './documentReading.js';

interface StructuredReadingOptions extends Pick<ReadingOptions, 'summarise' | 'reduce' | 'signal' | 'onProgress'> {
  purpose: string;
  maxChars: number;
  read: (cursor?: string) => Promise<unknown>;
  metadataOnly: boolean;
}

function pageResult(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('The structured query returned an invalid result.');
  }
  const page = value as Record<string, unknown>;
  if (page.status !== 'ok' || 'error' in page || page.partial === true || page.truncated === true
    || !Array.isArray(page.items) || typeof page.total !== 'number' || page.totalExact !== true
    || typeof page.hasMore !== 'boolean') {
    throw new Error(typeof page.error === 'string' ? page.error : 'The structured query did not return a valid page and exact total.');
  }
  return page;
}

/** Drain the actual cursor chain before answering; condense oversized results without dropping pages. */
export async function readStructuredResult(options: StructuredReadingOptions): Promise<Record<string, unknown>> {
  const pages: Record<string, unknown>[] = [];
  const cursors = new Set<string>();
  const ids = new Set<string>();
  let cursor: string | undefined;
  let total: number | undefined;
  let resultChars = 0;
  do {
    options.signal?.throwIfAborted();
    const page = pageResult(await options.read(cursor));
    options.signal?.throwIfAborted();
    if (total !== undefined && total !== page.total) {
      throw new Error('The matching records changed during retrieval. Run the query again before answering.');
    }
    total = page.total as number;
    for (const item of page.items as unknown[]) {
      if (typeof item !== 'object' || item === null || !('id' in item) || typeof item.id !== 'string' || ids.has(item.id)) {
        throw new Error('The structured query returned a duplicate or invalid record.');
      }
      ids.add(item.id);
    }
    pages.push(page);
    resultChars += JSON.stringify(page.items).length;
    options.onProgress?.(`Reading matching records (${ids.size} retrieved)`);
    if (!page.hasMore) break;
    if (typeof page.nextCursor !== 'string' || page.nextCursor === '' || cursors.has(page.nextCursor)
      || (page.items as unknown[]).length === 0) {
      throw new Error('The structured query did not advance to its next page.');
    }
    cursor = page.nextCursor;
    cursors.add(cursor);
  } while (true);

  const coverage = {
    pagesRead: pages.length, recordsRead: ids.size, complete: true,
    source: options.metadataOnly ? 'Activity metadata only; original record bodies have not been read.' : 'Structured task fields.',
  };
  const result = { status: 'ok', total, totalExact: true, hasMore: false, nextCursor: null, coverage };
  if (resultChars + JSON.stringify(result).length <= options.maxChars) {
    return { ...result, items: pages.flatMap(page => page.items as unknown[]) };
  }
  const purpose = `${options.purpose}\n${coverage.source} Preserve concrete facts, conflicts and useful record IDs for original-source retrieval. Do not infer lessons or article contents from titles, or treat operational notifications as substantive findings.`;
  let summaries: string[] = [];
  let memory = '';
  for (const [index, page] of pages.entries()) {
    options.signal?.throwIfAborted();
    options.onProgress?.(`Reviewing matching records (page ${index + 1} of ${pages.length})`);
    const step = await options.summarise(JSON.stringify(page.items), memory, purpose);
    if (!step.summary.trim() || !step.memory.trim()) throw new Error('The structured query page synthesis was empty.');
    summaries.push(step.summary);
    memory = step.memory;
  }
  while (summaries.length > 1) {
    const reduced: string[] = [];
    for (let index = 0; index < summaries.length; index += 2) {
      options.signal?.throwIfAborted();
      const batch = summaries.slice(index, index + 2);
      const summary = batch.length === 1 ? batch[0]! : await options.reduce(batch, purpose);
      if (!summary.trim()) throw new Error('The structured query synthesis was empty.');
      reduced.push(summary);
      options.onProgress?.('Combining findings across the complete query');
    }
    summaries = reduced;
  }
  const condensed = { ...result, summary: summaries[0], derived: true,
    note: 'Every returned page was processed. This is a condensed survey, not verbatim records or a read of original article bodies. Retrieve relevant originals before drawing substantive conclusions.' };
  if (JSON.stringify(condensed).length > options.maxChars) {
    throw new Error('The complete query synthesis does not fit the available answer context.');
  }
  options.signal?.throwIfAborted();
  return condensed;
}
