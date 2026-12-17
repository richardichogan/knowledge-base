/**
 * integrations/discovery/feedReader.ts — reads an RSS or Atom feed into plain
 * articles (title, link, short text summary, published date).
 */
import { XMLParser } from 'fast-xml-parser';
import { lookup } from 'node:dns/promises';
import { isIPv4, isIPv6 } from 'node:net';
import { fetch as undiciFetch } from 'undici';
import { rethrowAssignmentControl, withAssignmentResearch } from '../../agents/workforce/modelBudget.js';
import { agentForHost, isMissingIssuerError } from '../../utils/aiaTls.js';
import { ValidationError } from '../../types/errors.js';

const DEFAULT_HTTPS_PORT = 443;

export interface FeedArticle {
  title: string;
  url: string;
  summary: string;
  publishedAt: Date | null;
}

const FEED_TIMEOUT_MS = 25_000;
const MAX_FEED_BYTES = 6_000_000;
const SUMMARY_MAX_CHARS = 700;
const USER_AGENT = 'Mozilla/5.0 (compatible; AthenaFeedReader/1.0; +https://athena.themicrosoftcloudblog.com)';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  // Entities are decoded by decodeEntities() below; the parser's own expansion has a
  // low limit that rejects feeds full of HTML entities (AWS, Google Cloud, Tech Community).
  processEntities: false,
});

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…' };

export function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m);
}

/** HTML (or entity-encoded HTML) → short plain text, cut at a sentence or word boundary. */
export function toPlainSummary(raw: string): string {
  const text = decodeEntities(decodeEntities(raw))
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= SUMMARY_MAX_CHARS) return text;
  const cut = text.slice(0, SUMMARY_MAX_CHARS);
  const sentence = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  if (sentence > 200) return cut.slice(0, sentence + 1);
  const space = cut.lastIndexOf(' ');
  return `${space > 200 ? cut.slice(0, space) : cut}…`;
}

function textOf(node: unknown): string {
  if (node === undefined || node === null) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) return textOf(node[0]);
  if (typeof node === 'object') {
    const o = node as Record<string, unknown>;
    return textOf(o['#text'] ?? o['__cdata']);
  }
  return '';
}

/** Removes tracking parameters so the same article isn't seen twice under different links. */
export function cleanUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|mc_|ref$|ref_$|cmpid|cmp$|trk$)/i.test(key)) u.searchParams.delete(key);
    }
    u.hash = '';
    return u.toString();
  } catch {
    return raw.trim();
  }
}

function linkOf(item: Record<string, unknown>): string {
  const link = item['link'];
  if (typeof link === 'string' && link.trim() !== '') return link;
  if (Array.isArray(link)) {
    const alt = (link as Array<Record<string, unknown>>).find((l) => l['@_rel'] === undefined || l['@_rel'] === 'alternate');
    const href = (alt ?? (link as Array<Record<string, unknown>>)[0])?.['@_href'];
    if (typeof href === 'string') return href;
  }
  if (link !== null && typeof link === 'object') {
    const o = link as Record<string, unknown>;
    if (typeof o['@_href'] === 'string') return o['@_href'];
    const t = textOf(o);
    if (t !== '') return t;
  }
  const guid = item['guid'] ?? item['id'];
  const g = textOf(guid);
  return /^https?:\/\//i.test(g) ? g : '';
}

function parseDate(...candidates: unknown[]): Date | null {
  for (const c of candidates) {
    const t = textOf(c);
    if (t === '') continue;
    const d = new Date(t);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

// ── Only public addresses: feed addresses can be typed in, so a server-side fetch must not reach internal ones ──

function isPrivateAddress(address: string): boolean {
  if (isIPv4(address)) {
    const [a, b] = address.split('.').map(Number) as [number, number];
    return a === 10 || a === 127 || a === 0 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (isIPv6(address)) {
    const v = address.toLowerCase();
    if (v.startsWith('::ffff:')) return isPrivateAddress(v.slice(7));
    return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
  }
  return true;
}

export async function assertPublicUrl(raw: string): Promise<URL> {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('not a valid address'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('only http and https addresses are allowed');
  if (url.username !== '' || url.password !== '') throw new Error('addresses with a login are not allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIPv4(host) || isIPv6(host) ? [host] : (await lookup(host, { all: true }).catch(() => { throw new Error('could not find that host'); })).map((a) => a.address);
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) throw new Error('that address is not on the public internet');
  return url;
}

const MAX_REDIRECTS = 5;

/** fetch that follows redirects itself, checking every hop is a public address. */
export async function fetchPublic(raw: string, init: { headers: Record<string, string>; timeoutMs: number }): Promise<Response> {
  let url = await assertPublicUrl(raw);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const target = url;
    const response = await withAssignmentResearch(async signal => {
      const options = {
        headers: init.headers, redirect: 'manual' as const,
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(init.timeoutMs)]) : AbortSignal.timeout(init.timeoutMs),
      };
      try {
        return await fetch(target, options);
      } catch (err) {
        if (target.protocol !== 'https:' || !isMissingIssuerError(err)) throw err;
        const agent = await agentForHost(target.hostname, Number(target.port || DEFAULT_HTTPS_PORT), assertPublicUrl);
        if (agent === null) throw err;
        return await undiciFetch(target, { ...options, dispatcher: agent }) as unknown as Response;
      }
    });
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location !== null) {
      await response.body?.cancel().catch(() => undefined);
      url = await assertPublicUrl(new URL(location, url).toString());
      continue;
    }
    return response;
  }
  throw new Error('too many redirects');
}

async function readFeedXml(feedUrl: string): Promise<string> {
  const response = await fetchPublic(feedUrl, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5' },
    timeoutMs: FEED_TIMEOUT_MS,
  });
  if (!response.ok || !response.body) throw new Error(`Feed returned HTTP ${response.status}`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let xml = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return xml + decoder.decode();
      bytes += value.byteLength;
      if (bytes > MAX_FEED_BYTES) throw new Error('feed is too large');
      xml += decoder.decode(value, { stream: true });
    }
  } finally { await reader.cancel(); }
}

export async function readFeed(feedUrl: string): Promise<FeedArticle[]> {
  return parseFeedXml(await readFeedXml(feedUrl));
}

function feedEntries(xml: string): Array<Record<string, unknown>> {
  if (!/<(rss|feed|rdf:RDF)\b/i.test(xml.slice(0, 2_000))) throw new Error('not an RSS or Atom feed');

  const doc = parser.parse(xml) as Record<string, unknown>;
  const rss = doc['rss'] as Record<string, unknown> | undefined;
  const channel = rss?.['channel'] as Record<string, unknown> | undefined;
  const atom = doc['feed'] as Record<string, unknown> | undefined;
  const rdf = doc['rdf:RDF'] as Record<string, unknown> | undefined;
  const rawItems = channel?.['item'] ?? atom?.['entry'] ?? rdf?.['item'] ?? [];
  return (Array.isArray(rawItems) ? rawItems : [rawItems]) as Array<Record<string, unknown>>;
}

export function roadmapItemId(raw: string): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || !/^(?:www\.)?microsoft\.com$/i.test(url.hostname)
    || url.port || url.username || url.password || !/^\/(?:[a-z]{2}-[a-z]{2}\/)?microsoft-365\/roadmap\/?$/i.test(url.pathname)
    || !url.searchParams.has('id')) return null;
  const ids = url.searchParams.getAll('id');
  if (ids.length !== 1 || !/^\d+$/.test(ids[0]!)) throw new ValidationError('An exact numeric Microsoft 365 roadmap item ID is required.');
  return ids[0]!;
}

/** Microsoft's interactive landing page does not serve the selected entry as article prose. */
export async function readRoadmapItem(id: string, read = readFeedXml): Promise<{ title: string; text: string }> {
  try {
    const entries = feedEntries(await read('https://www.microsoft.com/releasecommunications/api/v2/m365/rss'))
      .filter(item => textOf(item['guid']) === id && roadmapItemId(linkOf(item)) === id);
    const entry = entries.length === 1 ? entries[0] : undefined;
    const title = entry && decodeEntities(textOf(entry['title'])).trim();
    const body = entry && decodeEntities(decodeEntities(textOf(entry['description'])).replace(/<br\s*\/?>|<\/p>/gi, '\n')
      .replace(/<[^>]*>/g, '')).trim();
    if (!title || !body) throw new Error('Microsoft did not return a complete, unique entry.');
    return { title, text: `Microsoft 365 roadmap item ${id}\n${title}\n\n${body}` };
  } catch (error) {
    rethrowAssignmentControl(error);
    throw new RoadmapReadError(id, error);
  }
}

export class RoadmapReadError extends Error {
  constructor(readonly itemId: string, cause: unknown) {
    super(`${cause instanceof Error ? cause.message : String(cause)} (Microsoft 365 roadmap item ${itemId})`, { cause });
  }
}

export function parseFeedXml(xml: string): FeedArticle[] {
  const articles: FeedArticle[] = [];
  for (const item of feedEntries(xml)) {
    const url = cleanUrl(linkOf(item));
    const title = decodeEntities(textOf(item['title'])).replace(/\s+/g, ' ').trim();
    if (url === '' || !/^https?:\/\//i.test(url) || title === '') continue;
    const media = item['media:group'] as Record<string, unknown> | undefined;
    const body = textOf(item['description']) || textOf(item['summary']) || textOf(item['content:encoded']) || textOf(item['content']) || textOf(media?.['media:description']);
    articles.push({
      title,
      url,
      summary: toPlainSummary(body),
      publishedAt: parseDate(item['pubDate'], item['dc:date'], item['published'], item['updated'], item['date']),
    });
  }
  return articles;
}

const PAGE_TIMEOUT_MS = 10_000;
const PAGE_READ_BYTES = 300_000;

function metaContent(html: string, key: string): string {
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attributes = new Map([...match[0].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
      .map(([, name, doubleQuoted, singleQuoted, unquoted]) => [(name ?? '').toLowerCase(), doubleQuoted ?? singleQuoted ?? unquoted ?? '']));
    if ((attributes.get('name') ?? attributes.get('property') ?? '').toLowerCase() === key) return attributes.get('content') ?? '';
  }
  return '';
}

/** For feeds that publish titles only: the page's own summary line (og:description / meta description). */
export async function fetchPageDescription(url: string, throwOnError = false): Promise<string> {
  try {
    const response = await fetchPublic(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' }, timeoutMs: PAGE_TIMEOUT_MS });
    if (!response.ok || response.body === null) throw new Error(`Page description returned HTTP ${response.status}`);
    const reader = response.body.getReader();
    let html = '';
    const decoder = new TextDecoder();
    let bytes = 0;
    try {
      while (bytes < PAGE_READ_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        const remaining = PAGE_READ_BYTES - bytes;
        html += decoder.decode(value.subarray(0, remaining), { stream: true });
        bytes += value.byteLength;
        if (/<\/head>/i.test(html)) break;
      }
      html += decoder.decode();
    } finally {
      await reader.cancel();
    }
    const description = metaContent(html, 'og:description') || metaContent(html, 'description') || metaContent(html, 'twitter:description');
    return toPlainSummary(description);
  } catch (error) {
    rethrowAssignmentControl(error);
    console.warn('[Discovery] Publisher page summary could not be retrieved:', error instanceof Error ? error.message : error);
    if (throwOnError) throw error;
    return '';
  }
}
