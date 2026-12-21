import type { Pool, PoolClient } from 'pg';
import { promptGuidance } from '../ai/operationalGuidance.js';

export const WORKFORCE_DEFINITION_VERSION = 'imagine-workforce-specification-v1';
export const WORKFORCE_DEFINITION_MARKER = `Specification contract: ${WORKFORCE_DEFINITION_VERSION}`;
export const WORKFORCE_DEFINITION_AREAS = [
  'Member properties', 'Governance and refusal rules', 'Orchestration and handoffs',
  'Hierarchy', 'Ownership', 'Observability definitions', 'Dependencies and composition',
  'Design-time coverage and maturity', 'Evaluation definitions',
] as const;

/**
 * What a Design scoped to an undeployed Imagine workforce blueprint may and may not cover, read from the
 * design-workforce-definition-boundary guidance every time it is used; '' when that guidance is empty.
 */
export async function workforceDefinitionBoundary(db?: Pool | PoolClient): Promise<string> {
  return promptGuidance('design-workforce-definition-boundary', {}, db);
}