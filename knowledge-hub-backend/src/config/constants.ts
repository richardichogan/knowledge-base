/**
 * Application-wide constants. No magic strings or numbers in app code.
 */

export const CONTENT_STORE = 'richardichogan/content-store';
export const BYTES_PER_KIB = 1024;
export const BYTES_PER_MIB = BYTES_PER_KIB * BYTES_PER_KIB;

// ── CMS ───────────────────────────────────────────────────────────────────────

/** Blob path that must NEVER be written — stale derived cache. */
export const CMS_FORBIDDEN_WRITE_PATH = 'content/posts/index.json';

/** Category strings for content type identification (case-insensitive comparison). */
export const CMS_CATEGORY_NEWSLETTER = 'reaching for the cloud';
export const CMS_CATEGORY_PODCAST = 'podcast';

// ── Podcast ───────────────────────────────────────────────────────────────────

/** Blob path for podcast overrides file. */
export const PODCAST_OVERRIDES_BLOB_PATH = 'content/podcast-overrides.json';

/** Max chars in a podcast episode slug. */
export const PODCAST_SLUG_MAX_LENGTH = 60;

// ── AI ────────────────────────────────────────────────────────────────────────

/** Number of RAG items to retrieve per conversation turn. */
export const RAG_ITEMS_LIMIT = 10;

/** Max token estimate for RAG context injection. */
export const RAG_MAX_TOKENS = 4_000;

/**
 * Max number of DIFFERENT past chat sessions to pull a relevant snippet from
 * per turn, for cross-session memory recall. One snippet per session (not
 * per message) so a single verbose old thread can't crowd out recall from
 * several other relevant conversations.
 */
export const MEMORY_ITEMS_LIMIT = 5;


// ── Pagination ────────────────────────────────────────────────────────────────

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 1000;
export const NOTE_TITLE_MAX_LENGTH = 120;
export const NOTE_SUMMARY_MAX_LENGTH = 200;

// ── GitHub ────────────────────────────────────────────────────────────────────

/**
 * Repos that should be skipped in all GitHub syncs.
 * Add full_name (owner/repo) for any repo where the token gets 403'd
 * (e.g. org-restricted repos you're a member of but can't read via PAT).
 */
export const GITHUB_REPO_SKIP_LIST = new Set([
  'microsoft/AgentShield',
]);

// ── Sync ──────────────────────────────────────────────────────────────────────

/** Sync cadence in minutes per source. Reviewed before building sync layer. */
export const SYNC_CADENCE_MINUTES: Record<string, number> = {
  cms: 30,
  gitlab: 15,
  github: 15,
  'graph-calendar': 30,
  'graph-todo': 15,
};

export const DEFAULT_SYNC_CADENCE_MINUTES = 30;
export const MS_PER_MINUTE = 60_000;
export const MS_PER_HALF_MINUTE = 30_000;
export const MS_PER_HOUR = 3_600_000;
export const MS_PER_DAY = 86_400_000;
export const DAYS_INITIAL_SYNC_LOOKBACK = 30;
/** How long to wait after startup before running the first sync (ms). */
export const INITIAL_SYNC_DELAY_MS = MS_PER_HALF_MINUTE;

// ── Featured images ───────────────────────────────────────────────────────────

/** New CDN domain for post-2026 featured images. */
export const NEW_IMAGE_CDN = 'mscloudblogs2026.blob.core.windows.net/images/';

// ── Database pool ─────────────────────────────────────────────────────────────

export const DB_POOL_MAX = 20;
export const DB_POOL_WARN_THRESHOLD = 18; // warn when near capacity
export const DB_STATEMENT_TIMEOUT_MS = 30_000;
export const DB_CONNECTION_TIMEOUT_MS = 10_000;

// SNAT survival — the real fix for "Connection terminated due to connection
// timeout" bursts.
//
// This app runs on a consumption Container Apps environment with no VNet, so
// every outbound connection (DB, AI, GitHub, GitLab, blog) shares Azure's small
// platform-managed SNAT port pool. Opening a NEW DB connection is the most
// frequent outbound dial, and under load the SNAT pool exhausts — new DB
// connections then never reach Postgres and die at DB_CONNECTION_TIMEOUT_MS,
// even though the server is healthy and logs zero failed connections.
//
// Mitigation: keep a warm floor of long-lived connections that are REUSED
// instead of re-dialed. TCP keepalive keeps them alive so Azure won't silently
// drop them, and a long idle timeout means low-traffic gaps no longer force a
// reconnect storm through the congested SNAT pool.
export const DB_POOL_MIN = 8;
// Keep idle connections ~10 min (was 60s). Long enough to survive quiet periods
// without re-dialing; keepalive prevents the sockets from going stale.
export const DB_IDLE_TIMEOUT_MS = 600_000;
export const DB_KEEPALIVE_INITIAL_DELAY_MS = 10_000;

// Background jobs must never check out more than a fraction of the pool at once,
// or live API traffic can't acquire a client and every route 500s with
// "Connection terminated due to connection timeout". Keep fan-out well below
// DB_POOL_MAX so there is always headroom for user requests.
export const JOB_DB_CONCURRENCY = 4;

// AI calls must time out — an unreachable/slow Foundry endpoint (e.g. mid
// repoint) was hanging sync jobs forever, never releasing their work.
// 30s was too tight for legitimately slow agentic/tool-calling chat replies
// (observed ~21-40s for normal generation) and was causing real requests to
// fail with a timeout even though Foundry was still working. The frontend
// chat client already allows 90s (see CHAT_TIMEOUT_MS in api.ts), so give
// the backend->Foundry call headroom to match instead of cutting it off first.
export const AI_REQUEST_TIMEOUT_MS = 60_000;
/**
 * Per-request Foundry timeout for reasoning models (gpt-5.4). These models
 * spend real wall-clock time on hidden reasoning tokens before producing any
 * visible output, so with the larger AI_REASONING_MODEL_MAX_TOKENS budget a
 * single legitimate, still-succeeding generation can take well over 60s.
 * Observed in production: reasoning-model requests can exceed the default 60s on
 * turns that were still actively generating, not stalled — the flat
 * AI_REQUEST_TIMEOUT_MS used for gpt-4o/gpt-4o mini was too tight for this
 * model family.
 */
export const AI_REASONING_MODEL_REQUEST_TIMEOUT_MS = 100_000;
/**
 * Background podcast brief generation sends ~16 source excerpts plus episode
 * coverage and asks for a large structured brief; production calls exceeded
 * the interactive 100s limit. Two attempts at this limit stay well inside the
 * 30-minute podcast_prep_runs lease, and no user request waits on it.
 */
export const AI_PODCAST_PREP_REQUEST_TIMEOUT_MS = 360_000;
/**
 * Overall wall-clock budget for a full conversation turn, covering every
 * tool-calling round trip (see AI_MAX_TOOL_ITERATIONS). A reasoning-model
 * turn that also calls tools (e.g. Tavily search) can otherwise exceed the
 * frontend's own CHAT_TIMEOUT_MS before the backend gives up, so the user
 * sees a confusing client-side timeout while the backend is still (slowly)
 * working underneath it. Kept comfortably under the frontend's timeout (see
 * CHAT_TIMEOUT_MS in api.ts) so the backend always has time to return a
 * clear, in-band message before the client-side connection is abandoned.
 */
export const AI_CONVERSATION_TURN_BUDGET_MS = 110_000;
/** Minimum time left in the turn budget to justify starting another tool round instead of giving up early. */
export const AI_MIN_TOOL_ROUND_BUDGET_MS = 20_000;
/** Least time worth spending on a final tools-off round that reports what a turn's tools already did. */
export const AI_WRAP_UP_ROUND_MIN_MS = 8_000;

/**
 * Background turns (POST /api/ai/chat/turns) aren't bound by the browser's
 * request timeout, so a deep multi-tool answer gets a longer budget.
 */
// Room to write long content section by section and have it reviewed and fixed until it meets the brief.
export const AI_BACKGROUND_TURN_BUDGET_MS = 900_000;
// External HTTP fetches (blog admin API) must also time out.
export const EXTERNAL_FETCH_TIMEOUT_MS = 20_000;

// ── HTTP ──────────────────────────────────────────────────────────────────────

export const HTTP_STATUS = {
  OK: 200,
  CREATED: 201,
  ACCEPTED: 202,
  NO_CONTENT: 204,
  MULTIPLE_CHOICES: 300,
  BAD_REQUEST: 400,
  UNAUTHORISED: 401,
  PAYMENT_REQUIRED: 402,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  PROXY_AUTHENTICATION_REQUIRED: 407,
  REQUEST_TIMEOUT: 408,
  CONFLICT: 409,
  GONE: 410,
  PRECONDITION_FAILED: 412,
  UNPROCESSABLE: 422,
  TOO_MANY_REQUESTS: 429,
  INTERNAL_ERROR: 500,
  BAD_GATEWAY: 502,
  SERVICE_UNAVAILABLE: 503,
} as const;

// ── Images ────────────────────────────────────────────────────────────────────

/** Radix for random ID generation. */
export const RANDOM_ID_RADIX = 36;
/** Start index for slicing random ID segment. */
export const RANDOM_ID_SLICE_START = 2;
/** End index for slicing random ID segment. */
export const RANDOM_ID_SLICE_END = 8;
/** Max Vision OCR polling attempts. */
export const OCR_MAX_POLLS = 10;
/** Interval between OCR polls in ms. */
export const OCR_POLL_INTERVAL_MS = 1_000;
/** Years until image SAS token expires. */
export const IMAGE_SAS_EXPIRY_YEARS = 10;
/** Timeout in ms for blob upload operations. */
export const BLOB_UPLOAD_TIMEOUT_MS = 30_000;

// ── AI ────────────────────────────────────────────────────────────────────────

/** Default max tokens for AI completion requests. */
export const AI_DEFAULT_MAX_TOKENS = 2_000;

/** Output budget for ordinary chat replies (General, Copilot Coach, second opinions) — long answers must not be cut off. */
export const AI_CHAT_MAX_TOKENS = 6_000;
/**
 * Max tokens for reasoning-family models (gpt-5.4). These models spend part of
 * the completion-token budget on hidden reasoning tokens before producing any
 * visible content, so the plain AI_DEFAULT_MAX_TOKENS budget can be exhausted
 * entirely by reasoning on a long/complex turn (e.g. drafting several answers
 * against a large uploaded document), leaving an empty visible reply with
 * finish_reason "length" — this gives it enough headroom for both.
 */
export const AI_REASONING_MODEL_MAX_TOKENS = 8_000;
/** Max round-trips of tool calls per chat turn before giving up (prevents infinite loops). */
export const AI_MAX_TOOL_ITERATIONS = 10;

/** The Show Notes persona makes one round of link checks and three batches of saves, so it needs more rounds. */
export const SHOW_NOTES_MAX_TOOL_ITERATIONS = 12;
/** Max search_knowledge_base results the AI chat tool can request in one call. */
export const AI_TOOL_SEARCH_MAX_LIMIT = 20;
export const AI_DRAFT_SOURCE_MAX_CHARS = 120_000;
/** Default search_knowledge_base result count when the AI doesn't specify one. */
export const AI_TOOL_SEARCH_DEFAULT_LIMIT = 10;
/**
 * Half-life (in days) for the recency-decay factor applied to discovered
 * article ranking — a strong article's rank score halves every this-many
 * days, so it fades from the top of Discover over time instead of
 * permanently outranking fresher content once scored.
 */
export const DISCOVER_RECENCY_HALF_LIFE_DAYS = 30;
/** For you and the filtered-out view rank only articles published within this many days. */
export const DISCOVER_FEED_WINDOW_DAYS = 7;
/** Once a session has more than this many unsummarized messages, fold the oldest ones into a rolling summary. */
export const AI_ROLLING_SUMMARY_TRIGGER_MESSAGES = 24;
/** How many of the most recent messages to always keep verbatim (never folded into the summary). */
export const AI_ROLLING_SUMMARY_KEEP_TAIL = 8;
/** Max chars of a session's first user message used as its auto-generated sidebar title. */
export const AI_SESSION_TITLE_MAX_LENGTH = 60;

// ── Microsoft Learn MCP ────────────────────────────────────────────────────────

/** Public, unauthenticated Microsoft Learn MCP server (streamable HTTP, no API key required). */
export const MS_LEARN_MCP_URL = 'https://learn.microsoft.com/api/mcp';
/** How long a cached MCP tool list is considered fresh before re-fetching via list_tools. */
const MCP_TOOL_CACHE_MINUTES = 10;
export const MS_LEARN_MCP_TOOL_CACHE_MS = MCP_TOOL_CACHE_MINUTES * MS_PER_MINUTE;
/** Timeout for individual MCP requests (connect, list_tools, call_tool). */
export const MS_LEARN_MCP_TIMEOUT_MS = 15_000;

// ── Tavily MCP (general internet search) ────────────────────────────────────────

/** Tavily's hosted MCP server (streamable HTTP) — the API key is passed as a query param. */
export const TAVILY_MCP_URL = 'https://mcp.tavily.com/mcp/';
/** How long a cached Tavily MCP tool list is considered fresh before re-fetching via list_tools. */
export const TAVILY_MCP_TOOL_CACHE_MS = MCP_TOOL_CACHE_MINUTES * MS_PER_MINUTE;
/** Timeout for individual Tavily MCP requests (connect, list_tools, call_tool). */
export const TAVILY_MCP_TIMEOUT_MS = 15_000;

// ── Bluesky engagement collection ─────────────────────────────────────────────

/** Public, unauthenticated Bluesky AppView used to read post engagement counts. */
export const BLUESKY_PUBLIC_API_URL = 'https://public.api.bsky.app';
/** How far back sent Bluesky deliveries are tracked for daily engagement snapshots. */
export const BLUESKY_ENGAGEMENT_LOOKBACK_DAYS = 90;
/** app.bsky.feed.getPosts accepts at most 25 URIs per request. */
export const BLUESKY_GET_POSTS_BATCH = 25;
/** Timeout for one public getPosts request. */
export const BLUESKY_ENGAGEMENT_TIMEOUT_MS = 15_000;

// ── Graph / tokens ────────────────────────────────────────────────────────────

/** Milliseconds per second — used for token expiry calculations. */
export const MS_PER_SECOND = 1_000;

// ── Canvas ────────────────────────────────────────────────────────────────────

/** Default width of a new canvas node in world-space units. */
export const CANVAS_NODE_DEFAULT_WIDTH = 280;
/** Default height of a new canvas node in world-space units. */
export const CANVAS_NODE_DEFAULT_HEIGHT = 80;
