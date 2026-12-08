import { isActiveAssignment, type AssignmentSummary } from '../../types/agentJobs';

const JOB_POLL_MS = 5000;
export const TEAM_POLL_MS = 3000;

/**
 * The canonical draft job row is marked done by its own step, but the team keeps rewriting its result
 * (revision, recheck) until the assignment ends, so the job must be followed for as long as the team works.
 */
export function blogJobPollInterval(jobStatus: string | undefined, assignment: AssignmentSummary | null | undefined): number | false {
  if (jobStatus === 'queued' || jobStatus === 'running') return JOB_POLL_MS;
  return assignment && isActiveAssignment(assignment) ? TEAM_POLL_MS : false;
}

/** The team is still working: any verdict on the draft is provisional and must not be shown as final. */
export function blogTeamWorking(assignment: AssignmentSummary | null | undefined): AssignmentSummary | null {
  return assignment && isActiveAssignment(assignment) ? assignment : null;
}

export function blogTeamNotice(assignment: AssignmentSummary): string {
  const step = assignment.currentStep ? ` (${assignment.currentStep.name}: ${assignment.currentStep.title})` : '';
  return `Athena's team is still working on this draft${step}. Publishing unlocks when the review finishes.`;
}
