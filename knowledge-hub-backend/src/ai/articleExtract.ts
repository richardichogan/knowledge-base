import { isTavilyEnabled, getTavilyMcpTools, callTavilyMcpTool } from './tavilyMcpClient.js';
import { rethrowAssignmentControl } from '../agents/workforce/modelBudget.js';

export const MIN_FULL_TEXT_CHARS = 800;

/** Extraction output carries site navigation and markdown links; keep the readable article. */
export function cleanExtract(raw: string, title: string): string {
  let t = raw.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  const at = t.indexOf(title);
  if (at > 0 && at < t.length * 0.6) t = t.slice(at);
  return t.replace(/^[\s*\-]*$/gm, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Reads an article through the extraction service, for sites that refuse Athena's direct request.
 * Returns the full article text, or null when extraction is unavailable or too thin to be the article.
 */
export async function extractArticleText(url: string, title: string): Promise<string | null> {
  if (!isTavilyEnabled()) return null;
  try {
    await getTavilyMcpTools();
    const r = (await callTavilyMcpTool('tavily_extract', { urls: [url], extract_depth: 'basic' })) as { result?: unknown };
    const parsed = typeof r.result === 'string' ? (JSON.parse(r.result) as { results?: Array<{ raw_content?: string }> }) : {};
    const raw = parsed.results?.[0]?.raw_content;
    if (typeof raw !== 'string') return null;
    const cleaned = cleanExtract(raw, title);
    return cleaned.length >= MIN_FULL_TEXT_CHARS ? cleaned : null;
  } catch (err) {
    rethrowAssignmentControl(err);
    console.warn(`[ArticleExtract] extraction failed for ${url}: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}
