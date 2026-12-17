/**
 * ai/chiefOfStaffTools.ts — Athena's chief-of-staff tools: the open risks, issues and questions across workstreams,
 * a person's "To raise" list and keep-in-touch cadence, status updates for the user to send, and away mode.
 * Each shares its service, validation and safeguards with the matching screen.
 */
import type { Pool } from 'pg';
import type { LlmToolDefinition } from './foundryClient.js';
import { toolException } from './chatFailures.js';
import { ValidationError } from '../types/errors.js';
import { env } from '../config/env.js';
import { listOpenRegister } from '../projects/cockpit.js';
import { addAgendaItem, listAgenda, removeAgendaItem, setAgendaItemRaised } from '../services/personAgenda.js';
import { getPerson, setKeepInTouch } from '../services/people.js';
import { draftStatusUpdate } from '../work/statusUpdate.js';
import { awayStatus, endAway, setAway } from '../goals/away.js';
import { listTranscriptImports, resetTranscriptImport, transcriptNoteUrl } from '../services/meetingTranscripts.js';

export const CHIEF_OF_STAFF_TOOLS: LlmToolDefinition[] = [
  { type: 'function', function: {
    name: 'read_open_register',
    description: 'Read every open risk, issue and question across the user\'s live workstreams (the list shown on Today), grouped by workstream and soonest due first, each with owner, due date and its workstream link. Optionally filter by kind. Read-only: these are edited on the workstream. '
      + 'Use for "what are my open risks?" or before a status update. An empty list means none are recorded, not that there are no risks.',
    parameters: { type: 'object', properties: { kind: { type: 'string', enum: ['risk', 'issue', 'question'] } }, additionalProperties: false },
  } },
  { type: 'function', function: {
    name: 'manage_person_agenda',
    description: 'A People contact\'s "To raise" list (things the user wants to bring up the next time they talk) and keep-in-touch cadence. Find the personId with read_people first; never guess which contact is meant. '
      + 'list returns open items and the most recently raised. add (text) records one item; use it when the user says to raise or mention something with that person, in their words. raise ticks an item as raised (itemId); reopen undoes that; remove deletes it. '
      + 'set_keep_in_touch (days: 1–365 working days, or null to stop) marks the contact as key so Athena proposes a note when they have gone quiet that long. Open items appear under that person\'s meetings in meeting prep. Change these only when the user asks in this chat.',
    parameters: { type: 'object', properties: {
      action: { type: 'string', enum: ['list', 'add', 'raise', 'reopen', 'remove', 'set_keep_in_touch'] },
      personId: { type: 'string', description: 'Contact id from read_people or an @mention link.' },
      itemId: { type: 'string', description: 'Item id from list, for raise, reopen and remove.' },
      text: { type: 'string', description: 'What to raise, for add (at most 500 characters).' },
      days: { type: ['integer', 'null'], description: 'For set_keep_in_touch: working days between contacts, or null to stop.' },
    }, required: ['action', 'personId'], additionalProperties: false },
  } },
  { type: 'function', function: {
    name: 'draft_status_update',
    description: 'Drafts a status update for the user to edit and send themselves, from saved evidence for the last seven days (completed tasks, work in progress, blocked or waiting tasks, decisions, open risks and issues). '
      + 'scope workstream (projectId required) reports on one workstream for a named client or stakeholder; scope weekly reports across all work, for the user\'s manager. recipient is the person it is for, if the user named one. '
      + 'It creates a "Send status update" task and saves the draft unsent in Plan › Drafts; nothing is sent. Returns the draft link and the evidence counts it was written from. Use only when the user asks for an update; say what it was based on and never describe it as sent.',
    parameters: { type: 'object', properties: {
      scope: { type: 'string', enum: ['workstream', 'weekly'] },
      projectId: { type: 'string', description: 'Workstream id, for scope workstream.' },
      recipient: { type: 'string', description: 'Who the update is for, if the user named them.' },
    }, required: ['scope'], additionalProperties: false },
  } },
  { type: 'function', function: {
    name: 'manage_away',
    description: 'Away mode, for leave. status returns whether the user is away and the dates. set (until: the YYYY-MM-DD date the user is back; from: optional start date, default today) turns it on; end turns it off now. '
      + 'While away Athena does not prompt for an evening reflection or offer those days for catch-up, sends no spoken or desktop alerts, proposes no new promises, chases or keep-in-touch nudges, and skips the Monday brief and Friday scorecard. Publishing, podcast and other scheduled jobs keep running. '
      + 'Set or end it only when the user says they are going away or are back; confirm the return date they gave.',
    parameters: { type: 'object', properties: {
      action: { type: 'string', enum: ['status', 'set', 'end'] },
      until: { type: 'string', description: 'Return date, YYYY-MM-DD, for set.' },
      from: { type: 'string', description: 'Optional start date, YYYY-MM-DD, for set.' },
    }, required: ['action'], additionalProperties: false },
  } },
  { type: 'function', function: {
    name: 'manage_meeting_transcripts',
    description: 'Meeting transcripts from the Daily Insights folder, which Athena imports automatically as one Think meeting note each (a summary above the full transcript). list shows each transcript file with its status (queued, imported or failed), the error if it failed, and the note id to open with the note tools. '
      + 'retry (filename) clears a transcript that has not produced a note (failed or stuck), so the next scheduled Meeting transcripts job run imports it again. A transcript that already has a note is never replaced; to redo it the user must delete the note first. '
      + 'It cannot import a file that has not appeared in the folder, and it does not start the import itself. Never say a transcript was imported unless list shows status imported with a note id.',
    parameters: { type: 'object', properties: {
      action: { type: 'string', enum: ['list', 'retry'] },
      filename: { type: 'string', description: 'Exact transcript filename from list, for retry.' },
    }, required: ['action'], additionalProperties: false },
  } },
];

export const CHIEF_OF_STAFF_TOOL_NAMES: ReadonlySet<string> = new Set(CHIEF_OF_STAFF_TOOLS.map(tool => tool.function.name));
/** The ones that change something (read_open_register only reads). */
export const CHIEF_OF_STAFF_WRITE_TOOLS = ['manage_person_agenda', 'draft_status_update', 'manage_away', 'manage_meeting_transcripts'] as const;

const str = (value: unknown, name: string): string => {
  if (typeof value !== 'string' || !value.trim()) throw new ValidationError(`Provide ${name}.`);
  return value.trim();
};

export async function executeChiefOfStaffTool(db: Pool, name: string, args: Record<string, unknown>, turn: { readOnly?: boolean | undefined }): Promise<unknown> {
  try {
    if (name === 'read_open_register') {
      const register = await listOpenRegister(db, args['kind']);
      return { ...register, items: register.items.map(item => ({ ...item, url: `${env.FRONTEND_BASE_URL}/projects?projectId=${encodeURIComponent(item.projectId)}` })),
        guidance: 'Saved register entries only. Edit or resolve them on the workstream; an empty list means none are recorded.' };
    }
    if (name === 'manage_person_agenda') {
      const personId = str(args['personId'], 'the personId from read_people');
      const action = args['action'];
      if (action === 'list') {
        const person = await getPerson(db, personId);
        return { person: { id: person.id, name: person.name, keepInTouchDays: person.keepInTouchDays }, items: await listAgenda(db, personId) };
      }
      if (turn.readOnly) return { error: 'This turn is read-only. Nothing was changed.' };
      if (action === 'add') return { added: await addAgendaItem(db, personId, args['text'], 'athena') };
      if (action === 'raise' || action === 'reopen') return { item: await setAgendaItemRaised(db, personId, str(args['itemId'], 'the itemId from list'), action === 'raise') };
      if (action === 'remove') { await removeAgendaItem(db, personId, str(args['itemId'], 'the itemId from list')); return { removed: true }; }
      if (action === 'set_keep_in_touch') {
        const person = await setKeepInTouch(db, personId, args['days'] === undefined ? null : args['days']);
        return { person: { id: person.id, name: person.name, keepInTouchDays: person.keepInTouchDays } };
      }
      throw new ValidationError('Unknown agenda action.');
    }
    if (name === 'draft_status_update') {
      if (turn.readOnly) return { error: 'This turn is read-only. No draft or task was created.' };
      const result = await draftStatusUpdate(db, args, 'athena');
      return { ...result, url: `${env.FRONTEND_BASE_URL}${result.url}`, note: 'Saved unsent in Plan › Drafts with its task. Nothing was sent.' };
    }
    if (name === 'manage_away') {
      if (args['action'] === 'status') return await awayStatus(db);
      if (turn.readOnly) return { error: 'This turn is read-only. Away mode was not changed.' };
      if (args['action'] === 'set') return await setAway(db, { from: args['from'], until: args['until'] }, 'athena');
      if (args['action'] === 'end') return await endAway(db);
      throw new ValidationError('Unknown away action.');
    }
    if (name === 'manage_meeting_transcripts') {
      if (args['action'] === 'list') {
        const imports = await listTranscriptImports(db);
        return { transcripts: imports.map(item => ({ ...item, ...(item.noteId ? { url: transcriptNoteUrl(item.noteId) } : {}) })),
          guidance: 'Only transcripts the desktop has already sent appear here. Open a note with the note tools to read its summary and transcript.' };
      }
      if (args['action'] === 'retry') {
        if (turn.readOnly) return { error: 'This turn is read-only. Nothing was changed.' };
        return await resetTranscriptImport(db, str(args['filename'], 'the filename from list'));
      }
      throw new ValidationError('Unknown meeting transcript action.');
    }
    return { error: `Unknown tool: ${name}` };
  } catch (error) {
    if (error instanceof ValidationError || (error instanceof Error && error.name === 'NotFoundError')) return { error: error.message };
    console.error(`[Chief of staff] ${name} failed:`, error);
    return toolException(error, 'The operation failed. Nothing is confirmed.');
  }
}
