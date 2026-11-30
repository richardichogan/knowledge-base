import type { Pool } from 'pg';

export const DEFAULT_SHORT_SOCIAL_GUIDANCE = 'Give it a light Richard Hogan twist: plain-speaking, pragmatic enterprise-IT judgement, mildly sceptical of hype, with occasional understated wit.';

export const OPERATIONAL_GUIDANCE = [
  {
    id: 'discover-picks',
    name: 'Discover posting picks',
    agent: 'argus',
    defaultGuidance: 'Choose timely, credible articles where Richard has a distinct practitioner view. Avoid near-duplicate stories. The angle should express his point of view, not summarise the article.',
  },
  {
    id: 'morning-briefing',
    name: 'Morning briefing',
    agent: 'argus',
    defaultGuidance: 'If there are more than 5 open PRs, list the 5 most recent and add "and N more". Keep it under 330 words. No greeting line and no sign-off.',
  },
  {
    id: 'podcast-preparation',
    name: 'Podcast preparation',
    agent: 'echo',
    defaultGuidance: "Choose the lead for fit with the show's arguments first and freshness second: a less recent item that advances a Cloudy argument beats a newer item that does not. Rank by fit with Cloudy's published arguments first, then enterprise significance, debate potential, strength of evidence, and freshness.",
  },
  {
    id: 'short-social-drafting',
    name: 'Short social drafting',
    agent: 'calliope',
    defaultGuidance: DEFAULT_SHORT_SOCIAL_GUIDANCE,
  },
  {
    id: 'publishing-picks',
    name: 'Publishing approval picks',
    agent: 'momus',
    defaultGuidance: 'Choose drafts with a distinct, credible argument, timeliness and a clear practitioner point of view. Avoid near-duplicates and prefer variety across destinations when quality is similar.',
  },
  {
    id: 'goals-brief',
    name: 'Weekly goal moves',
    agent: 'athena',
    defaultGuidance: 'Give each reason in one plain UK English sentence, at most 30 words, naming the measure it moves and why this week. Never start with "This move". Write message drafts as Richard in warm, brief, specific UK English.',
  },
  {
    id: 'goals-scorecard',
    name: 'Weekly goal scorecard',
    agent: 'athena',
    defaultGuidance: 'For each goal, write one or two plain UK English sentences, at most 45 words, describing what moved and what slipped this week.',
  },
  {
    id: 'meeting-preparation',
    name: 'Meeting preparation',
    agent: 'athena',
    defaultGuidance: "Write each promise follow-up as Richard: warm, brief, UK English. For Richard's promise, suggest a message delivering or confirming it; for theirs, a light check-in.",
  },
  {
    id: 'content-assessment',
    name: 'Content opportunity assessment',
    agent: 'iris',
    defaultGuidance: 'Be sceptical: 85+ only for a clear, fresh angle on genuinely significant news.',
  },
  {
    id: 'plan-review',
    name: 'Plan review',
    agent: 'athena',
    defaultGuidance: 'Be selective: propose only changes that clearly help.',
  },
] as const;

export function operationalGuidance(value: unknown): (typeof OPERATIONAL_GUIDANCE)[number] | undefined {
  return OPERATIONAL_GUIDANCE.find(item => item.id === value);
}

export async function effectiveOperationalGuidance(db: Pool, id: (typeof OPERATIONAL_GUIDANCE)[number]['id']): Promise<string> {
  const definition = operationalGuidance(id);
  if (!definition) throw new Error('Unknown operational guidance.');
  const { rows } = await db.query<{ content: string }>(`SELECT content FROM athena_memories
    WHERE kind='instruction' AND status='active' AND scope_type='feature' AND scope_value=$1
    ORDER BY created_at, id`, [id]);
  return rows.length ? rows.map(row => row.content).join('\n') : definition.defaultGuidance;
}
