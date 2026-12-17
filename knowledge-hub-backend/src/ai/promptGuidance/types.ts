import type { RoleId } from '../../agents/workforce/contracts.js';

/**
 * A model prompt whose wording lives only in feature guidance (athena_memories, scope_type 'feature'),
 * seeded by a migration and edited on the Agents page. The code holds no copy: defaultGuidance is always ''.
 */
export interface PromptGuidanceDefinition {
  readonly id: string;
  readonly name: string;
  readonly agent: RoleId;
  readonly defaultGuidance: '';
}
