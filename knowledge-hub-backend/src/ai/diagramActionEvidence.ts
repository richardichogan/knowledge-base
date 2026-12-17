import type { Pool } from 'pg';
import { env } from '../config/env.js';

export interface DiagramReceipt {
  tool: string; targetId: string; revision: number; warnings: string[];
}
export interface DiagramActionEvidence { saved: boolean; queued: boolean; receipts?: DiagramReceipt[] }

export function diagramReceipt(name: string, value: unknown): DiagramReceipt | null {
  if (!['create_diagram', 'update_diagram', 'apply_diagram_candidate'].includes(name)
    || !value || typeof value !== 'object' || 'error' in value || !('success' in value) || value.success !== true
    || !('diagram' in value) || !value.diagram || typeof value.diagram !== 'object') return null;
  const diagram = value.diagram;
  if (!('id' in diagram) || typeof diagram.id !== 'string'
    || !('revision' in diagram) || typeof diagram.revision !== 'number' || !Number.isSafeInteger(diagram.revision) || diagram.revision < 0) return null;
  return { tool: name, targetId: diagram.id, revision: diagram.revision,
    warnings: 'problems' in value && Array.isArray(value.problems) ? value.problems.filter((v): v is string => typeof v === 'string') : [] };
}

export function recordDiagramAction(evidence: DiagramActionEvidence, name: string, result: unknown, specialist?: unknown): void {
  if (!result || typeof result !== 'object' || 'error' in result) return;
  const receipt = diagramReceipt(name, result);
  if (receipt) {
    evidence.saved = true;
    (evidence.receipts ??= []).push(receipt);
  }
  if (name === 'hand_off_to_specialist' && specialist === 'daedalus' && 'status' in result
    && (result.status === 'started' || result.status === 'already_running')) evidence.queued = true;
}

export async function previousDiagramReceipt(db: Pool, sessionId: string | undefined, targetId: string | undefined): Promise<DiagramReceipt | null> {
  if (!sessionId || !targetId) return null;
  const { rows } = await db.query<{ name: string; content: string; current_revision: number }>(`SELECT
    e.payload->>'name' AS name,e.payload->>'content' AS content,d.revision AS current_revision
    FROM ai_turn_traces t JOIN ai_turn_trace_events e ON e.trace_id=t.id
    JOIN canvas_diagrams d ON d.canvas_id=$2::uuid
    JOIN canvases c ON c.id=d.canvas_id AND c.deleted_at IS NULL
    WHERE t.session_id=$1::uuid AND t.expires_at>NOW() AND t.status<>'running'
      AND t.environment=$3 AND e.kind='tool.result'
      AND e.payload->>'name' IN ('create_diagram','update_diagram','apply_diagram_candidate')
    ORDER BY t.started_at DESC,e.sequence DESC LIMIT 10`, [sessionId, targetId, env.isDevelopment ? 'dev' : 'prod']);
  for (const row of rows) {
    const receipt = diagramReceipt(row.name, JSON.parse(row.content));
    if (receipt?.targetId === targetId) return receipt.revision === row.current_revision ? receipt : null;
  }
  return null;
}

export function deniesDiagramSave(reply: string): boolean {
  return /\bI\s+(?:have\s+not|haven['’]t|did\s+not|didn['’]t)\s+(?:actually\s+)?(?:done\s+it|(?:saved|changed|updated|redrawn|modified)\b[^.!?\n]{0,80}\b(?:diagram|canvas))\b/i.test(reply);
}

// "complete" is a verb here, never the adjective: "I cannot give a complete critique" reports unfinished reading, not a refused action.
const ACTION_VERBS = 'edit|mutate|modify|write|add|create|save|update|make|log|record|capture|schedule|book|send|post|publish|delete|remove|move|attach|set\\s+up|put|file|draft|assign|(?<!\\b(?:a|the|any|more|fully)\\s)complete|close|snooze|rename|tag|link';
const DENIES_ACTION = new RegExp(
  `\\b(?:I\\s+(?:can['’]t|cannot|can\\s+not|couldn['’]t|could\\s+not|am\\s+(?:unable|not\\s+able)\\s+to|['’]m\\s+(?:unable|not\\s+able)\\s+to)\\b[^.!?\\n]{0,100}\\b(?:${ACTION_VERBS}|write\\s+tool)`
  + `|I\\s+(?:do\\s+not\\s+have|don['’]t\\s+have|have\\s+no)\\s+(?:the\\s+|a\\s+|any\\s+)?(?:ability|access|tool|capability|permission|way)s?\\b[^.!?\\n]{0,60}\\b(?:${ACTION_VERBS}|write)`
  + '|(?:edit(?:ing)?|write|mutation|creation|saving|task|note|planning|plan)[-\\s]+(?:tool|capability|function|access)s?\\b[^.!?\\n]{0,65}\\b(?:unavailable|not\\s+available|isn[\'’]t\\s+available|aren[\'’]t\\s+available|not\\s+(?:loaded|enabled|exposed))'
  + '|\\b(?:tool|capability|function)s?\\b[^.!?\\n]{0,40}\\b(?:isn[\'’]t|is\\s+not|aren[\'’]t|are\\s+not)\\s+(?:available|loaded|enabled|exposed)\\s+(?:here|to\\s+me|in\\s+this|from\\s+this|right\\s+now)'
  + '|\\bfrom\\s+this\\s+(?:turn|chat|conversation|context)\\b[^.!?\\n]{0,40}\\b(?:can[\'’]t|cannot|unable|not\\s+able))\\b', 'i');

/** A reply that says Athena cannot carry out an action (add a task, save a note, edit…) or that a tool is unavailable. */
export function deniesEditingCapability(reply: string): boolean {
  return DENIES_ACTION.test(reply);
}

/** Write tools a refusal is about, so the correction round has them loaded rather than only loadable. */
export function deniedWriteTools(reply: string): string[] {
  const tools: string[] = [];
  if (/\btasks?\b|\bplan\b|\bto-?dos?\b|\bfollow[- ]?ups?\b/i.test(reply)) tools.push('create_task', 'update_task');
  if (/\bnotes?\b|\breflection\b|\bdraft\b|\bdocument\b|\bthink\b/i.test(reply)) tools.push('create_note_draft', 'update_note');
  if (/\bagenda\b|\braise\s+(?:it|this)\s+with\b/i.test(reply)) tools.push('manage_person_agenda');
  return tools;
}

export function unconfirmedDiagramClaim(reply: string, evidence: DiagramActionEvidence): boolean {
  if (evidence.saved) return false;
  return /\b(?:I(?:'ve|’ve| have)?\s+(?:(?:now|successfully)\s+)?(?:redrawn|drawn|recreated|re-created|rebuilt)|I(?:'ve|’ve| have)?\s+(?:(?:now|successfully)\s+)?(?:updated|changed|renamed|saved|applied)\b[^.!?\n]{0,100}\b(?:diagram|canvas|drawing)|(?:the|your|saved)\s+diagram\s+(?:has\s+been|is\s+now)\s+(?:redrawn|updated|saved|changed|renamed|rebuilt))\b/i.test(reply);
}
