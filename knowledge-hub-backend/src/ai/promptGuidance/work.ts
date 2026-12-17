import type { PromptGuidanceDefinition } from './types.js';

// Editable writing/task direction only. Each caller keeps its task statement, output contract and safety rules in code.
export const WORK_PROMPTS = [
  { id: 'cfp-abstract-drafting', name: 'CFP abstract drafting', agent: 'calliope', defaultGuidance: '' },
  { id: 'goals-monthly-review', name: 'Monthly goal review', agent: 'athena', defaultGuidance: '' },
  { id: 'work-status-update', name: 'Status update drafting', agent: 'athena', defaultGuidance: '' },
  { id: 'meeting-prep-chase-messages', name: 'Chase messages', agent: 'athena', defaultGuidance: '' },
  { id: 'meeting-prep-contact-nudges', name: 'Key contact nudges', agent: 'athena', defaultGuidance: '' },
  { id: 'document-compiler-section-writing', name: 'Compiled document section writing', agent: 'iris', defaultGuidance: '' },
  { id: 'project-progress-review', name: 'Workstream progress review', agent: 'athena', defaultGuidance: '' },
  { id: 'build-task-decomposition', name: 'Build task decomposition', agent: 'hephaestus', defaultGuidance: '' },
  { id: 'chat-research-report-writing', name: 'Research report writing', agent: 'athena', defaultGuidance: '' },
] as const satisfies readonly PromptGuidanceDefinition[];
