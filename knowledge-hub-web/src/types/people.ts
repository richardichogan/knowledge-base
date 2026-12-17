export interface PersonInput {
  name: string; emails: string[]; organisation: string; role: string; notes: string; threads: string;
  source: string; sourcePeriod: string; contactGroup: string; emailCount: number | null;
  /** Key contact: keep in touch every N working days. Null is not a key contact. */
  keepInTouchDays: number | null;
}
export interface Person extends PersonInput { id: string; createdAt: string; updatedAt: string }

/** One "To raise" item on a person's running agenda. */
export interface AgendaItem {
  id: string; personId: string; text: string; status: 'open' | 'raised'; createdBy: 'richard' | 'athena'; createdAt: string; raisedAt: string | null;
}
/** Open "To raise" items for one person, as shown under their meetings. */
export interface PersonToRaise { personId: string; person: string; items: Array<{ id: string; text: string }> }

export const EMPTY_PERSON: PersonInput = {
  name: '', emails: [], organisation: '', role: '', notes: '', threads: '',
  source: '', sourcePeriod: '', contactGroup: '', emailCount: null, keepInTouchDays: null,
};
