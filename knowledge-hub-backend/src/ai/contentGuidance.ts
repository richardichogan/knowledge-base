import type { Pool } from 'pg';
import { promptGuidance, type OperationalGuidanceId } from './operationalGuidance.js';

/**
 * Editable writing direction for a content task. It never throws: when the guidance is empty or cannot be read,
 * the task still runs on its code-owned contract alone.
 */
export async function contentGuidance(id: OperationalGuidanceId, db?: Pool): Promise<string> {
  try {
    return await promptGuidance(id, {}, db);
  } catch (error) {
    console.warn(`[content-guidance] ${id} unavailable: ${error instanceof Error ? error.message : String(error)}`);
    return '';
  }
}

/** Joins editable guidance and code-owned contract text, dropping empty parts. */
export const composePrompt = (...parts: string[]): string => parts.filter(part => part.trim() !== '').join('\n');
