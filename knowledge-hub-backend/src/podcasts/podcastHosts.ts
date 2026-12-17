/**
 * podcasts/podcastHosts.ts — the show's presenters, from the owner profile: who may be quoted, how each is styled and
 * how prompts name them. A transcript turn starts with the presenter's first name, e.g. "Sam R (46:26.120)".
 */
import { ownerProfile, type PodcastHost } from '../config/ownerProfile.js';

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const podcastHosts = (): readonly PodcastHost[] => ownerProfile().podcastHosts;

export const coHosts = (): PodcastHost[] => podcastHosts().filter(h => !h.owner);

/** The presenter a transcript speaker label belongs to; null for guests and unknown speakers. */
export function presenterOf(speaker: string): PodcastHost | null {
  const label = speaker.trim();
  return podcastHosts().find(h => new RegExp(`^${escapeRegExp(h.name)}(?![\\p{L}\\p{N}])`, 'iu').test(label)) ?? null;
}

export const isPresenter = (speaker: string): boolean => presenterOf(speaker) !== null;

/** The owner's presenter name; "the user" when the owner is not configured as a presenter. */
export const ownerHostName = (): string => podcastHosts().find(h => h.owner)?.name ?? 'the user';

/** "A", "A and B" or "A, B and C"; the fallback when there are no names. */
export function nameList(names: readonly string[], conjunction: 'and' | 'or', fallback: string): string {
  if (names.length === 0) return fallback;
  if (names.length === 1) return names[0]!;
  return `${names.slice(0, -1).join(', ')} ${conjunction} ${names[names.length - 1]!}`;
}

/** The co-hosts by name, e.g. "Sam and Jo"; "the co-hosts" when none are configured. */
export const coHostList = (conjunction: 'and' | 'or' = 'and'): string => nameList(coHosts().map(h => h.name), conjunction, 'the co-hosts');

/** Every presenter by name, e.g. "Alex, Sam or Jo"; "a presenter" when none are configured. */
export const presenterList = (conjunction: 'and' | 'or' = 'or'): string => nameList(podcastHosts().map(h => h.name), conjunction, 'a presenter');
