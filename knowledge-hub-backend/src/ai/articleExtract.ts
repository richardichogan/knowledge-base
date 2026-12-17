import { isTavilyEnabled, getTavilyMcpTools, callTavilyMcpTool } from './tavilyMcpClient.js';
import { rethrowAssignmentControl } from '../agents/workforce/modelBudget.js';

export const MIN_FULL_TEXT_CHARS = 800;
const TITLE_SEARCH_FRACTION = 0.6;

/** Extraction output carries site navigation and markdown links; keep the readable article. */
export function cleanExtract(raw: string, title: string): string {
  let t = raw.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  const at = t.indexOf(title);
  if (at > 0 && at < t.length * TITLE_SEARCH_FRACTION) t = t.slice(at);
  return t.replace(/^[\s*-]*$/gm, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Reads an article through the extraction service, for sites that refuse Athena's direct request.
 * Returns the full article text, or null when extraction is unavailable or too thin to be the article.
 */
export async function extractArticleText(url: string, title: string): Promise<string | null> {
  if (!isTavilyEnabled()) return null;
  try {
    await getTavilyMcpTools();
    const response = await callTavilyMcpTool('tavily_extract', { urls: [url], extract_depth: 'basic' });
    if (!response || typeof response !== 'object' || !('result' in response) || typeof response.result !== 'string') return null;
    const parsed: unknown = JSON.parse(response.result);
    if (!parsed || typeof parsed !== 'object' || !('results' in parsed) || !Array.isArray(parsed.results)) return null;
    const first: unknown = parsed.results[0];
    if (!first || typeof first !== 'object' || !('raw_content' in first) || typeof first.raw_content !== 'string') return null;
    const cleaned = cleanExtract(first.raw_content, title);
    return cleaned.length >= MIN_FULL_TEXT_CHARS ? cleaned : null;
  } catch (err) {
    rethrowAssignmentControl(err);
    console.warn(`[ArticleExtract] extraction failed for ${url}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}
