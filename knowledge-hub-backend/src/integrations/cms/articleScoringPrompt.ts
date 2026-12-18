/**
 * articleScoringPrompt.ts
 *
 * Editorial triage scoring for discovered articles: a Microsoft-first rubric
 * written around the user's actual lens (enterprise architecture, AI governance
 * and security), a 0–100 score that spreads out
 * rather than piling up at a ceiling, and routing to the publishing format
 * (blog, newsletter, Microsoft podcast, LinkedIn) the article suits.
 */

import type { Pool } from 'pg';
import { normaliseFormatFit } from './formatFit.js';
import { ownerIntro, ownerProfile } from '../../config/ownerProfile.js';
import { promptGuidance } from '../../ai/operationalGuidance.js';

export const COMMUNITY_COMPOSITE_CAP = 6;
export const COMMUNITY_NOVELTY_CAP = 2;
export const COMPOSITE_MAX = 10;
export const PERCENTAGE_MULTIPLIER = 100;
export const FULL_BLOG_POST_DEPTH_MIN = 2;
export const FULL_BLOG_POST_COMPOSITE_MIN = 8;
export const ARCHIVE_COMPOSITE_MAX = 3;
const GOOD_SOCIAL_FIT = 2;
const FULLY_COVERED = 2;
export const SCORE_BATCH_SIZE = 50;
export const RELEVANCE_MAX_TOKENS = 1500; // headroom for the reasoning model's thinking tokens

/**
 * Score = 100 × the weighted share of the four dimensions, then a calibration
 * curve, then small additive adjustments. No stacked multipliers and no
 * ceiling clamp, so a very strong article and a good one stay distinguishable.
 * (Platform is an OUTCOME of scoring, so it no longer feeds back into the score.)
 */
export const SCORING_WEIGHTS = {
  audienceFit: 0.35,            // fit to the user's themes and audience
  novelty: 0.25,                // genuinely new information
  strategicSignificance: 0.20,  // enterprise decision impact
  analyticalDepth: 0.20,        // does the user have an angle worth 800 words
} as const;

/**
 * Calibration curve: weighted share (0-1) → score points. The scorer is deliberately harsh, so
 * raw shares cluster low; these anchors stretch them so a composite of 6+ out of 10 reaches
 * the 80s (roughly the top 7-8% of articles) while ordinary articles spread across 30-70.
 */
const SCORE_CURVE: Array<[share: number, points: number]> = [
  [0, 0], [0.15, 15], [0.30, 38], [0.45, 60], [0.56, 80], [0.80, 94], [1, 99],
];

function applyCurve(share: number): number {
  const x = Math.max(0, Math.min(1, share));
  for (let i = 1; i < SCORE_CURVE.length; i++) {
    const [x1, y1] = SCORE_CURVE[i]!;
    const [x0, y0] = SCORE_CURVE[i - 1]!;
    if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }
  return 99;
}

/** Article types that can never reach the top band, whatever else they score. */
export const ARTICLE_TYPE_MAX_POINTS: Partial<Record<string, number>> = {
  'Tutorial or How-To': 60,
  'Press Release': 70,
  'News or Roundup': 60,
};

/** Additive adjustments, in score points (0–100). */
export const SCORE_ADJUSTMENTS = {
  spark: 4,                 // a specific citeable data point or example
  coveredRelated: -8,       // the user has published something related
  coveredFully: -25,        // the user has already made this argument
  communityMax: 60,         // community sources never reach the top band
  archiveMax: 25,           // anything routed to Archive stays low
  advertorialMax: 10,
} as const;

/** Built-in themes the score is measured against when the owner profile sets none (contentThemes). */
export const DEFAULT_ARTICLE_THEMES = [
  'AI governance, risk and security for enterprises (agents, identity, concentration risk, regulation, incidents)',
  'Microsoft cloud, Copilot and GitHub as enterprise platforms',
  'Agentic enterprise architecture and operating models',
  'Competitive and ecosystem moves (Google, AWS, OpenAI) that change how enterprises choose, combine or govern platforms',
  'Enterprise AI adoption: what actually works, what fails, and why',
];

/** The themes the owner is building a reputation for: their profile's, or the built-in ones. */
export const articleThemes = (): readonly string[] => (ownerProfile().contentThemes.length ? ownerProfile().contentThemes : DEFAULT_ARTICLE_THEMES);

export type SourceType = 'Formal' | 'Community' | 'Case Study or Advertorial';

export type Platform =
  | 'Full Blog Post'
  | 'Newsletter Candidate'
  | 'Podcast Topic'
  | 'LinkedIn Standalone'
  | 'Archive';

/** Coarse content-type classification, used as a ranking multiplier alongside editorial quality. */
export type ArticleType =
  | 'Security Disclosure'
  | 'Product Announcement'
  | 'Research Report'
  | 'Opinion or Analysis'
  | 'Press Release'
  | 'Tutorial or How-To'
  | 'News or Roundup';

/** Weight applied per article type on top of the editorial composite score. */
export const ARTICLE_TYPE_WEIGHTS: Record<ArticleType, number> = {
  'Security Disclosure': 1.2,
  'Product Announcement': 1.1,
  'Research Report': 1.1,
  'Opinion or Analysis': 1.0,
  'Tutorial or How-To': 0.9,
  'Press Release': 0.85,
  'News or Roundup': 0.8,
};

/** Fine-grained source authority tier, distinct from the coarser SourceType used for platform routing/caps. */
export type SourceAuthorityTier =
  | 'Microsoft/GitHub Official'
  | 'IBM Official'
  | 'Vendor Official'
  | 'Analyst/Consultancy'
  | 'Formal'
  | 'Community'
  | 'Unknown';

/** Weight applied per source authority tier on top of the editorial score (ranking only, applied live). */
export const SOURCE_AUTHORITY_WEIGHTS: Record<SourceAuthorityTier, number> = {
  'Microsoft/GitHub Official': 1.15,
  'IBM Official': 1.1,
  'Vendor Official': 1.1,
  'Analyst/Consultancy': 1.1,
  Formal: 1.0,
  Community: 1.0,
  Unknown: 0.95,
};

/** Microsoft/GitHub's own channels. */
const MICROSOFT_GITHUB_DOMAINS = [
  'azure.microsoft.com',
  'microsoft.com/en-us/security/blog',
  'microsoft.com/en-gb/microsoft-cloud-blog',
  'blogs.microsoft.com',
  'devblogs.microsoft.com',
  'learn.microsoft.com',
  'news.microsoft.com',
  'research.microsoft.com',
  'msrc.microsoft.com',
  'github.blog',
  'github.com/security',
  'github.com/newsroom',
];

/**
 * Microsoft product-group blogs that the domain list cannot express: Tech Community blog
 * articles (`/ba-p/`, `/blog/`; forum threads stay Community) and the locale-prefixed
 * microsoft.com product blogs (Copilot, Copilot Studio, Microsoft 365, Power Platform...).
 */
export function isMicrosoftOfficialBlogUrl(url: string): boolean {
  const u = url.toLowerCase();
  if (u.includes('techcommunity.microsoft.com')) return /\/ba-p\/|\/blog\/|board\.id=[^&]*blog/.test(u);
  return /(?:^|\/\/)(?:www\.)?microsoft\.com\/[a-z]{2}-[a-z]{2}\/[^?#]*\bblog\b/.test(u);
}

/** IBM's own channels. */
const IBM_DOMAINS = ['newsroom.ibm.com', 'research.ibm.com', 'ibm.com/blog', 'ibm.com/think', 'ibm.com/new', 'ibm.com/products'];

/** Other major vendors' primary sources. */
const OTHER_VENDOR_DOMAINS = [
  'openai.com',
  'aws.amazon.com',
  'amazon.science',
  'cloud.google.com',
  'cloudblog.withgoogle.com',
  'blog.google',
  'deepmind.google',
  'research.google',
  'ai.google',
];

/** Major analyst/consultancy firms — independent strategic research, one tier below Microsoft/GitHub's own word. */
const ANALYST_CONSULTANCY_DOMAINS = [
  'mckinsey.com',
  'gartner.com',
  'forrester.com',
  'bcg.com',
  'deloitte.com',
  'idc.com',
  'bain.com',
];

/** Classifies a URL into a fine-grained source authority tier for ranking (distinct from classifySourceByUrl's coarser SourceType). */
export function classifySourceAuthority(articleUrl: string | null, sourceUrl: string | null): SourceAuthorityTier {
  if ([articleUrl, sourceUrl].some(isMicrosoftAiUrl)) return 'Microsoft/GitHub Official';
  // Channel IDs, unlike a display name or a video title, identify the publisher.
  if ([articleUrl, sourceUrl].some(value => {
    if (!value) return false;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && ['youtube.com', 'www.youtube.com'].includes(url.hostname)
        && url.pathname === '/feeds/videos.xml' && url.searchParams.get('channel_id') === 'UC0m-80FnNY2Qb7obvTL_2fA';
    } catch { return false; }
  })) return 'Microsoft/GitHub Official';
  const candidates = [articleUrl, sourceUrl].filter((u): u is string => Boolean(u)).map((u) => u.toLowerCase());
  for (const u of candidates) {
    if (MICROSOFT_GITHUB_DOMAINS.some((d) => u.includes(d)) || isMicrosoftOfficialBlogUrl(u)) return 'Microsoft/GitHub Official';
  }
  for (const u of candidates) {
    if (IBM_DOMAINS.some((d) => u.includes(d))) return 'IBM Official';
  }
  for (const u of candidates) {
    if (OTHER_VENDOR_DOMAINS.some((d) => u.includes(d))) return 'Vendor Official';
  }
  for (const u of candidates) {
    if (ANALYST_CONSULTANCY_DOMAINS.some((d) => u.includes(d))) return 'Analyst/Consultancy';
  }
  for (const u of candidates) {
    if (COMMUNITY_DOMAINS.some((d) => u.includes(d))) return 'Community';
  }
  return 'Unknown';
}

export function isMicrosoftAiUrl(value: string | null): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && ['microsoft.ai', 'www.microsoft.ai'].includes(url.hostname)
      && !url.username && !url.password && !url.port;
  } catch { return false; }
}

export interface ScoringResult {
  audienceFit: number;
  novelty: number;
  strategicSignificance: number;
  analyticalDepth: number;
  composite: number;
  sourceType: SourceType;
  platform: Platform;
  spark: boolean;
  sparkReason: string;
  explanation: string;
  articleType: ArticleType;
  /** 0 = not covered, 1 = the user has published something related, 2 = the user has already made this argument. */
  alreadyCovered?: number;
  /** The title of the user's piece that covers it, when alreadyCovered > 0. */
  coveredBy?: string;
  /** 0-3 fit per publishing format; normalised by normaliseFormatFit before storage. */
  formatFit?: unknown;
}

// ── URL-based source type detection ───────────────────────────────────────────

const COMMUNITY_DOMAINS = [
  'techcommunity.microsoft.com',
  'linkedin.com',
  'dev.to',
  'medium.com',
  'reddit.com',
  'stackoverflow.com',
];

/** Keywords in title/description that indicate vendor-sponsored content. */
const ADVERTORIAL_SIGNALS = [
  'forrester',
  'total economic impact',
  'commissioned study',
  'sponsored by',
  'idc report',
  'benefited from',
  'roi of',
  '% roi',
  'total cost of ownership',
];

/** Official primary sources (vendors' own channels) — classed 'Formal'. */
const FORMAL_DOMAINS = [...MICROSOFT_GITHUB_DOMAINS, ...IBM_DOMAINS, ...OTHER_VENDOR_DOMAINS];

/** Classify source type from the article or feed URL, plus title/description. */
export function classifySourceByUrl(
  articleUrl: string | null,
  feedUrlOrTitle: string | null,
): SourceType | null {
  // Check for advertorial signals in title/description
  const combinedText = [articleUrl, feedUrlOrTitle].filter(Boolean).join(' ').toLowerCase();
  for (const signal of ADVERTORIAL_SIGNALS) {
    if (combinedText.includes(signal)) return 'Case Study or Advertorial';
  }

  const check = (u: string): SourceType | null => {
    const lower = u.toLowerCase();
    if (isMicrosoftOfficialBlogUrl(lower)) return 'Formal';
    for (const d of COMMUNITY_DOMAINS) {
      if (lower.includes(d)) return 'Community';
    }
    for (const d of FORMAL_DOMAINS) {
      if (lower.includes(d)) return 'Formal';
    }
    return null;
  };
  if (articleUrl) {
    const result = check(articleUrl);
    if (result) return result;
  }
  if (feedUrlOrTitle) {
    const result = check(feedUrlOrTitle);
    if (result) return result;
  }
  return null;
}

/* eslint-disable max-len */
/**
 * The scoring brief. `covered` is the titles of the user's own recent published
 * pieces (blog, newsletter, podcast), so the model can tell when an article
 * covers ground the user has already covered.
 */
export async function buildRelevanceSystemPrompt(covered: string[], db?: Pool): Promise<string> {
  const coveredList = covered.length > 0 ? covered.map((t) => `- ${t}`).join('\n') : '(none provided)';
  const employer = ownerProfile().employer;
  const partnership = employer ? `Microsoft/${employer}` : 'Microsoft';
  const employerNote = employer ? await promptGuidance('discover-article-scoring-employer', { employer }, db) : '';
  const brief = await promptGuidance('discover-article-scoring', {
    ownerIntro: ownerIntro(), themes: articleThemes().map((t) => `- ${t}`).join('\n'),
    employerPartnership: employerNote ? ` ${employerNote}` : '', partnership, coveredList,
  }, db);
  return [brief, `## Output
ONLY valid JSON, no fences:
{"audienceFit":<0-3>,"novelty":<0-3>,"strategicSignificance":<0-2>,"analyticalDepth":<0-2>,"composite":<0-10>,"sourceType":"<as provided>","platform":"<Full Blog Post|Newsletter Candidate|Podcast Topic|LinkedIn Standalone|Archive>","spark":<true|false>,"sparkReason":"<specific cited material or empty string>","explanation":"<one sentence>","articleType":"<Security Disclosure|Product Announcement|Research Report|Opinion or Analysis|Press Release|Tutorial or How-To|News or Roundup>","alreadyCovered":<0-2>,"coveredBy":"<title of the user's piece, or empty string>","formatFit":{"newsletter":<0-3>,"podcast":<0-3>,"fullBlog":<0-3>,"quickBlog":<0-3>,"social":<0-3>}}`].filter(Boolean).join('\n\n');
}
/* eslint-enable max-len */

/** Server-side enforcement of scoring rules on top of model output. */
export function enforceScoreCaps(
  parsed: ScoringResult,
  urlSourceType: SourceType | null,
): ScoringResult {
  // Server-side source type override from URL
  if (urlSourceType !== null) {
    parsed.sourceType = urlSourceType;
  }

  // Guard against a missing/invalid articleType from a model that ignores the new field.
  if (!(parsed.articleType in ARTICLE_TYPE_WEIGHTS)) {
    parsed.articleType = 'News or Roundup';
  }

  // Recalculate composite — never trust the model's arithmetic
  parsed.composite = parsed.audienceFit + parsed.novelty
    + parsed.strategicSignificance + parsed.analyticalDepth;

  // Case Study or Advertorial: force Archive
  if (parsed.sourceType === 'Case Study or Advertorial') {
    parsed.composite = 0;
    parsed.platform = 'Archive';
  }

  // Community caps
  if (parsed.sourceType === 'Community') {
    parsed.novelty = Math.min(parsed.novelty, COMMUNITY_NOVELTY_CAP);
    parsed.composite = parsed.audienceFit + parsed.novelty
      + parsed.strategicSignificance + parsed.analyticalDepth;
    parsed.composite = Math.min(parsed.composite, COMMUNITY_COMPOSITE_CAP);
    if (parsed.platform === 'Full Blog Post') {
      parsed.platform = 'Newsletter Candidate';
    }
  }

  // Full Blog Post gate
  if (parsed.platform === 'Full Blog Post') {
    if (
      parsed.composite < FULL_BLOG_POST_COMPOSITE_MIN
      || parsed.analyticalDepth < FULL_BLOG_POST_DEPTH_MIN
      || parsed.sourceType !== 'Formal'
    ) {
      parsed.platform = parsed.composite >= COMMUNITY_COMPOSITE_CAP
        ? 'Newsletter Candidate'
        : 'LinkedIn Standalone';
    }
  }

  // Force Archive when scores too low
  if (
    parsed.audienceFit === 0
    || parsed.novelty === 0
    || parsed.composite <= ARCHIVE_COMPOSITE_MAX
  ) {
    parsed.platform = 'Archive';
  }

  const fit = normaliseFormatFit(parsed.formatFit);
  if (parsed.platform === 'Archive' && fit && fit.social >= GOOD_SOCIAL_FIT
    && parsed.audienceFit > 0 && parsed.novelty > 0
    && parsed.sourceType !== 'Case Study or Advertorial' && (parsed.alreadyCovered ?? 0) < FULLY_COVERED) {
    parsed.platform = 'LinkedIn Standalone';
  }

  return parsed;
}

/**
 * Triage score (0-1, shown as a percentage): the weighted share of the four
 * dimensions, shaped by a calibration curve, plus small additive adjustments
 * for citeable material and for ground the user has already covered. Caps keep
 * community, advertorial and archive-routed articles out of the top band.
 *
 * NOTE: source authority, article type and recency are deliberately NOT applied here.
 * The score is the absolute "editorial quality" percentage shown in Discover; those
 * ranking factors are applied only as a live multiplier in the Discover query's ORDER BY.
 */
export function calculateWeightedRelevance(result: ScoringResult): number {
  const share =
    (result.audienceFit / 3) * SCORING_WEIGHTS.audienceFit +
    (result.novelty / 3) * SCORING_WEIGHTS.novelty +
    (result.strategicSignificance / 2) * SCORING_WEIGHTS.strategicSignificance +
    (result.analyticalDepth / 2) * SCORING_WEIGHTS.analyticalDepth;

  let points = applyCurve(share);
  if (result.spark) points += SCORE_ADJUSTMENTS.spark;
  const covered = result.alreadyCovered ?? 0;
  if (covered >= 2) points += SCORE_ADJUSTMENTS.coveredFully;
  else if (covered === 1) points += SCORE_ADJUSTMENTS.coveredRelated;

  if (result.sourceType === 'Community') points = Math.min(points, SCORE_ADJUSTMENTS.communityMax);
  if (result.sourceType === 'Case Study or Advertorial') points = Math.min(points, SCORE_ADJUSTMENTS.advertorialMax);
  if (result.platform === 'Archive') points = Math.min(points, SCORE_ADJUSTMENTS.archiveMax);
  const typeMax = ARTICLE_TYPE_MAX_POINTS[result.articleType];
  if (typeMax !== undefined) points = Math.min(points, typeMax);

  return Math.max(0, Math.min(99, points)) / 100;
}
