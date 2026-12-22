import type { Pool } from 'pg';
import { getDb } from '../db/db.js';
import type { AgentId } from '../agents/agentIdentity.js';
import { savedGuidanceFraming } from './athenaMemory.js';

const MAX_LESSONS_IN_PROMPT = 30;

async function lessonsFor(db: Pool, agent: string): Promise<string[]> {
  const { rows } = await db.query<{ id: string; content: string }>(
    `SELECT id::text, content FROM athena_memories
      WHERE status = 'active' AND kind = 'instruction' AND scope_type = 'agent' AND scope_value = $1
      ORDER BY created_at DESC LIMIT $2`, [agent, MAX_LESSONS_IN_PROMPT]);
  if (rows.length > 0) {
    void db.query('UPDATE athena_memories SET last_applied_at = NOW() WHERE id::text = ANY($1::text[])', [rows.map(r => r.id)])
      .catch(() => undefined);
  }
  return rows.map(r => r.content);
}

/** Saved rules, facts and approved lessons for a named agent. */
export async function agentLessonsBlock(agent: AgentId | undefined, database?: Pool): Promise<string> {
  if (agent === undefined || agent === 'system') return '';
  const db = database ?? getDb();
  const { rows } = await db.query<{ kind: 'rule' | 'memory'; content: string }>(
    `SELECT kind, content FROM athena_memories
      WHERE status = 'active'
        AND ((kind = 'rule' AND (scope_type = 'global' OR (scope_type = 'agent' AND scope_value = $1)))
          OR (kind = 'memory' AND scope_type = 'agent' AND scope_value = $1))
      ORDER BY created_at DESC`, [agent],
  );
  const rules = rows.filter(row => row.kind === 'rule');
  const memories = rows.filter(row => row.kind === 'memory');
  let lessons: string[] = [];
  try {
    lessons = await lessonsFor(db, agent);
  } catch (error) {
    console.warn('[agent-lessons] Lessons unavailable for this call:', error instanceof Error ? error.message : String(error));
  }
  if (rules.length === 0 && memories.length === 0 && lessons.length === 0) return '';
  const lead = await savedGuidanceFraming(db);
  return [
    ...(rules.length === 0 ? [] : ['## Mandatory user rules', ...lead('rules'), ...rules.map(rule => `- ${rule.content}`)]),
    ...(memories.length === 0 ? [] : ['## Saved memory', ...lead('memory'), ...memories.map(memory => `- ${memory.content}`)]),
    ...(lessons.length === 0 ? [] : ['## Lessons the user approved from reviewing your earlier work', ...lead('lessons'),
      ...lessons.map(l => `- ${l}`)]),
  ].join('\n');
}
