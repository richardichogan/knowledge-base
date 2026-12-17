import { api } from './api';

/** Editable prompt wording kept in feature guidance on the Agents page (see backend promptGuidance/web.ts). */
export type WebPromptId = 'spark-theme-development' | 'discover-angle-finding' | 'discover-pick-social-post' | 'podcast-passage-edit-style';

/**
 * Reads the current wording of a prompt right before it is used. Returns '' when the guidance has been cleared,
 * so callers send only their code-owned wording; a failed request rejects and the caller shows the error.
 */
export async function promptGuidance(id: WebPromptId, vars?: Readonly<Record<string, string>>): Promise<string> {
  return (await api.promptGuidance(id, vars)).text;
}
