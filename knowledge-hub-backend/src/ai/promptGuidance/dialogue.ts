export const DIALOGUE_PROMPTS = [
  { id: 'dialogue-policy-template', name: 'Dialogue turn contract', agent: 'athena', defaultGuidance: '' },
  { id: 'dialogue-thinking-pacing', name: 'Think-together pacing', agent: 'athena', defaultGuidance: '' },
  { id: 'dialogue-brainstorm-pacing', name: 'Brainstorm pacing', agent: 'athena', defaultGuidance: '' },
  { id: 'dialogue-interview-example', name: 'Dialogue example', agent: 'athena', defaultGuidance: '' },
  { id: 'dialogue-brainstorm-example', name: 'Brainstorm example', agent: 'athena', defaultGuidance: '' },
  { id: 'dialogue-spoken-input', name: 'Spoken input interpretation', agent: 'athena', defaultGuidance: '' },
  { id: 'dialogue-intent-interpretation', name: 'Dialogue intent interpretation', agent: 'athena', defaultGuidance: '' },
  { id: 'dialogue-mode-explore', name: 'Exploration turn hint', agent: 'athena', defaultGuidance: '' },
  { id: 'dialogue-mode-follow-up', name: 'Follow-up turn hint', agent: 'athena', defaultGuidance: '' },
  { id: 'dialogue-mode-deliver', name: 'Delivery turn hint', agent: 'athena', defaultGuidance: '' },
  { id: 'dialogue-mode-correction', name: 'Correction turn hint', agent: 'athena', defaultGuidance: '' },
  { id: 'dialogue-repair-clarify', name: 'Review-scope repair', agent: 'athena', defaultGuidance: '' },
  { id: 'dialogue-repair-correction', name: 'Correction repair', agent: 'athena', defaultGuidance: '' },
] as const;

export type DialoguePromptId = typeof DIALOGUE_PROMPTS[number]['id'];
