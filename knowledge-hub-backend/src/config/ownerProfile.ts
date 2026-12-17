/**
 * config/ownerProfile.ts — who Athena works for and how their work is organised: name, a short role description, goals,
 * Deal desk opportunities, default workstreams and mailboxes. This is owner data, so it lives in sync_state
 * ('owner-profile') rather than in code. It is loaded before the server starts work and refreshed periodically; an
 * invalid saved profile is reported and the last valid one stays in use. With no saved profile Athena runs with no
 * goals, opportunities or mailboxes and refers to the owner as "the user".
 */
import type { Pool } from 'pg';
import { parseGoals, parseOpportunities, type GoalDefinition, type Opportunity } from '../goals/goalDefinitions.js';

export const OWNER_PROFILE_KEY = 'owner-profile';

export interface OwnerMailbox {
  /** Graph path of the mailbox: '/me' or '/users/<address>'. */
  apiPath: string;
  account: string;
  accountLabel: string;
  projectContext: string;
}
export const EMAIL_PROVIDERS = ['Microsoft 365', 'Outlook.com', 'Gmail'] as const;
export interface OwnerEmailAccount { id: string; email: string; provider: typeof EMAIL_PROVIDERS[number]; detail: string }
/** A podcast presenter, by the first name their transcript turns start with ("Sam R (46:26)"). */
export interface PodcastHost { name: string; focus: string; owner: boolean }

export interface OwnerProfile {
  /** Full name, used when Athena drafts in the owner's voice or attributes their words. Empty when not configured. */
  name: string;
  firstName: string;
  /** A short phrase describing the owner's work, used where a prompt introduces them. */
  role: string;
  /** The owner's employer, where prompts weigh its partnership news; empty when not relevant. */
  employer: string;
  /** The themes the owner is building a reputation for, used to score discovered articles; empty means the built-in themes. */
  contentThemes: string[];
  /** What the Deal desk pipeline is called, e.g. the offering being sold. */
  pipelineName: string;
  /** The count measure a confirmed new Deal desk proposal adds to; null when proposals are not counted. */
  proposalMeasureId: string | null;
  goals: GoalDefinition[];
  opportunities: Opportunity[];
  /** Default workstreams: content (articles, talks, saved Athena replies) and general work (meetings, reflections, status updates). */
  projects: { content: string; work: string };
  /** Words in a content-store front-matter project that file the item under the content workstream. */
  contentKeywords: string[];
  /** Microsoft Graph mailboxes whose inbox is synced. */
  graphMailboxes: OwnerMailbox[];
  /** Further mail accounts listed on the Connections page; the Alliance Microsoft 365 account comes from ALLIANCE_ALLOWED_UPN. */
  emailAccounts: OwnerEmailAccount[];
  /** The podcast's presenters and what each covers; the owner's entry is marked owner. */
  podcastHosts: PodcastHost[];
}

export const DEFAULT_OWNER_PROFILE: Readonly<OwnerProfile> = Object.freeze({
  name: '', firstName: '', role: '', employer: '', contentThemes: [], pipelineName: '', proposalMeasureId: null, goals: [], opportunities: [],
  projects: { content: 'personal', work: 'personal' }, contentKeywords: [], graphMailboxes: [], emailAccounts: [], podcastHosts: [],
});

const LIMITS = { name: 200, role: 300, detail: 500, items: 50 };
const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
const MAILBOX_PATH = /^\/(me|users\/[^/\s]{3,254})$/;
const EMAIL = /^[^@\s]{1,64}@[^@\s]{1,253}$/;
const FIRST_NAME = /^\p{L}[\p{L}'-]*$/u;

let current: OwnerProfile = DEFAULT_OWNER_PROFILE;

function invalid(path: string, expected: string): never {
  throw new Error(`owner profile ${path} must be ${expected}.`);
}

function optionalText(source: Record<string, unknown>, key: string, max: number): string {
  const value = source[key] ?? '';
  if (typeof value !== 'string' || value.length > max) invalid(key, `text of at most ${String(max)} characters`);
  return value.trim();
}

function projectId(value: unknown, path: string): string {
  if (typeof value !== 'string' || !PROJECT_ID.test(value)) invalid(path, 'a workstream id');
  return value;
}

function items(value: unknown, path: string): Array<Record<string, unknown>> {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > LIMITS.items) invalid(path, `a list of at most ${String(LIMITS.items)} entries`);
  return value.map((item, i) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) invalid(`${path}[${String(i)}]`, 'an object');
    return item as Record<string, unknown>;
  });
}

function requiredText(source: Record<string, unknown>, key: string, path: string, max: number): string {
  const value = source[key];
  if (typeof value !== 'string' || value.trim() === '' || value.length > max) invalid(`${path}.${key}`, `text of 1 to ${String(max)} characters`);
  return value.trim();
}

function parsePodcastHosts(value: unknown): PodcastHost[] {
  const hosts = items(value, 'podcastHosts').map((h, i) => {
    const path = `podcastHosts[${String(i)}]`;
    const name = requiredText(h, 'name', path, LIMITS.name);
    if (!FIRST_NAME.test(name)) invalid(`${path}.name`, 'a single first name');
    const owner = h['owner'] ?? false;
    if (typeof owner !== 'boolean') invalid(`${path}.owner`, 'true or false');
    return { name, focus: optionalText(h, 'focus', LIMITS.role), owner };
  });
  if (hosts.filter(h => h.owner).length > 1) invalid('podcastHosts', 'a list with at most one owner entry');
  if (new Set(hosts.map(h => h.name.toLowerCase())).size !== hosts.length) invalid('podcastHosts', 'a list of different names');
  return hosts;
}

/** Validates a saved owner profile; missing fields take the neutral defaults. */
export function parseOwnerProfile(value: unknown): OwnerProfile {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid('', 'an object');
  const raw = value as Record<string, unknown>;
  const goals = raw['goals'] === undefined ? [] : parseGoals(raw['goals'], 'owner profile goals');
  const proposalMeasureId = raw['proposalMeasureId'] ?? null;
  if (proposalMeasureId !== null && !goals.some(g => g.measures.some(m => m.id === proposalMeasureId && m.kind === 'count'))) {
    invalid('proposalMeasureId', 'null or the id of a count measure in goals');
  }
  const projects = raw['projects'] ?? {};
  if (projects === null || typeof projects !== 'object' || Array.isArray(projects)) invalid('projects', 'an object');
  const projectDefaults = projects as Record<string, unknown>;
  const keywords = raw['contentKeywords'] ?? [];
  if (!Array.isArray(keywords) || keywords.some(k => typeof k !== 'string' || k.trim() === '')) invalid('contentKeywords', 'a list of words');
  const themes = raw['contentThemes'] ?? [];
  if (!Array.isArray(themes) || themes.length > LIMITS.items || themes.some(t => typeof t !== 'string' || t.trim() === '' || t.length > LIMITS.role)) {
    invalid('contentThemes', `a list of at most ${String(LIMITS.items)} themes of up to ${String(LIMITS.role)} characters`);
  }
  return {
    name: optionalText(raw, 'name', LIMITS.name),
    firstName: optionalText(raw, 'firstName', LIMITS.name),
    role: optionalText(raw, 'role', LIMITS.role),
    employer: optionalText(raw, 'employer', LIMITS.name),
    contentThemes: (themes as string[]).map(t => t.trim()),
    pipelineName: optionalText(raw, 'pipelineName', LIMITS.name),
    proposalMeasureId: proposalMeasureId as string | null,
    goals,
    opportunities: raw['opportunities'] === undefined ? [] : parseOpportunities(raw['opportunities'], 'owner profile opportunities'),
    projects: {
      content: projectId(projectDefaults['content'] ?? DEFAULT_OWNER_PROFILE.projects.content, 'projects.content'),
      work: projectId(projectDefaults['work'] ?? DEFAULT_OWNER_PROFILE.projects.work, 'projects.work'),
    },
    contentKeywords: (keywords as string[]).map(k => k.trim().toLowerCase()),
    graphMailboxes: items(raw['graphMailboxes'], 'graphMailboxes').map((m, i) => {
      const path = `graphMailboxes[${String(i)}]`;
      const apiPath = m['apiPath'];
      if (typeof apiPath !== 'string' || !MAILBOX_PATH.test(apiPath)) invalid(`${path}.apiPath`, "'/me' or '/users/<address>'");
      return { apiPath, account: requiredText(m, 'account', path, LIMITS.name), accountLabel: requiredText(m, 'accountLabel', path, LIMITS.name),
        projectContext: projectId(m['projectContext'], `${path}.projectContext`) };
    }),
    emailAccounts: items(raw['emailAccounts'], 'emailAccounts').map((a, i) => {
      const path = `emailAccounts[${String(i)}]`;
      const email = requiredText(a, 'email', path, LIMITS.name);
      if (!EMAIL.test(email)) invalid(`${path}.email`, 'an email address');
      const provider = a['provider'];
      if (typeof provider !== 'string' || !(EMAIL_PROVIDERS as readonly string[]).includes(provider)) invalid(`${path}.provider`, `one of ${EMAIL_PROVIDERS.join(', ')}`);
      return { id: projectId(a['id'], `${path}.id`), email, provider: provider as OwnerEmailAccount['provider'],
        detail: optionalText(a, 'detail', LIMITS.detail) };
    }),
    podcastHosts: parsePodcastHosts(raw['podcastHosts']),
  };
}

export function ownerProfile(): OwnerProfile {
  return current;
}

/** The owner's full name for model text, or the fallback when none is configured. */
export function ownerName(fallback = 'the user'): string {
  return current.name || fallback;
}

export function ownerFirstName(fallback = 'the user'): string {
  return current.firstName || current.name.split(/\s+/)[0] || fallback;
}

/** "Name (role)" where a prompt introduces the owner; "the user" when no name is configured. */
export function ownerIntro(): string {
  if (!current.name) return 'the user';
  return current.role ? `${current.name} (${current.role})` : current.name;
}

/** "Alex is <role>." for prompts that describe the owner's work; empty when no name or role is configured. */
export function ownerRoleSentence(): string {
  return current.name && current.role ? `${ownerFirstName()} is ${current.role}.` : '';
}

/** Reads the saved profile. A missing row means the neutral default; an invalid row keeps the profile already in use. */
export async function loadOwnerProfile(db: Pool): Promise<OwnerProfile> {
  const { rows } = await db.query<{ last_cursor: string | null }>('SELECT last_cursor FROM sync_state WHERE source = $1', [OWNER_PROFILE_KEY]);
  const saved = rows[0]?.last_cursor;
  if (saved == null || saved.trim() === '') {
    current = DEFAULT_OWNER_PROFILE;
    return current;
  }
  try {
    current = parseOwnerProfile(JSON.parse(saved));
  } catch (error) {
    console.error(`[OwnerProfile] The saved owner profile is invalid, so the previous profile stays in use: ${error instanceof Error ? error.message : String(error)}`);
  }
  return current;
}

/** Tests only: replaces the profile in use; no argument restores the neutral default. */
export function setOwnerProfileForTests(profile?: Partial<OwnerProfile>): void {
  current = profile ? { ...DEFAULT_OWNER_PROFILE, ...profile } : DEFAULT_OWNER_PROFILE;
}
