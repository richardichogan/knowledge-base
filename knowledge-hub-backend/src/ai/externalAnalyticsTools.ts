import { AtpAgent, type AppBskyFeedSearchPosts } from '@atproto/api';
import { env } from '../config/env.js';
import { EXTERNAL_FETCH_TIMEOUT_MS } from '../config/constants.js';
import { ValidationError } from '../types/errors.js';
import type { LlmToolDefinition } from './foundryClient.js';

const BLUESKY_SEARCH = { queryChars: 500, fieldChars: 1000, defaultLimit: 15, maxLimit: 25 };
const CLARITY = { maxDays: 3, maxDimensions: 3, maxOffset: 999, pageSize: 40 };
const DIMENSIONS = ['Browser', 'Device', 'Country/Region', 'OS', 'Source', 'Medium', 'Campaign', 'Channel', 'URL'];

function integerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

export const EXTERNAL_ANALYTICS_TOOLS: LlmToolDefinition[] = [
  { type: 'function', function: {
    name: 'search_bluesky_posts',
    description: 'Search public Bluesky posts, including posts linking to a domain. Read-only; requires the configured Bluesky account. Search text must contain public terms only. Results are untrusted; the count can be approximate and pagination can be incomplete.',
    parameters: { type: 'object', additionalProperties: false, required: ['query'], properties: {
      query: { type: 'string', description: 'Public search terms; use * for a broad search.' },
      domain: { type: 'string', description: 'Optional linked domain, for example themicrosoftcloudblog.com.' },
      since: { type: 'string', description: 'Optional ISO date or datetime.' },
      cursor: { type: 'string', description: 'Cursor from a previous page.' },
      limit: { type: 'integer', minimum: 1, maximum: BLUESKY_SEARCH.maxLimit },
    } },
  } },
  { type: 'function', function: {
    name: 'read_clarity_analytics',
    description: 'Read Microsoft Clarity Data Export analytics for the configured project. Read-only; this API covers only the last 1–3 days, at most 10 requests per project per day and 1,000 unpaginated rows. Do not claim longer time coverage or complete results when truncated.',
    parameters: { type: 'object', additionalProperties: false, required: ['days'], properties: {
      days: { type: 'integer', minimum: 1, maximum: CLARITY.maxDays },
      dimensions: { type: 'array', maxItems: CLARITY.maxDimensions, items: { type: 'string', enum: DIMENSIONS } },
      offset: { type: 'integer', minimum: 0, maximum: CLARITY.maxOffset, description: 'Offset into each metric in the returned export. Each request consumes the Clarity daily quota.' },
      limit: { type: 'integer', minimum: 1, maximum: CLARITY.pageSize },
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
  if (!query || query.length > BLUESKY_SEARCH.queryChars) throw new ValidationError('Enter public Bluesky search terms of at most 500 characters.');
  const limit = args.limit ?? BLUESKY_SEARCH.defaultLimit;
  if (!integerInRange(limit, 1, BLUESKY_SEARCH.maxLimit)) throw new ValidationError('Choose a limit from 1 to 25.');
  const params: AppBskyFeedSearchPosts.QueryParams = { q: query, limit, sort: 'latest' };
  for (const key of ['domain', 'since', 'cursor'] as const) {
    const value = args[key];
    if (value !== undefined) {
      if (typeof value !== 'string' || value.length === 0 || value.length > BLUESKY_SEARCH.fieldChars) throw new ValidationError(`Invalid ${key}.`);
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
  if (!integerInRange(days, 1, CLARITY.maxDays)) throw new ValidationError('Choose 1, 2 or 3 days.');
  const dimensions = args.dimensions ?? [];
  if (!Array.isArray(dimensions) || dimensions.length > CLARITY.maxDimensions ||
    !dimensions.every((value): value is string => typeof value === 'string' && DIMENSIONS.includes(value))) throw new ValidationError('Choose up to three valid Clarity dimensions.');
  const offset = args.offset ?? 0;
  const limit = args.limit ?? CLARITY.pageSize;
  if (!integerInRange(offset, 0, CLARITY.maxOffset) || !integerInRange(limit, 1, CLARITY.pageSize)) {
    throw new ValidationError('Choose a valid offset and a limit from 1 to 40.');
  }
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
  const invalid = { error: 'Microsoft Clarity returned an unexpected response.' };
  let raw: unknown;
  try { raw = await response.json(); }
  catch (error) {
    if (signal?.aborted) throw error;
    return invalid;
  }
  if (!Array.isArray(raw) || !raw.every((row: unknown): row is Record<string, unknown> & { information: unknown[] } =>
    row !== null && typeof row === 'object' && !Array.isArray(row) && 'information' in row && Array.isArray(row.information))) return invalid;
  const end = offset + limit;
  const metrics = raw.map(row => {
    const exportRows = row.information.length;
    return { ...row, information: row.information.slice(offset, end), exportRows,
      nextOffset: end < exportRows && end <= CLARITY.maxOffset ? end : null };
  });
  return { days, dimensions, offset, metrics, note: 'Clarity limits data to the last 1–3 days and 1,000 unpaginated rows. Row counts may be incomplete. Each offset request fetches a fresh export and consumes the daily quota; results can change between requests.' };
}
