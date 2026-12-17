import { AiError, KnowledgeHubError } from '../types/errors.js';
import { readPublicPage } from '../utils/articleReading.js';
import { extractArticleText } from './articleExtract.js';
import { roadmapItemId, RoadmapReadError } from '../integrations/discovery/feedReader.js';
import { rethrowAssignmentControl } from '../agents/workforce/modelBudget.js';
import { HTTP_STATUS } from '../config/constants.js';

/**
 * The one way Athena reads a source article before writing about it.
 * It reads the page directly; sites that refuse that (HTTP 401/403, bot checks) are read through the extraction
 * service; if neither works the caller gets a SourceUnreadableError naming the site and the reason. Nothing here
 * ever substitutes a feed summary, so a draft is never written from less than the article.
 */
export type ArticleReadMethod = 'page' | 'extract' | 'roadmap-entry';

export interface ArticleReading {
  title: string;
  text: string;
  finalUrl: string;
  method: ArticleReadMethod;
  roadmapItemId?: string;
}

export interface ArticleReaderServices {
  read: (url: string) => Promise<{ title: string; text: string; finalUrl?: string; roadmapItemId?: string }>;
  extract: (url: string, title: string) => Promise<string | null>;
}

export const articleReaderServices: ArticleReaderServices = { read: readPublicPage, extract: extractArticleText };

const BOT_WALL = /verify you are human|checking your browser|enable javascript and cookies|sign in to continue reading|subscribe to continue reading/i;
const DENIED = /HTTP 40[13]\b/;

/** An item is draftable if it carries its own text, or is a website article whose address can be read at draft time. */
export function hasDraftableSource(item: { body: string; source: string; url: string | null }): boolean {
  return item.body.trim() !== '' || (item.source === 'discovered-article' && !!item.url?.trim());
}

export const NO_SOURCE_TEXT_MESSAGE = 'This item has no text and no web address to read it from, so there is nothing to write from.';

export function requireRoadmapEvidence(url: string | null, resolvedId: unknown): string | null {
  const expected = url ? roadmapItemId(url) : null;
  if (expected && resolvedId !== expected) {
    throw new AiError(`The saved research does not identify Microsoft 365 roadmap item ${expected}. Generate a new draft from the selected item; this version cannot be revised or verified from that evidence.`);
  }
  return expected;
}

export class SourceUnreadableError extends KnowledgeHubError {
  readonly aiFailureCode: 'source-forbidden' | 'operation-error';
  constructor(readonly url: string, readonly reason: string, readonly denied: boolean, exactRecord = false) {
    let site = url;
    try { site = new URL(url).hostname; } catch { /* keep the stored URL */ }
    super(exactRecord ? `${reason} The roadmap landing page cannot be used in place of that item. No draft was written.`
      : `The source article on ${site} could not be read (${reason}), and the extraction service could not read it either, so its claims cannot be verified. No draft was written.`,
      HTTP_STATUS.BAD_GATEWAY, 'SOURCE_UNREADABLE');
    this.name = 'SourceUnreadableError';
    this.aiFailureCode = denied ? 'source-forbidden' : 'operation-error';
  }
}

export async function readArticle(
  url: string, title: string, services: ArticleReaderServices = articleReaderServices, minChars = 1,
): Promise<ArticleReading> {
  let reason: string;
  let denied = false;
  let itemId = roadmapItemId(url);
  try {
    const page = await services.read(url);
    if (!itemId && page.finalUrl) itemId = roadmapItemId(page.finalUrl);
    if (itemId && page.roadmapItemId !== itemId) throw new Error('The reader returned a page without the requested item identity.');
    // A matched feed record is the complete source, even when shorter than a normal web article.
    if (page.text.trim().length >= (itemId ? 1 : minChars) && !BOT_WALL.test(page.text)) {
      return { title: page.title.trim() || title, text: page.text, finalUrl: page.finalUrl ?? url, method: page.roadmapItemId ? 'roadmap-entry' : 'page',
        ...(page.roadmapItemId ? { roadmapItemId: page.roadmapItemId } : {}) };
    }
    denied = BOT_WALL.test(page.text);
    reason = denied ? 'the site showed a sign-in or bot check instead of the article'
      : `the page held only ${page.text.trim().length} characters of text`;
  } catch (error) {
    rethrowAssignmentControl(error);
    reason = error instanceof Error ? error.message : String(error);
    denied = DENIED.test(reason);
    if (error instanceof RoadmapReadError) throw new SourceUnreadableError(url, reason, denied, true);
  }
  if (itemId) throw new SourceUnreadableError(url, `Could not read Microsoft 365 roadmap item ${itemId}: ${reason}`, denied, true);
  const extracted = await services.extract(url, title);
  if (extracted !== null && extracted.trim().length >= minChars && !BOT_WALL.test(extracted)) return { title, text: extracted, finalUrl: url, method: 'extract' };
  throw new SourceUnreadableError(url, reason, denied);
}
