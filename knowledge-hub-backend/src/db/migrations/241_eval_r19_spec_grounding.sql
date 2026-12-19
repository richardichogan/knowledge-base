-- Root cause from the eighteenth and nineteenth outcome evaluation runs (use-case-spec failed a holdout in both):
-- * The spec structure asks how a use case relates to "the product and workstream described". With no workstream on the
--   use case, the drafter invented one ("This use case sits within the training feedback workstream"), presented its own
--   inference as the source's ("Expected high-level flow from the source", an adoption dependency), listed next steps that
--   assumed an unagreed solution, and appended words to _Not discussed yet._ ("Not discussed yet. for screen designs").
-- The same rules shape Design specs, whose workstream arrives in separate context, so the rule keys on the material given.
-- Appended once; wording the user has changed is kept.
UPDATE athena_memories
SET content = content || E'\n' || $add$- Name a workstream, team, product or system only when the material you were given names it. When none is given, write under Why it fits how the use case's own summary and sources relate to it, and that its fit with a workstream is _Not discussed yet._
- Never present your own inference as something a source says or shows, such as an expected flow, a dependency or a condition for adoption that the source does not describe; put it under Open questions instead.
- Next steps are the decisions to make and the questions to resolve. Never list work that assumes a solution, scope or design the material has not agreed.
- Under a heading the material does not cover, write only _Not discussed yet._ with nothing after it; name a specific gap inside a covered heading as an open question.$add$,
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'use-case-spec-rules'
  AND STRPOS(content, 'Name a workstream, team, product or system only when the material you were given names it') = 0;
