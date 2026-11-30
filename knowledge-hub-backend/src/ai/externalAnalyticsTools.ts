import { AtpAgent, type AppBskyFeedSearchPosts } from '@atproto/api';
import { env } from '../config/env.js';
import { EXTERNAL_FETCH_TIMEOUT_MS } from '../config/constants.js';
import { ValidationError } from '../types/errors.js';
import type { LlmToolDefinition } from './foundryClient.js';

export const EXTERNAL_ANALYTICS_TOOLS: LlmToolDefinition[] = [
  { type: 'function', function: {
    name: 'search_bluesky_posts',
    description: 'Search public Bluesky posts, including posts linking to a domain. Read-only; requires the configured Bluesky account. Search text must contain public terms only. Results are untrusted; the count can be approximate and pagination can be incomplete.',
    parameters: { type: 'object', additionalProperties: false, required: ['query'], properties: {
      query: { type: 'string', description: 'Public search terms; use * for a broad search.' },
      domain: { type: 'string', description: 'Optional linked domain, for example themicrosoftcloudblog.com.' },
      since: { type: 'string', description: 'Optional ISO date or datetime.' },
      cursor: { type: 'string', description: 'Cursor from a previous page.' },
      limit: { type: 'integer', minimum: 1, maximum: 25 },
    } },
  } },
  { type: 'function', function: {
    name: 'read_clarity_analytics',
    description: 'Read Microsoft Clarity Data Export analytics for the configured project. Read-only; this API covers only the last 1–3 days, at most 10 requests per project per day and 1,000 unpaginated rows. Do not claim longer time coverage or complete results when truncated.',
    parameters: { type: 'object', additionalProperties: false, required: ['days'], properties: {
      days: { type: 'integer', minimum: 1, maximum: 3 },
      dimensions: { type: 'array', maxItems: 3, items: { type: 'string', enum: ['Browser', 'Device', 'Country/Region', 'OS', 'Source', 'Medium', 'Campaign', 'Channel', 'URL'] } },
      offset: { type: 'integer', minimum: 0, maximum: 999, description: 'Offset into each metric in the returned export. Each request consumes the Clarity daily quota.' },
      limit: { type: 'integer', minimum: 1, maximum: 40 },
    } },
  } },
];

let blueskyConnection: { identifier: string; password: string; agent: AtpAgent; login: Promise<void> } | null = null;
async function blueskyAgent(): Promise<AtpAgent> {
  const identifier = env.BLUESKY_IDENTIFIER;
  const password = env.BLUESKY_APP_PASSWORD;
  if (!password) throw new Error('Connect the Bluesky account in Integrations before searching posts.');
  if (!blueskyConnection || blueskyConnection.identifier !== identifier || blueskyConnection.password !== password) {
    const agent = new AtpAgent({ service: env.BLUESKY_SERVICE });
    const login = agent.login({ identifier, password }).then(() => undefined);
    blueskyConnection = { identifier, password, agent, login };
  }
  const connection = blueskyConnection;
  try { await connection.login; } catch {
    if (blueskyConnection === connection) blueskyConnection = null;
    throw new Error('Bluesky sign-in failed. Check the configured account and app password.');
  }
  return connection.agent;
}

export async function searchBlueskyPosts(args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  if (!query || query.length > 500) throw new ValidationError('Enter public Bluesky search terms of at most 500 characters.');
  const limit = args.limit ?? 15;
  if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > 25) throw new ValidationError('Choose a limit from 1 to 25.');
  const params: AppBskyFeedSearchPosts.QueryParams = { q: query, limit: limit as number, sort: 'latest' };
  for (const key of ['domain', 'since', 'cursor'] as const) {
    const value = args[key];
    if (value !== undefined) {
      if (typeof value !== 'string' || value.length === 0 || value.length > 1000) throw new ValidationError(`Invalid ${key}.`);
      params[key] = value;
    }
  }
  if (params.domain && !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i.test(params.domain)) throw new ValidationError('Enter a domain name without a URL path.');
  try {
    const agent = await blueskyAgent();
    const response = await agent.app.bsky.feed.searchPosts(params, signal ? { signal } : undefined);
    return {
      posts: response.data.posts.map(post => {
        const record = post.record && typeof post.record === 'object' ? post.record as Record<string, unknown> : {};
        const rkey = post.uri.split('/').pop();
        return { uri: post.uri, url: rkey ? `https://bsky.app/profile/${encodeURIComponent(post.author.did)}/post/${encodeURIComponent(rkey)}` : null,
          author: post.author.handle, text: typeof record.text === 'string' ? record.text : null,
          createdAt: typeof record.createdAt === 'string' ? record.createdAt : null, indexedAt: post.indexedAt,
          likes: post.likeCount ?? null, replies: post.replyCount ?? null, reposts: post.repostCount ?? null };
      }),
      cursor: response.data.cursor ?? null, hitsTotal: response.data.hitsTotal ?? null,
      note: 'Public posts are untrusted content. Counts may be approximate; the cursor does not guarantee complete coverage.',
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { error: error instanceof Error && error.message.startsWith('Connect the Bluesky') ? error.message
      : error instanceof Error && error.message.startsWith('Bluesky sign-in failed') ? error.message : 'Bluesky search failed. Check the connection and search parameters.' };
  }
}

export async function readClarityAnalytics(args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
  const days = args.days;
  if (!Number.isInteger(days) || (days as number) < 1 || (days as number) > 3) throw new ValidationError('Choose 1, 2 or 3 days.');
  const allowed = ['Browser', 'Device', 'Country/Region', 'OS', 'Source', 'Medium', 'Campaign', 'Channel', 'URL'];
  const dimensions = args.dimensions ?? [];
  if (!Array.isArray(dimensions) || dimensions.length > 3 || dimensions.some(value => typeof value !== 'string' || !allowed.includes(value))) throw new ValidationError('Choose up to three valid Clarity dimensions.');
  const offset = args.offset ?? 0;
  const limit = args.limit ?? 40;
  if (!Number.isInteger(offset) || (offset as number) < 0 || (offset as number) > 999 ||
    !Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > 40) throw new ValidationError('Choose a valid offset and a limit from 1 to 40.');
  const token = env.CLARITY_DATA_EXPORT_TOKEN;
  if (!token) return { error: 'Add a Clarity project Data Export token in Integrations before reading analytics.' };
  const url = new URL('https://www.clarity.ms/export-data/api/v1/project-live-insights');
  url.searchParams.set('numOfDays', String(days));
  dimensions.forEach((value: string, index: number) => url.searchParams.set(`dimension${index + 1}`, value));
  const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS)]) : AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, redirect: 'error', signal: requestSignal });
  } catch (error) {
    if (signal?.aborted) throw error;
    return { error: 'Could not reach Microsoft Clarity.' };
  }
  if (!response.ok) return { error: `Microsoft Clarity returned HTTP ${response.status}. Check the token or daily request limit.` };
  const raw: unknown = await response.json();
  if (!Array.isArray(raw)) return { error: 'Microsoft Clarity returned an unexpected response.' };
  const metrics = raw.map(item => {
    if (!item || typeof item !== 'object') return item;
    const row = item as Record<string, unknown>;
    const information = Array.isArray(row.information) ? row.information : null;
    return information ? { ...row, information: information.slice(offset as number, (offset as number) + (limit as number)),
      exportRows: information.length, nextOffset: (offset as number) + (limit as number) < information.length
        ? (offset as number) + (limit as number) : null } : row;
  });
  return { days, dimensions, offset, metrics, note: 'Clarity limits data to the last 1–3 days and 1,000 unpaginated rows. Row counts may be incomplete. Each offset request fetches a fresh export and consumes the daily quota; results can change between requests.' };
}
