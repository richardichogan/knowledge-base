import type { Pool, PoolClient } from 'pg';
import { getDb } from '../db/db.js';
import { CHAT_PROMPTS } from './promptGuidance/chat.js';
import { CHAT_TOOLS_PROMPTS } from './promptGuidance/chatTools.js';
import { CONTENT_PROMPTS } from './promptGuidance/content.js';
import { PUBLISHING_PROMPTS } from './promptGuidance/publishing.js';
import { DESIGNS_PROMPTS } from './promptGuidance/designs.js';
import { WORK_PROMPTS } from './promptGuidance/work.js';
import { OPERATIONS_PROMPTS } from './promptGuidance/operations.js';
import { WEB_PROMPTS } from './promptGuidance/web.js';

export const DEFAULT_SHORT_SOCIAL_GUIDANCE = 'Give it a light personal twist: plain-speaking, pragmatic enterprise-IT judgement, mildly sceptical of hype, with occasional understated wit.';

export const OPERATIONAL_GUIDANCE = [
  {
    id: 'discover-picks',
    name: 'Discover posting picks',
    agent: 'argus',
    defaultGuidance: 'Choose timely, credible articles where the user has a distinct practitioner view. Avoid near-duplicate stories. The angle should express their point of view, not summarise the article.',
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
    defaultGuidance: 'Give each reason in one plain UK English sentence, at most 30 words, naming the measure it moves and why this week. Never start with "This move". Write message drafts in the user\'s voice: warm, brief, specific UK English.',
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
    defaultGuidance: "Write each promise follow-up in the user's voice: warm, brief, UK English. For the user's promise, suggest a message delivering or confirming it; for theirs, a light check-in.",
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
  // The wording of these lives only in the guidance fields (seeded by migration 201); there is no built-in copy.
  { id: 'script-writing', name: 'Script writing', agent: 'athena', defaultGuidance: '' },
  { id: 'script-advice', name: 'Script advice', agent: 'athena', defaultGuidance: '' },
  { id: 'presentation-script-playbook', name: 'Presentation script playbook', agent: 'athena', defaultGuidance: '' },
  { id: 'note-edit-consistency', name: 'Think note edit consistency', agent: 'momus', defaultGuidance: '' },
  { id: 'script-edit-quality-reviewer', name: 'Script edit quality reviewer', agent: 'momus', defaultGuidance: '' },
  { id: 'content-quality-review-repair', name: 'Content quality review repair', agent: 'athena', defaultGuidance: '' },
  { id: 'script-length-completion', name: 'Script length completion', agent: 'athena', defaultGuidance: '' },
  { id: 'content-quality-review', name: 'Content quality review', agent: 'momus', defaultGuidance: '' },
  { id: 'content-quality-reviewer', name: 'Content quality reviewer: role and verdict', agent: 'momus', defaultGuidance: '' },
  // Owner-specific background: kept only in the running instance's guidance, never in code.
  { id: 'owner-professional-profile', name: 'Owner professional background (blog author context)', agent: 'athena', defaultGuidance: '' },
  { id: 'cfp-speaker-profile', name: 'CFP relevance: the speaker profile calls for papers are scored against', agent: 'athena', defaultGuidance: '' },
  // Every other model prompt: wording seeded by migration, no copy in code.
  ...CHAT_PROMPTS,
  ...CHAT_TOOLS_PROMPTS,
  ...CONTENT_PROMPTS,
  ...PUBLISHING_PROMPTS,
  ...DESIGNS_PROMPTS,
  ...WORK_PROMPTS,
  ...OPERATIONS_PROMPTS,
  ...WEB_PROMPTS,
] as const;

export type OperationalGuidanceId = (typeof OPERATIONAL_GUIDANCE)[number]['id'];

export function operationalGuidance(value: unknown): (typeof OPERATIONAL_GUIDANCE)[number] | undefined {
  return OPERATIONAL_GUIDANCE.find(item => item.id === value);
}

export async function effectiveOperationalGuidance(db: Pool | PoolClient, id: OperationalGuidanceId): Promise<string> {
  const definition = operationalGuidance(id);
  if (!definition) throw new Error('Unknown operational guidance.');
  const { rows } = await db.query<{ content: string }>(`SELECT content FROM athena_memories
    WHERE kind='instruction' AND status='active' AND scope_type='feature' AND scope_value=$1
    ORDER BY created_at, id`, [id]);
  return rows.length ? rows.map(row => row.content).join('\n') : definition.defaultGuidance;
}

/**
 * The wording of a model prompt, read from its feature guidance every time it is used.
 * {{name}} placeholders are filled from vars; unknown placeholders are left as written.
 */
export async function promptGuidance(id: OperationalGuidanceId, vars: Readonly<Record<string, string | number>> = {}, db: Pool | PoolClient = getDb()): Promise<string> {
  // Editable wording only: callers append their own code-owned output contract, so empty or
  // unreadable guidance, or an unknown placeholder, must never stop the task.
  let text: string;
  try { text = (await effectiveOperationalGuidance(db, id)).trim(); }
  catch (error) {
    console.warn(`[prompt-guidance] ${id} unreadable; using its default: ${error instanceof Error ? error.message : String(error)}`);
    text = (operationalGuidance(id)?.defaultGuidance ?? '').trim();
  }
  return text.replace(/\{\{(\w+)\}\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match);
}
