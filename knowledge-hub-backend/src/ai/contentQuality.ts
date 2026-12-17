import { getFoundryClient, type LlmJsonSchema } from './foundryClient.js';
import { withAiStage } from './aiWorkflow.js';
import { editorialAgent } from '../agents/agentIdentity.js';
import { AiError } from '../types/errors.js';
import type { ConversationMessage } from '../types/aiContext.js';
import { dialogueRequestText } from './dialoguePolicy.js';
import { promptGuidance } from './operationalGuidance.js';
import { getDb } from '../db/db.js';

const REVIEW_TOKENS = 2_500;

/**
 * Content Athena creates (notes, scripts, Outputs, drafts) is reviewed against the user's brief before it is delivered.
 * requestsMissingInput marks a reply that asks for something the piece cannot be written without instead of attempting it.
 */
export interface QualityVerdict { pass: boolean; findings: string[]; requestsMissingInput: boolean }

export interface QualityReviewInput {
  kind: string;
  content: string;
  request: string;
  history: readonly ConversationMessage[];
  scriptEdit?: {
    scope: 'full' | 'changed-sections';
    changedContent?: unknown;
    previousSections?: unknown;
    previousFindings: string[];
  };
  rules?: string;
  evidence?: string;
  signal?: AbortSignal | undefined;
}

const BRIEF_CHARS = 30_000;
const CONTENT_CHARS = 120_000;
const EVIDENCE_CHARS = 40_000;

/** Any written content, however short, is reviewed; only an edit that adds no words (a pure deletion) is not new content. */
export const hasWrittenContent = (text: string): boolean => /\S/.test(text);

/** The user's own words in this conversation, newest last: the brief the content is judged against. */
export function conversationBrief(history: readonly ConversationMessage[], request: string): string[] {
  const turns = [...history.filter(message => message.role === 'user').map(message => dialogueRequestText(message.content)), dialogueRequestText(request)]
    .map(text => text.trim()).filter(Boolean);
  const kept: string[] = [];
  let total = 0;
  for (const turn of turns.reverse()) {
    if (total + turn.length > BRIEF_CHARS && kept.length) break;
    kept.unshift(turn.slice(0, BRIEF_CHARS));
    total += turn.length;
  }
  return kept;
}

const SCHEMA: LlmJsonSchema = { name: 'content_quality_review', schema: { type: 'object', additionalProperties: false,
  required: ['pass', 'findings', 'requestsMissingInput'], properties: {
    pass: { type: 'boolean' }, findings: { type: 'array', items: { type: 'string' } }, requestsMissingInput: { type: 'boolean' },
  } } };

/** Reviews the content, retrying once if the reviewer itself fails; throws if no verdict could be obtained. */
export async function reviewContentQuality(input: QualityReviewInput): Promise<QualityVerdict> {
  try {
    return await runQualityReview(input);
  } catch (error) {
    if (input.signal?.aborted) throw error;
    return runQualityReview(input);
  }
}

async function runQualityReview(input: QualityReviewInput): Promise<QualityVerdict> {
  // Empty criteria still leave the brief, rules and evidence to review against.
  const [role, criteria] = await Promise.all([
    promptGuidance(input.scriptEdit ? 'script-edit-quality-reviewer' : 'content-quality-reviewer', {}, getDb()),
    input.scriptEdit ? Promise.resolve('') : promptGuidance('content-quality-review', {}, getDb()),
  ]);
  if (input.scriptEdit && !role.trim()) throw new AiError('Script edit review guidance is unavailable.');
  if (input.scriptEdit && input.content.length > CONTENT_CHARS) throw new AiError('The Script edit exceeds the review limit.');
  const payload = {
    criteria,
    kind: input.kind,
    brief: conversationBrief(input.history, input.request),
    ...(input.scriptEdit && { scriptEdit: input.scriptEdit }),
    rules: input.rules ?? '',
    evidence: (input.evidence ?? '').slice(-EVIDENCE_CHARS),
    content: input.content.slice(0, CONTENT_CHARS),
    ...(input.content.length > CONTENT_CHARS && { note: 'Content truncated for review; judge only what is supplied.' }),
  };
  return editorialAgent.run('momus', () => withAiStage('momus:content-quality-review', async () => {
    input.signal?.throwIfAborted();
    const raw = await getFoundryClient('discover-editorial').chat('standard', [
      ...(role ? [{ role: 'system' as const, content: role }] : []),
      { role: 'user', content: JSON.stringify(payload) },
    ], REVIEW_TOKENS, undefined, input.signal, SCHEMA);
    let result: unknown;
    try { result = JSON.parse(raw); } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      throw new AiError('The quality reviewer returned an unreadable review.');
    }
    const value = result as { pass?: unknown; findings?: unknown; requestsMissingInput?: unknown };
    if (typeof value?.pass !== 'boolean' || !Array.isArray(value.findings)) throw new AiError('The quality reviewer returned an incomplete review.');
    if (input.scriptEdit && (typeof value.requestsMissingInput !== 'boolean'
      || value.findings.some(item => typeof item !== 'string' || !item.trim()) || value.requestsMissingInput && value.pass)) {
      throw new AiError('The Script reviewer returned an inconsistent verdict.');
    }
    const findings = value.findings.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map(item => item.trim());
    const pass = value.pass && findings.length === 0;
    return { pass, findings: pass ? [] : findings.length ? findings : ['The reviewer rejected the content without a specific finding; check it against every part of the brief.'],
      requestsMissingInput: value.requestsMissingInput === true };
  }));
}

export function qualityFindingsText(findings: readonly string[]): string {
  return findings.map((finding, index) => `${index + 1}. ${finding}`).join('\n');
}
