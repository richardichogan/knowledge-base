import { api } from './api';

/** Editable prompt wording kept in feature guidance on the Agents page (see backend promptGuidance/web.ts). */
export type WebPromptId = 'spark-theme-development' | 'discover-angle-finding' | 'discover-pick-social-post' | 'podcast-passage-edit-style'
  | 'diagram-ask-about-element' | 'meeting-record-outcome'
  | 'script-visuals-create' | 'script-visuals-update' | 'script-app-walkthrough-adjust' | 'script-app-walkthrough-add'
  | 'script-walkthrough-adjust' | 'script-demo-adjust' | 'script-navigation-adjust'
  | 'job-discuss' | 'job-draft-discuss'
  | 'today-decide' | 'today-goal-next' | 'today-scorecard' | 'today-risks'
  | 'today-item-next' | 'today-attention-review';

/**
 * Reads the current wording of a prompt right before it is used. Returns '' when the guidance has been cleared,
 * so callers send only their code-owned wording; a failed request rejects and the caller shows the error.
 */
export async function promptGuidance(id: WebPromptId, vars?: Readonly<Record<string, string>>): Promise<string> {
  return (await api.promptGuidance(id, vars)).text;
}

export async function requiredPromptGuidance(id: WebPromptId, vars?: Readonly<Record<string, string>>): Promise<string> {
  const text = await promptGuidance(id, vars);
  if (!text.trim()) throw new Error('Athena guidance is empty or unavailable. Check the Agents settings.');
  return text;
}
