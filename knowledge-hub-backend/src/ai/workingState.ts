/**
 * ai/workingState.ts — the facts the server holds for this chat turn (the date, the loaded web build, the Decisions
 * panel, background work, running tasks, a verified diagram save and the read record), sent as one JSON object after
 * the chat-working-state guidance. Each fact's wording is a "[when: key]" section of that entry, so it is sent only
 * when the fact is. Design: docs/specs/athena-context-management.md §8 and §11.
 */
import type { Pool } from 'pg';
import type { BackgroundWorkContext } from '../types/aiContext.js';
import type { DecisionsState } from './chatDecisions.js';
import { chatGuidanceSections, type ChatGuidance } from './contextBuilder.js';
import { CONTEXT_LAYER_BUDGETS, type ContextManifest, type ContextPlacement } from './contextManifest.js';
import type { DiagramReceipt } from './diagramActionEvidence.js';
import { textTokens } from './knowledge/reviewContext.js';
import { changedReadItems, loadReadRecord, READ_RECORD_PAGE, type ReadCompleteness, type ReadUnit } from './readRecord.js';
import type { RunningTask } from './turnJobs.js';

export interface ReadRecordFactItem {
  kind: string;
  id: string;
  title?: string;
  projectId?: string;
  completeness: ReadCompleteness;
  unit: ReadUnit;
  amountRead: number | null;
  total: number | null;
  version?: string;
  lastReadAt: string;
  changedSinceRead?: true;
}

/** The chat's read record, most recent first, or why it is missing. */
export type LoadedReadRecord = { total: number; items: ReadRecordFactItem[] } | { unavailable: true };

export interface WorkingFacts {
  /** The current UK date (YYYY-MM-DD). */
  date: string;
  loadedWebBuild?: string | undefined;
  decisions?: DecisionsState | undefined;
  backgroundWork?: BackgroundWorkContext | undefined;
  runningTasks?: readonly RunningTask[] | undefined;
  priorDiagramSave?: DiagramReceipt | null | undefined;
  readRecord?: LoadedReadRecord | undefined;
}

/** The newest page of the chat's read record, with items changed since they were read marked. */
export async function loadReadRecordFact(db: Pool, sessionId: string): Promise<LoadedReadRecord> {
  try {
    const { rows, total } = await loadReadRecord(db, sessionId, { limit: READ_RECORD_PAGE });
    const changed = new Set((await changedReadItems(db, rows)).map((entry) => `${entry.kind}:${entry.id}`));
    return {
      total,
      items: rows.map((entry) => ({
        kind: entry.kind,
        id: entry.id,
        ...(entry.title ? { title: entry.title } : {}),
        ...(entry.projectId ? { projectId: entry.projectId } : {}),
        completeness: entry.completeness,
        unit: entry.unit,
        amountRead: entry.amountRead,
        total: entry.total,
        ...(entry.version ? { version: entry.version } : {}),
        lastReadAt: entry.lastReadAt,
        ...(changed.has(`${entry.kind}:${entry.id}`) ? { changedSinceRead: true as const } : {}),
      })),
    };
  } catch (error) {
    console.error('[read-record] Working state could not load the read record:', error);
    return { unavailable: true };
  }
}

interface WorkingPart { source: string; key: string; value: unknown; wording: string[] }

/**
 * The working-state text for this turn. Read-record items are kept, newest first, while the whole text fits the
 * working layer budget; the rest are counted in notShown.
 */
export function buildWorkingState(facts: WorkingFacts, guidance: ChatGuidance, manifest: ContextManifest | undefined,
  placement: ContextPlacement): string {
  const wording = chatGuidanceSections(guidance, 'chat-working-state');
  const say = (key: string): string[] => {
    const text = wording.get(key);
    return text === undefined ? [] : [text];
  };
  const parts: WorkingPart[] = [{ source: 'date', key: 'date', value: facts.date, wording: say('date') }];
  if (facts.loadedWebBuild !== undefined) {
    parts.push({ source: 'web-build', key: 'loadedWebBuild', value: facts.loadedWebBuild, wording: say('web-build') });
  }
  const decided = facts.decisions?.decided ?? [];
  const open = facts.decisions?.open ?? [];
  const dismissed = facts.decisions?.dismissed ?? [];
  if (decided.length + open.length + dismissed.length > 0) {
    parts.push({ source: 'decisions', key: 'decisions', value: {
      ...(decided.length > 0 && { decided }), ...(open.length > 0 && { open }), ...(dismissed.length > 0 && { dismissed }),
    }, wording: [...say('decisions'), ...(decided.length > 0 ? say('decisions-decided') : []),
      ...(open.length > 0 ? say('decisions-open') : []), ...(dismissed.length > 0 ? say('decisions-dismissed') : [])] });
  }
  if (facts.backgroundWork !== undefined) {
    parts.push({ source: 'background-work', key: 'backgroundWork', value: facts.backgroundWork, wording: say('background-work') });
  }
  if (facts.runningTasks !== undefined && facts.runningTasks.length > 0) {
    const interpretation = guidance['chat-background-tasks']?.trim() ?? '';
    parts.push({ source: 'running-tasks', key: 'runningTasks', value: facts.runningTasks,
      wording: [...say('running-tasks'), ...(interpretation !== '' ? [interpretation] : [])] });
  }
  if (facts.priorDiagramSave) {
    parts.push({ source: 'prior-diagram-save', key: 'priorDiagramSave', value: facts.priorDiagramSave, wording: say('prior-diagram-save') });
  }
  const record = facts.readRecord;
  const recordPart: WorkingPart | undefined = record === undefined ? undefined : 'unavailable' in record
    ? { source: 'read-record', key: 'readRecord', value: { unavailable: true }, wording: say('read-record-unavailable') }
    : { source: 'read-record', key: 'readRecord', value: { total: record.total, items: [], notShown: record.total }, wording: say('read-record') };
  if (recordPart !== undefined) parts.push(recordPart);

  const preamble = say('');
  const render = (): string => {
    const factObject = Object.fromEntries(parts.map((part) => [part.key, part.value]));
    return [...preamble, ...parts.flatMap((part) => part.wording), JSON.stringify(factObject)].join('\n\n');
  };
  if (recordPart !== undefined && record !== undefined && !('unavailable' in record) && record.items.length > 0) {
    let remaining = CONTEXT_LAYER_BUDGETS.working - textTokens(render());
    const shown: ReadRecordFactItem[] = [];
    for (const item of record.items) {
      // Each item adds its own JSON and a separating comma.
      const cost = textTokens(JSON.stringify(item)) + 1;
      if (cost > remaining) break;
      remaining -= cost;
      shown.push(item);
    }
    recordPart.value = { total: record.total, items: shown, notShown: record.total - shown.length };
  }
  const text = render();
  if (manifest !== undefined) {
    manifest.add('working', 'working-preamble', preamble.join('\n\n'), placement);
    for (const part of parts) {
      manifest.add('working', part.source, [...part.wording, JSON.stringify({ [part.key]: part.value })].join('\n\n'), placement);
    }
  }
  return text;
}
