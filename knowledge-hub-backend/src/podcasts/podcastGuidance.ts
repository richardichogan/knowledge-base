import type { Pool } from 'pg';
import { promptGuidance, type OperationalGuidanceId } from '../ai/operationalGuidance.js';
import { AiError } from '../types/errors.js';

export async function requiredPodcastGuidance(db: Pool, id: OperationalGuidanceId, vars: Readonly<Record<string, string | number>> = {}): Promise<string> {
  const guidance = await promptGuidance(id, vars, db);
  if (!guidance) throw new AiError(`Podcast guidance "${id}" is unavailable.`);
  return guidance;
}
