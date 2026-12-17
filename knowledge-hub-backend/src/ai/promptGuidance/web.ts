import type { PromptGuidanceDefinition } from './types.js';

/**
 * Content and task direction for prompts the web app sends to Athena. Only the editable wording lives in guidance;
 * the item data, safety rules and format contracts stay in the web app and are appended around it.
 */
export const WEB_PROMPTS = [
  { id: 'spark-theme-development', name: 'Spark theme development', agent: 'athena', defaultGuidance: '' },
  { id: 'discover-angle-finding', name: 'Discover article angle', agent: 'athena', defaultGuidance: '' },
  { id: 'discover-pick-social-post', name: 'Social post from a Today pick', agent: 'athena', defaultGuidance: '' },
  { id: 'podcast-passage-edit-style', name: 'Podcast script passage edit style', agent: 'athena', defaultGuidance: '' },
] as const satisfies readonly PromptGuidanceDefinition[];

export type WebPromptId = (typeof WEB_PROMPTS)[number]['id'];
