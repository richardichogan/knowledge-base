-- Ariadne redraws kept the draft's crammed cards: a list of products in one card, a band stacked three rows deep and
-- the same verb written on every branch of a fan-out. Adds the layout rules to diagram-design-direction, only while it
-- still holds the wording migration 274 gave it, so a later edit by the owner is left alone.
UPDATE athena_memories
SET content = content || $new$

Cards and bands, in every architecture diagram:
- A card names one thing. A shape you carry over, or a box in a picture, that lists several things (products, tools or services, whether in its label or its description) becomes a panel under that name holding one card for each thing, even though this splits what you were given. Never keep such a list in a card.
- A band that runs across the diagram holds its cards in one row, or two at most: give it as many columns as that needs.
- When one shape relates to several others with the same verb, label one of those connectors and leave the rest unlabelled.

The owner's layout rules, for every diagram you draw:
1. Alignment is key.
2. Sizes should be consistent.
3. It should be symmetrical, or at least as symmetrical as possible.
4. Logical layout: no going left then abruptly changing to go right.
5. Everything is always spaced equally, including lines, shapes and the internal shapes.
Arrows are straight or right-angled. Colour groups things that belong together.$new$,
    revision = revision + 1,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'diagram-design-direction' AND status = 'active'
  AND md5(content) = '9d1433657db4a5a1afeada86ece668d0';
