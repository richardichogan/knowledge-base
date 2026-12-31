/**
 * PlanPage — task planning hub.
 *
 * Board and Focus views of the same tasks, plus Use cases (ideas on their way to a spec) behind a view switcher (both render
 * TasksPage, so the Inbox tray, editor and mutations are shared). Only the
 * shared page header and view tabs live here. The inner .page-header of each sub-page is hidden
 * via the .plan-inner wrapper. Athena opens as the floating window (so the
 * board keeps the full width), primed with the visible tasks.
 */

import React, { useEffect, useState } from 'react';
import { usePageTitle } from '../navigation/PageTitle';
import type { CarbonIconType } from '@carbon/icons-react';
import { CenterCircle, Dashboard, Email, Idea, TaskView, Upload } from '@carbon/icons-react';
import { Select, SelectItem } from '@carbon/react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { TasksPage } from './TasksPage';
import { useFlatTags } from '../hooks/useTaxonomy';
import { useDueNotifications } from '../hooks/useDueNotifications';
import { useProjects } from '../hooks/useProjects';
import { ProjectOptions } from '../components/ProjectOptions';
import { DEFAULT_PLAN_PREFERENCES, PLAN_PREFERENCES_KEY, parsePlanPreferences, type PlanPreferences, type PlanView } from '../utils/planPreferences';
import { SavedViews } from '../components/SavedViews';
import { DataNotice } from '../components/DataNotice';
import { usePlanAthena } from '../features/plan/usePlanAthena';
import { PlanReviewModal } from '../features/plan/PlanReviewModal';
import { PageHeader } from '../components/PageHeader';
import { UseCasesView } from '../features/useCases/UseCasesView';
import { DraftsView } from '../features/drafts/DraftsView';

interface ViewTab {
  key: PlanView;
  label: string;
  Icon: CarbonIconType;
}

const VIEW_TABS: ViewTab[] = [
  { key: 'board',    label: 'Board',     Icon: Dashboard },
  { key: 'focus',    label: 'Focus',     Icon: CenterCircle },
  { key: 'use-cases', label: 'Use cases', Icon: Idea },
  { key: 'drafts',   label: 'Drafts',    Icon: Email },
];

export const PlanPage: React.FC = () => {
  const [restored] = useState(() => {
    try { return { preferences: parsePlanPreferences(localStorage.getItem(PLAN_PREFERENCES_KEY)), error: null }; } catch (error) {
      console.warn('[Plan] Could not restore preferences; using the default view.', error);
      return { preferences: { ...DEFAULT_PLAN_PREFERENCES }, error };
    }
  });
  const [preferences, setPreferences] = useState<PlanPreferences>(restored.preferences);
  const [preferenceError, setPreferenceError] = useState<unknown>(restored.error);
  useEffect(() => {
    try { localStorage.setItem(PLAN_PREFERENCES_KEY, JSON.stringify(preferences)); }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- report failure to persist the selected filters
    catch (error) { console.warn('[Plan] Could not remember current filters.', error); setPreferenceError(error); }
  }, [preferences]);
  const { view, project: filterProject, tag: filterTag } = preferences;
  usePageTitle({ view: VIEW_TABS.find((tab) => tab.key === view)?.label });
  const updatePreferences = (patch: Partial<Omit<PlanPreferences, 'version'>>): void => {
    setPreferences(previous => {
      const next = { ...previous, ...patch };
      return next;
    });
  };
  // Deep link from "→ Use case" confirmations: /plan?view=use-cases&useCase=<id>
  const [searchParams, setSearchParams] = useSearchParams();
  const [linkedUseCase, setLinkedUseCase] = useState<string | null>(null);
  const [linkedDraft, setLinkedDraft] = useState<string | null>(null);
  useEffect(() => {
    // "New task" from the command palette needs a task view; TasksPage then opens its Add task form.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- open the task view before consuming a new-task deep link
    if (searchParams.get('newTask') === '1' && (view === 'use-cases' || view === 'drafts')) updatePreferences({ view: DEFAULT_PLAN_PREFERENCES.view });
    const linked = searchParams.get('view');
    if (linked !== 'use-cases' && linked !== 'drafts') return;
    updatePreferences({ view: linked });
    if (linked === 'use-cases') setLinkedUseCase(searchParams.get('useCase'));
    else setLinkedDraft(searchParams.get('draft'));
    setSearchParams({}, { replace: true });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- run when the link changes only
  }, [searchParams]);
  const [importOpen, setImportOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);
  const askAthena = usePlanAthena(filterProject, filterTag, view);
  const flatTags = useFlatTags();
  const { data: projects = [] } = useProjects();

  // Fire OS/browser notifications for tasks due today (once per session)
  useDueNotifications();

  if (searchParams.get('view') === 'designs') {
    return <Navigate replace to={`/think?${searchParams.toString()}`} />;
  }

  return (
    <div className="plan-root" role="main">
      <PageHeader title="Plan" className="plan-page-header" actions={<>
          {(
            <>
              {view !== 'drafts' && <Select id="plan-filter-project" labelText="Filter by workstream" hideLabel size="sm"
                value={filterProject} onChange={(e) => updatePreferences({ project: e.target.value })}>
                <SelectItem value="" text="All workstreams" />
                {filterProject !== '' && !projects.some(project => project.id === filterProject)
                  && <SelectItem value={filterProject} text="Saved workstream scope (not available)" />}
                <ProjectOptions projects={projects} selected={filterProject} />
              </Select>}
              {(view === 'board' || view === 'focus') && <Select id="plan-filter-tag" labelText="Filter by tag" hideLabel size="sm"
                value={filterTag} onChange={(e) => updatePreferences({ tag: e.target.value })}>
                <SelectItem value="" text="All tags" />
                {filterTag !== '' && !flatTags.some(tag => tag.id === filterTag)
                  && <SelectItem value={filterTag} text="Saved tag scope (not available)" />}
                {flatTags.map((t) => <SelectItem key={t.id} value={t.id} text={t.name} />)}
              </Select>}
              {view === 'board' && <button
                type="button"
                className="kb-import-btn"
                aria-label="Import tasks"
                onClick={() => setImportOpen(true)}
                title="Import tasks from a markdown file"
              >
                <Upload size={16} /> <span className="plan-action-label">Import tasks</span>
              </button>}
            </>
          )}
          {(view === 'board' || view === 'focus') && <button type="button" className="kb-import-btn" onClick={() => setReviewOpen(true)}
            aria-label="Weekly review"
            title="Athena reviews your open tasks and suggests what to reschedule, close or split">
            <TaskView size={16} /> <span className="plan-action-label">Weekly review</span>
          </button>}
          <SavedViews variant="menu" current={{ ...preferences, kind: 'plan' }} onApply={next => {
            if (next.kind === 'plan') updatePreferences({ view: next.view, project: next.project, tag: next.tag });
          }} />
          <div className="plan-view-toggle kh-command-row">
            {VIEW_TABS.map(({ key, label, Icon }) => (
              <button
                key={key}
                className={`plan-view-btn${view === key ? ' plan-view-btn--active' : ''}`}
                aria-pressed={view === key}
                aria-label={label}
                title={label}
                onClick={() => { updatePreferences({ view: key }); }}
              >
                <Icon size={16} />
                <span className="plan-action-label">{label}</span>
              </button>
            ))}
          </div>
      </>} />

      {preferenceError != null && <DataNotice title="Plan view could not be remembered or restored" error={preferenceError} />}

      <PlanReviewModal open={reviewOpen} onClose={() => setReviewOpen(false)} />

      {view === 'use-cases' ? <div className="plan-inner plan-inner--use-cases"><UseCasesView filterProject={filterProject} selectId={linkedUseCase} /></div>
        : view === 'drafts' ? <div className="plan-inner plan-inner--drafts"><DraftsView selectId={linkedDraft} /></div> : <div className="plan-inner">
        <TasksPage
          importOpen={importOpen}
          onImportClose={() => setImportOpen(false)}
          filterProject={filterProject}
          filterTag={filterTag}
          view={view}
          onAskAthena={askAthena}
        />
      </div>}
    </div>
  );
};
