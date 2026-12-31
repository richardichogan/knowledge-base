/** Recognises one article that a source lists more than once under different addresses. */
import type { Pool } from 'pg';
import { MS_PER_DAY } from '../../config/constants.js';

export interface ComparableArticle { title: string; url: string; text: string; publishedAt: Date }

const plain = (value: string): string => value.replace(/\s+/g, ' ').trim().toLowerCase();
const page = (url: string): string => url.replace(/[?#].*$/, '');

/**
 * Same title on the same UTC day. Addresses that differ only in their query are separate numbered
 * entries (the Microsoft 365 roadmap reuses titles), so those repeat only when the text matches too.
 */
export function isRepeatedArticle(a: ComparableArticle, b: ComparableArticle): boolean {
  return plain(a.title) === plain(b.title)
    && a.publishedAt.toISOString().slice(0, 10) === b.publishedAt.toISOString().slice(0, 10)
    && (page(a.url) !== page(b.url) || plain(a.text) === plain(b.text));
}

/** Drops articles this source has already filed, whatever their current state, or lists twice in this batch. */
export async function withoutRepeatedArticles<T extends { title: string; url: string; summary: string; publishedAt: Date }>(
  db: Pool, sourceId: string, articles: T[],
): Promise<T[]> {
  if (articles.length === 0) return [];
  const earliest = Math.min(...articles.map(a => a.publishedAt.getTime()));
  const { rows: seen } = await db.query<ComparableArticle>(
    `SELECT title, COALESCE(url, '') AS url, COALESCE(body, '') AS text, published_at AS "publishedAt" FROM content_items
      WHERE source = 'discovered-article' AND metadata->>'sourceId' = $1 AND published_at >= $2::timestamptz`,
    [sourceId, new Date(earliest - MS_PER_DAY).toISOString()],
  );
  return articles.filter(article => {
    const candidate = { title: article.title, url: article.url, text: article.summary, publishedAt: article.publishedAt };
    if (seen.some(existing => isRepeatedArticle(existing, candidate))) return false;
    seen.push(candidate);
    return true;
  });
}
