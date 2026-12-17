import { coHosts, podcastHosts } from '../podcasts/podcastHosts.js';

export const PODCAST_SCOPE_RULE = 'The Cloudy podcast is a Microsoft-focused show. Every recommended topic must have a Microsoft news hook (Microsoft, Azure, Microsoft 365, Copilot, GitHub, Dynamics, Fabric, Entra, Purview, Teams, or Microsoft licensing/partners). Wider industry news qualifies only as context for, or a direct competitive comparison with, a Microsoft development.';

/** Which presenter covers what, from the owner profile; empty when the owner's focus is not configured. */
function hostFocusRule(): string {
  const owner = podcastHosts().find(h => h.owner);
  if (!owner?.focus) return '';
  const others = coHosts().filter(h => h.focus).map(h => `${h.name} owns ${h.focus}`).join('; ');
  return `${owner.name} owns ${owner.focus}.${others ? ` ${others}.` : ''} Crossovers belong as handoff questions, not ${owner.name}'s main topic.`;
}

export const podcastEditorialRules = (): string => {
  const owner = podcastHosts().find(h => h.owner)?.name ?? 'the user';
  return [
    PODCAST_SCOPE_RULE,
    'What Cloudy discusses is defined by its published episodes, not by whatever Microsoft shipped this week. Each episode takes one news item and turns it into an argument about how enterprises should run AI: agents as digital workers (identity, roles, accountability, oversight, audit), AI governance scope and vendor codes of conduct, AI supplier and concentration risk, sovereignty and lock-in, who owns the value and IP in AI work, and why adoption playbooks and operating models fail. The lead topic must directly continue a thread from a named published episode, with a new development that moves that argument on.',
    'Not Cloudy topics unless they change one of those arguments: product feature launches, how-to guides, developer tooling tips, infrastructure, chips and datacentre announcements, research papers, benchmarks, service outages, and competitor product news.',
    hostFocusRule(),
    `Use genuinely dated outside news, not ${owner}'s own writing as the hook. Compare against all hosts' recent episode coverage and ${owner}'s recent posts. A previously covered subject qualifies only if a material new development changes the discussion: cite the prior coverage and explain what changed.`,
    'Recommend three distinct discussions in decreasing depth: a substantial lead with five to seven evidence-backed points, a shorter second with three or four, and a lighter third with two or three. Include a synopsis, enterprise angle, conclusion, and a question for the co-hosts.',
    'Provide preparation notes, never a spoken script unless explicitly requested. No hype or invented facts, dates, quotes, or URLs. Explain concrete audience relevance, never use "resonates". Clearly disclose missing transcripts, uncertain coverage, or insufficient fresh news.',
  ].filter(Boolean).join('\n');
};
