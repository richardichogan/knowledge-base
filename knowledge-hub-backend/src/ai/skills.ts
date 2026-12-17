import type { Pool, PoolClient } from 'pg';
import { NotFoundError, ValidationError } from '../types/errors.js';
import { createMemory, listMemories, type AthenaMemory } from './athenaMemory.js';
import { withMemoryCreation } from './memoryLeases.js';
import { parseSkillConfig, type SkillConfig } from './skillConfig.js';

const MAX_SKILL_ID_CHARS = 80;

export interface Skill {
  id: string;
  memoryId: string;
  revision: number;
  status: AthenaMemory['status'];
  config: SkillConfig;
}

function fromMemory(memory: AthenaMemory): Skill {
  if (!memory.scopeValue) throw new ValidationError('A skill is missing its identifier.');
  const config = parseSkillConfig(memory.content);
  if (memory.scopeValue === 'imagine-demo-brief' && !config.contract) throw new ValidationError('The IMAGINE skill is missing its output contract.');
  return { id: memory.scopeValue, memoryId: memory.id, revision: memory.revision, status: memory.status, config };
}

export async function listSkills(db: Pool | PoolClient): Promise<Skill[]> {
  return (await listMemories(db)).filter(item => item.scopeType === 'skill').map(fromMemory)
    .sort((a, b) => a.config.name.localeCompare(b.config.name));
}

export async function getSkill(db: Pool | PoolClient, id: string): Promise<Skill> {
  const skill = (await listSkills(db)).find(item => item.id === id);
  if (!skill) throw new NotFoundError('Skill');
  return skill;
}

export async function createSkill(db: Pool, id: string, value: unknown): Promise<Skill> {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || id.length > MAX_SKILL_ID_CHARS) throw new ValidationError('Use a lowercase skill ID with letters, numbers and hyphens.');
  const content = JSON.stringify(parseSkillConfig(JSON.stringify(value)));
  return withMemoryCreation(db, async client => {
    if ((await listSkills(client)).some(skill => skill.id === id)) throw new ValidationError('This skill ID already exists.');
    return fromMemory(await createMemory(client, { kind: 'instruction', content, scopeType: 'skill', scopeValue: id, origin: 'manual' }));
  });
}
