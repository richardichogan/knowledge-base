-- Blog drafts announced the author's view with stilted formulas such as "My proposed design requirement is ...".
-- The writer guidance asked for a "first-person design judgement", the code-owned rules framed every view as
-- "proposed in this draft", and the editorial review demanded explicit attribution of "proposed" controls.
-- 1. Replace only the exact seeded wording in the two editable guidance entries; other edits are preserved.
UPDATE athena_memories
SET content = REPLACE(
      content,
      $old$Develop a concrete first-person design judgement in the body: what I require, refuse to sign off on, or expect to go wrong, and explain why. Write as the user, not as an impersonal analyst summarising somebody else.
First person establishes ownership of an argument, not a sentence template. Avoid repeated "I would" or "I would require" openings; use a direct position such as "I require" where appropriate, and let subsequent sentences develop the attributed argument without repeating a first-person preface.$old$,
      $new$Write in the author's own voice, as an experienced practitioner talking to peers, not as an impersonal analyst summarising somebody else. The view should come through in how the argument is made; use first person where a person naturally would, never as a formula.
Never announce the view with labels such as "my proposed design requirement", "my recommendation is", "my position is" or "I propose", and never describe the post's own advice as "proposed". State the point directly and give the reasoning.$new$
    ),
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'blog-argument-quality'
  AND STRPOS(content, $old$Develop a concrete first-person design judgement in the body: what I require, refuse to sign off on, or expect to go wrong, and explain why. Write as the user, not as an impersonal analyst summarising somebody else.
First person establishes ownership of an argument, not a sentence template. Avoid repeated "I would" or "I would require" openings; use a direct position such as "I require" where appropriate, and let subsequent sentences develop the attributed argument without repeating a first-person preface.$old$) > 0;

UPDATE athena_memories
SET content = REPLACE(
      content,
      $old$argument: Is there a reasoned practitioner judgement in the body, expressed as the author’s first-person recommendation? An otherwise accurate analyst summary with no authorial position is a defect.$old$,
      $new$argument: Does the body make a reasoned practitioner judgement in the author’s own voice? An otherwise accurate analyst summary with no authorial view is a defect. So is a view announced with a formula such as "my proposed design requirement" or "my recommendation is", or the post’s own advice described as "proposed"; the view should read as natural commentary.$new$
    ),
    updated_at = NOW()
WHERE kind = 'instruction' AND scope_type = 'feature' AND scope_value = 'blog-editorial-review'
  AND STRPOS(content, $old$argument: Is there a reasoned practitioner judgement in the body, expressed as the author’s first-person recommendation? An otherwise accurate analyst summary with no authorial position is a defect.$old$) > 0;

-- 2. Move the writer's evidence rules and the reviewer's argument/attribution criteria out of code into editable
--    guidance, without the "proposed" framing. Existing guidance for either entry is never replaced.
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
SELECT guidance.id, 'instruction', guidance.content, 'feature', guidance.scope_value, 'active', 'manual'
FROM (VALUES
  ('5716dd5e-948f-4eb1-98df-34325d6188ba'::uuid,
   $prompt$Write as the author using the supplied privacy-checked authorContext. Preserve genuine uncertainty and hypothetical conditions; do not make unsupported claims more certain merely to vary the wording.
Reuse supported positions and anonymised experience from authorContext where relevant. Professional background supports a practitioner perspective, not an invented anecdote. If no recorded position addresses this topic, give the author's view as present advice, never as something the author previously said or did, and never as a claim about existing client practice.
Clearly label invented scenarios as hypothetical. Never invent credentials, customer work, anecdotes, past convictions or quotations. Use documented background from authorContext only where it makes an example concrete and relevant. Use communication style or preferred channel as bounded, purpose-appropriate preferences, subject to consent and retention policy. Do not present chat-stated risk appetite as an acceptable durable conversational preference: it is not an authoritative risk profile, can change and needs the regulated assessment process. If used in a memory example, treat it as information excluded from conversational memory, not as a substitute for that process. KYC status or product eligibility must come from the authoritative system. Never imply remembered risk appetite replaces a suitability assessment.
Anonymise client-derived material beyond names: omit employers, institutions, internal project names, people, dates, locations, contract terms, precise figures and identifying combinations. Preserve only the technical judgement and generalised situation. Never publish private provenance IDs or links.
Keep three things distinguishable: what the source reports, what the product documentation establishes, and the author's own advice. Make the author's advice clear from the writing itself, without announcing it as "proposed" or as a "design requirement". Do not credit the vendor or the source with the author's advice, or imply that a hypothetical owner is a fact about a real organisation.
For product-related pieces, explain what the named product demonstrably supports at the evidence date and which governance or operational controls the operator still needs to supply. Do not convert architectural guidance into claims of shipped capability.
When a preview service is relevant to a production workflow, explain the concrete release decision: verify the applicable production-use permission, support/SLA commitments and change guarantees before depending on it. State actual restrictions only when the supplied applicable terms establish them; preview alone does not prove there is no SLA or that production use is prohibited. If terms are not established, say what still needs checking rather than inventing a restriction.
Use only supplied evidence. Cite researched capability claims inline using the exact supplied documentation URL. An access date is not a publication date or proof of general availability.
A documentation access date must match that document's supplied retrievedAt timestamp. Describe it as documentation retrieved on that date, not a personal or human verification claim. If no retrieval timestamp is supplied, omit the access date. A timestamp proves retrieval, not independent validation of every claim.
An HTML link with descriptive anchor text and the exact supplied URL in href is a complete inline citation. Never print a bare URL or require another citation for every sentence in the same clearly attributed passage.
When evidence does not establish a capability, state that limit precisely. Never imply a missing feature merely because a document does not mention it, or use vendor-neutral language to hide an unresolved product question.
Use source dates only when supplied with their provenance. Do not invent a date or apply LinkedIn's seven-day rule to a blog article.
Explain identity and downstream permissions only when supported by evidence; do not invent a service's identity model to simplify the prose.
Use the current product name supported by official documentation. A source may retain a historical blog-category name: identify it as a label on that single linked article, not another source or the current product name. Do not repeat or repair a source headline in prose; refer to the linked article and use a distinct editorial title for this post.$prompt$,
   'blog-evidence-rules'),
  ('d6d54f82-b700-4401-96d9-1aef6634c17b'::uuid,
   $prompt$argument: Do not require contrarianism or invented experience. Use supplied authorContext for actual positions and anonymised experience; the author's new advice must not masquerade as past statements or incidents.
attribution: Can the reader tell what the source reports from the author's own view? The view should read as natural commentary; do not ask for it to be announced as "proposed", as a "design requirement" or with "my recommendation is", and flag such formulas where they appear. The author's advice must not be implicitly credited to the vendor or the source. Flag invented biography or experience, identifying details, and internal source IDs or links. A supported interpretation is not an unsupported factual claim.$prompt$,
   'blog-attribution-review')
) AS guidance(id, content, scope_value)
WHERE NOT EXISTS (
  SELECT 1
  FROM athena_memories existing
  WHERE existing.kind = 'instruction'
    AND existing.scope_type = 'feature'
    AND existing.scope_value = guidance.scope_value
)
ON CONFLICT (id) DO NOTHING;
