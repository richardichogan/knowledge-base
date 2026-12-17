INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('b84f5805-f3a0-4519-ac9c-9b201f100175', 'instruction',
  'Choose the lead for fit with the show''s arguments first and freshness second: a less recent item that advances a Cloudy argument beats a newer item that does not. Rank by fit with Cloudy''s published arguments first, then enterprise significance, debate potential, strength of evidence, and freshness.',
  'feature', 'podcast-preparation', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
