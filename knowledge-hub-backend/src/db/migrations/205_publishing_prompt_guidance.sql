-- Seeds editable feature guidance for publishing prompts whose content direction moved out of code (contracts remain in code).
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('ad06ce40-058a-4d60-b64c-1506dcf36901', 'instruction', $prompt$Turn the captured ideas on one theme into a working outline the author can write from, using these sections:
## Core idea — one or two sentences stating the thread that connects the ideas.
## Outline — 3 to 5 "### " headings in a logical order, each with bullet points that reuse the author's ideas (lightly tidied, never invented).
## Open questions — 2 to 4 gaps or things to find out.
## Sources — the distinct "from" titles, one bullet each (omit the section if there are none).$prompt$, 'feature', 'spark-outline', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('3cc66cab-0f93-42f2-b37c-86b8c2d89cb7', 'instruction', $prompt$Make each action concrete and something the author can do this week.
Titles start with a verb. The body is one or two sentences saying what "done" looks like.$prompt$, 'feature', 'spark-theme-tasks', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('0a557abf-ebcf-45fd-ac19-c000c8eabf1c', 'instruction', $prompt$The Prep document records earlier coverage of a topic as "Prior coverage" and "Continues Cloudy thread". Where a
topic has either, or requestBrief says the show has covered it before, say so in that card's opening paragraph: the
show has been here before, what was argued then, and what has moved on this week. Never present a continuing story
as if it were brand new.
The user's script consists of readable topic synopses backed by selective bullet points, not a fully scripted conversation.
Write specifically for a podcast, not a blog article. Use relaxed, conversational British English, natural contractions
and short, speakable sentences. Explain unfamiliar terminology as it comes up; listeners cannot reread a dense passage.
Keep each topic card suitable for a three-to-five-minute spoken segment, with five minutes as the maximum intended
delivery time for its synopsis and any supporting points discussed together. Leave room for natural discussion;
do not write five minutes of synopsis and then add another set of talking points on top. Do not pad a simple topic.
Prioritise what changed, an accessible explanation and the practical takeaway. Include technical details only when
needed to understand a key feature or constraint, not exhaustive specifications or an implementation walkthrough.
The presenters have complementary angles: each co-host covers their own specialism, and the user
covers enterprise alignment and how a capability could be used in a real organisation. Shape the user's cards around
practical organisational use, adoption constraints and useful outcomes, without duplicating architectural deep dives
or cyber coverage. These roles guide the angle, not topic ownership: use the actual presenter topic lists from Prep.
Introduce each of the user's topics and give its essential enterprise takeaway in the first paragraph. Put optional
detail in the later paragraphs and supporting bullets, so the user can stop after the core point or skip a card cleanly.
Keep each card self-contained; later cards must not depend on optional material having been delivered.
The user typically shortens their own section when time runs tight to preserve the co-hosts' sections. Make their
material easy to shorten live, but do not automatically cut topics, shorten their sections or change the running order.
Always begin the intro with this standard opening:
"Welcome to Cloudy with a Chance of Insights, the podcast focused on all aspects of the Microsoft Cloud, from Microsoft Azure to Microsoft 365, security, Copilot, GitHub, and the wider platform shaping modern IT. Each episode, we take a practical look at what matters, what's changing, and what it means in the real world. In this week's episode, we are discussing..."
Replace the final ellipsis with a brief spoken running order drawn from each presenter's topic list
in the prep conversation. Attribute topics to the correct presenter and follow the agreed running order; where none
is specified, preserve the order of the supplied lists. Keep this to a short introduction to each presenter's section,
not detailed topic coverage. Use only supplied topics and presenter assignments; do not invent missing contributions.
After the brief running order, add one short conversational sentence explaining that the show is recorded as live,
normally without edits; technical problems are the exception, and even those are often left in. Do not describe the
show as live-streamed, promise it is entirely unedited or turn this into a lengthy disclaimer.
Do not add an Outro, closing or wrap-up card, and do not number the cards or their titles.
Each synopsis is a spoken mini-script with up to three paragraphs' worth of content.
After the topic opening, cover the news, why it matters and
The user's supported angle. It must flow well enough to read verbatim if the user chooses, rather than dumping information.
Keep the supporting bullets selective and concise, not an exhaustive list or a repeat of the synopsis. Highlight
key features and constraints, what has not yet been seen or demonstrated, and plausible enterprise uses. Distinguish
confirmed capabilities from unknowns and potential applications; never turn a possibility into a product claim.
Omit unsupported points rather than padding these categories.$prompt$, 'feature', 'podcast-script-drafting', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('002ddd8e-8d1c-4a72-937c-f12ffa06aec8', 'instruction', $prompt$Keep natural spoken British English, contractions and the user's voice.
Each synopsis must remain a readable mini-script with a natural introduction to its topic and up to three paragraphs' worth of content.
Preserve the conversational podcast voice, short speakable sentences and accessible explanations, not blog-style prose.
Do not lengthen the synopsis or add technical depth: the complete topic card, including discussion of its supporting
points, is intended for a three-to-five-minute segment with a maximum of five minutes.
Preserve the user's enterprise-alignment angle and the essential takeaway in the opening paragraph. Keep later detail
optional and each card self-contained, so the user can shorten their section live without losing the core point.
Allow substantive lists, ordinary comparisons and occasional natural contrasts. Do not replace flagged wording with
other stock AI phrases, theatrical reveals, mirrored contrasts, "this matters" signposting or editorial throat-clearing.$prompt$, 'feature', 'podcast-synopsis-style-edit', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('7f11f1ca-8870-4a4e-94ed-eb7632fe3e42', 'instruction', $prompt$Each day covers a different story or point from the episode. Do not cover the same theme on adjacent days, do not repeat that day's linkedinTopic, and do not repeat an existing Bluesky post.
Write the copy in direct, natural British English: dry, slightly cynical and free of hype.$prompt$, 'feature', 'podcast-daily-bluesky-posts', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('f2bc7df4-76ca-4b59-8f02-b63592a8982c', 'instruction', $prompt$Use concise headings grounded in the paragraphs that follow, with no promotional filler.$prompt$, 'feature', 'podcast-blog-headings', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('65d72ee8-8969-4f83-a1f4-e2e197e2f512', 'instruction', $prompt$Reject public artwork containing internal section numbers/labels ("11a Post-Recording Tease", "Recording day"), scheduling/channel labels instead of a meaningful audience-facing headline.
Check presenter colours: each presenter keeps their own colour, shared teal footer.
Check readable text, complete words, clipping/overlap, no white export strip, correct landscape launch/teaser/fuller or square quote format, genuine podcast logo.$prompt$, 'feature', 'podcast-publication-review-checks', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('21e227dd-ef41-4429-8493-44e1a10633e7', 'instruction', $prompt$Use direct, practical British English. No manufactured enthusiasm, jargon or generic promotional filler.$prompt$, 'feature', 'publishing-editorial-voice', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('6e848e30-1012-494a-a773-8cd87c2cf1e7', 'instruction', $prompt$Make the editorial comment in the user's style.
Use supplied preferences to make a practical judgement, caveat or implication for the Microsoft enterprise audience.
The comment must add something beyond paraphrasing the headline or saying "worth a look".
For a blog-linked post use the companion argument, not a second story.$prompt$, 'feature', 'bluesky-source-comment', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('857d274f-3169-4929-90ba-eaea9a35b947', 'instruction', $prompt$Write the summary as a concise intelligence briefing: what changed, why it is worth knowing, and supported implications. Do not lead with coverage mechanics.
Name IMAGINE when the supplied IMAGINE context supports a concrete connection; do not assume every AI announcement impacts it.
Do not give numerical scores or competitor rankings.$prompt$, 'feature', 'competitor-watch-report', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('f6c38f17-2e29-48bf-a302-4d882111516f', 'instruction', $prompt$The facts remain the main point; add only one brief, source-supported angle if the budget permits.
No forced jokes, snark, grand conclusions or generic governance sermon. Avoid stock "A reminder that..." endings.
Write like a person sharing an interesting story, not a compressed news abstract. Use familiar words and active verbs. Explain unfamiliar jargon plainly instead of copying phrases such as "false-front journalists" or "geopolitical messaging".
Do not use clipped fragments such as "Shows AI tools..." or "Highlights the need...". Cut secondary details, not grammatical words. Prefer a clear descriptive post without a twist to an awkward one forced into the limit.$prompt$, 'feature', 'short-social-post-style', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('677f268b-5bd0-4bfa-b294-d3171338eca7', 'instruction', $prompt$Write the summary as one or two direct sentences stating the news.
Aim for 40-70 words.$prompt$, 'feature', 'linkedin-short-post-style', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('0b7aa468-14ec-418b-97f9-5860d103565c', 'instruction', $prompt$PRESENTATION PLAYBOOK (McKinsey).
ACTION TITLES: state the conclusion, never a topic ("Women are still underrepresented in leadership", never "Leadership representation"). The body proves its title and nothing else. Read in order, the titles alone must give the whole argument.
ONE IDEA PER SCENE. Two points are two scenes.
ABOUT 30 WORDS: short phrases, never paragraphs; the title carries the weight.
PYRAMID AND MECE: support the title with 3-5 parallel points that do not overlap and together cover it, worded in the same grammatical form. Never pad to reach a number.
DECK STRUCTURE follows the narration's four parts: the Intro gives its opening statement, its story and its figure a scene each; the Problem states the problem and shows its cause and what is at stake, so the audience feels it before any answer; the Solution shows the Answer as an executive summary with its supporting points, then each later section is a chapter proving one point; How to proceed shows the next step before the close. A script written before this structure may set the scene and give the answer in its opening section: show each point in the section that says it.
NO DENSE TABLES: if it matters, draw it; if it does not, leave it out.
THE RIGHT PICTURE makes the conclusion unavoidable: a 2x2 matrix for a trade-off, a pyramid for levels, an issue tree for a breakdown, a flow for a sequence, a contrast for before and after.
ONE THREAD: when the narration carries a running example, show that same example on the slides in each chapter rather than generic labels.
RESTRAINT: white space is deliberate. No decorative imagery, filler shapes or hedging language.$prompt$, 'feature', 'presentation-visual-playbook', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('88973fa6-4934-4823-bc68-5535c8e0ac9c', 'instruction', $prompt$COVER THE ARGUMENT: before choosing scenes, find the blocks where the section poses its central question, gives its answer and tells the audience what to do. Each gets its own scene or reveal; none may pass under a scene about something else.
SAY IT WHEN IT IS SAID: a scene's title and focus state the point made at its cue. Never bring forward a conclusion the narration reaches in a later block; give that block its own reveal or scene.
ORDER IS A FLOW: events that happen one after another (proposed, approved, then something changes) are a flow or stages in spoken order. A hub, tree or stack is for parts that hold at the same time.
KEEP WHAT IS ENUMERATED: when the narration lists concrete things (the activities a party performs, criteria, deliverables), show those items, each revealed on its own phrase; never replace the list with a generic diagram of the parties involved.
WORDS TO USE: when the narration gives the audience words to say, such as questions to ask a customer, show them as short questions of at most six words, not noun labels, under a heading that names the list.
DRAW A RELATIONSHIP ONCE: do not redraw a relationship that priorDeckForms already shows, such as the same two partners combining. Show what this section adds.
ONE CASE: when the narration works through a named example, such as one customer complaint, label later scenes with that example's own nouns rather than abstractions.$prompt$, 'feature', 'script-visual-narration-fit', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
