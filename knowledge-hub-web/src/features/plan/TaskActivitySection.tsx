import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRight } from '@carbon/icons-react';
import { api } from '../../services/api';
import { EntityLinks, useEntityRelationships } from '../../components/connections/EntityLinks';
import { requireApiData, describeApiError } from '../../services/apiError';
import { DataNotice } from '../../components/DataNotice';

// ── Task activity section (log + linked items) ────────────────────────────────

interface TaskFieldChange { field: string; label: string; from: string | null; to: string | null; long?: boolean }
interface TaskNote {
  id: string; body: string; createdAt: string;
  activity?: { actor?: string; action?: string; from?: string; to?: string; proposedBy?: string; specialistId?: string; specialistName?: string; changes?: TaskFieldChange[] } | null;
}
const isFieldChange = (value: unknown): value is TaskFieldChange => typeof value === 'object' && value !== null
  && typeof (value as TaskFieldChange).label === 'string' && typeof (value as TaskFieldChange).field === 'string'
  && ['from', 'to'].every(key => { const field = (value as Record<string, unknown>)[key]; return field === null || typeof field === 'string'; });
function isTaskNote(value: unknown): value is TaskNote {
  if (typeof value !== 'object' || value === null
    || !('id' in value) || typeof value.id !== 'string'
    || !('body' in value) || typeof value.body !== 'string'
    || !('createdAt' in value) || typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))) return false;
  if (!('activity' in value) || value.activity == null) return true;
  return typeof value.activity === 'object' && !Array.isArray(value.activity)
    && Object.entries(value.activity).every(([key, field]) => key === 'changes'
      ? Array.isArray(field) && field.every(isFieldChange)
      : !['actor', 'action', 'from', 'to', 'proposedBy', 'specialistId', 'specialistName'].includes(key) || typeof field === 'string');
}
const ACTIVITY_ACTIONS: Record<string, string> = {
  'task-created': 'Created', 'task-edited': 'Edited',
  'status-changed': 'Status changed', 'note-added': 'Note added', 'research-refreshed': 'Research refreshed',
  'research-prepared': 'Research prepared', 'email-drafted': 'Email draft prepared', 'message-drafted': 'Message draft prepared',
  'task-prepared': 'Task preparation ready', 'email-sent-confirmed': 'Email sending confirmed', 'file-linked': 'File linked',
  'agent-assigned': 'Assigned to agent', 'agent-progress': 'Agent progress',
  'agent-waiting': 'Agent work pending', 'agent-blocked': 'Agent work blocked', 'agent-finished': 'Agent result ready',
};
const DRAFTER_ACTORS: Record<string, string> = {
  'task-email-drafter': 'Hermes · Email draft assistant', 'task-message-drafter': 'Hermes · Message draft assistant',
};
const STATUS_LABELS: Record<string, string> = {
  inbox: 'Inbox', backlog: 'Backlog', 'in-progress': 'In progress', blocked: 'Blocked', waiting: 'Waiting', completed: 'Completed',
};

export function TaskNoteText({ text, noteLabel = 'Open note in Think' }: { text: string; noteLabel?: string }): React.ReactElement {
  const parts = text.split(/(\/think\?note(?:Id)?=[0-9a-f-]{36}|https?:\/\/[^\s<>]+)/gi);
  return <>{parts.map((part, index) => {
    if (/^\/think\?note(?:Id)?=[0-9a-f-]{36}$/i.test(part)) {
      return <Link key={index} className="kb-task-activity__content-link" to={part}>{noteLabel}</Link>;
    }
    if (/^https?:\/\//i.test(part)) {
      const href = part.replace(/[.,;!?)]+$/, '');
      return <React.Fragment key={index}><a className="kb-task-activity__content-link" href={href} target="_blank" rel="noreferrer">Open source link</a>{part.slice(href.length)}</React.Fragment>;
    }
    return part;
  })}</>;
}

const DATE_FIELDS = new Set(['dueDate', 'startDate', 'endDate']);
const changeValue = (field: string, value: string | null): string => value === null ? 'None'
  : DATE_FIELDS.has(field) && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : value;

function TaskChangeList({ changes }: { changes: TaskFieldChange[] }): React.ReactElement {
  return <ul className="kb-task-activity__changes">
    {changes.map((change, index) => <li key={index} className="kb-task-activity__change">
      {change.long ? <details className="kb-task-activity__long-change">
        <summary>{change.label} changed</summary>
        <div className="kb-task-activity__compare">
          <div><span className="kb-task-activity__change-label">Before</span><p>{change.from ?? 'None'}</p></div>
          <div><span className="kb-task-activity__change-label">After</span><p>{change.to ?? 'None'}</p></div>
        </div>
      </details>
        : change.field === 'checklist' && (change.from === null || change.to === null)
          ? <><span className="kb-task-activity__change-label">{change.label}</span><span>{change.to ?? change.from}</span></>
          : <><span className="kb-task-activity__change-label">{change.label}</span>
            <span className="kb-task-activity__change-values">
              <span className="kb-task-activity__change-before">{changeValue(change.field, change.from)}</span>
              <ArrowRight size={14} aria-label="to" />
              <span>{changeValue(change.field, change.to)}</span>
            </span></>}
    </li>)}
  </ul>;
}

export const TaskActivitySection: React.FC<{ taskId: string }> = ({ taskId }) => {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'activity' | 'linked'>('activity');
  const [draft, setDraft] = useState('');

  const notesQuery = useQuery({ queryKey: ['task-notes', taskId, 'validated-activity'], queryFn: async () => {
    const data = requireApiData(await api.getTaskNotes(taskId));
    if (!Array.isArray(data) || !data.every(isTaskNote)) throw new Error('Task activity returned invalid data. Refresh to retry.');
    return data;
  }, staleTime: 0 });
  const { data: links = [] } = useEntityRelationships({ type: 'task', id: taskId });

  const notes: TaskNote[] = [...(notesQuery.data ?? [])]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  const addNote = useMutation({
    mutationFn: async (body: string) => requireApiData(await api.addTaskNote(taskId, body)),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['task-notes', taskId] }); setDraft(''); },
  });


  return (
    <div className="kb-task-activity">
      <hr className="kb-task-activity__divider" />

      {/* Tab bar */}
      <div className="kb-task-activity__tabs">
        <button
          type="button"
          className={`kb-task-activity__tab${tab === 'activity' ? ' kb-task-activity__tab--active' : ''}`}
          onClick={() => setTab('activity')}
        >
          Activity {notes.length > 0 && <span className="kb-task-activity__tab-badge">{notes.length}</span>}
        </button>
        <button
          type="button"
          className={`kb-task-activity__tab${tab === 'linked' ? ' kb-task-activity__tab--active' : ''}`}
          onClick={() => setTab('linked')}
        >
          Linked items {links.length > 0 && <span className="kb-task-activity__tab-badge">{links.length}</span>}
        </button>
      </div>

      {/* Activity tab */}
      {tab === 'activity' && (
        <div className="kb-task-activity__panel">
          {notesQuery.isPending && <p className="kb-task-activity__message" role="status">Loading activity...</p>}
          {notesQuery.error && <DataNotice title="Activity could not load" error={notesQuery.error} onRetry={() => { void notesQuery.refetch(); }} />}
          {notesQuery.isSuccess && notes.length === 0 && <p className="kb-task-activity__message">No activity yet. Add a note to record progress.</p>}
          {notes.length > 0 && (
            <ol className="kb-task-activity__log">
              {notes.map((n) => {
                const transition = /^Status: ([^\n]+)\n\n/.exec(n.body);
                const text = transition ? n.body.slice(transition[0].length) : n.body;
                const legacyStatuses = transition?.[1]?.split(' -> ');
                const from = n.activity?.from ?? legacyStatuses?.[0];
                const to = n.activity?.to ?? legacyStatuses?.[1];
                const action = n.activity?.action;
                const actor = n.activity?.proposedBy === 'athena' && n.activity.actor === 'richard'
                  ? 'Athena proposed · you confirmed'
                  : n.activity?.actor === 'richard' ? 'You'
                    : n.activity?.actor === 'athena'
                      ? DRAFTER_ACTORS[n.activity.specialistId ?? ''] ?? 'Athena'
                      : n.activity?.actor === 'system' ? 'System' : null;
                const title = (action && ACTIVITY_ACTIONS[action]) ?? (from && to ? 'Status changed' : 'Note');
                return (
                <li key={n.id} className="kb-task-activity__entry">
                  <div className="kb-task-activity__entry-header">
                    <span className="kb-task-activity__action">{title}</span>
                    <span className="kb-task-activity__meta">
                      {actor && <><span className="kb-task-activity__actor">{actor}</span><span aria-hidden="true"> · </span></>}
                      <time className="kb-task-activity__time" dateTime={new Date(n.createdAt).toISOString()}>
                        {new Date(n.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      </time>
                    </span>
                  </div>
                  {from && to && <span className="kb-task-activity__transition" aria-label={`${STATUS_LABELS[from] ?? from} to ${STATUS_LABELS[to] ?? to}`}>
                    <span className="kb-task-activity__status">{STATUS_LABELS[from] ?? from}</span>
                    <ArrowRight size={14} aria-hidden="true" />
                    <span className={`kb-task-activity__status kb-task-activity__status--${Object.hasOwn(STATUS_LABELS, to) ? to : 'backlog'}`}>{STATUS_LABELS[to] ?? to}</span>
                  </span>}
                  {action === 'task-edited' && n.activity?.changes
                    ? <TaskChangeList changes={n.activity.changes} />
                    : action !== 'task-created' && text.trim() && <p className="kb-task-activity__body"><TaskNoteText text={text} noteLabel={action === 'email-drafted' ? 'Open email draft in Think' : action === 'message-drafted' ? 'Open message draft in Think' : 'Open note in Think'} /></p>}
                </li>
                );
              })}
            </ol>
          )}
          <div className="kb-task-activity__add">
            <label className="kb-task-activity__field" htmlFor={`task-note-${taskId}`}>Add a note
            <textarea
              id={`task-note-${taskId}`}
              className="kb-task-activity__input"
              placeholder="Record progress, a decision or a blocker"
              rows={2}
              value={draft}
              maxLength={3000}
              disabled={addNote.isPending}
              onChange={(e) => setDraft(e.target.value)}
            />
            </label>
            <button
              type="button"
              className="kb-task-activity__btn"
              disabled={!draft.trim() || addNote.isPending}
              onClick={() => { if (draft.trim()) addNote.mutate(draft.trim()); }}
            >
              {addNote.isPending ? 'Saving…' : 'Add note'}
            </button>
          </div>
          {addNote.error && <p className="kb-task-activity__error" role="alert">{describeApiError(addNote.error)}</p>}
        </div>
      )}

      {/* Linked items tab */}
      {tab === 'linked' && (
        <div className="kb-task-activity__panel">
          <EntityLinks key={taskId} source={{ type: 'task', id: taskId }} />
        </div>
      )}
    </div>
  );
};
