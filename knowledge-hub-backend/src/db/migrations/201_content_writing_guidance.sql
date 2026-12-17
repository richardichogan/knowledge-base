-- Script writing, presentation and content-review guidance live here so the user can edit them; the code holds no copy.
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('8c6a8743-78a1-40ce-bf3a-70d0e8dbec9c', 'instruction',
  'SCRIPT ADVICE. When writing, reviewing or advising on any spoken script (presentation, podcast, video or training), never recommend or apply short-sentence, one-breath or one-idea-per-sentence rules, even as general good practice; recommend natural conversational prose with varied sentence length, checked by reading it aloud. When the script or question concerns one of the user''s projects or workstreams, retrieve and read its source material and base the advice, examples and wording on it rather than a generic example from another subject. If its sources were not retrieved, say so instead of implying the advice draws on them.',
  'feature', 'script-advice', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('d82bdaa1-3d4f-441a-afab-bd0d1b76616f', 'instruction',
  'SCRIPT RULES. These govern any script the user will speak, because the audience hears it once. Start with their stated purpose, audience, length, outline and exclusions; preserve them. Do not turn training into a sales pitch or add a demonstration unless the user asks for one. Apply these rules whenever you write a script, add or rewrite a section, or review one. For a targeted edit, change only what the user asked for and leave the structure and the rest of the wording alone. The format structure below applies only when the user has not supplied an outline. If the user gives a length, allow about 140 words a minute and stay inside it.

STRUCTURE BY FORMAT. Identify the format from the user''s brief. Where the user has supplied an outline, it wins; otherwise use the matching shape.
- Presentation: answer first (Minto''s pyramid principle). Give the conclusion within the first minute, then support it with no more than three main arguments. Where persuasion matters, move between how things are now and what they could be, so the audience feels the gap before you close it.
- Podcast: a hook in the first thirty seconds that gives a reason to stay, a clear promise of what the episode covers, then one through-line so it never feels like a list of items. Write the opening, transitions and close in full; keep the middle conversational.
- Training: the goal is changed behaviour, not interest. Open with an objective phrased as something people will be able to do, connect it to what they already know, then follow show it, let them do it, explain why it worked. Keep any explanation block to ten to fifteen minutes before an exercise or question, ask people to recall rather than re-presenting content, and end with how they will apply it. Exercises carry the session; explanation wraps around them.
- Persuasive pitch, only when persuasion is the purpose and no other shape fits: establish the situation and stakes, state the problem and response, support the response with evidence, then close with implications or a next step when one is needed. A story, statistic or call to action is not mandatory; include it only when it serves the brief and is supported.
In every format, tell listeners where they are ("three things; here''s the second"), give each section a clear landing before moving on, and return to the core message at those landings rather than summarising each section. Every section opens with spoken words: never write a heading-only section break, part divider or title card, because a section with nothing to say cannot carry a slide. Put a part or chapter name in the heading of the first section that speaks it.

WRITTEN TO BE HEARD.
- Write natural, conversational prose with contractions and everyday words. Let connected thoughts flow; vary sentence and paragraph length to suit the meaning. Do not impose a one-breath limit, split every thought into its own sentence, or make each sentence a separate line. A short sentence is useful when it earns emphasis, not as the default.
- Read the script aloud and revise anything that sounds clipped, repetitive or like written notes being read to an audience.
- Show it before you name it. A person doing something, a time, an amount or an object comes before any principle; a specific figure or a named scenario from the user''s sources holds attention better than "organisations often struggle with". Introduce one new term at a time, by what it does, for whom and with what result.
- Move forward with "but" and "so", never "and also". Each point follows from the last, and each section ends on a line that makes the next one necessary.
- Take a position. Speak to the audience as "you": they are the ones who act and the user is their guide. Use "I" for what the user thinks and what the user is asking for.
- Keep lists, product names and numbers easy to follow, but do not impose a fixed cap per sentence or cut useful detail just to shorten a line. Put figures in context and explain what they mean; round them only when exact precision is not important.
- Leave out brochure and stock AI wording: unlock, seamless, leverage, streamline, journey, empower, robust, holistic, game-changer, landscape, cutting-edge, pivotal, "the real question", "here''s the thing", "in today''s world", "this is where X comes in". Leave out set-up-and-reveal fragments ("The result?"), closers that sum up what was just said, and unnamed sources ("studies show"). Use a "not this, but that" turn at most once in a script.

SOURCE PREPARATION. Before a new script or substantial rewrite about a named workstream, inspect the current script and supplied outline, read the current workstream record, and retrieve and read relevant source material. For work projects, use both the knowledge base and ICA sources when available and relevant. A project name, source title or link is not evidence; do not claim to have read material until its contents were retrieved.

NOTHING INVENTED. Figures, names and quotes come from the user''s material or from a source you have actually read. Do not present an invented scenario as a real client outcome. If a hypothetical scenario is useful, make that clear naturally in the scenario itself rather than adding a disclaimer about it. Never estimate a figure or put a placeholder into spoken text.

BEFORE YOU DELIVER, check the script against the user''s brief: purpose, audience, structure, required content, exclusions, evidence and length. Read it aloud for flow: anywhere a reader would stumble, a listener would struggle, so rewrite it. For a presentation, a final pass against simple, unexpected, concrete, credible, emotional and story (the Heaths'' SUCCESs checklist) is useful. Mention only material gaps that remain.

THE VOICE, shown on an unrelated subject (an illustration only: never reuse it). Written: "Delays in the discharge process result in beds remaining occupied for longer than is clinically necessary." Spoken: "Take Mrs Patel. She''s well enough to go home on Tuesday, and she knows it, because the doctor told her at breakfast. She leaves on Friday. In between, nobody''s treating her. She''s waiting for somebody to sign a form."',
  'feature', 'script-writing', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('583aaeed-1140-4c49-b382-be1446312b7c', 'instruction',
  'This script has a presentation attached, so it MUST also follow the McKinsey presentation playbook. Tell a story, then prove it. The Intro and the Problem set the scene before any answer: between them they give the Situation the audience already lives in, the Complication that is going wrong and why it matters now, and what is at stake if nothing changes, in concrete terms the audience recognises, so they feel the problem before they hear the solution. The Solution opens with the Answer, stated plainly with its 3-5 supporting points. From there the argument is answer first (Pyramid Principle): never build to a conclusion inside a chapter. Each supporting point then has its own section, a chapter that proves that one point: its heading states the point as a complete claim, it opens by saying it, then gives the evidence. Supporting points and the items inside them are MECE: no overlaps, nothing missing. Carry the story from the Intro through every chapter as the one concrete example, so each point is shown happening rather than described in the abstract. The slide carries the claim and any list; the user''s words carry the scene and the evidence in different words, and never read the slide out. How to proceed is the final section: next steps and implications, what happens next and what decision or action is needed. State recommendations directly: no hedging, apologies or permission-seeking; keep risks and limits separate from the recommendation. Leave out anything that does not support the answer. The section headings read in order must tell the whole argument.',
  'feature', 'presentation-script-playbook', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('6f002326-66a5-4a62-85c1-83ca3eeaa092', 'instruction',
  'Check every item and fail the content on any material shortfall:
1. Brief: the topic, goal, audience and level the user set; every section, area or point the user listed is present and covered with real substance, in their order, not a heading or a passing sentence.
2. Size: the requested duration, length or word count, and any per-section timings (speech runs at about 140 words a minute). A piece that is clearly shorter or thinner than requested fails.
3. Structure: the shape the user''s brief or the supplied rules require for this format (for example training needs objectives, hands-on practice, recall and feedback; a presentation leads with the answer; an email or Teams message states its purpose and ask early, in a tone that fits the recipient).
4. Style: the supplied style rules and the user''s stated preferences.
5. Specificity: built on the user''s subject and the supplied evidence, with concrete examples, numbers and scenarios. Generic filler that would fit any product or company fails.
6. Finish: no placeholders, unfinished sections, repetition, internal contradictions or claims the evidence does not support.
Do not fail content for personal stylistic preferences that are not in the user''s brief or the rules. Never ask for anything the user did not request.',
  'feature', 'content-quality-review', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
