import React, { useRef, useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { InlineNotification, TextInput, TextArea, Select, SelectItem } from '@carbon/react';
import { KhModal as Modal } from '../../components/KhModal';
import { BlockingProgress } from '../../components/BlockingProgress';
import { type ProjectRecord } from '../../services/useProjects';
import { ProjectOptions } from '../../components/ProjectOptions';
import { TagPicker } from '../../components/TagPicker';
import { EntityChip } from '../../identity';
import { ConnectionsPanel } from '../../components/connections/ConnectionsPanel';
import type { PlanTask as Task, TaskStatus, TaskPriority, ChecklistItem } from '../../types/task';
import { TaskChecklist } from './TaskChecklist';
import { TaskActivitySection } from './TaskActivitySection';
import { TASK_COLUMNS as COLUMNS } from './taskInsights';

// ── Create / Edit modal ───────────────────────────────────────────────────────

export type TaskEditorInput = Partial<Task> & {
  title: string;
  statusChangeNote?: string;
  expectedStatus?: TaskStatus;
};

interface TaskEditorProps {
  open: boolean;
  initial: Task | null;
  defaultStatus: TaskStatus;
  defaultProjectId?: string;
  projects: ProjectRecord[];
  onClose: () => void;
  onSave: (data: TaskEditorInput) => void;
  saving: boolean;
  error: string | null;
  /** Phone Tasks tab: the editor dialog fills the screen. */
  fullScreen?: boolean;
}

export const TaskEditor: React.FC<TaskEditorProps & { inline?: boolean; actionsTarget?: HTMLElement | null }> = ({
  open, initial, defaultStatus, defaultProjectId = 'personal', projects, onClose, onSave, saving, error, inline = false, actionsTarget, fullScreen = false,
}) => {
  const formId = React.useId();
  const errorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The full-screen phone editor puts the error above the fold; bring it into view.
    if (error != null && window.matchMedia('(max-width: 640px)').matches) errorRef.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
  const [title,       setTitle]       = useState(initial?.title ?? '');
  const [body,        setBody]        = useState(initial?.body ?? '');
  const [status,      setStatus]      = useState<TaskStatus>(initial?.status ?? defaultStatus);
  const [projectId,   setProjectId]   = useState(initial?.projectId ?? defaultProjectId);
  const [priority,    setPriority]    = useState<TaskPriority>(initial?.priority ?? 'normal');
  const [startDate,   setStartDate]   = useState(initial?.startDate ?? '');
  const [endDate,     setEndDate]     = useState(initial?.endDate ?? '');
  const [dueDate,     setDueDate]     = useState(initial?.dueDate ?? '');
  const [linkedTagIds, setLinkedTagIds] = useState<string[]>(initial?.taxonomyTagIds?.length ? initial.taxonomyTagIds : initial?.linkedTagId ? [initial.linkedTagId] : []);
  const [recurringCadence, setRecurringCadence] = useState<string>(initial?.recurringCadence ?? 'none');
  const [waitingOn, setWaitingOn] = useState(initial?.waitingOn ?? '');
  const [checklist, setChecklist] = useState<ChecklistItem[]>(initial?.checklist ?? []);
  const [statusChangeNote, setStatusChangeNote] = useState('');
  const statusChanged = inline && initial != null && status !== initial.status;
  const canSave = !saving && Boolean(title.trim()) && (!statusChanged || Boolean(statusChangeNote.trim()));
  const statusOptions = initial?.status === 'inbox' ? [{ id: 'inbox' as const, label: 'Inbox' }, ...COLUMNS] : COLUMNS;

  const [previousInputs, setPreviousInputs] = useState({ initial, open, defaultStatus, defaultProjectId });
  if (previousInputs.initial !== initial || previousInputs.open !== open || previousInputs.defaultStatus !== defaultStatus
    || previousInputs.defaultProjectId !== defaultProjectId) {
    setPreviousInputs({ initial, open, defaultStatus, defaultProjectId });
    setTitle(initial?.title ?? '');
    setBody(initial?.body ?? '');
    setStatus(initial?.status ?? defaultStatus);
    setProjectId(initial?.projectId ?? defaultProjectId);
    setPriority(initial?.priority ?? 'normal');
    setStartDate(initial?.startDate ?? '');
    setEndDate(initial?.endDate ?? '');
    setDueDate(initial?.dueDate ?? '');
    setLinkedTagIds(initial?.taxonomyTagIds?.length ? initial.taxonomyTagIds : initial?.linkedTagId ? [initial.linkedTagId] : []);
    setRecurringCadence(initial?.recurringCadence ?? 'none');
    setWaitingOn(initial?.waitingOn ?? '');
    setChecklist(initial?.checklist ?? []);
    setStatusChangeNote('');
  }

  const submit = (): void => {
    if (!canSave) return;
    onSave({
      title: title.trim(),
      body: body.trim(),
      status,
      ...(status === 'waiting' || initial?.waitingOn ? { waitingOn: status === 'waiting' ? waitingOn.trim() || null : null } : {}),
      projectId,
      priority,
      task_type: initial?.task_type ?? 'standard',
      startDate: startDate || null,
      endDate: endDate || null,
      dueDate: dueDate || null,
      tags: inline ? initial?.tags ?? [] : [],
      taxonomyTagIds: linkedTagIds,
      recurringCadence: recurringCadence === 'none' ? null : recurringCadence as Task['recurringCadence'],
      ...(inline || checklist.length > 0 ? { checklist } : {}),
      ...(inline && initial ? { expectedStatus: initial.status, statusChangeNote: statusChanged ? statusChangeNote.trim() : '' } : {}),
    });
  };
  const fields = (
      <fieldset className="kb-modal-form" disabled={saving} aria-label="Task fields">
        {error != null && (
          <div ref={errorRef}>
            <InlineNotification kind="error" title="Save failed" subtitle={error} lowContrast hideCloseButton />
          </div>
        )}

        {/* Title — full width */}
        <TextInput id="t-title" labelText="Title *" value={title} onChange={(e) => setTitle(e.target.value)} />

        {/* Notes — full width */}
        <TextArea id="t-body" labelText={inline ? 'Description' : 'Notes'} rows={3} value={body} onChange={(e) => setBody(e.target.value)} />

        {inline && <TaskChecklist editable idPrefix="t-check" items={checklist} onChange={setChecklist} />}

        {/* Project + Status — side by side */}
        <div className="kb-modal-form__row">
          <Select id="t-project" labelText="Workstream" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {projectId !== '' && !projects.some(project => project.id === projectId)
              && <SelectItem value={projectId} text={`Unavailable workstream: ${projectId}`} />}
            <ProjectOptions projects={projects} selected={projectId} />
          </Select>
          <Select id="t-status" labelText="Status" value={status} onChange={(e) => setStatus(e.target.value as TaskStatus)}>
            {statusOptions.map((c) => <SelectItem key={c.id} value={c.id} text={c.label} />)}
          </Select>
        </div>

        {statusChanged && <TextArea id="t-status-note" labelText="Status change message *" rows={3}
          maxLength={3000} required value={statusChangeNote}
          helperText="This message and the stage change are saved together in the task's timestamped activity."
          onChange={event => { setStatusChangeNote(event.target.value); }} />}

        {status === 'waiting' && (
          <TextInput id="t-waiting-on" labelText="Waiting on" placeholder="Who or what, e.g. Feedback from Sarah"
            value={waitingOn} onChange={(e) => setWaitingOn(e.target.value)} />
        )}

        {/* Priority + Repeats — side by side */}
        <div className="kb-modal-form__row">
          <Select id="t-pri" labelText="Priority" value={priority} onChange={(e) => setPriority(e.target.value as TaskPriority)}>
            <SelectItem value="urgent" text="Urgent" />
            <SelectItem value="high"   text="High" />
            <SelectItem value="normal" text="Normal" />
            <SelectItem value="low"    text="Low" />
          </Select>
          <Select id="t-recur" labelText="Repeats" value={recurringCadence} onChange={(e) => setRecurringCadence(e.target.value)}>
            <SelectItem value="none"        text="Does not repeat" />
            <SelectItem value="daily"       text="Daily" />
            <SelectItem value="weekly"      text="Weekly" />
            <SelectItem value="fortnightly" text="Fortnightly" />
            <SelectItem value="monthly"     text="Monthly" />
          </Select>
        </div>

        {/* Dates — due date alone (half width) or start+end side by side */}
        {(inline || recurringCadence === 'none') && <div className="kb-modal-form__row kb-modal-form__row--half-left">
          <TextInput id="t-due" labelText="Due date" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </div>}
        {recurringCadence !== 'none' && <div className="kb-modal-form__row">
          <TextInput id="t-start" labelText="Start date" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          <TextInput id="t-end"   labelText="End date"   type="date" value={endDate}   onChange={(e) => setEndDate(e.target.value)} />
        </div>}

        {/* Tags — hierarchical tag picker */}
        <div className="kb-modal-form__field">
          <p className="kb-modal-form__label">Tags</p>
          <div className="kb-modal-tags">
            {linkedTagIds.map((id) => <EntityChip key={id} tagId={id} size="md" />)}
            <TagPicker
              selectedIds={linkedTagIds}
              disabled={saving}
              onChange={setLinkedTagIds}
              trigger={<button type="button" className="notes-tag-picker-trigger" disabled={saving}>+ Add tag</button>}
            />
          </div>
        </div>

        {/* Activity log + linked items — only shown when editing an existing task */}
        {!inline && initial != null && (
          <TaskActivitySection taskId={initial.id} />
        )}

        {!inline && initial != null && (
          <ConnectionsPanel refId={initial.id} refType="task" />
        )}
      </fieldset>
  );
  if (inline) {
    // Save sits beside the task's own header actions when the detail view provides a slot for it.
    const actions = <>
      <button type="submit" form={formId} className="dc-explore__primary" disabled={!canSave}>{saving ? 'Saving...' : 'Save task'}</button>
      <button type="button" className="dc-explore__action" disabled={saving} onClick={onClose}>Cancel</button>
    </>;
    return <form id={formId} className="kh-task-detail__editor" aria-label="Edit task"
      onSubmit={event => { event.preventDefault(); submit(); }}>
      <BlockingProgress message={saving ? 'Saving task...' : null} />
      {fields}
      {actionsTarget ? createPortal(actions, actionsTarget) : <div className="kh-task-detail__actions">{actions}</div>}
    </form>;
  }
  return (
    <Modal
      open={open}
      {...(fullScreen ? { className: 'kh-dialog--task-mobile' } : {})}
      modalHeading={initial != null ? 'Edit Task' : 'New Task'}
      primaryButtonText={saving ? 'Saving…' : 'Save'}
      secondaryButtonText="Cancel"
      onRequestClose={() => { if (!saving) onClose(); }}
      onRequestSubmit={submit}
      primaryButtonDisabled={!canSave}
      size="md"
    >
      <BlockingProgress message={open && saving ? 'Saving task...' : null} />
      {fields}
    </Modal>
  );
};

export const TaskModal: React.FC<TaskEditorProps> = props => <TaskEditor {...props} />;
