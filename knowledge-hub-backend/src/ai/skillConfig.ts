import { ValidationError } from '../types/errors.js';

export interface SkillContract {
  template: string;
  buildInstruction: string;
  headings: string[];
  tableRows: string[];
}

export interface SkillConfig {
  name: string;
  description: string;
  instructions: string;
  persona: string | null;
  personaDefault: boolean;
  automatic: boolean;
  contract?: SkillContract;
}

const SKILL_LIMIT = { config: 200_000, name: 120, description: 1_000, instructions: 100_000 };

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every(item => typeof item === 'string' && item.trim());
}

export function parseSkillConfig(content: string): SkillConfig {
  if (content.length > SKILL_LIMIT.config) throw new ValidationError('Skill configuration exceeds the 200,000 character limit.');
  let value: unknown;
  try { value = JSON.parse(content); }
  catch { throw new ValidationError('Skill configuration must be valid JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('Invalid skill configuration.');
  const item = value as Record<string, unknown>;
  if (typeof item['name'] !== 'string' || !item['name'].trim() || item['name'].length > SKILL_LIMIT.name
    || typeof item['description'] !== 'string' || !item['description'].trim() || item['description'].length > SKILL_LIMIT.description
    || typeof item['instructions'] !== 'string' || !item['instructions'].trim() || item['instructions'].length > SKILL_LIMIT.instructions
    || (item['persona'] !== null && typeof item['persona'] !== 'string')
    || typeof item['personaDefault'] !== 'boolean'
    || typeof item['automatic'] !== 'boolean') throw new ValidationError('A skill needs a name, description, instructions, persona and automatic setting.');
  if (item['personaDefault'] && !item['persona']) throw new ValidationError('Choose an associated persona for a default skill.');
  let contract: SkillContract | undefined;
  if (item['contract'] !== undefined) {
    const raw = item['contract'];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ValidationError('Invalid skill output contract.');
    const c = raw as Record<string, unknown>;
    if (typeof c['template'] !== 'string' || !c['template'].trim()
      || !c['template'].includes('## Build instruction')
      || typeof c['buildInstruction'] !== 'string' || !c['buildInstruction'].trim()
      || !isTextList(c['headings']) || !isTextList(c['tableRows'])) {
      throw new ValidationError('The skill output contract needs a template, build instruction, headings and table rows.');
    }

    contract = { template: c['template'], buildInstruction: c['buildInstruction'], headings: c['headings'], tableRows: c['tableRows'] };
    const buildIndex = contract.template.indexOf('## Build instruction');
    if (contract.template.slice(buildIndex + '## Build instruction'.length).trim() !== contract.buildInstruction.trim()) {
      throw new ValidationError('The template and configured build instruction must match.');
    }
    let previous = -1;
    for (const [index, heading] of contract.headings.entries()) {
      const position = contract.template.indexOf(`## ${index + 1}. ${heading}`);
      if (position <= previous || position >= buildIndex) throw new ValidationError(`The template must contain required section ${index + 1} in order.`);
      previous = position;
    }
    const normalizeRow = (row: string): string => row.replace(/\s*\|\s*/g, '|').trim();
    const rows = contract.template.split('\n').filter(line => line.trim().startsWith('|')).map(normalizeRow);
    if (contract.tableRows.some(row => !rows.some(line => line.startsWith(normalizeRow(row))))) {
      throw new ValidationError('The template must contain every required table row.');
    }
  }

  const config: SkillConfig = {
    name: item['name'].trim(), description: item['description'].trim(),
    instructions: item['instructions'], persona: item['persona'], personaDefault: item['personaDefault'], automatic: item['automatic'],
    ...(contract ? { contract } : {}),
  };
  if (skillInstructions(config).length > SKILL_LIMIT.instructions) throw new ValidationError('Skill instructions and template exceed the 100,000 character limit.');
  return config;
}

export function skillTemplate(contract: SkillContract): string {
  const index = contract.template.indexOf('## Build instruction');
  if (index < 0) throw new ValidationError('The template must include a Build instruction section.');
  return `${contract.template.slice(0, index)}## Build instruction\n\n${contract.buildInstruction}`;
}

export function skillInstructions(config: SkillConfig): string {
  return config.contract ? `${config.instructions}\n\nRequired brief template:\n${skillTemplate(config.contract)}` : config.instructions;
}
