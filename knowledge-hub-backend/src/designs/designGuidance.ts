import type { Pool, PoolClient } from 'pg';
import { promptGuidance, type OperationalGuidanceId } from '../ai/operationalGuidance.js';
import { AiError } from '../types/errors.js';

export async function requiredDesignGuidance(id: OperationalGuidanceId, db?: Pool | PoolClient): Promise<string> {
  const guidance = await promptGuidance(id, {}, db);
  if (!guidance) throw new AiError(`Design guidance "${id}" is unavailable. No unchecked Design output was saved.`);
  return guidance;
}
