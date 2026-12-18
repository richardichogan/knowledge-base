import { getFoundryClient } from '../ai/foundryClient.js';
import { withAiStage } from '../ai/aiWorkflow.js';
import { ValidationError } from '../types/errors.js';
import { promptGuidance } from '../ai/operationalGuidance.js';
import {
  WORKFORCE_DEFINITION_AREAS,
  WORKFORCE_DEFINITION_MARKER,
} from './workforceDefinitionScope.js';

const SPEC_LIMITS = { minSectionChars: 40, tokens: 24_000, timeoutMs: 270_000 };

const MAX_SOURCE_CHARS = 40_000;
const MAX_SECTION_CHARS = 8_000;
const MAX_SPECIFICATION_CHARS = 50_000;
const MAX_CONFIRMED_DECISIONS = 12;
const MAX_CONFIRMED_DECISION_CHARS = 1_000;
const MAX_CONFIRMED_DECISIONS_TOTAL_CHARS = 5_000;
export const WORKFORCE_SPECIFICATION_STYLE_VERSION = 'concise-definition-v2';

const areaProperties = Object.fromEntries(WORKFORCE_DEFINITION_AREAS.map(area => [area, {
  type: 'string',
  minLength: 40,
  maxLength: MAX_SECTION_CHARS,
}]));

export const WORKFORCE_SPECIFICATION_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    sections: {
      type: 'object',
      additionalProperties: false,
      properties: areaProperties,
      required: [...WORKFORCE_DEFINITION_AREAS],
    },
  },
  required: ['sections'],
};

export function validateWorkforceSpecificationMarkdown(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > MAX_SPECIFICATION_CHARS
    || !raw.includes(WORKFORCE_DEFINITION_MARKER)) {
    throw new ValidationError('The retained workforce specification checkpoint is invalid.');
  }
  const headings = [...raw.matchAll(/^## (.+)$/gm)].map(match => match[1]);
  if (headings.length !== WORKFORCE_DEFINITION_AREAS.length
    || WORKFORCE_DEFINITION_AREAS.some(area => headings.filter(heading => heading === area).length !== 1)) {
    throw new ValidationError('The retained workforce specification checkpoint does not contain the complete definition contract.');
  }
  return raw;
}

export function validateConfirmedDecisions(raw: unknown): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length > MAX_CONFIRMED_DECISIONS) {
    throw new ValidationError(`Provide at most ${MAX_CONFIRMED_DECISIONS} confirmed workforce decisions.`);
  }
  const decisions = raw.map((value: unknown) => {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > MAX_CONFIRMED_DECISION_CHARS) {
      throw new ValidationError(`Each confirmed workforce decision must be a non-empty string of at most ${MAX_CONFIRMED_DECISION_CHARS} characters.`);
    }
    return value.trim();
  });
  if (decisions.reduce((total, item) => total + item.length, 0) > MAX_CONFIRMED_DECISIONS_TOTAL_CHARS) {
    throw new ValidationError(`Confirmed workforce decisions must total at most ${MAX_CONFIRMED_DECISIONS_TOTAL_CHARS} characters.`);
  }
  return decisions;
}

// The task and writing direction are editable guidance ('workforce-specification-task', 'workforce-specification-writing');
// the output contract and the scope/safety boundary stay in code.
const WORKFORCE_SPECIFICATION_CONTRACT = `Return JSON matching the supplied schema. The server authors the title, scope marker, boundary, source links and exact section headings; return only substantive section bodies, each within its schema length limit, finishing every member and sentence.`;
const WORKFORCE_SPECIFICATION_SCOPE = `Use only the nine requested areas. Do not produce a full demo or software specification, deployment/build instructions, runtime implementation, generated telemetry, execution results, synthetic records, UI/channel implementation or claims that runtime controls are enforced. Proposed tools, services and data integrations are design definitions, not connected or provisioned resources. Human approval remains authoritative for consequential actions.`;

export function renderWorkforceSpecification(
  raw: unknown,
  input: { title: string; designId: string; useCaseId: string; useCaseTitle: string },
): string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ValidationError('The workforce specification response is invalid. No document was saved.');
  }
  const response = raw as Record<string, unknown>;
  const sections = response['sections'];
  if (Object.keys(response).length !== 1 || !sections || typeof sections !== 'object' || Array.isArray(sections)) {
    throw new ValidationError('The workforce specification response must contain only the requested sections. No document was saved.');
  }
  const sectionValues = sections as Record<string, unknown>;
  if (Object.keys(sectionValues).length !== WORKFORCE_DEFINITION_AREAS.length
    || WORKFORCE_DEFINITION_AREAS.some(area => typeof sectionValues[area] !== 'string'
      || sectionValues[area].trim().length < SPEC_LIMITS.minSectionChars
      || sectionValues[area].length > MAX_SECTION_CHARS)) {
    throw new ValidationError('The workforce specification is incomplete or exceeds its section limits. No document was saved.');
  }
  const areaText = WORKFORCE_DEFINITION_AREAS
    .map(area => `## ${area}\n\n${(sectionValues[area] as string).trim()}`).join('\n\n');
  const markdown = [
    `# Workforce Specification: ${input.title}`,
    WORKFORCE_DEFINITION_MARKER,
    'Define an undeployed Imagine workforce: its members, evidence, handoffs, human decisions and acceptance cases. This document does not authorise deployment, execution, evaluation runs or demo creation.',
    `Source Use Case: [${input.useCaseTitle}](/think?noteId=${encodeURIComponent(input.useCaseId)})`,
    `Design: [${input.title}](/think?design=${encodeURIComponent(input.designId)})`,
    areaText,
  ].join('\n\n');
  if (markdown.length > MAX_SPECIFICATION_CHARS) {
    throw new ValidationError('The workforce specification exceeds its total size limit. No document was saved.');
  }
  return validateWorkforceSpecificationMarkdown(markdown);
}

export async function generateWorkforceSpecification(input: {
  title: string;
  designId: string;
  useCaseId: string;
  useCaseTitle: string;
  useCase: string;
  confirmedDecisions?: readonly string[];
}, signal?: AbortSignal): Promise<string> {
  if (!input.useCase.trim() || input.useCase.length > MAX_SOURCE_CHARS) {
    throw new ValidationError('The authoritative Use Case is empty or exceeds the workforce specification source limit. Nothing was truncated or saved.');
  }
  const confirmedDecisions = validateConfirmedDecisions(input.confirmedDecisions);
  const user = JSON.stringify({
    title: input.title,
    useCase: { title: input.useCaseTitle, markdown: input.useCase },
    ...(confirmedDecisions?.length ? { confirmedDecisions } : {}),
  });
  signal?.throwIfAborted();
  const task = await promptGuidance('workforce-specification-task');
  const direction = await promptGuidance('workforce-specification-writing');
  const raw = await withAiStage('workforce-specification', () => getFoundryClient('use-case-spec').chatBulk([
    { role: 'system', content: [task, WORKFORCE_SPECIFICATION_CONTRACT, direction, WORKFORCE_SPECIFICATION_SCOPE].filter(Boolean).join('\n') },
    { role: 'user', content: user },
  ], SPEC_LIMITS.tokens, SPEC_LIMITS.timeoutMs, 'medium', {
    name: 'imagine_workforce_specification',
    schema: WORKFORCE_SPECIFICATION_RESPONSE_SCHEMA,
  }, signal, { requireDedicatedRoute: true }));
  signal?.throwIfAborted();
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch {
    throw new ValidationError('The workforce specification response is not valid JSON. No document was saved.');
  }
  return renderWorkforceSpecification(parsed, input);
}
