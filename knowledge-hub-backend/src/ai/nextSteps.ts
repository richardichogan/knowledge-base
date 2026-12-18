/**
 * ai/nextSteps.ts — 2–3 short next steps suggested after a reply, shown as
 * buttons; clicking one sends it as the user's next message. A small, fast model
 * call; never holds a reply up for long.
 */
import { getFoundryClient } from './foundryClient.js';
import { promptGuidance, type OperationalGuidanceId } from './operationalGuidance.js';

/** Each persona's typical next steps are editable guidance. */
const PERSONA_HINT_IDS: Record<string, OperationalGuidanceId> = {
  demo_designer: 'next-steps-demo-designer',
  web_designer: 'next-steps-web-designer',
  podcast_prep: 'next-steps-podcast-prep',
  podcast_show_notes: 'next-steps-podcast-show-notes',
  blog_post: 'next-steps-blog-post',
  brainstorming: 'next-steps-brainstorming',
};

const TIMEOUT_MS = 6_000;
const NEXT_STEPS_TOKENS = 200;
const USER_MESSAGE_CHARS = 1_500;
const REPLY_CHARS = 4_000;

export async function suggestNextSteps(persona: string, userMessage: string, reply: string, signal?: AbortSignal): Promise<string[]> {
  const hintId = PERSONA_HINT_IDS[persona];
  const [direction, hint] = await Promise.all([
    promptGuidance('next-steps-suggestions'),
    hintId !== undefined ? promptGuidance(hintId) : Promise.resolve(''),
  ]);
  const call = getFoundryClient('next-steps').chat('standard', [
    {
      role: 'system',
      content: [
        direction,
        hint,
        'Return ONLY a JSON array of strings. If the reply needs no follow-up (small talk, a simple fact), return [].',
      ].filter(Boolean).join('\n'),
    },
    { role: 'user', content: `User: ${userMessage.slice(0, USER_MESSAGE_CHARS)}\n\nAthena: ${reply.slice(0, REPLY_CHARS)}` },
  ], NEXT_STEPS_TOKENS, TIMEOUT_MS, signal);
  try {
    const raw = await call;
    const json = raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1);
    const steps = JSON.parse(json) as unknown;
    return Array.isArray(steps)
      ? steps.filter((s): s is string => typeof s === 'string' && s.trim() !== '').map((s) => s.trim().slice(0, 80)).slice(0, 3)
      : [];
  } catch {
    return [];
  }
}
