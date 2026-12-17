import type { PromptGuidanceDefinition } from './types.js';

// Editable writing/design direction only. Output contracts, required headings, limits, scope and safety rules stay in code.
export const DESIGNS_PROMPTS = [
  { id: 'workforce-specification-writing', name: 'Workforce specification writing', agent: 'daedalus', defaultGuidance: '' },
  { id: 'imagine-workforce-architecture-writing', name: 'Workforce architecture writing', agent: 'daedalus', defaultGuidance: '' },
  { id: 'imagine-demo-architecture-writing', name: 'IMAGINE demo architecture writing', agent: 'daedalus', defaultGuidance: '' },
  { id: 'imagine-workforce-design', name: 'IMAGINE workforce member design', agent: 'daedalus', defaultGuidance: '' },
  { id: 'design-spec-rewrite', name: 'Spec regeneration from use case', agent: 'daedalus', defaultGuidance: '' },
  { id: 'design-spec-completeness', name: 'Spec completeness', agent: 'daedalus', defaultGuidance: '' },
  { id: 'imagine-spec-writing', name: 'IMAGINE spec section writing', agent: 'daedalus', defaultGuidance: '' },
  { id: 'blueprint-visual-direction', name: 'Blueprint visual direction', agent: 'athena', defaultGuidance: '' },
  { id: 'freeform-slide-direction', name: 'Freeform slide direction', agent: 'ariadne', defaultGuidance: '' },
  { id: 'diagram-design-direction', name: 'Diagram design direction', agent: 'ariadne', defaultGuidance: '' },
] as const satisfies readonly PromptGuidanceDefinition[];
