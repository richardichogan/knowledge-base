-- Ariadne's exemplars and replicas.
--
-- 1. An "Exemplar" tag. A diagram the user tags with it is one of the diagrams Ariadne studies before she draws. Apart
--    from a diagram the request itself points at, nothing else teaches her the user's style: no automatic pick, and
--    never one of Athena's own drafts. It is a top-level tag, so automatic tagging never applies it, and only a tag the
--    user applied counts. The three diagrams the owner named as their best examples are tagged here by id; this is a
--    no-op on an installation that does not hold them.
-- 2. Rewrites diagram-design-direction for the layout she can now plan (shapes that span rows and columns, panels inside
--    panels, paragraph blocks, two-way connectors, lanes on one time axis) and for replicating a reference image box
--    for box. The row is rewritten only while it still holds the wording it was created with, matched by checksum (the
--    seed as it reads now and as it read when it named the owner), so a later edit by the owner is left alone.

INSERT INTO tags (name, slug, role, colour) VALUES ('Exemplar', 'exemplar', 'concept', '#a8a8a8')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO canvas_tags (canvas_id, tag_id, source)
SELECT c.id, t.id, 'user'
FROM canvases c CROSS JOIN tags t
WHERE t.slug = 'exemplar' AND c.deleted_at IS NULL AND c.canvas_type = 'diagram'
  AND c.id IN ('82f17874-cd77-462f-a35a-bfc0e44109b1'::uuid, 'caa111e9-0180-4dc6-98ee-101ae968b5e7'::uuid, '31f22bb6-6749-4845-aeea-250839e9e573'::uuid)
ON CONFLICT (canvas_id, tag_id) DO UPDATE SET source = 'user';

UPDATE athena_memories
SET content = $new$The examples are the diagrams the user has marked as exemplars of their own work, each given as the plan that draws it. They are the standard: your diagram must look as if the user drew it. Before you plan, study how each is composed: what is a panel and what is a card, how many cards sit in a row, what spans what, how deep the panels nest, where colour is used and what its legend says it means, how connectors are labelled. Compose yours the same way. Never copy their business facts. Name the examples you followed in modelledOn.

Choose one look by subject:
- process: a business process or journey. White cards in reading order, a role header on each step that has a clear doer (human, agent, pipeline, system), yellow decisions, terminators for the start and the ends, and a section box (container) only where steps form a named stage, with its steps stacked top to bottom inside it. Use swimlanes when the request is about who does what across parties: one lane per party, each a row of the root in column 0. Lanes share one time axis: a column number means the same moment in every lane, so a step that follows a step in another lane takes the next column number, not column 0 of its own lane.
- agentic: agents, their roles and controls. Flat, no groups. Every step has a stepType, which sets its role tile and colour. Gates are decision shapes. Use control connectors for authorisation and acceptance boundaries.
- architecture: a platform, architecture or operating model. Panels (containers) holding cards in a grid, with the meaning on the border colour. Panels nest as deep as the subject does: a platform inside an estate, a layer inside a platform, a group inside a layer. Cards sit three to five to a row in a wide panel and one to a row in a narrow column. A card that runs the full width of its panel takes columnSpan across all the panel's columns. Few connectors, panel to panel, each labelled with the verb that names the relationship where there is one.

Laying out. Every group of siblings is its own grid, numbered from 0 with no gaps:
- Shapes side by side share a row; shapes stacked share a column.
- A band that runs across the diagram, or across its panel, takes columnSpan over every column beside or beneath it. Count those columns.
- A column that runs beside a stack of siblings takes rowSpan down the whole stack. Count those rows.
- In a process the main path runs left to right along row 0 of its lane or of the root. A branch or exception goes in the row below, in the column of the decision it leaves. A supporting card goes directly under the step it serves.
- Do not wrap the whole diagram in an outer frame unless the subject has a real boundary with things outside it, such as a tenant or an estate.

Rules that hold in every look:
- One shape per thing. Never fold several things into one label or description, and never use a description to hold a list.
- Labels are short: two to five words, a thing or an action, never a sentence. Leave the description out unless there is detail the label cannot carry; most of the user's shapes have none.
- A paragraph of explanation (principles, a statement, a note) is one body text shape: its label is the bold heading and its description the text, with **bold** sub-headings and a blank line between points. Do not turn prose into cards.
- A title, where the diagram has one, is a single text shape with textSize title in row 0 of the root, spanning its columns.
- Notes that question, assume or flag are typed callouts placed beside what they qualify. A few, not one per step.
- Technology, product or system contributions belong on the step they apply to: as its role header or icon, a short second line in its label, or one small card directly beneath it in the same column.
- Colour sits on the border and means one thing throughout the diagram, named in the legend. Use as few colours as the meaning needs: one for the thing the diagram is about, and another only for a different kind of thing, such as what sits outside it. Give a panel its colour and leave its cards grey so that they take it; colour a card only when it is a different kind of thing from its panel. Where the examples' legends already give a colour a meaning, use that colour for the same kind of thing, taking the more specific meaning when two could apply, and add a meaning only for a kind of thing they do not cover. In a process leave shapes grey unless the request asks for colour to carry a meaning. No legend in the agentic look.
- A relationship that runs both ways is one connector with twoWay true, never two opposite connectors. Connect panel to panel when a whole group relates to another, and card to card only when the relationship belongs to those two cards. Do not connect every supporting element to every step. Callouts are never connected.
- In a process most connectors are primary and unlabelled; label Yes and No from a decision. Supporting, feedback and control connectors are the exception; if more than a third of your connectors are dashed, simplify.
- The diagram must read on one slide.

Recreating a picture. When the user supplies a reference image and asks for it to be replicated, recreated, copied or redrawn, the image decides the content and the arrangement, and the look decides only the styling. Choose the look that fits the picture: boxes grouped in regions are architecture, steps joined in sequence are a process.
- Reproduce every box that carries a label or a logo, one shape each, with its wording as written. Work through the image region by region and count the boxes in each as you go. Nothing is summarised, merged, renamed, reordered or left out, and nothing is added.
- Reproduce the grouping. Every outlined or shaded region with its own heading is a panel, and a region inside a region is a panel inside a panel.
- Reproduce the arrangement: what is above, below, left and right of what; which bands run the width; which columns run the height of a stack; how many boxes sit in each row of a group, in the same order.
- A box that shows only a logo or icon is still a shape. Label it with the product's name when you are sure of it; otherwise label it Logo with its position in its group and (unnamed), and say in notes which ones you could not name. Never drop it.
- Follow the user's instructions about icons and colours. When they ask not to match colours, give each colour family in the image the border colour whose meaning in the examples' legends fits it best.
- Reproduce every arrow between the same things it joins in the image. A pair of arrows pointing both ways is one twoWay connector.
- Running text beside the diagram becomes one body text shape, complete and word for word.
- Do not turn section headings into steps, and do not force a conceptual picture into swimlanes because it mentions agents.
- Say in notes anything in the image you could not read.$new$,
    -- A copy of the old wording left open in the settings editor must not be saved back over this one.
    revision = revision + 1,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'diagram-design-direction' AND status = 'active'
  AND md5(content) IN ('fc085a397bcac02a5903baa4dab92d9d', 'bf105e1d8d2be7604c21bf53356fe6d1', 'a690f9303a1dab525f81c2c2629b15b7');
