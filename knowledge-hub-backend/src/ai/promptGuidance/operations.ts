import type { PromptGuidanceDefinition } from './types.js';

export const OPERATIONS_PROMPTS = [
  { id: 'plan-review-instructions', name: 'Weekly plan review criteria', agent: 'athena', defaultGuidance: '' },
  { id: 'meeting-transcript-summary', name: 'Meeting transcript summary', agent: 'athena', defaultGuidance: '' },
  { id: 'script-visual-image-style', name: 'Script visual illustration style', agent: 'ariadne', defaultGuidance: '' },
  { id: 'screen-journey-review', name: 'Screen journey review', agent: 'ariadne', defaultGuidance: '' },
  { id: 'screen-focus-review', name: 'Marked screen area review', agent: 'ariadne', defaultGuidance: '' },
] as const satisfies readonly PromptGuidanceDefinition[];
