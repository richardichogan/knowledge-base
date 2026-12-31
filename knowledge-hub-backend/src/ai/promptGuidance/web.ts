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
  { id: 'diagram-ask-about-element', name: 'Ask about a diagram element', agent: 'athena', defaultGuidance: '' },
  { id: 'meeting-record-outcome', name: 'Record a meeting outcome', agent: 'athena', defaultGuidance: '' },
  { id: 'script-visuals-create', name: 'Create script visuals', agent: 'athena', defaultGuidance: '' },
  { id: 'script-visuals-update', name: 'Update script visuals', agent: 'athena', defaultGuidance: '' },
  { id: 'script-app-walkthrough-adjust', name: 'Adjust app walkthrough actions', agent: 'athena', defaultGuidance: '' },
  { id: 'script-app-walkthrough-add', name: 'Add app walkthrough actions', agent: 'athena', defaultGuidance: '' },
  { id: 'script-walkthrough-adjust', name: 'Adjust read-only walkthrough', agent: 'athena', defaultGuidance: '' },
  { id: 'script-demo-adjust', name: 'Adjust demo cues', agent: 'athena', defaultGuidance: '' },
  { id: 'script-navigation-adjust', name: 'Adjust navigation cue', agent: 'athena', defaultGuidance: '' },
  { id: 'job-discuss', name: 'Discuss a scheduled job', agent: 'athena', defaultGuidance: '' },
  { id: 'job-draft-discuss', name: 'Discuss a job draft', agent: 'athena', defaultGuidance: '' },
  { id: 'today-decide', name: 'Discuss a decision', agent: 'athena', defaultGuidance: '' },
  { id: 'today-goal-next', name: 'Discuss a goal', agent: 'athena', defaultGuidance: '' },
  { id: 'today-scorecard', name: 'Discuss the scorecard', agent: 'athena', defaultGuidance: '' },
  { id: 'today-risks', name: 'Discuss open risks', agent: 'athena', defaultGuidance: '' },
  { id: 'today-item-next', name: 'Discuss a Today item', agent: 'athena', defaultGuidance: '' },
  { id: 'today-attention-review', name: 'Review attention items', agent: 'athena', defaultGuidance: '' },
] as const satisfies readonly PromptGuidanceDefinition[];

export type WebPromptId = (typeof WEB_PROMPTS)[number]['id'];
