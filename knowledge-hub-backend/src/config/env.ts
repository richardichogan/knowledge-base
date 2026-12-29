import { ConfigurationError } from '../types/errors.js';
import { credentialValue } from './credentialValues.js';
import { CONTENT_STORE } from './constants.js';

/**
 * Typed, validated environment configuration.
 * Throws ConfigurationError on startup if any required variable is missing.
 * Never reads process.env outside this module.
 */

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new ConfigurationError(name);
  }
  return value;
}

function optional(name: string): string | undefined {
  return process.env[name] ?? undefined;
}

function optionalWithDefault(name: string, defaultValue: string): string {
  return process.env[name] ?? defaultValue;
}

/**
 * Integration credentials: required in production, optional in development.
 * This lets the dev server start without all credentials configured, while
 * ensuring production deployments fail fast if anything is missing.
 */
function integrationCredential(name: string): string | undefined {
  const value = process.env[name];
  if (!value && process.env['NODE_ENV'] === 'production') {
    throw new ConfigurationError(name);
  }
  return value ?? undefined;
}

export const env = {
  NODE_ENV: optionalWithDefault('NODE_ENV', 'development'),
  PORT: parseInt(optionalWithDefault('PORT', '3000'), 10),
  CONTAINER_APP_NAME: optional('CONTAINER_APP_NAME'),
  /** Slack incoming webhook for the weekly Microsoft digest; the digest is only saved in Athena when unset. */
  SLACK_WEBHOOK_URL: optional('SLACK_WEBHOOK_URL'),

  DATABASE_URL: required('DATABASE_URL'),
  DATABASE_MODE: optionalWithDefault('DATABASE_MODE', ''),
  DATABASE_MIGRATION_MODE: optionalWithDefault('DATABASE_MIGRATION_MODE', 'apply'),
  /** Which specialist-agent jobs this server runs; defaults to production or this machine. */
  ATHENA_AGENT_POOL: optional('ATHENA_AGENT_POOL'),

  /** Signs legacy app tokens; production refuses to start without one so the public fallback can never verify a token there. */
  JWT_SECRET: process.env['NODE_ENV'] === 'production' ? required('JWT_SECRET') : optionalWithDefault('JWT_SECRET', 'dev-secret-change-in-production'),
  JWT_EXPIRES_IN: optionalWithDefault('JWT_EXPIRES_IN', '7d'),
  /** Stable encryption key for saved connection credentials; defaults to the existing Graph client secret. */
  CREDENTIAL_ENCRYPTION_KEY: optional('CREDENTIAL_ENCRYPTION_KEY'),

  // Azure Blob (CMS) — Managed Identity in production, conn string for local dev
  AZURE_BLOB_ACCOUNT_URL: optional('AZURE_BLOB_ACCOUNT_URL'),
  AZURE_STORAGE_CONNECTION_STRING: optional('AZURE_STORAGE_CONNECTION_STRING'),
  AZURE_STORAGE_ACCOUNT_NAME: optional('AZURE_STORAGE_ACCOUNT_NAME'),
  AZURE_STORAGE_ACCOUNT_KEY: optional('AZURE_STORAGE_ACCOUNT_KEY'),
  CMS_BLOB_CONTAINER: optionalWithDefault('CMS_BLOB_CONTAINER', 'blogcontent'),
  CMS_POSTS_PREFIX: optionalWithDefault('CMS_POSTS_PREFIX', 'posts/'),

  // Athena files are separate from the CMS account; never fall back to its credentials.
  ATHENA_STORAGE_ACCOUNT_NAME: optional('ATHENA_STORAGE_ACCOUNT_NAME'),
  ATHENA_STORAGE_ACCOUNT_KEY: optional('ATHENA_STORAGE_ACCOUNT_KEY'),

  // Frontend base URL — used to build deep links back into the app (e.g. a
  // task link in an AI chat reply) so responses can point at the actual
  // Knowledge Hub record instead of just naming it in plain text.
  FRONTEND_BASE_URL: optionalWithDefault('FRONTEND_BASE_URL', 'https://athena.themicrosoftcloudblog.com'),

  // Azure AI Foundry
  AZURE_OPENAI_ENDPOINT: integrationCredential('AZURE_OPENAI_ENDPOINT'),
  get AZURE_OPENAI_API_KEY() { return credentialValue('AZURE_OPENAI_API_KEY', optional('AZURE_OPENAI_API_KEY')) ?? integrationCredential('AZURE_OPENAI_API_KEY'); },
  AZURE_OPENAI_ENDPOINT_STANDARD: optional('AZURE_OPENAI_ENDPOINT_STANDARD'),
  AZURE_OPENAI_API_KEY_STANDARD: optional('AZURE_OPENAI_API_KEY_STANDARD'),
  AZURE_OPENAI_DEPLOYMENT_GPT4O: optionalWithDefault('AZURE_OPENAI_DEPLOYMENT_GPT4O', 'gpt-4o'),
  AZURE_OPENAI_DEPLOYMENT_GPT4O_MINI: optionalWithDefault('AZURE_OPENAI_DEPLOYMENT_GPT4O_MINI', 'gpt-4o-mini'),
  // The image model is not offered on the default resource's region, so it has its own endpoint.
  AZURE_OPENAI_IMAGE_ENDPOINT: optionalWithDefault('AZURE_OPENAI_IMAGE_ENDPOINT', 'https://aif-foundryiq.services.ai.azure.com'),
  AZURE_OPENAI_IMAGE_DEPLOYMENT: optionalWithDefault('AZURE_OPENAI_IMAGE_DEPLOYMENT', 'gpt-image-2.5-sunburst'),
  AZURE_OPENAI_EMBEDDING_ENDPOINT: optional('AZURE_OPENAI_EMBEDDING_ENDPOINT'),
  AZURE_OPENAI_EMBEDDING_API_KEY: optional('AZURE_OPENAI_EMBEDDING_API_KEY'),
  AZURE_OPENAI_EMBEDDING_DEPLOYMENT: optionalWithDefault('AZURE_OPENAI_EMBEDDING_DEPLOYMENT', 'text-embedding-3-small'),
  AZURE_OPENAI_API_VERSION: optionalWithDefault('AZURE_OPENAI_API_VERSION', '2024-08-01-preview'),

  // Separate Azure AI Foundry/OpenAI route for reasoning-model personas.
  // In production this is the deployed gpt-5.4 slot.
  // Optional: if unset, reasoning personas silently fall back to the default
  // model route rather than failing the request.
  AZURE_OPENAI_ENDPOINT_GPT54: optional('AZURE_OPENAI_ENDPOINT_GPT54'),
  get AZURE_OPENAI_API_KEY_GPT54() { return credentialValue('AZURE_OPENAI_API_KEY_GPT54', optional('AZURE_OPENAI_API_KEY_GPT54')); },
  AZURE_OPENAI_DEPLOYMENT_GPT54: optionalWithDefault('AZURE_OPENAI_DEPLOYMENT_GPT54', 'gpt-5.4'),
  // 'responses' for deployments (e.g. gpt-6-astra) that only accept tools via the Responses API.
  AZURE_OPENAI_GPT54_API: optionalWithDefault('AZURE_OPENAI_GPT54_API', 'chat'),
  // Graphics agents (script visuals, diagrams, design visuals): a Responses-API deployment on the reasoning endpoint/key.
  AZURE_OPENAI_DEPLOYMENT_GRAPHICS: optionalWithDefault('AZURE_OPENAI_DEPLOYMENT_GRAPHICS', 'gpt-6.2-astra'),
  // Demo Designer screen reads; defaults to the reasoning deployment. Same endpoint/key.
  AZURE_OPENAI_DEPLOYMENT_SCREEN_READ: optional('AZURE_OPENAI_DEPLOYMENT_SCREEN_READ'),
  /** Internal screenshot service (imagine-demo-sandbox-shot): renders pages / mock-ups to images for Athena. */
  SCREENSHOT_SERVICE_URL: optional('SCREENSHOT_SERVICE_URL'),
  get SCREENSHOT_SERVICE_KEY() { return credentialValue('SCREENSHOT_SERVICE_KEY', optional('SCREENSHOT_SERVICE_KEY')); },

  // Azure Voice Live (spoken conversation, dictation and read-aloud), relayed by
  // services/voice/voiceLiveRelay.ts. Athena's replies still come from the normal
  // chat pipeline; Voice Live only listens, transcribes and speaks. The key falls
  // back to AZURE_OPENAI_API_KEY (the same AI Services resource).
  get AZURE_SPEECH_KEY() { return credentialValue('AZURE_SPEECH_KEY', optional('AZURE_SPEECH_KEY')); },
  /** AI Services endpoint hosting Voice Live; defaults to AZURE_OPENAI_ENDPOINT. */
  VOICE_LIVE_ENDPOINT: optional('VOICE_LIVE_ENDPOINT'),
  VOICE_LIVE_API_VERSION: optionalWithDefault('VOICE_LIVE_API_VERSION', '2026-04-10'),
  VOICE_LIVE_PROFILE: optionalWithDefault('VOICE_LIVE_PROFILE', 'byom-foundry-openai-responses'),
  VOICE_LIVE_MODEL: optionalWithDefault('VOICE_LIVE_MODEL', 'gpt-5.4'),
  VOICE_LIVE_VOICE: optionalWithDefault('VOICE_LIVE_VOICE', 'en-GB-Ada:DragonHDLatestNeural'),
  VOICE_LIVE_RATE: optionalWithDefault('VOICE_LIVE_RATE', '1.0'),
  VOICE_LIVE_TEMPERATURE: optionalWithDefault('VOICE_LIVE_TEMPERATURE', '0.8'),
  VOICE_LIVE_LANGUAGE: optionalWithDefault('VOICE_LIVE_LANGUAGE', 'en-GB'),

  // Microsoft Graph (personal M365)
  GRAPH_CLIENT_ID: integrationCredential('GRAPH_CLIENT_ID'),
  GRAPH_CLIENT_SECRET: integrationCredential('GRAPH_CLIENT_SECRET'),
  GRAPH_TENANT_ID: integrationCredential('GRAPH_TENANT_ID'),
  GRAPH_REDIRECT_URI: optionalWithDefault('GRAPH_REDIRECT_URI', 'http://localhost:3000/auth/graph/callback'),
  GRAPH_REFRESH_TOKEN: optional('GRAPH_REFRESH_TOKEN'),

  // ── Alliance (work) tenant Microsoft 365 — OneDrive document sync ─────────
  // Separate from GRAPH_* above, which signs in to the themicrosoftcloudblog
  // tenant for calendar/mail/To Do. Delegated Files.Read(.All), your account.
  ALLIANCE_GRAPH_CLIENT_ID: optional('ALLIANCE_GRAPH_CLIENT_ID'),
  ALLIANCE_GRAPH_TENANT_ID: optional('ALLIANCE_GRAPH_TENANT_ID'),
  ALLIANCE_GRAPH_CLIENT_SECRET: optional('ALLIANCE_GRAPH_CLIENT_SECRET'),
  ALLIANCE_GRAPH_REDIRECT_URI: optionalWithDefault('ALLIANCE_GRAPH_REDIRECT_URI', 'http://localhost:3000/auth/alliance/callback'),
  /** OneDrive folder whose sub-folders map to Athena projects, e.g. Athena/IMAGINE. */
  ALLIANCE_ONEDRIVE_ROOT: optionalWithDefault('ALLIANCE_ONEDRIVE_ROOT', 'Athena'),
  /** If set, only this account may connect (guards the public sign-in route). */
  ALLIANCE_ALLOWED_UPN: optional('ALLIANCE_ALLOWED_UPN'),
  /**
   * Requests delegated Mail.Read (user-consentable) at Alliance sign-in and
   * syncs the inbox. Set to false to sign in with OneDrive scopes only.
   */
  ALLIANCE_MAIL_ENABLED: optionalWithDefault('ALLIANCE_MAIL_ENABLED', 'true').toLowerCase() !== 'false',
  /**
   * App sign-in (Microsoft Entra, Alliance tenant). The web app signs in with
   * MSAL and sends an access token for this app registration's API
   * (api://<client id>/access_as_user). Defaults to the Alliance app above.
   */
  ATHENA_AUTH_CLIENT_ID: optional('ATHENA_AUTH_CLIENT_ID'),
  ATHENA_AUTH_TENANT_ID: optional('ATHENA_AUTH_TENANT_ID'),
  /** Comma-separated Entra object ids allowed to use the API (in addition to ALLIANCE_ALLOWED_UPN). */
  ATHENA_ALLOWED_USER_IDS: optional('ATHENA_ALLOWED_USER_IDS'),

  // GitLab
  GITLAB_BASE_URL: optionalWithDefault('GITLAB_BASE_URL', 'https://gitlab.com'),
  get GITLAB_ACCESS_TOKEN() { return credentialValue('GITLAB_ACCESS_TOKEN', optional('GITLAB_ACCESS_TOKEN')) ?? integrationCredential('GITLAB_ACCESS_TOKEN'); },
  GITLAB_USER_ID: integrationCredential('GITLAB_USER_ID'),
  GITLAB_GROUP: optional('GITLAB_GROUP'),

  // GitHub
  get GITHUB_ACCESS_TOKEN() { return credentialValue('GITHUB_ACCESS_TOKEN', optional('GITHUB_ACCESS_TOKEN')) ?? integrationCredential('GITHUB_ACCESS_TOKEN'); },
  GITHUB_USERNAME: integrationCredential('GITHUB_USERNAME'),
  GITHUB_CONTENT_STORE_REPO: optionalWithDefault('GITHUB_CONTENT_STORE_REPO', CONTENT_STORE),
  /**
   * Fine-grained user PAT for the Build pipeline (assigning issues to GitHub cloud agents, merging PRs).
   * Needs read/write on contents, issues, pull requests and actions. Falls back to GITHUB_ACCESS_TOKEN.
   */
  get GITHUB_AGENT_TOKEN() { return credentialValue('GITHUB_AGENT_TOKEN', optional('GITHUB_AGENT_TOKEN')); },
  /** Runs the Build pipeline runner in development too (off by default so a local backend never double-dispatches). */
  BUILD_RUNNER_ENABLED: optional('BUILD_RUNNER_ENABLED'),

  // Podcast — stored in config, never hardcoded in app logic
  PODCAST_RSS_URL: optional('PODCAST_RSS_URL'),

  // Whisper / OpenAI
  OPENAI_API_KEY: optional('OPENAI_API_KEY'),

  // Email (IMAP) — JSON array of account configs
  EMAIL_ACCOUNTS: optional('EMAIL_ACCOUNTS'),

  // Azure AI Vision — Change 003: OCR for uploaded images
  // Optional: if not set, OCR is skipped and ocrText is stored as empty string
  AZURE_VISION_ENDPOINT: optional('AZURE_VISION_ENDPOINT'),
  get AZURE_VISION_KEY() { return credentialValue('AZURE_VISION_KEY', optional('AZURE_VISION_KEY')); },

  // Blog publishing (themicrosoftcloudblog.com posts API)
  get BLOG_POSTS_API_KEY() { return credentialValue('BLOG_POSTS_API_KEY', optional('BLOG_POSTS_API_KEY')); },
  BLOG_POSTS_URL: optionalWithDefault('BLOG_POSTS_URL', 'https://themicrosoftcloudblog.com/api/v1/posts/'),
  /** Bluesky account used by Discovery "Post to Bluesky"; posting is disabled when the app password is unset. */
  BLUESKY_IDENTIFIER: optionalWithDefault('BLUESKY_IDENTIFIER', ''),
  get BLUESKY_APP_PASSWORD() { return credentialValue('BLUESKY_APP_PASSWORD', optional('BLUESKY_APP_PASSWORD')); },
  get CLARITY_DATA_EXPORT_TOKEN() { return credentialValue('CLARITY_DATA_EXPORT_TOKEN', optional('CLARITY_DATA_EXPORT_TOKEN')); },
  BLUESKY_SERVICE: optionalWithDefault('BLUESKY_SERVICE', 'https://bsky.social'),
  get LINKEDIN_ACCESS_TOKEN() { return credentialValue('LINKEDIN_ACCESS_TOKEN', optional('LINKEDIN_ACCESS_TOKEN')); },

  // SMTP (newsletter via SMTP2GO)
  SMTP_HOST: optionalWithDefault('SMTP_HOST', 'mail.smtp2go.com'),
  SMTP_PORT: parseInt(optionalWithDefault('SMTP_PORT', '2525'), 10),
  SMTP_USER: optional('SMTP_USER'),
  SMTP_PASS: optional('SMTP_PASS'),
  SMTP_FROM: optionalWithDefault('SMTP_FROM', 'newsletter@newsletter.themicrosoftcloudblog.com'),

  // Semantic monitoring approval (JSON, see services/semantic/monitoring.ts). Unset = monitoring disabled.
  SEMANTIC_MONITORING_CONFIG: optional('SEMANTIC_MONITORING_CONFIG'),

  // Foundry IQ (Azure AI Search agentic retrieval) — replaces Postgres FTS as
  // the retrieval backend for search_knowledge_base. Optional: if unset,
  // chatTools falls back to the Postgres full-text search path so local dev
  // doesn't require a Search service.
  FOUNDRY_IQ_SEARCH_ENDPOINT: optional('FOUNDRY_IQ_SEARCH_ENDPOINT'),
  get FOUNDRY_IQ_SEARCH_ADMIN_KEY() { return credentialValue('FOUNDRY_IQ_SEARCH_ADMIN_KEY', optional('FOUNDRY_IQ_SEARCH_ADMIN_KEY')); },
  FOUNDRY_IQ_KNOWLEDGE_BASE: optionalWithDefault('FOUNDRY_IQ_KNOWLEDGE_BASE', 'kh-knowledge-base'),

  // ICA (the employer's internal generative AI gateway — models over an
  // OpenAI-compatible API, static bearer key, no IAM exchange). Used for the
  // search_ica tool, which reaches employer-domain work context that the
  // tenant M365 integration cannot see. ICA_ENDPOINT has no default. Optional: if unset,
  // search_ica is not registered as a tool.
  get ICA_API_KEY() { return credentialValue('ICA_API_KEY', optional('ICA_API_KEY')); },
  get ICA_CONSULTING_KEY() { return credentialValue('ICA_CONSULTING_KEY', optional('ICA_CONSULTING_KEY')); },
  ICA_ENDPOINT: optionalWithDefault('ICA_ENDPOINT', ''),
  ICA_MODEL_ID: optionalWithDefault('ICA_MODEL_ID', 'claude-opus-4-6'),

  // Tavily MCP (general internet search — tavily-search/tavily-extract tools
  // via Tavily's hosted MCP server). Optional: if unset, no web_search tools
  // are registered and Athena falls back to fetch_web_page + the Learn MCP
  // tools only.
  get TAVILY_API_KEY() { return credentialValue('TAVILY_API_KEY', optional('TAVILY_API_KEY')); },
  get TAVILY_BACKUP_API_KEY() { return credentialValue('TAVILY_BACKUP_API_KEY', optional('TAVILY_BACKUP_API_KEY')); },
  get BRAVE_SEARCH_API_KEY() { return credentialValue('BRAVE_SEARCH_API_KEY', optional('BRAVE_SEARCH_API_KEY')); },

  // Microsoft Decision-1 shadow routing (trace review only). Disabled unless the key is set.
  DECISION1_ENDPOINT: optionalWithDefault('DECISION1_ENDPOINT', ''),
  /** Imagine demo-platform origin (https://host), for the Imagine connection and Blueprint workforce links. */
  IMAGINE_API_ORIGIN: optionalWithDefault('IMAGINE_API_ORIGIN', ''),
  DECISION1_DEPLOYMENT: optionalWithDefault('DECISION1_DEPLOYMENT', 'Decision-1.1'),
  DECISION1_API_KEY: optional('DECISION1_API_KEY'),
  ATHENA_CONTEXT_SELECTION: optional('ATHENA_CONTEXT_SELECTION') === 'true',

  // Admin / CRON
  ADMIN_PASSWORD: optional('ADMIN_PASSWORD'),
  CRON_SECRET: optional('CRON_SECRET'),
  CRONJOB_API_KEY: optional('CRONJOB_API_KEY'),
  CRONJOB_JOB_ID: optional('CRONJOB_JOB_ID'),

  get isProduction(): boolean {
    return this.NODE_ENV === 'production';
  },

  get isDevelopment(): boolean {
    return this.NODE_ENV === 'development';
  },
} as const;

export type Env = typeof env;
