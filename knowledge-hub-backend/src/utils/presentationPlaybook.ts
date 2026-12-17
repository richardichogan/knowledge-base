// The script writing rules, script advice and presentation script playbook are editable feature guidance
// (operationalGuidance.ts: script-writing, script-advice, presentation-script-playbook), not code.
// The visual playbook's design direction is editable guidance (presentation-visual-playbook); the rules below are enforced
// by the designer's validation and stay in code.
// The visual playbook follows the McKinsey structure described at
// https://www.supernormal.com/blog/mckinsey-presentation-playbook.

/** The visual playbook rules the designer validates. Given to the visual designer for every theme, after the editable direction. */
export const PRESENTATION_VISUAL_PLAYBOOK = (maxWords: number, structuredWords: number): string => `PRESENTATION PLAYBOOK RULES. These rules apply in every theme and win over any guidance above that conflicts with them.
ACTION TITLES: every explanatory scene title is a complete sentence stating the conclusion, never a topic, in at most 12 words. priorDeckForms lists the titles already used, so continue that storyline rather than restating it.
WORD LIMIT: never more than ${maxWords} visible words in a scene, title included; a structured grid (lanes, roadmap, tiers, cards, table, KPI cards) may reach ${structuredWords}.
NO DENSE TABLES: at most 4 rows and 3 columns of short phrases.
SAY WHAT IT IS: no visible line may say only what something is not.
COLOUR: one dark base and one accent colour: the renderer draws every tone except a warning in the accent, so use warning only for the single gap or risk the eye must catch. Figures only when the narration states them.`;
