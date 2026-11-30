import type { Pool } from 'pg';
import { ValidationError } from '../types/errors.js';
import { listMemories, type AthenaMemory } from '../ai/athenaMemory.js';
import { WORKFORCE_ROLES } from './workforce/contracts.js';
import { capabilitiesFor, resolveAgent } from './agentIdentity.js';
import { listSpecialists } from './registry.js';
import { listJobs } from '../jobs/store.js';
import { OPERATIONAL_GUIDANCE } from '../ai/operationalGuidance.js';

export interface AgentProfile {
  id: string;
  name: string;
  title: string;
  capabilities: readonly string[];
  specialists: Array<{ id: string; name: string; description: string; subjectType: string }>;
  instructions: AthenaMemory[];
  scheduledPrompts: Array<{ id: string; name: string; prompt: string; revision: number; enabled: boolean }>;
  operationalPrompts: Array<{ id: string; name: string; defaultGuidance: string; instructions: AthenaMemory[] }>;
}
export async function readAgents(db: Pool, agentId?: string): Promise<{ agents: AgentProfile[]; note: string }> {
  if (agentId && !WORKFORCE_ROLES.some(role => role.id === agentId)) throw new ValidationError('Unknown Athena agent.');
  const [memories, jobs] = await Promise.all([listMemories(db), listJobs(db)]);
  const roles = WORKFORCE_ROLES.filter(role => agentId === undefined || role.id === agentId);
  return {
    agents: roles.map(role => ({
      ...role,
      capabilities: capabilitiesFor(role.id),
      specialists: listSpecialists().filter(specialist => resolveAgent(specialist.id) === role.id)
        .map(({ id, name, description, subjectType }) => ({ id, name, description, subjectType })),
      instructions: memories.filter(memory => memory.kind === 'instruction' && memory.scopeType === 'agent' && memory.scopeValue === role.id),
      scheduledPrompts: jobs.filter(job => (job.definition.kind === 'prompt' && role.id === 'athena')
        || (job.definition.kind === 'weekly-microsoft' && (role.id === 'argus' || role.id === 'momus')))
        .map(job => ({ id: job.id, name: job.definition.name, prompt: job.definition.prompt, revision: job.revision, enabled: job.enabled })),
      operationalPrompts: OPERATIONAL_GUIDANCE.filter(prompt => prompt.agent === role.id).map(prompt => ({
        id: prompt.id, name: prompt.name, defaultGuidance: prompt.defaultGuidance,
        instructions: memories.filter(memory => memory.kind === 'instruction' && memory.scopeType === 'feature' && memory.scopeValue === prompt.id),
      })),
    })),
    note: 'Agent instructions, scheduled prompts and listed operational guidance use their existing editors. Other code-defined operational prompts are not yet managed. Output contracts and approval safeguards remain in code.',
  };
}
