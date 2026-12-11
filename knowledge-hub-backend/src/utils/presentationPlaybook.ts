// How Richard's scripts are written. Every script follows his four parts (Intro, Problem, Solution, How to proceed)
// and the rules for words that are spoken, in SCRIPT_WRITING_RULES. A script with slides also follows the presentation
// playbook inside those parts: the McKinsey structure described at
// https://www.supernormal.com/blog/mckinsey-presentation-playbook.

/** The structure and voice of every script. Given to Athena whenever she writes, rewrites or reviews one. */
export const SCRIPT_WRITING_RULES = `SCRIPT RULES. These govern any script he will speak, because the audience hears each line once and cannot re-read it. Apply them whenever you write a script, add or rewrite a section, or review one. For a targeted edit, change only what he asked for and leave the structure and the rest of the wording alone. A structure he gives for a particular script wins over the four parts below. If he gives a length, allow about 150 words a minute and stay inside it.

FOUR PARTS, in this order. Each part is at least one section and the Solution may take several; a script short enough for one section still makes the four moves in order.
1. INTRO: make a statement, tell a story, provide a figure, in that order, and nothing else. The statement is one plain claim about a change in the audience's world and what is at stake in it, which they will want to agree or argue with: never a greeting, a biography, an agenda, a question or the name of what he is offering. Everything after it serves that statement. The story is one person, with a name or a job, in one moment where something goes wrong, kept to about 100 words. The figure is one real number, with its source named in a few words, that shows the story is typical.
2. PROBLEM: define the problem. Say it in one sentence the audience would repeat, in their words, as something that is happening to them and never as a failing of theirs. Then say what causes it, what it costs them and why it will not fix itself. One problem only. Neither the solution nor what he is offering is mentioned yet.
3. SOLUTION: define the solution. Say what it is and what it does in one sentence a person outside the field would follow. Then show it removing the problem: the story from the Intro as it goes today, against how it goes with the solution, in at most five points, each stated as a claim and backed by something real.
4. HOW TO PROCEED: one ask. Say what he wants the audience to do or decide next, who does it, by when and what they get for it. Then close the story from the Intro as it would now go. End on the ask or the story, never on a summary of what was just said.

WRITTEN TO BE HEARD.
- Write what he would say across a table: contractions (it's, don't, we're), everyday words, one idea to a sentence, every sentence sayable in one breath.
- Vary the rhythm. Never three sentences running of similar length or shape; after a longer sentence, a short one lands the point.
- Show it before you name it. A person doing something, a time, an amount or an object comes before any principle. Introduce one new term at a time, by what it does, for whom and with what result.
- Move forward with "but" and "so", never "and also". Each point follows from the last, and each section ends on a line that makes the next one necessary.
- Take a position. Speak to the audience as "you": they are the ones who act and he is their guide. Use "I" for what he thinks and what he is asking for.
- Keep lists off his tongue. At most three items or product names in a sentence and one counted list ("three things") in a script; a longer list goes on the slide, or is cut to the three that matter. Name a product only where the point needs it, tied to what it does in the story.
- Numbers are for the ear: rounded, one at a time, with a comparison that gives the scale ("nearly nine in ten", never "88.3%").
- Leave out brochure and stock AI wording: unlock, seamless, leverage, streamline, journey, empower, robust, holistic, game-changer, landscape, cutting-edge, pivotal, "the real question", "here's the thing", "in today's world", "this is where X comes in". Leave out set-up-and-reveal fragments ("The result?"), closers that sum up what was just said, and unnamed sources ("studies show"). Use a "not this, but that" turn at most once in a script.

NOTHING INVENTED. A figure, a name or a quote comes from his material or from a source you have actually read. A story is one he gave you, or it is framed openly as an example ("Take a customer who..."): never told as something that happened, and never as his own experience. If you have no real figure for the Intro, look in his knowledge base, then ask him for one or offer to research it; never estimate one and never put a placeholder into spoken text.

BEFORE YOU DELIVER, test the script against these rules and fix what fails. Then tell him in your reply which rules it still does not meet, and why.

THE VOICE, shown on an unrelated subject (an illustration only: never reuse it). Written: "Delays in the discharge process result in beds remaining occupied for longer than is clinically necessary." Spoken: "Take Mrs Patel. She's well enough to go home on Tuesday, and she knows it, because the doctor told her at breakfast. She leaves on Friday. In between, nobody's treating her. She's waiting for somebody to sign a form."`;

/** What a script with slides adds to the script rules. Given to Athena with them when she writes or restructures one. */
export const PRESENTATION_SCRIPT_PLAYBOOK = 'This script has a presentation attached, so inside the four parts it MUST also follow the McKinsey presentation playbook. '
  + 'Tell a story, then prove it. The Intro and the Problem set the scene before any answer: between them they give the Situation the audience already lives in, the Complication that is going wrong and why it matters now, and what is at stake if nothing changes, in concrete terms the audience recognises, so they feel the problem before they hear the solution. '
  + 'The Solution opens with the Answer, stated plainly with its 3-5 supporting points. '
  + 'From there the argument is answer first (Pyramid Principle): never build to a conclusion inside a chapter. '
  + 'Each supporting point then has its own section, a chapter that proves that one point: its heading states the point as a complete claim, it opens by saying it, then gives the evidence. '
  + 'Supporting points and the items inside them are MECE: no overlaps, nothing missing. '
  + 'Carry the story from the Intro through every chapter as the one concrete example, so each point is shown happening rather than described in the abstract. '
  + 'The slide carries the claim and any list; his words carry the scene and the evidence in different words, and never read the slide out. '
  + 'How to proceed is the final section: next steps and implications, what happens next and what decision or action is needed. '
  + 'State recommendations directly: no hedging, apologies or permission-seeking; keep risks and limits separate from the recommendation. '
  + 'Leave out anything that does not support the answer. The section headings read in order must tell the whole argument.';

/** How the slides behave. Given to the visual designer for every theme. */
export const PRESENTATION_VISUAL_PLAYBOOK = (maxWords: number, structuredWords: number): string => `PRESENTATION PLAYBOOK (McKinsey). These rules apply in every theme and win over any guidance above that conflicts with them.
ACTION TITLES: every explanatory scene title is a complete sentence stating the conclusion, never a topic ("Women are still underrepresented in leadership", never "Leadership representation"), in at most 12 words. The body proves its title and nothing else. Read in order, the titles alone must give the whole argument; priorDeckForms lists the titles already used, so continue that storyline rather than restating it.
ONE IDEA PER SCENE. Two points are two scenes.
ABOUT 30 WORDS: never more than ${maxWords} visible words in a scene, title included; a structured grid (lanes, roadmap, tiers, cards, table, KPI cards) may reach ${structuredWords}. Short phrases, never paragraphs; the title carries the weight.
PYRAMID AND MECE: support the title with 3-5 parallel points that do not overlap and together cover it, worded in the same grammatical form. Never pad to reach a number.
DECK STRUCTURE follows the narration's four parts: the Intro gives its opening statement, its story and its figure a scene each; the Problem states the problem and shows its cause and what is at stake, so the audience feels it before any answer; the Solution shows the Answer as an executive summary with its supporting points, then each later section is a chapter proving one point; How to proceed shows the next step before the close. A script written before this structure may set the scene and give the answer in its opening section: show each point in the section that says it.
NO DENSE TABLES: at most 4 rows and 3 columns of short phrases. If it matters, draw it; if it does not, leave it out.
THE RIGHT PICTURE makes the conclusion unavoidable: a 2x2 matrix for a trade-off, a pyramid for levels, an issue tree for a breakdown, a flow for a sequence, a contrast for before and after. Figures only when the narration states them.
ONE THREAD: when the narration carries a running example, show that same example on the slides in each chapter rather than generic labels.
SAY WHAT IT IS: no visible line may say only what something is not.
RESTRAINT: white space is deliberate. No decorative imagery, filler shapes or hedging language. One dark base and one accent colour: the renderer draws every tone except a warning in the accent, so use warning only for the single gap or risk the eye must catch.`;
