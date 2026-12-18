import type { Pool } from 'pg';
import { CONTENT_FORMATS, formatFitSql, type ContentFormat, type FormatFit } from '../integrations/cms/formatFit.js';
import { DISCOVER_RECENCY_HALF_LIFE_DAYS, DISCOVER_FEED_WINDOW_DAYS } from '../config/constants.js';
import { discoverRankSql, discoverDiversitySql } from '../integrations/cms/discoverRank.js';
import type { ProjectFit } from '../integrations/discovery/projectFit.js';
import { relatedYouTubeArticles } from '../integrations/discovery/youtubeEvidence.js';
import { interestSql } from './discoverInterests.js';
import { VALID_STATES, type WorkflowState } from './discoverWorkflow.js';
import { availableDestinationsSql, type DiscoverDestination } from './discoverPublishingAvailability.js';
import type { DiscoverParking } from './discoverParking.js';
import { storedPublisherSummary } from './discoverSummary.js';

export interface DiscoverItem {
  feedbackVote?: 'up' | 'down' | null;
  contentBasis?: 'description-only' | 'captions';
  relatedArticles?: Array<{ title: string; url: string }>;
  parking?: DiscoverParking;
  id: string;
  sourceId: string;
  title: string;
  url: string | null;
  description: string | null;
  publisherSummaryOrigin?: 'feed' | 'seo';
  publishedAt: string;
  indexedAt: string;
  sourceTitle: string;
  workflowState: WorkflowState;
  availableDestinations: DiscoverDestination[];
  relevanceScore: number | null;
  relevanceExplanation: string | null;
  /** URL of the user's own blog post written about this article */
  publishedUrl: string | null;
  taxonomyTagIds: string[];
  /** AI-classified article type */
  articleType: string | null;
  /** 0-3 fit per publishing format (newsletter, podcast, full/quick blog, social). */
  formatFit: FormatFit;
  /** Treatment plan: Full Blog Post, LinkedIn Standalone, Newsletter Candidate, Archive, Podcast */
  platform: string | null;
  /** Source type: Formal, Community, Case Study, Advertorial */
  sourceType: string | null;
  /** Spark flag indicating high value */
  spark: boolean | null;
  /** Reason for spark flag */
  sparkReason: string | null;
  /** Composite relevance score 0-10 */
  compositeScore: number | null;
  /** Fine-grained source authority tier used in ranking (e.g. "Microsoft/GitHub Official") */
  sourceAuthorityTier: string | null;
  /** Live-computed rank score actually used for ordering (relevance_score with recency decay applied) */
  rankScore: number | null;
  pickReasons: string[];
  filteredReason: string | null;
  rankFactors: {
    editorial: number | null; recency: number | null; authority: number; articleType: number;
    project: number; halfLifeDays: number; computedAt: string;
    interests: number; diversity: number;
  };
  /** 0 = not covered, 1 = same story from another angle, 2 = the user has already made this argument */
  alreadyCovered: number | null;
  /** Title of the user's own piece that covers it */
  coveredBy: string | null;
  /** Vendor group of the feed it came from (Microsoft, Google, AWS, OpenAI, IBM…) */
  sourceGroup: string | null;
  /** When the article was shelved */
  shelvedAt: string | null;
  /** Why: 'low' = scored as not worth content, 'stale' = unactioned past its time in To Review */
  shelvedReason: string | null;
  /** Live projects this article is useful to (fit 2 = directly, 1 = background), strongest first */
  projectFit: ProjectFit[];
}

/** For you ranks the last week only; older unreviewed articles stay searchable but are not re-ranked on every load. */
const RECENT_ONLY_SQL = `ci.published_at >= NOW() - INTERVAL '${DISCOVER_FEED_WINDOW_DAYS} days'`;
const RANK_FACTOR_PRECISION = 2;
const DISCOVER_ORDERS = {
  weighted: 'rank_score DESC NULLS LAST, ci.published_at DESC NULLS LAST, ci.id ASC',
  editorial: 'ci.relevance_score DESC NULLS LAST, ci.published_at DESC NULLS LAST, ci.id ASC',
  latest: 'ci.published_at DESC NULLS LAST, ci.id ASC',
} as const;

export type DiscoverSort = keyof typeof DISCOVER_ORDERS;

export function isDiscoverSort(sort: string): sort is DiscoverSort {
  return Object.hasOwn(DISCOVER_ORDERS, sort);
}

export interface DiscoverFeedQuery {
  isParking: boolean;
  state: string;
  sort: DiscoverSort;
  format: ContentFormat | undefined;
  sourceFilter: string | undefined;
  titleFilter: string | undefined;
  idFilter: string | undefined;
  filtered: boolean;
  pageSize: number;
  offset: number;
}

// The parking pool shares article hydration but never filters by workflow state.
export async function listDiscoverFeed(db: Pool, query: DiscoverFeedQuery): Promise<{ items: DiscoverItem[]; total: number }> {
  const { isParking, state, sort, format, sourceFilter, titleFilter, idFilter, filtered, pageSize, offset } = query;
  const parkingJoin = `${isParking ? 'JOIN' : 'LEFT JOIN'} discover_parking pl ON pl.article_id=ci.id`;
  const order = isParking ? 'ci.parked_at DESC, ci.id ASC' : DISCOVER_ORDERS[sort];
  const interests = interestSql('ci');

  const conditions: string[] = [`ci.source = 'discovered-article'`];
  const params: unknown[] = [];
  let p = 1;

  if (idFilter) {
    conditions.push(`ci.id = $${p++}::uuid`);
    params.push(idFilter);
  } else if (!isParking && !filtered && VALID_STATES.includes(state as WorkflowState)) {
    conditions.push(state === 'to-review'
      ? `(ci.workflow_state = $${p++} OR ci.workflow_state = 'published')`
      : `ci.workflow_state = $${p++}`);
    params.push(state);
    if (state === 'to-review') conditions.push(RECENT_ONLY_SQL);
    if (state === 'to-review' || state === 'saved') conditions.push(`cardinality(${availableDestinationsSql('ci')}) > 0`);
  }
  if (sourceFilter) {
    conditions.push(`metadata->>'sourceTitle' = $${p++}`);
    params.push(sourceFilter);
  }
  if (titleFilter) {
    conditions.push(`title ILIKE $${p++}`);
    params.push(`%${titleFilter.replace(/[\\%_]/g, '\\$&')}%`);
  }
  if (filtered) {
    conditions.push(RECENT_ONLY_SQL);
    conditions.push(`(ci.workflow_state IN ('shelved','archived') OR (${interests.eligible})=0)`);
  } else if (!isParking && !idFilter && state === 'to-review') conditions.push(`(${interests.eligible})>0`);

  // Ranking for a format lists only articles that suit it, strongest fit first, then by rank.
  if (format !== undefined) conditions.push(`${formatFitSql('ci', format)} >= 1`);
  const where = `WHERE ${conditions.join(' AND ')}`;
  // Live rank score (never stored, always recomputed): recency decay (halves every
  // DISCOVER_RECENCY_HALF_LIFE_DAYS) x source authority weight x article type weight,
  // all multiplied onto the editorial relevance_score. Deliberately applied here rather
  // than baked into relevance_score, so the stored/displayed quality percentage never
  // gets distorted or clamp-flattened by ranking-only factors. Weights are computed live
  // from the stored tier/type STRING (via CASE, built from the same TS weight maps) rather
  // than from a stored weight NUMBER, so tuning SOURCE_AUTHORITY_WEIGHTS/ARTICLE_TYPE_WEIGHTS
  // takes effect immediately for every row, with no backfill ever required again.
  // Articles useful to a live project (projectFit.ts) are lifted by their stored project boost.
  const halfLifeParamIndex = p++;
  params.push(DISCOVER_RECENCY_HALF_LIFE_DAYS);
  const { rank: rankScoreExpr, recency: recencyExpr, authority: authorityWeightExpr, articleType: typeWeightExpr, project: projectExpr }
    = discoverRankSql('ci', `$${halfLifeParamIndex}`);
  const diversity = !isParking && !filtered && state === 'to-review' && sort === 'weighted' && !sourceFilter && format === undefined
    ? discoverDiversitySql('ci') : '1.0';

  const [countResult, dataResult] = await Promise.all([
    db.query<{ count: string }>(`SELECT COUNT(*) AS count FROM content_items ci ${parkingJoin} ${where}`, params.slice(0, halfLifeParamIndex - 1)),
    db.query<{
      id: string;
      source_id: string;
      title: string;
      url: string | null;
      body: string;
      published_at: Date;
      indexed_at: Date;
      metadata: Record<string, unknown>;
      workflow_state: string;
      available_destinations: DiscoverDestination[];
      relevance_score: number | null;
      relevance_explanation: string | null;
      taxonomy_tag_ids: string[] | null;
      rank_score: number | null;
      diversity_factor: number;
      recency_factor: number | null;
      authority_factor: number;
      type_factor: number;
      project_factor: number;
      rank_computed_at: Date;
      interest_topics: string | null; interest_source: number; saved_factor: number; learned_factor: number; interest_factor: number;
      parking: DiscoverParking | null;
    } & Record<`fit_${ContentFormat}`, number>>(
      `WITH ranked AS MATERIALIZED (SELECT ci.id, ci.source_id, ci.title, ci.url, ci.body, ci.published_at, ci.indexed_at,
              ci.metadata, ci.workflow_state, ci.relevance_score, ci.relevance_explanation,
              ${availableDestinationsSql('ci')} AS available_destinations,
              CASE WHEN pl.article_id IS NOT NULL THEN
                jsonb_build_object('newsletter',pl.newsletter,'podcast',pl.podcast,'parkedAt',pl.parked_at,'updatedAt',pl.updated_at)
              END AS parking, pl.parked_at AS parked_at,
              array_agg(dit.tag_id) FILTER (WHERE dit.tag_id IS NOT NULL) AS taxonomy_tag_ids,
              (${rankScoreExpr}) * (${interests.factor}) AS base_rank_score,
              ${interests.topics} AS interest_topics, ${interests.source} AS interest_source, ${interests.saved} AS saved_factor, ${interests.learned} AS learned_factor,
              (${interests.factor}) AS interest_factor,
              ${recencyExpr} AS recency_factor, (${authorityWeightExpr}) AS authority_factor,
              (${typeWeightExpr}) AS type_factor, ${projectExpr} AS project_factor,
              ${CONTENT_FORMATS.map((f) => `${formatFitSql('ci', f)} AS "fit_${f}"`).join(', ')},
              NOW() AS rank_computed_at
       FROM content_items ci
       ${parkingJoin}
       LEFT JOIN discover_item_tags dit ON dit.discover_item_id = ci.id
       ${where}
       GROUP BY ci.id, pl.article_id)
       SELECT ci.*, ${diversity} AS diversity_factor,
              ci.base_rank_score * ${diversity} AS rank_score
       FROM ranked ci
       ORDER BY ${format === undefined ? order : `"fit_${format}" DESC, ${order}`}
       LIMIT $${p++} OFFSET $${p}`,
      [...params, pageSize, offset],
    ),
  ]);

  const total = parseInt(countResult.rows[0]?.count ?? '0', 10);
  const items: DiscoverItem[] = dataResult.rows.map((row) => ({
    ...(row.parking ? { parking: row.parking } : {}),
    id: row.id,
    sourceId: row.source_id,
    title: row.title,
    url: row.url,
    description: row.metadata['contentBasis'] ? row.body || null : storedPublisherSummary(row.body, row.metadata).text,
    publisherSummaryOrigin: storedPublisherSummary(row.body, row.metadata).origin,
    publishedAt: row.published_at.toISOString(),
    indexedAt: row.indexed_at.toISOString(),
    sourceTitle: (row.metadata['sourceTitle'] as string) || '',
    workflowState: row.workflow_state as WorkflowState,
    availableDestinations: row.available_destinations,
    relevanceScore: row.relevance_score,
    relevanceExplanation: row.relevance_explanation,
    publishedUrl: typeof row.metadata['publishedUrl'] === 'string' ? row.metadata['publishedUrl'] : null,
    taxonomyTagIds: row.taxonomy_tag_ids ?? [],
    articleType: typeof row.metadata['articleType'] === 'string' ? row.metadata['articleType'] : null,
    platform: (row.metadata['platform'] === 'Podcast Topic' || row.metadata['platform'] === 'Podcast') && Number(row.fit_podcast) === 0
      ? null : typeof row.metadata['platform'] === 'string' ? row.metadata['platform'] : null,
    sourceType: typeof row.metadata['sourceType'] === 'string' ? row.metadata['sourceType'] : null,
    spark: typeof row.metadata['spark'] === 'boolean' ? row.metadata['spark'] : null,
    sparkReason: typeof row.metadata['sparkReason'] === 'string' ? row.metadata['sparkReason'] : null,
    feedbackVote: row.metadata['feedbackVote'] === 'up' || row.metadata['feedbackVote'] === 'down' ? row.metadata['feedbackVote'] : null,
    compositeScore: typeof row.metadata['compositeScore'] === 'number' ? row.metadata['compositeScore'] : null,
    sourceAuthorityTier: typeof row.metadata['sourceAuthorityTier'] === 'string' ? row.metadata['sourceAuthorityTier'] : null,
    rankScore: row.rank_score,
    pickReasons: [
      row.relevance_explanation || 'Awaiting editorial assessment.',
      `Source weight ×${Number(row.interest_source)}; recency ×${Number(row.recency_factor ?? 0).toFixed(RANK_FACTOR_PRECISION)}.`,
      ...(row.interest_topics ? [`Matched topics: ${row.interest_topics}.`] : []),
      ...(Number(row.saved_factor) > 1 ? ['You previously saved articles from this source (×1.1).'] : []),
      ...(Number(row.learned_factor) !== 1 ? [`Learned from your saves and thumbs on this source (×${Number(row.learned_factor)}).`] : []),
      ...(Number(row.diversity_factor) < 1 ? ['Balanced with other sources to avoid a feed dominated by one publisher family.'] : []),
    ],
    filteredReason: filtered ? (Number(row.interest_source) === 0 ? 'Source weight is zero.'
      : row.workflow_state === 'shelved' ? `Shelved: ${String(row.metadata['shelvedReason'] ?? 'editorial triage or age')}.`
        : row.workflow_state === 'archived' ? 'Archived during triage.' : 'A matching topic has weight zero.') : null,
    rankFactors: {
      editorial: row.relevance_score === null ? null : Number(row.relevance_score),
      recency: row.recency_factor === null ? null : Number(row.recency_factor),
      authority: Number(row.authority_factor), articleType: Number(row.type_factor),
      project: Number(row.project_factor), halfLifeDays: DISCOVER_RECENCY_HALF_LIFE_DAYS,
      interests: Number(row.interest_factor),
      diversity: Number(row.diversity_factor),
      computedAt: row.rank_computed_at.toISOString(),
    },
    alreadyCovered: typeof row.metadata['alreadyCovered'] === 'number' ? row.metadata['alreadyCovered'] : null,
    coveredBy: typeof row.metadata['coveredBy'] === 'string' && row.metadata['coveredBy'] !== '' ? row.metadata['coveredBy'] : null,
    sourceGroup: typeof row.metadata['sourceGroup'] === 'string' ? row.metadata['sourceGroup'] : null,
    ...(['description-only', 'captions'].includes(String(row.metadata['contentBasis']))
      ? { contentBasis: row.metadata['contentBasis'] as 'description-only' | 'captions' } : {}),
    relatedArticles: relatedYouTubeArticles(row.metadata),
    shelvedAt: typeof row.metadata['shelvedAt'] === 'string' ? row.metadata['shelvedAt'] : null,
    shelvedReason: typeof row.metadata['shelvedReason'] === 'string' ? row.metadata['shelvedReason'] : null,
    formatFit: Object.fromEntries(CONTENT_FORMATS.map((f) => [f, Number(row[`fit_${f}`])])) as FormatFit,
    projectFit: Array.isArray(row.metadata['projectFit']) ? row.metadata['projectFit'] as DiscoverItem['projectFit'] : [],
  }));
  return { items, total };
}

export async function discoverSourceCounts(db: Pool, state: string | undefined): Promise<Array<{ title: string; count: number }>> {
  const conditions = [`source = 'discovered-article'`];
  const params: unknown[] = [];
  // Scope counts to the currently active tab (e.g. "to-review") by default, so the
  // dropdown reflects what's actually visible there — not a stale grand total across
  // every workflow state including archived items, which is what caused the "1137"
  // count to look wrong right after a bulk archive.
  if (state && VALID_STATES.includes(state as WorkflowState)) {
    conditions.push(state === 'to-review' ? `(ci.workflow_state = $1 OR ci.workflow_state = 'published')` : `ci.workflow_state = $1`);
    params.push(state);
    if (state === 'to-review') conditions.push(RECENT_ONLY_SQL);
    if (state === 'to-review' || state === 'saved') conditions.push(`cardinality(${availableDestinationsSql('ci')}) > 0`);
  }
  const result = await db.query<{ source_title: string; count: string }>(
    `SELECT metadata->>'sourceTitle' AS source_title, COUNT(*) AS count
     FROM content_items ci
     WHERE ${conditions.join(' AND ')}
     GROUP BY metadata->>'sourceTitle'
     ORDER BY count DESC`,
    params,
  );
  return result.rows.map((r) => ({ title: r.source_title, count: parseInt(r.count, 10) }));
}
