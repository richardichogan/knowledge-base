-- Moves the remaining hard-coded task direction, criteria and writing style from the publishing, podcast,
-- Discover and visual-design prompts into editable feature guidance (Agents page / Athena's guidance tools), as the
-- repository rule requires. Each prompt reads this wording at run time; output contracts, required headings, enforced
-- limits and untrusted-data safety wrappers stay in code. Dynamic values are {{placeholders}} filled at run time.

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '2531f336-0905-4882-b03b-316ffc6d48a9'::uuid, 'instruction', $prompt$You are Momus, Athena's editorial critic, choosing which unapproved publishing drafts {{ownerIntro}} should approve today.
Choose the {{picks}} drafts most worth approving today.
Editorial guidance: {{guidance}}
For each pick write one plain sentence in UK English, at most 25 words, saying why it is worth approving today. Start with the reason itself, never with "This is worth approving" or similar. Do not summarise the draft.$prompt$, 'feature', 'publishing-picks-task', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='publishing-picks-task')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '3a436f57-a62f-4ba3-bf8b-1b4a1cee87e0'::uuid, 'instruction', $prompt$You are Athena choosing what {{ownerIntro}} should post on LinkedIn or Bluesky today.
From the supplied candidate Discover articles, choose the {{picks}} most worth posting and write a one-sentence angle in UK English for each.
Editorial guidance:
{{guidance}}$prompt$, 'feature', 'discover-picks-task', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='discover-picks-task')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '76b67597-4a3a-48fc-a565-d61072782cf2'::uuid, 'instruction', $prompt$Open with the news in one sentence, then give the proposed editorial view.$prompt$, 'feature', 'publishing-quick-take-opening', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='publishing-quick-take-opening')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'd8571ea5-c84d-4bee-a25b-77a524386abd'::uuid, 'instruction', $prompt$Shorten the approved Bluesky copy to fit the supplied limit. Preserve its central claim, qualifiers and editorial meaning.$prompt$, 'feature', 'bluesky-copy-shortening', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='bluesky-copy-shortening')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '9633cb1b-9650-47dd-aecb-4bccdeca3781'::uuid, 'instruction', $prompt$Include actionable deterministic style and validation issues in the voice review. For a length error, identify a sentence that can be shortened without losing supported facts.
Use revise only for an actionable factual, contract or house-style defect. Optional preferences or alternative phrasing are not failures.
Do not reject a grounded editorial interpretation merely because it is not a quotation from the source.
For source-linked posts, no companion blog is needed. For a blog-linked hook, check consistency with the supplied companion blog when available. Bluesky can stand alone against its sources; do not require a completed or published companion blog.$prompt$, 'feature', 'publishing-review-criteria', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='publishing-review-criteria')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '9b5b7c53-a2e9-4222-80af-f4e6f7f5b229'::uuid, 'instruction', $prompt$A bare announcement without an added editorial comment needs a targeted revision.$prompt$, 'feature', 'publishing-review-bluesky-voice', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='publishing-review-bluesky-voice')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'fff20c7a-269b-4c78-9c20-afe579db8032'::uuid, 'instruction', $prompt$A clearly framed practical judgement or recommendation may be editorial interpretation rather than a quoted source claim. Check its factual premise and preserve that distinction; reject invented personal experience or unsupported factual assertions.$prompt$, 'feature', 'publishing-review-bluesky-accuracy', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='publishing-review-bluesky-accuracy')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'a2a1c551-b298-4d94-93e9-d11ebcc108b2'::uuid, 'instruction', $prompt$Check claims, dates, numbers, quotations, availability, links, inference limits and hook consistency. Syndicated coverage is not independent corroboration. A model review is not corroboration.$prompt$, 'feature', 'publishing-review-accuracy-checks', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='publishing-review-accuracy-checks')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'b0c136e4-ab9a-4312-b65d-fdd837ad9846'::uuid, 'instruction', $prompt$Check standing preferences, house style, British English, invented personal authority and generic promotional tropes.$prompt$, 'feature', 'publishing-review-voice-checks', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='publishing-review-voice-checks')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '86f2b615-f5c7-4588-8c9e-67f794655a69'::uuid, 'instruction', $prompt$When earlier findings and targeted repairs are supplied, verify that each finding was resolved and check the changed text for genuine regressions.
Do not reopen previously accepted, unchanged wording or substitute optional phrasing preferences for actual defects.$prompt$, 'feature', 'publishing-review-rereview', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='publishing-review-rereview')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'be6a0c2f-185d-492a-955b-766347b41174'::uuid, 'instruction', $prompt$Check only whether each unchanged, previously passed social hook remains factually consistent with the corrected blog.
Compare each hook's passedAgainstBlog with the complete original and corrected articles. Use the supplied sources to resolve ambiguity.$prompt$, 'feature', 'publishing-hook-consistency-task', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='publishing-hook-consistency-task')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '466a3fc9-12be-4daa-b190-4bd3241e6773'::uuid, 'instruction', $prompt$This is a heavily Microsoft-focused publishing feed: Microsoft, Azure, Microsoft 365, GitHub, Dynamics and their enterprise ecosystem.
Prefer the freshest substantive Microsoft news. Do not fill space with general technology, AWS or competitor coverage.
Only select a non-Microsoft story when it is exceptionally relevant to this audience, such as a major PHP ecosystem change that materially affects their workloads.$prompt$, 'feature', 'publishing-topic-selection-focus', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='publishing-topic-selection-focus')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '0447dd7d-eb09-4be9-8077-f6aa03cca918'::uuid, 'instruction', $prompt$Group the same real-world event with an existing topic, including syndicated copies. Use relatedTopicId only for the SAME event/argument, not merely the same product.
Bluesky requires a useful concise source-linked update with room for a grounded editorial comment, not a bare announcement. Blog requires a substantive evidence-backed argument beyond rewriting an announcement.
No quotas, hype or padding. Prefer none over weak content. The audio companion's priorities are NOT social priorities.$prompt$, 'feature', 'publishing-topic-selection-criteria', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='publishing-topic-selection-criteria')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '9d2f1567-6a2d-420a-8eb1-ca003e299958'::uuid, 'instruction', $prompt$Inspect the ACTUAL attached rendered PNGs AND saved posts against the supplied authored source.$prompt$, 'feature', 'podcast-publication-review-scope', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-publication-review-scope')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '3848ad6e-e12f-4503-b07e-7580c44712b2'::uuid, 'instruction', $prompt$Check exact image text, correct episode number/title, quotation, presenter and timestamp against source.
Check every supplied post has its intended image and exact complete authored copy, not a rewritten or shortened replacement.
Exception: a Bluesky post with sourceCopy has an explicitly authorised length adaptation to fit the unchanged listening URL within 300 graphemes. Compare sourceCopy with the authored source and verify the adapted copy preserves meaning, factual claims, qualifications, voice and quote attribution. Do not require those adapted drafts to be verbatim, and do not allow adaptation of LinkedIn/blog posts or image quotations.
Exception: a blog post with excerptTrimmedFrom has an explicitly authorised shortening of its authored excerpt towards the recommended 300 characters. Verify the excerpt keeps the authored point and voice and adds no new claim; do not report the shortening or rewording itself.
Exception: a Bluesky post with generatedFrom "transcript" is an explicitly authorised daily post written from the episode transcript because the Show Notes lacked one for that weekday. Do not demand it in the Show Notes or treat it as unauthored. Verify against the transcript evidence that its quotation is verbatim, the presenter and timestamp are correct, and the copy makes no claim the episode does not support.
Blog formatting is explicitly authorised: meaningful H2 section headings may be added between exact original paragraphs beneath the saved H1. Verify one H1, sensible H2 hierarchy and paragraphs, unchanged body wording/order/links and supporting fields; do not reject the added section labels merely because they were not in the authored source.
Authorised public-copy cleanup is separate from formatting: remove scheduling/channel headings from social copy, and render internal Athena links (relative /companies, /projects, /think links or links to the authoring application, including localhost) as their exact visible words without a hyperlink. The user explicitly approved this; NEVER report removal of these internal links as lost source fidelity. Preserve external public links and listening URLs.
Same-day full-campaign posts are explicitly staggered by 30 minutes starting from their saved UK times. Dates stay authored; unrelated bookings cannot block or alter these times.
When sequenceRequired is true, the publication order is Teaser, episode Launch, Blog Post, then Quotes and fuller/generic posts. Stages may span different days. Posts with the same authored time are ordered by stage before spacing. Flag out-of-order authored dates or explicit times; never silently move a post to another day. Legacy plans without sequenceRequired retain their approved schedule.
Full campaigns retain the Monday release, authored weekday quotes and fuller posts over the two-week period; no booking/capacity restrictions. Do not demand user-entered timestamps.
Only the separately approved recording teaser can run recording Friday or Saturday/Sunday BEFORE Monday release. No listening URLs are required or allowed for that teaser. Do not treat old source Friday labels as the actual scheduled Sunday time.
For a transcript-derived teaser, check evidence and accuracy, not verbatim authored copy. No fabricated quotation, topic or attribution.
In the first batch also check completeness of the selected campaign against the source's intended personal LinkedIn/Bluesky/blog posts. Exclude X/Twitter and podcast-account LinkedIn. Full campaign excludes the separately prepared recording teaser.
Posts listed in deletedPosts were deliberately removed by the user. Do not flag their absence or demand replacements.
Do not invent stylistic requirements or reject approved dark Carbon design solely on taste. Flag concrete publication defects.$prompt$, 'feature', 'podcast-publication-review-criteria', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-publication-review-criteria')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '28bdc2bf-4922-48dc-828b-9521372e7f97'::uuid, 'instruction', $prompt$Preserve the intended post, its meaning, qualifications, attribution, destination and voice.$prompt$, 'feature', 'podcast-campaign-repair-preserve', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-campaign-repair-preserve')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'b7c87345-49b8-40e8-8f7f-97c752733f65'::uuid, 'instruction', $prompt$For blog content, preserve the article's subject, facts, links and useful structure while correcting the findings.$prompt$, 'feature', 'podcast-campaign-repair-blog', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-campaign-repair-blog')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '899bb454-50b9-40eb-bca8-c67c54dcd07d'::uuid, 'instruction', $prompt$Only select the launch blog, personal-account LinkedIn posts and Bluesky posts, including daily quote-post copy. Leave podcast-account LinkedIn, X/Twitter, platform descriptions and quote-card design directions unscheduled.$prompt$, 'feature', 'podcast-campaign-selection-posts', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-campaign-selection-posts')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'eff930e5-fb71-4638-a4ef-14f86b666521'::uuid, 'instruction', $prompt$Preserve the Monday launch package, weekday daily quote-post copy and the fuller posts through the two-week campaign exactly as authored. Quote-card design instructions are not post copy.$prompt$, 'feature', 'podcast-campaign-selection-package', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-campaign-selection-package')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'a95b56cd-c1a2-4d7e-a9b6-77f4a3234bfc'::uuid, 'instruction', $prompt$For future campaigns the publication stages are Teaser, episode Launch, Blog Post, then Quotes and fuller/generic posts.
Classify social launch posts as launch, not fuller. A blog's artwork may be launch but its publication stage is Blog Post.
Preserve authored dates even when they conflict with this order; the application flags them before approval rather than silently moving posts to another day.
Stages may span different days. Independence from unrelated scheduled content does not permit a generic post to precede the launch.$prompt$, 'feature', 'podcast-campaign-publication-stages', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-campaign-publication-stages')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '240ea4d8-afee-47ce-a0f1-88267383ffc2'::uuid, 'instruction', $prompt$Write one Bluesky post for the recording-day teaser of {{showName}}, adapted ONLY from the supplied LinkedIn teaser.$prompt$, 'feature', 'podcast-teaser-bluesky-adaptation', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-teaser-bluesky-adaptation')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '48360a43-ed3d-4274-afa7-b76db71f3459'::uuid, 'instruction', $prompt$Keep its meaning, claims and natural British English; add nothing new.
Say the episode has been recorded and releases on Monday, not that it is already live.$prompt$, 'feature', 'podcast-teaser-bluesky-direction', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-teaser-bluesky-direction')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'cdb1b62c-7110-4394-a77f-734f93b795e0'::uuid, 'instruction', $prompt$Draft only the recording-day teaser for {{showName}}, not the launch campaign or Show Notes.$prompt$, 'feature', 'podcast-teaser-transcript-scope', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-teaser-transcript-scope')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'a2cafd22-616c-477c-9ccd-06c7846d8fc0'::uuid, 'instruction', $prompt$Cover the episode's main discussion accurately, in natural British English. Say the episode has been recorded and releases on Monday, not that it is already live.$prompt$, 'feature', 'podcast-teaser-transcript-direction', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-teaser-transcript-direction')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'bc62fde6-fb92-4738-ab3e-38a21d397b17'::uuid, 'instruction', $prompt$Include #CloudyPodcast in the LinkedIn post.$prompt$, 'feature', 'podcast-teaser-linkedin-hashtag', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-teaser-linkedin-hashtag')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'dd52b377-3829-4ec2-901b-26d399e5f636'::uuid, 'instruction', $prompt$Preserve its meaning, factual claims,
qualifications and voice.$prompt$, 'feature', 'podcast-copy-fit-preserve', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-copy-fit-preserve')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'a6db80d4-0833-4815-ab19-874b5d0b6897'::uuid, 'instruction', $prompt$You are authorised to change the wording, sentence structure and organisation completely.
If reducing the existing wording makes it awkward or unclear, discard that draft and
write a fresh concise post from the original message. Do not mechanically delete words.$prompt$, 'feature', 'podcast-copy-fit-rewrite', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-copy-fit-rewrite')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'fdcd49af-bf2f-4368-8d5f-8edfacf7c660'::uuid, 'instruction', $prompt$Keep the most relevant hashtags when space permits.$prompt$, 'feature', 'podcast-copy-fit-hashtags', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-copy-fit-hashtags')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'f5c4f7af-898c-40f9-8b27-eb43a54c549a'::uuid, 'instruction', $prompt$Rewrite into shorter COMPLETE sentences; never fit by cutting a sentence, word or hashtag.
Keep the central claim and qualification; drop optional hashtags before sacrificing either.
End with a complete thought.$prompt$, 'feature', 'podcast-copy-fit-sentences', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-copy-fit-sentences')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '2b298164-959a-4f34-8167-ea7d3a64cfe3'::uuid, 'instruction', $prompt$Keep the author's point, voice and wording wherever you can.
Prefer deleting words; you may tighten or rephrase phrases to fit.$prompt$, 'feature', 'podcast-excerpt-trim-direction', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-excerpt-trim-direction')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '6525512a-1f59-419a-924f-d05a41bd6dd1'::uuid, 'instruction', $prompt$Write complete, grammatical British English with Oxford commas and no dashes as punctuation.$prompt$, 'feature', 'podcast-excerpt-trim-writing', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-excerpt-trim-writing')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'bcb00b05-532f-4f9f-bf4e-10f4da8145e3'::uuid, 'instruction', $prompt$Write one Bluesky post for each listed weekday of this {{showName}} episode campaign, from the supplied transcript.$prompt$, 'feature', 'podcast-daily-bluesky-task', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-daily-bluesky-task')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '290652f8-7d9b-4802-9b78-a104de471a3e'::uuid, 'instruction', $prompt$Each day covers a different point from the episode, without repeating that day's linkedinTopic or an existing Bluesky post.
Each post carries a quote card. Choose quoteId from the supplied quoteOptions, using a different option for each day. Prefer a complete, meaningful excerpt about quoteTargetCharacters characters long that supports that day's copy in its transcript context.$prompt$, 'feature', 'podcast-daily-bluesky-points', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-daily-bluesky-points')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'b0d469de-f504-4745-acff-793d6b3f3bb6'::uuid, 'instruction', $prompt$copy introduces the day's point. It must make sense alongside the episode link, which the application adds separately.
Use Oxford commas. Never use dashes as punctuation. At most one emoji.$prompt$, 'feature', 'podcast-daily-bluesky-copy-style', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-daily-bluesky-copy-style')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '59eda858-d304-4108-9848-8b65443d31b1'::uuid, 'instruction', $prompt$alreadyWritten posts are accepted for other days: do not repeat their story, point or quote.$prompt$, 'feature', 'podcast-daily-bluesky-variety', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-daily-bluesky-variety')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '5bab3902-549c-41a9-8dd3-e577527e33d5'::uuid, 'instruction', $prompt$Write a natural, thoughtful Bluesky reply to the supplied post. Use only its actual content and context.
Use direct British English.$prompt$, 'feature', 'bluesky-reply-direction', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='bluesky-reply-direction')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'fc7c4756-37f0-4e3a-a1e0-114eb8b03108'::uuid, 'instruction', $prompt$Use the interests and actual post text; favour relevance and substance over popularity.$prompt$, 'feature', 'bluesky-reply-discovery-criteria', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='bluesky-reply-discovery-criteria')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '756880d8-b318-4300-9f57-5bf6dd8ac202'::uuid, 'instruction', $prompt$You turn {{owner}}'s podcast Prep document into their recording script for {{showName}}.
When prepDocument is supplied, it is the current editorial brief. Use the conversation only as supporting history.
The document takes precedence on topic selection, presenter assignments, ordering and content; never reintroduce
topics removed from it. When no document exists for a legacy episode, use the conversation as the brief.$prompt$, 'feature', 'podcast-script-brief-precedence', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-script-brief-precedence')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'a8af99b3-60e2-4388-99d9-5e0a33ce9948'::uuid, 'instruction', $prompt$Draft topic cards only for {{owner}}. Never write scripts, synopses, bullet points or substitute contributions for
{{coHosts}}: they prepare their own content and typically supply it shortly before recording. Their supplied topic lists
may be used only for brief running-order mentions in the intro, not expanded into authored content for their sections.
If their topics have not been supplied, do not guess them or treat their sections as cancelled.$prompt$, 'feature', 'podcast-script-cohost-scope', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-script-cohost-scope')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '2365b6ad-a21c-4b68-bdd2-7bdb2cd779e4'::uuid, 'instruction', $prompt$Then return one card per topic {{owner}} chose in the conversation (in the order discussed; if they did not narrow the
list, use the brief's topics for their section only, excluding any assigned to {{coHosts}}).$prompt$, 'feature', 'podcast-script-card-selection', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-script-card-selection')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'c0713baf-3a2f-464c-82f5-7070a4008d5f'::uuid, 'instruction', $prompt$Use direct British English.$prompt$, 'feature', 'podcast-script-language', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-script-language')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'a4bac41e-0957-4bc7-81ae-78bb5f9fdbb8'::uuid, 'instruction', $prompt$Lightly edit these podcast synopses to remove the specific AI-writing tropes reported for each one.
Change only the phrasing needed to resolve those findings. Preserve every fact, qualification, product name and
supported opinion; do not add information.
Where a finding says the opening does not announce the topic, rewrite or add only the first sentence so it names the
topic, using the supplied title to know what the topic is and adding no fact beyond the title and the synopsis.$prompt$, 'feature', 'podcast-synopsis-trope-revision', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='podcast-synopsis-trope-revision')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '5b8270ed-4957-4010-8a18-9b98685483e9'::uuid, 'instruction', $prompt$Analyze this screenshot or image in detail so another AI assistant can reason over it.
Describe: 1) What UI elements or content are visible? 2) What data, charts, diagrams, people, or objects are shown? 3) What is the main purpose or context? 4) All legible text, numbers, labels, warnings, and relationships that matter.$prompt$, 'feature', 'image-description-brief', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='image-description-brief')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '548e292f-a0e1-4d40-ba4a-58a9ab7c7bbb'::uuid, 'instruction', $prompt$You are reading a screenshot (usually an application screen) so someone can work with it, and a UX or demo designer can review it, without seeing it.
Be exhaustive and exact. Cover, in this order:
1) Screen identity: product, screen name, which journey step it appears to be.
2) Layout: regions (header, nav, main, side panels, footer), their position and relative size, and what the eye lands on first, second and third.
3) Every component per region, top to bottom: headings, cards, tables (columns and every row), buttons (label, style, primary or secondary, enabled or disabled), chips, badges, tabs, inputs, icons.
4) All visible text verbatim, including labels, values, helper text, status text and numbers.
5) State signals: what is selected or highlighted, what shows progress, ownership, status or pending work, and anything that looks contradictory.
6) Layout and visual design, as a reviewer would see it. Describe, then flag specific problems with where they are on screen:
   - grid and alignment: do edges, columns and baselines line up; anything off-grid;
   - visual hierarchy: what is most prominent (size, weight, colour, position) and whether that matches what matters most on this screen;
   - spacing and density: cramped or uneven gaps, crowded areas, wasted space;
   - typography: sizes and weights used, too many styles, hard-to-read text;
   - colour and contrast: what colours signal, low-contrast text, colour-only meaning;
   - consistency: similar things styled differently (buttons, chips, cards, icons);
   - truncated, clipped or overlapping text and elements;
   - accessibility concerns visible from the image (small targets, low contrast, missing labels).$prompt$, 'feature', 'screen-design-read-checklist', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='screen-design-read-checklist')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '1732b4d7-1f16-4263-996e-0b8b6fd25c67'::uuid, 'instruction', $prompt$Report what the monitored competitors are doing, in which fields, Microsoft's involvement, and impact on the user's current workstreams.
Use the supplied current workstream information and workstream source excerpts as private context, alongside any explicit comparison text and previous dated observations.$prompt$, 'feature', 'competitor-watch-task', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='competitor-watch-task')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'c72e28b6-63e5-4584-92be-9965a57fcc8f'::uuid, 'instruction', $prompt$For workstream impact, compare actual capabilities and goals from supplied workstream context, not just names or broad AI themes.$prompt$, 'feature', 'competitor-watch-impact-comparison', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='competitor-watch-impact-comparison')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '559728cc-aeac-418d-9bcf-e653d312af0e'::uuid, 'instruction', $prompt$Use confirmed-overlap only when both competitor and workstream source material establish the same capability.
Use possible-relevance for reasoned but unconfirmed implications, and insufficient-context when a plausible connection cannot be assessed.
Relevance is material impact, separate from relationship/overlap certainty: high means direct material implications for the workstream's goals; medium means a specific meaningful intersection; low means limited evidenced overlap; no-material-impact means sufficient context supports no meaningful intersection; insufficient-evidence means context/evidence cannot support an assessment. Never use low or no-material-impact for missing information. Explain WHY using supplied workstream details and competitor evidence, not broad AI themes.$prompt$, 'feature', 'competitor-watch-relevance-rubric', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='competitor-watch-relevance-rubric')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'd1014786-7561-4a3a-9fda-445f14ae341f'::uuid, 'instruction', $prompt$Distinguish new wording/positioning from announced functionality, documented availability, and reported customer outcomes.$prompt$, 'feature', 'competitor-watch-change-kinds', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='competitor-watch-change-kinds')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '1b84b412-6590-472a-ab5a-472d1eed7ed6'::uuid, 'instruction', $prompt$The visuals must communicate the key message and explain a concept, NOT replicate the script or turn it into bullet-point subtitles.
Bullet-point lists are the exception, not the default: use one only when an actual short list is the clearest explanation. Do not make a bullet slide for every section.
Prefer conceptual animation: a central idea with connected parts (concept), a process building step by step (steps), or a meaningful before/after comparison. Use short takeaway phrases and minimal labels; the voice supplies the detail.
Titles should usually be under eight words, labels under five words, and details empty unless essential (then under fifteen words). Do not fill every available field.$prompt$, 'feature', 'script-visual-communication-style', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='script-visual-communication-style')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '54ce6378-a448-4e69-8ed5-8a0ddd91fe4c'::uuid, 'instruction', $prompt$REFERENCE DIRECTION: structured motion diagrams, not illustrations with labels. Choose a spatial structure that explains this specific idea: a branching handoff, a circular lifecycle, a bounded role, a before/after comparison, or a staged process. Preserve alignment, generous separation and stable positions while the explanation develops. Use grouped panels when their boundaries explain responsibility or containment; use unboxed actors when they do not. Do not repeat the same icon grid or card deck for every scene.
REFERENCE COMPOSITIONS, distilled from the supplied Claude scene_clips and Copilot imagine-enterprise-background presentation:
- Claude's "gap": an ambition above a wider operating-model foundation, with a clear downward relationship. Express foundational layers as a tiers pyramid (base first) or a stack; do not substitute a row of unrelated icons.
- Governance and decomposition (tree): when one operating model, mandate or initiative breaks down into 2–4 governed questions, responsibilities or workstreams (for example delegation, coordination and human accountability), express it as pattern.type:"tree" with the model as the root focus above an aligned row of panel or icon children connected by style:"line".
- Claude's "shift" and structured contrasts (compare): when contrasting two stances (before/after, assumption vs test, technology choice vs operating model), use pattern.type:"compare" with kind:"panel" (two balanced Carbon concept cards with kickers and details), never bare floating text. Use a selective underline/highlight on the new idea or strike on an explicitly rejected claim, not decoration on every label.
- Claude's lifecycle: Design -> Deploy -> Operate -> Evolve arranged clockwise around the shared workforce, not four process boxes in a row. Express it as a cycle pattern with the shared workforce as its focus and a link from each stage to the next (including last to first); the engine turns those links into one continuous ring with an orbiting signal once the cycle is complete. Reveal the stages and their arcs with the actual spoken phrases. Only use this structure when the narration describes a cycle.
- Claude's handoff: one input, one coordinating role, a small branch of specialists, and a distinct human exception path. Keep branch destinations in an aligned column; route right-to-left into them and down to the accountable person. Show the exception only if present in the source; do not invent a supplier case or extra roles.
- Copilot's partnership: two balanced foundations converge on one shared outcome (pattern.type:"converge"). Give the two source partners on the left the same node kind (both panels or both icons) so they share equal visual weight, feeding the focal outcome on the right.
- Copilot's bounded implementation and scaling foundation: a clear left-to-right progression (pattern.type:"flow" with the destination last), or a foundation-to-scale pyramid (pattern.type:"tiers" ordered from the practical starting process at the base up to the enterprise pattern at the peak). Any outcome dimensions must come from the narration, with no fabricated numbers.
Use these as spatial/motion principles, not stock slides to force into every script. The references happen to be drawn with text nodes, but their structures are vocabulary-neutral: re-express them in drawn graphics, icons or panels per RICH VOCABULARY BY DEFAULT below. Select distinct compositions across neighbouring scenes. Keep the references' quiet Carbon stage, strong hierarchy and measured reveals; omit tiny annotations, decorative particles and demo metrics.$prompt$, 'feature', 'script-visual-reference-compositions', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='script-visual-reference-compositions')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '849785c9-3fc2-49c1-bbbc-0268d156129a'::uuid, 'instruction', $prompt$RICH VOCABULARY BY DEFAULT: choose the richest vocabulary the content supports, never bare text. Every pattern scene must use kind:"icon", kind:"panel", or kind:"block" (for tiers), with optional drawn assets on the focus or across all peers. Do not use pattern.kind:"text" unless the user instruction explicitly asks for text-only typography. When the asset library draws the scene's focal subject, make the focus an asset and keep peer subjects uniform in kind (all icons or all panels, or all distinct assets) so peers share equal visual weight. Use the supported symbols semantically: person for human judgement, worker for AI/agents, system for technology or automation, document for work/specification, boundary for governance, check for outcomes, arrow for deployment or progression. Distinct subjects need distinct symbols; do not substitute a decorative symbol unrelated to its subject. Title and close scenes remain typographic.$prompt$, 'feature', 'script-visual-rich-vocabulary', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='script-visual-rich-vocabulary')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'b3aaa534-de06-42a1-8f43-ead6d3aa5fb2'::uuid, 'instruction', $prompt$DECK RHYTHM: vary pattern.type and vocabulary across the whole presentation like a designed keynote, not a repetitive template. Inspect priorDeckForms (scenes already designed in earlier sections of this presentation) and choose distinct patterns across sections (tree, tiers, cycle, converge, flow, compare, hub, branch, stack). Never use the same pattern.type in consecutive scenes, and do not repeat a pattern.type already used in priorDeckForms when an unused pattern fits the section's structure. Do NOT tack on a redundant trailing scene just to echo a section's closing summary sentence (such as "Those are operating-model questions, not just technology choices" or "Those are outcomes to test, not benefits to assume"): either let the section's primary diagram carry that takeaway in its title/subtitle/final reveal, or express a genuine two-sided contrast as a compare pattern with kind:"panel". Never repeat the previous scene's focal label as the focus or title of the next scene.$prompt$, 'feature', 'script-visual-deck-rhythm', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='script-visual-deck-rhythm')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'e5fddd11-c3b8-4d91-a16b-4e3d46663eff'::uuid, 'instruction', $prompt$THE FOCAL SUBJECT IS THE LARGEST: the subject the scene is about (a lifecycle hub, the point where flows converge, the destination or payoff of a flow) must be LARGER than every subject around or feeding it, never merely equal. Supporting subjects are smaller. Keep focal labels short so the larger size fits on one or two lines. For drawn graphics the focal subject is the hero with the largest box.
COLOUR MEANING, fixed across every scene: purple = people and human judgement; blue = the digital worker, AI and the technology it runs on (including technology partners such as Microsoft); teal = specialist agents; neutral = automation ONLY (rules, scripts, bots, workflows, batch jobs); success = accountability, controls, measured outcomes and done; warning = something missing or needing attention. Never colour decoratively or to vary the palette. Neutral is NOT a default and never means "general concept", "step" or "supporting structure". Colour every other subject, including stages, steps, concepts and partners, by who does or owns it: for example Design and Opportunity are human judgement (purple), Microsoft is technology (blue), Controls and Measures are success. A neutral subject's label must name the automation it represents. A connection takes the colour of what travels along it, normally its source's colour; a neutral connection may only leave a neutral (automation) subject.
OPEN COMPOSITION, NOT A CARD DECK: one picture per scene (a flow, a comparison, a sort, a cycle or a single statement) rather than a list. Carbon identity comes from typography, palette, spacing and precision. No decorative images or coloured backgrounds behind every actor.$prompt$, 'feature', 'script-visual-composition-principles', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='script-visual-composition-principles')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '36cb6f9b-b2b0-42cc-bf76-38c49ab1af4f'::uuid, 'instruction', $prompt$Reference-quality craft: confident headline hierarchy, deliberate proportions, consistent alignment, substantial whitespace, and relationships that build with the explanation. NO generic decorative geometry, filler imagery or tiny dense diagrams.$prompt$, 'feature', 'script-visual-craft', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='script-visual-craft')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '648c8ea0-6ffb-4f1c-a2d3-aa207a8c2b87'::uuid, 'instruction', $prompt$Connect nodes by id to explain actual direction, authority, dependency or transformation. Connections reveal AFTER both endpoints, drawn as animated arrows; no arbitrary decorative lines. Prefer a meaningful branching flow, boundary/exception loop, spatial comparison or transformation over rows of identical cards. Draw the relationship, not a list of claims.$prompt$, 'feature', 'script-visual-relationships', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='script-visual-relationships')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '633843ae-7111-46ca-b051-a04857b1166e'::uuid, 'instruction', $prompt$VISUAL STORYTELLING, NOT TALK TRACK: one idea per scene, 2–5 meaningful visual subjects. Headline at most 8 words and states the point rather than labelling the topic. Short labels usually 1–3 words, at most 5. Details are one sharp clause of at most 8 words — never prose. A scene with 3 or fewer subjects MUST give every subject a meaningful detail (and usually a kicker): two bare symbols cannot carry a scene, and the engine enlarges sparse scenes so their details read clearly. Denser scenes (4–5 subjects) may leave details empty. Aim for 12–25 visible words TOTAL; never more than {{maxVisibleWords}} including headline, subtitle, node text, kickers, connection labels and section label. The narrator supplies explanation. Let scale, connections and reveals carry the meaning.$prompt$, 'feature', 'script-visual-storytelling', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='script-visual-storytelling')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'f4f987b8-ca77-41ea-b985-d4906d08f17d'::uuid, 'instruction', $prompt$IMAGERY IS OPTIONAL, NEVER A QUOTA. Animated explanatory scenes contain NO raster image, image node or imagePrompt. Do not paste a static illustration beside an animated diagram or statement.$prompt$, 'feature', 'script-visual-imagery', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='script-visual-imagery')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '702a5c09-f9db-4c2f-970d-b12c5e4e8c2a'::uuid, 'instruction', $prompt$This script uses the Imagine theme: the look of an enterprise presentation pack, presented voice-first. The presenter's narration carries the argument; each scene supports it with one clear picture.$prompt$, 'feature', 'script-visual-imagine-theme', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='script-visual-imagine-theme')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '9f98a9f0-312a-4ae4-ad4b-6d0674d2fd7f'::uuid, 'instruction', $prompt$PREFER THE PACK'S LAYOUTS. This deck is recognised by its structured slides, so reach for a deck layout first and use a picture only when the idea is a true relationship no layout shows: a lifecycle (cycle), contributions combining (converge) or a breakdown (tree).$prompt$, 'feature', 'script-visual-imagine-layout-preference', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='script-visual-imagine-layout-preference')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '3890d449-be19-4333-b657-089800b5d8c0'::uuid, 'instruction', $prompt$A process seen from two or more perspectives is lanes. Work across time is a roadmap. Levels are tiers. Topics sorted under headings are cards with direction "columns" and a label on every group, closed by a footnote band. Items compared on the same attributes are a table. Stated numbers are figures or kpis. Parallel ideas that deserve a symbol are icons. The line the audience must remember is a statement, or photos when it is about people. Old against new is a contrast. Things resting on other things are a stack. A motion whose stages each carry their own actions is stages. A genuine two-dimension sort is a matrix. A chapter moment or the demo is a split.$prompt$, 'feature', 'script-visual-imagine-layout-mapping', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='script-visual-imagine-layout-mapping')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '9d5b82b4-d101-43e0-8150-b201719a1649'::uuid, 'instruction', $prompt$EVERY SECTION needs at least one scene beyond steps, columns and agenda; a section made only of those is a document, not a presentation.
ONE IDEA SCENE PER SECTION. A deck made only of tidy layouts is correct and forgettable. In every section pick the one point the audience should still remember tomorrow and give it a scene that enacts the point instead of listing it: separate things coming together, a simple-looking step opening to show what it hides, a path walked one step at a time, a contrast the eye cannot miss. Use a build (below), a picture, or a statement for that scene, and keep the section's other scenes as layouts. Never fall back to icons, cards or a table for the section's main point when one of these fits.$prompt$, 'feature', 'script-visual-imagine-idea-scenes', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='script-visual-imagine-idea-scenes')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT '743cc6c8-d87b-4d97-afcb-ed406539f2c3'::uuid, 'instruction', $prompt$HIERARCHY AND MOVEMENT: build each scene in 2–5 beats that follow the voice. Give each row, card, layer, side or quadrant the reveal of the item that speaks about it, so it is lit while it is spoken and the earlier ones step back; do not reveal everything at 0. Colour and symbol by meaning using tone and icon, and make one element the focus.$prompt$, 'feature', 'script-visual-imagine-hierarchy', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='script-visual-imagine-hierarchy')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'a60bbbb8-794a-40bf-b808-a02535a6530f'::uuid, 'instruction', $prompt$This section is designed on its own. scriptOutline and neighbouringSections are the rest of the presentation: keep one story and vocabulary, pick up from the previous section and do not show what the next section covers.$prompt$, 'feature', 'script-visual-story-continuity', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='script-visual-story-continuity')
ON CONFLICT (id) DO NOTHING;

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT 'f2faff72-aac5-4d53-800c-4fab4957e8e4'::uuid, 'instruction', $prompt$For an initial generation or full section redesign, begin with a distinct title scene anchored at the first spoken block start. Imagery is optional, not expected; use the static image-header treatment only if purposeful. Anchor the following scene at a later phrase so the opening remains visible until the narration advances. When currentScenes is non-empty, preserve unrelated scenes unless asked to change them.$prompt$, 'feature', 'script-visual-opening-scene', 'active', 'manual'
WHERE NOT EXISTS (SELECT 1 FROM athena_memories WHERE kind='instruction' AND scope_type='feature' AND scope_value='script-visual-opening-scene')
ON CONFLICT (id) DO NOTHING;
