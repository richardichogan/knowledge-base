import { coHosts, podcastHosts } from '../podcasts/podcastHosts.js';
import { whenSections } from './guidanceConditions.js';

/** Which presenter covers what, from the owner profile; empty when the owner's focus is not configured. */
function hostFocusRule(): string {
  const owner = podcastHosts().find(h => h.owner);
  if (!owner?.focus) return '';
  const others = coHosts().filter(h => h.focus).map(h => `${h.name} owns ${h.focus}`).join('; ');
  return `${owner.name} owns ${owner.focus}.${others ? ` ${others}.` : ''}`;
}

const PLACEHOLDER = /\{\{(\w+)\}\}/g;

/**
 * The Cloudy editorial rules from the chat-podcast-editorial-rules guidance entry: its main text is the podcast scope
 * rule and its "[when: prep]" section the Podcast Prep rules. {{hostFocus}} and {{owner}} come from the owner profile;
 * a line whose host focus is not configured is left out, as is everything when the entry is empty.
 */
export function podcastEditorialRules(entry: string): string {
  const sections = whenSections(entry);
  const vars: Readonly<Record<string, string>> = {
    hostFocus: hostFocusRule(),
    owner: podcastHosts().find(h => h.owner)?.name ?? 'the user',
  };
  return [...(sections.get('') ?? '').split('\n'), ...(sections.get('prep') ?? '').split('\n')]
    .filter(line => line.trim() !== '' && ![...line.matchAll(PLACEHOLDER)].some(([, key]) => vars[key!] === ''))
    .map(line => line.replace(PLACEHOLDER, (match, key: string) => vars[key] ?? match))
    .join('\n');
}

/** The scope rule alone (the entry's main text), for format decisions outside Podcast Prep. */
export function podcastScopeRule(entry: string): string {
  return whenSections(entry).get('') ?? '';
}