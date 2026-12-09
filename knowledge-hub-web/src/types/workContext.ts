import type { ProjectCockpit, ProjectRegisterItem } from '../services/api';
import type { PersonToRaise } from './people';

export interface ProjectChanges {
  since: string; until: string; truncated: boolean;
  items: Array<{ id: string; kind: string; title: string; at: string; href: string; detail: string }>;
}
export interface MeetingPreparation {
  generatedAt: string;
  meeting: { id: string; title: string; start: string; body: string; bodyTruncated: boolean; attendees: string[]; cancelled: boolean };
  projectId: string | null;
  cockpit: ProjectCockpit | null;
  register: ProjectRegisterItem[];
  registerTruncated: boolean;
  notes: Array<{ id: string; title: string; text: string; updatedAt: string; truncated: boolean }>;
  reflections: Array<{ date: string; noteId: string; text: string; truncated: boolean }>;
  /** Open "To raise" items for attendees who match a People contact. */
  toRaise: PersonToRaise[];
  /** Outcomes recorded after earlier meetings with the same title. */
  previousOutcomes: Array<{ noteId: string; meetingTitle: string; meetingStart: string; text: string; truncated: boolean }>;
  /** The outcome note already recorded for this meeting, if any. */
  outcomeNoteId: string | null;
  limitations: string[];
}

/** One open risk, issue or question with the workstream it belongs to (GET /api/today/register). */
export interface OpenRegisterItem extends ProjectRegisterItem { projectName: string }
export interface OpenRegister { items: OpenRegisterItem[]; total: number; truncated: boolean }

/** Away mode (GET /api/today/away). `until` is the return date. */
export interface AwayStatus { active: boolean; from: string | null; until: string | null }

/** The result of drafting a status update: an unsent draft in Plan › Drafts with its task. */
export interface StatusUpdateResult {
  draftId: string; taskId: string; title: string; url: string; scope: 'workstream' | 'weekly'; projectId: string | null;
  evidence: { since: string; until: string; completed: number; inProgress: number; heldUp: number; openRegister: number; changes: number; truncated: boolean };
}
