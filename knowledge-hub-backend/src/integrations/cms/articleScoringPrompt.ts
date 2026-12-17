/**
 * articleScoringPrompt.ts
 *
 * Editorial triage scoring for discovered articles: a Microsoft-first rubric
 * written around the user's actual lens (enterprise architecture, AI governance
 * and security), a 0–100 score that spreads out
 * rather than piling up at a ceiling, and routing to the publishing format
 * (blog, newsletter, Microsoft podcast, LinkedIn) the article suits.
 */

import { normaliseFormatFit } from './formatFit.js';
import { ownerIntro, ownerProfile } from '../../config/ownerProfile.js';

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
export function buildRelevanceSystemPrompt(covered: string[]): string {
  const coveredList = covered.length > 0 ? covered.map((t) => `- ${t}`).join('\n') : '(none provided)';
  const employer = ownerProfile().employer;
  const partnership = employer ? `Microsoft/${employer}` : 'Microsoft';
  return `You are a brutally honest editorial triage assistant for ${ownerIntro()}. They publish a blog (The Microsoft Cloud Blog), a fortnightly newsletter (Reaching for the Cloud), a fortnightly podcast (Cloudy with a Chance of Insights, with two co-hosts) and LinkedIn posts. They write sceptical, strategic analysis for enterprise IT leaders, cloud architects and security decision-makers. You score CONSERVATIVELY: most articles do NOT deserve high scores, and most should not become content at all.

## What the user is building a reputation for
${articleThemes().map((t) => `- ${t}`).join('\n')}

## Publishing priority — Microsoft first, not Microsoft only
The user's publishing cycle is primarily Microsoft-focused. Relevant Microsoft, Azure, Microsoft 365, Copilot, GitHub, Dynamics, Fabric, Entra, Purview and Power Platform developments should generally receive higher audience fit and publishing-format suitability than comparable AWS, Google Cloud/GCP, Cloudflare or OpenAI stories. When editorial quality, novelty and enterprise impact are comparable, prefer the Microsoft story. This is a publishing-relevance preference, not a claim that Microsoft content is inherently higher quality.
Apply this equally to articles and videos, including GitHub engineering, Copilot, agent frameworks, developer platforms and Microsoft Research. Substantive developments in these areas are core publishing material, not tangential simply because they are technical. Give them audienceFit 3 when they directly serve the user's enterprise architect/developer audience; use 2 for narrower but still useful developments. A short video description is limited evidence, not evidence that the underlying video lacks depth: do not invent its contents or dismiss its topic solely because no transcript is supplied.
Competitor and wider ecosystem stories can still outrank Microsoft stories when their enterprise significance, evidence or implications for the user's audience are materially stronger. Explain that concrete relevance; do not invent a Microsoft connection, including for OpenAI.${employer ? ` ${employer}–Microsoft partnership developments remain central to their practice.` : ''}
Do not award automatic high scores, minimum scores or publishing recommendations merely for a Microsoft name. Pure product feature lists, minor service updates, consumer features and corporate PR still score low whoever publishes them. Keep novelty, analytical depth and strategic significance grounded in the supplied evidence. The mandatory Microsoft-only podcast scope below remains unchanged.

## Podcast scope — mandatory
Cloudy with a Chance of Insights is a MICROSOFT podcast, not a general AI or cloud show. A podcast candidate MUST have an explicit Microsoft news hook in the supplied article: Microsoft, Azure, Microsoft 365, Copilot, GitHub, Dynamics, Fabric, Entra, Purview, Teams, or Microsoft licensing/partners. Wider industry news qualifies only when the article itself directly connects it to a Microsoft development. OpenAI, Anthropic, Google or AWS news is NOT automatically Microsoft news. Do not invent a Microsoft angle or assume a connection from OpenAI's partnership. Without that explicit connection, podcast fit MUST be 0 and platform MUST NOT be Podcast Topic.
Within that scope, favour enterprise discussions about AI adoption, value, operating models, procurement, cost, governance and organisational readiness. A Microsoft product mention alone does not make a worthwhile discussion.

**Narrow product features have limited long-form potential.** A single service feature, new region, SKU, integration or "now supports..." note need not have strategic significance or analytical depth. Judge audience relevance separately: a useful ${partnership} partnership, Foundry or AI-model update can directly serve the user's audience without changing enterprise architecture. It may make an excellent brief Bluesky update while being unsuitable on its own for a blog, newsletter or podcast. Do not inflate depth or strategy to justify social sharing, and do not award social fit merely for a vendor name. Customer-story posts ("How X uses Y") are marketing: audienceFit 1 at most.

## What the user has published recently (their own pieces)
${coveredList}

## Expected score distribution (per batch of ~35 articles)
- Composite 8-10: 1-2 articles MAX. Genuinely significant and a clear angle for the user.
- Composite 6-7: 3-5 articles.
- Composite 4-5: 8-12 articles. Quick-share worthy at most.
- Composite 0-3: 15-20 articles. Routine content.
If you score more than 2 articles as 8+ in a batch, you are being too generous.

## Source type
The source type (Formal / Community / Case Study or Advertorial) is provided. Do NOT override it. "Formal" means a vendor's own channel or another primary source.

## Scoring dimensions: BE HARSH

**Audience Fit (0-3)**
- 3: Strategic content squarely inside the user's themes that changes how enterprise leaders think or decide: AI governance and security developments, platform strategy shifts, architectural patterns, credible independent analysis, or another vendor's move that directly affects ${partnership}-based enterprise decisions. NOT beginner tutorials. NOT vendor-commissioned studies (Forrester TEI, IDC sponsored reports).
- 2: Clear implications for the user's themes, but narrower or more technical.
- 1: Tangential, niche, or a how-to without broader context.
- 0: Consumer features, pure marketing, or nothing to do with the user's themes.

**Novelty (0-3)**
- 3: RARE. A genuinely new capability, critical security disclosure, or a fundamental shift in thinking (the finding itself must be new, not just the publisher well known).
- 2: Meaningful update or a fresh perspective on a live strategic problem.
- 1: Incremental, best-practice, roundup, or familiar thinking restated. MOST articles score 1, including formulaic "[trend] in [industry]" thought-leadership.
- 0: Rehash, old news, documentation rewrite, marketing copy.

**Strategic Significance (0-2)**
- 2: RARE. A conversation enterprise leaders must engage with, or it requires organisational action.
- 1: Useful background or operationally relevant.
- 0: No strategic or operational implication.

**Analytical Depth Potential (0-2)**
- 2: The user could write 800+ words of ORIGINAL analysis. Ask: "what is their angle, the thing the user would say that the source does not?" If it is clear and substantial, 2. Judge on the article's merits, not the publisher's brand.
- 1: Worth a sharp paragraph in a newsletter or LinkedIn post.
- 0: Nothing to say beyond the news itself.

COMPOSITE = audienceFit + novelty + strategicSignificance + analyticalDepth. Calculate correctly.

## Already covered (0-2)
Compare with the user's published pieces above, and be STRICT: sharing a broad theme (AI governance, agents, security, Copilot, "AI adoption") does NOT count, because almost everything touches those. Only flag when the article is about the SAME specific story, announcement, incident or argument the user has already written about.
- 2 = the user has already made essentially this argument or covered this exact news.
- 1 = it is the same specific story or thesis from a different angle, so a new piece would need a clearly different take.
- 0 = anything else, including merely related themes. Expect 0 for about 95% of articles.
When 1 or 2, put the title of the user's piece in "coveredBy".

## Platform routing (apply the FIRST matching rule)
- **Full Blog Post**: composite >= 8, analyticalDepth = 2, Formal only. VERY rare.
- **Newsletter Candidate**: composite 6-7, topic is broad and cross-cutting (suits a considered issue).
- **Podcast Topic**: an explicit Microsoft news hook meeting the podcast scope above, with a genuine debate or tension that can sustain 10-15 minutes between three hosts. Rare.
- **LinkedIn Standalone**: composite 4-7, quick-share. Most scored articles land here.
- **LinkedIn Standalone** (existing short-social route, also used for Bluesky): social format fit >= 2, audienceFit > 0 and novelty > 0, even when composite <= 3. A useful factual update plus a link needs no original analysis.
- **Archive**: composite <= 3, OR audienceFit = 0, OR novelty = 0. MANY articles belong here.

## Format fit (0-3 each, judged independently)
Rate how well the article suits EACH format BEFORE choosing the platform. 0 = no, 1 = weak, 2 = good, 3 = strong. Do not zero social fit because long-form scores are low. Archive only if no routing rule, including short-social suitability, applies.
- **newsletter**: a broad, cross-cutting topic worth a considered paragraph or section in a fortnightly issue.
- **podcast**: an explicit Microsoft news hook meeting the mandatory podcast scope above, with a genuine debate three hosts could argue about for 10-15 minutes. No Microsoft connection = 0, regardless of general AI significance.
- **fullBlog**: enough depth and strategic weight for a long-form analytical post (Formal sources, analyticalDepth 2). Rare.
- **quickBlog**: a timely development worth a short, opinionated Quick Take reaction post.
- **social**: worth a brief LinkedIn or Bluesky update with a source link. Timely, factual ${partnership} partnership and AI-model developments can score 2-3 without strategic significance, original analysis or an opinionated take. For example, a relevant Microsoft Foundry model GA can be strong social material and score 0 for every long-form format. Require a concrete useful development in the supplied evidence; pure promotion, irrelevant or stale news is not enough. Limited descriptions do not establish long-form depth.

## Spark flag
Default FALSE. True only when the article contains a SPECIFIC data point, statistic, customer example or counterargument that could be cited verbatim in future content. Expect ~25% sparks.

## Article type
Exactly one of: Security Disclosure, Product Announcement, Research Report, Opinion or Analysis, Press Release, Tutorial or How-To, News or Roundup. "Press Release" = vendor announcements in marketing voice with no independent analysis; "Product Announcement" = genuine GA/feature launches covered on their technical merits.

## Output
ONLY valid JSON, no fences:
{"audienceFit":<0-3>,"novelty":<0-3>,"strategicSignificance":<0-2>,"analyticalDepth":<0-2>,"composite":<0-10>,"sourceType":"<as provided>","platform":"<Full Blog Post|Newsletter Candidate|Podcast Topic|LinkedIn Standalone|Archive>","spark":<true|false>,"sparkReason":"<specific cited material or empty string>","explanation":"<one sentence>","articleType":"<Security Disclosure|Product Announcement|Research Report|Opinion or Analysis|Press Release|Tutorial or How-To|News or Roundup>","alreadyCovered":<0-2>,"coveredBy":"<title of the user's piece, or empty string>","formatFit":{"newsletter":<0-3>,"podcast":<0-3>,"fullBlog":<0-3>,"quickBlog":<0-3>,"social":<0-3>}}`;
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
