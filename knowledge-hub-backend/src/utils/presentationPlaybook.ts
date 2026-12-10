// The presentation playbook Richard requires for anything presented with slides: the McKinsey structure described at
// https://www.supernormal.com/blog/mckinsey-presentation-playbook. It applies to scripts whose kind includes a
// presentation; a plain script (a podcast, a voiceover) is exempt.

/** How a presentation script is structured. Given to Athena when she writes or restructures one. */
export const PRESENTATION_SCRIPT_PLAYBOOK = 'This script has a presentation attached, so it MUST follow the McKinsey presentation playbook. '
  + 'Answer first (Pyramid Principle): never build to a conclusion. '
  + 'The first section opens with SCQA: the Situation the audience already accepts, the Complication that creates urgency, the Question it raises (may be implicit), then the Answer, stated plainly with its 3-5 supporting points. '
  + 'No warm-up, biography or agenda before it. '
  + 'Each following section is one chapter that proves one supporting point: its heading states that point as a complete claim, it opens by saying it, then gives the evidence. '
  + 'Supporting points and the items inside them are MECE: no overlaps, nothing missing. '
  + 'The final section is next steps and implications: what happens next and what decision or action is needed. '
  + 'State recommendations directly: no hedging, apologies or permission-seeking; keep risks and limits separate from the recommendation. '
  + 'Leave out anything that does not support the answer. The section headings read in order must tell the whole argument. '
  + 'A plain script without a presentation is exempt from all of this.';

/** How the slides behave. Given to the visual designer for every theme. */
export const PRESENTATION_VISUAL_PLAYBOOK = (maxWords: number, structuredWords: number): string => `PRESENTATION PLAYBOOK (McKinsey). These rules apply in every theme and win over any guidance above that conflicts with them.
ACTION TITLES: every explanatory scene title is a complete sentence stating the conclusion, never a topic ("Women are still underrepresented in leadership", never "Leadership representation"), in at most 12 words. The body proves its title and nothing else. Read in order, the titles alone must give the whole argument; priorDeckForms lists the titles already used, so continue that storyline rather than restating it.
ONE IDEA PER SCENE. Two points are two scenes.
ABOUT 30 WORDS: never more than ${maxWords} visible words in a scene, title included; a structured grid (lanes, roadmap, tiers, cards, table, KPI cards) may reach ${structuredWords}. Short phrases, never paragraphs; the title carries the weight.
PYRAMID AND MECE: support the title with 3-5 parallel points that do not overlap and together cover it, worded in the same grammatical form. Never pad to reach a number.
DECK STRUCTURE follows the narration: the opening section shows the Situation, the Complication, then the Answer as an executive summary with its supporting points; each later section is a chapter proving one point; the final section shows next steps before the close.
NO DENSE TABLES: at most 4 rows and 3 columns of short phrases. If it matters, draw it; if it does not, leave it out.
THE RIGHT PICTURE makes the conclusion unavoidable: a 2x2 matrix for a trade-off, a pyramid for levels, an issue tree for a breakdown, a flow for a sequence, a contrast for before and after. Figures only when the narration states them.
RESTRAINT: white space is deliberate. No decorative imagery, filler shapes or hedging language. One dark base and one accent colour: the renderer draws every tone except a warning in the accent, so use warning only for the single gap or risk the eye must catch.`;
