import type { Pool } from 'pg';
import { readDiscoverySource, type DiscoverySourceKind } from '../integrations/discovery/sourceReader.js';
import type { ConversationMessage } from '../types/aiContext.js';

const SHORT_FOLLOWUP_CHARS = 300;
const RECENT_USER_REQUESTS = 3;
const FEED_SAMPLE_SIZE = 5;

interface DiscoverSource {
  id: string; title: string; feedUrl: string; group: string; active: boolean;
  lastCheckedAt: string | null; lastSuccessAt: string | null; lastError: string | null;
  sourceKind: DiscoverySourceKind; lastWarning: string | null;
}

interface DiscoverSources {
  page: string;
  scope: string;
  sources: DiscoverSource[];
}

type FeedInspection = {
  feedUrl: string; alreadyConfigured: true; sources: DiscoverSource[]; note: string;
} | {
  feedUrl: string; alreadyConfigured: false; verified: true; articleCount: number;
  checkedAt: string; recentArticles: Array<{ title: string; url: string; publishedAt: string | null }>; note: string;
  sourceKind: DiscoverySourceKind; warning: string | null;
};

export function isDiscoverSourceRequest(message: string, history: ConversationMessage[] = []): boolean {
  const direct = (text: string): boolean => (/\b(?:discover(?:y)?|rss|atom|feeds?)\b/i.test(text)
    && /\b(?:sources?|urls?|pages?|subscriptions?)\b/i.test(text))
    || /\bsources?\b/i.test(text) && /\b(?:this app|your app|source list)\b/i.test(text)
    || /\b(?:suggest|recommend|additional|configured|enabled|disabled|subscribe)\b[\s\S]{0,70}\bfeeds?\b/i.test(text);
  if (direct(message)) return true;
  // Resolve short corrections/follow-ups only against the user's recent requests,
  // never against an assistant's invented topic.
  return message.length < SHORT_FOLLOWUP_CHARS && /\b(?:sources?|feeds?|urls?|try|again|already|additional|suggest|what|why)\b/i.test(message)
    && history.filter(item => item.role === 'user').slice(-RECENT_USER_REQUESTS).some(item => direct(item.content));
}

export async function getDiscoverSources(db: Pool): Promise<DiscoverSources> {
  const { rows } = await db.query<{
    id: string; title: string; feed_url: string; group_name: string; is_active: boolean;
    last_checked_at: Date | null; last_success_at: Date | null; last_error: string | null;
    source_kind: DiscoverySourceKind; last_warning: string | null;
  }>(`SELECT id, title, feed_url, group_name, is_active, last_checked_at, last_success_at, last_error, source_kind, last_warning
      FROM discovery_sources ORDER BY group_name, title`);
  return {
    page: '/discover',
    scope: 'App-wide Discover RSS/Atom, website and YouTube subscriptions, including disabled sources',
    sources: rows.map(row => ({
      id: row.id, title: row.title, feedUrl: row.feed_url, group: row.group_name, active: row.is_active,
      lastCheckedAt: row.last_checked_at?.toISOString() ?? null,
      lastSuccessAt: row.last_success_at?.toISOString() ?? null, lastError: row.last_error,
      sourceKind: row.source_kind, lastWarning: row.last_warning,
    })),
  };
}

function feedIdentity(value: string): string {
  const url = new URL(value);
  url.hash = '';
  url.searchParams.sort();
  return `${url.hostname.toLowerCase().replace(/^www\./, '')}${url.port ? `:${url.port}` : ''}${url.pathname.replace(/\/+$/, '')}${url.search}`;
}

export async function inspectDiscoverFeed(db: Pool, feedUrl: string, reader = readDiscoverySource): Promise<FeedInspection> {
  const configured = await getDiscoverSources(db);
  const identity = feedIdentity(feedUrl);
  const existing = configured.sources.filter(source => feedIdentity(source.feedUrl) === identity);
  if (existing.length > 0) return { feedUrl, alreadyConfigured: true, sources: existing, note: 'Not an additional source. Disabled sources should be re-enabled, not added again.' };
  const { articles, sourceKind, warning } = await reader(feedUrl);
  return {
    feedUrl, alreadyConfigured: false, verified: true, articleCount: articles.length, sourceKind, warning,
    checkedAt: new Date().toISOString(),
    recentArticles: articles.slice(0, FEED_SAMPLE_SIZE).map(article => ({
      title: article.title, url: article.url, publishedAt: article.publishedAt?.toISOString() ?? null,
    })),
    note: articles.length === 0 ? 'Readable source, but no usable dated website posts or feed articles. Do not recommend as an active source without noting this.' : 'Read-only check; listed articles may be outside the 14-day import window. No subscription was added — call add_discover_source to subscribe.',
  };
}
