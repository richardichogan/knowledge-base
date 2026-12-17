import type { Pool } from 'pg';
import { blueskyCopyAllowance, graphemeLength, mapBlueskyNonLinkText } from '../integrations/social/bluesky.js';
import { ValidationError } from '../types/errors.js';
import { shortenApprovedBlueskyCopy, type EditorialServices } from './editorial.js';

export async function blueskyHashtagWords(db: Pick<Pool, 'query'>): Promise<string[]> {
  const row = (await db.query<{ words: unknown }>("SELECT policy->'hashtagWords' AS words FROM publishing_feeds WHERE id='bluesky'")).rows[0];
  if (!row || !Array.isArray(row.words) || !row.words.every(word => typeof word === 'string')) {
    throw new ValidationError('The Bluesky hashtag word list is unavailable.');
  }
  return row.words;
}

export function applyBlueskyHashtagWords(copy: string, words: string[], add = true): string {
  const allowed = new Set(words.map(word => word.toLowerCase()));
  return mapBlueskyNonLinkText(copy, part => {
    const cleaned = part.replace(/(^|[^\p{L}\p{N}_#])#([\p{L}\p{N}_]+)/gu,
      (_match, prefix: string, word: string) => `${prefix}${allowed.has(word.toLowerCase()) ? '#' : ''}${word}`);
    if (!add || !words.length) return cleaned;
    const pattern = words.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length).join('|');
    return cleaned.replace(new RegExp(`(^|[^\\p{L}\\p{N}_#])(${pattern})(?![\\p{L}\\p{N}_])`, 'gu'),
      (_match, prefix: string, word: string) => `${prefix}#${word}`);
  });
}

export async function prepareScheduledBlueskyCopy(copy: string, url: string | null, db: Pick<Pool, 'query'>,
  service?: EditorialServices, maxLength = Infinity): Promise<string> {
  const words = await blueskyHashtagWords(db);
  const cleaned = applyBlueskyHashtagWords(copy, words, false);
  let tagged = applyBlueskyHashtagWords(cleaned, words);
  const allowance = Math.min(blueskyCopyAllowance(url), maxLength);
  if (graphemeLength(tagged.trim()) > allowance || tagged.length > maxLength) {
    try {
      tagged = applyBlueskyHashtagWords(await shortenApprovedBlueskyCopy(tagged, url, service), words);
      if (graphemeLength(tagged.trim()) > allowance || tagged.length > maxLength) throw new ValidationError('The shortened copy does not fit.');
    } catch (error) {
      if (graphemeLength(cleaned.trim()) > allowance || cleaned.length > maxLength) throw error;
      console.warn('[Publishing] Could not fit inline hashtags; publishing the copy without added hashtags:',
        error instanceof Error ? error.message : 'Unknown shortening error');
      return cleaned;
    }
  }
  return tagged;
}
