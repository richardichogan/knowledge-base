-- Design writing and visual direction moves into editable feature guidance; contracts, limits and safety rules stay in code.
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('2956d422-7b49-4366-a540-37076062d39a', 'instruction', $prompt$Preserve every real business fact, identifier, example, amount, date, threshold, role, authority limit, exception and unresolved decision supplied by the Use Case. Do not replace concrete source facts with generic summaries, invent values or import requirements from prior derived documents.
Describe a proposed workforce, not a prescribed original roster: distinguish source-required roles from recommendations, explain the member-count trade-off, and retain any stated preference for two or three digital workers unless the source explicitly resolves it otherwise. Treat separately supplied confirmed decisions as proposals, not original Use Case facts. Separate digital workers from human decision owners.
Define member capabilities, limitations and typed inputs/outputs; governance and refusal behavior; trigger, ordering/parallelism, typed handoffs, human waits and specified failure/recovery paths; reporting hierarchy distinct from step order; execution ownership, decision authority and escalation; proposed observability event/correlation fields; dependencies, services, composition and a design-time bill of materials; design-time coverage and maturity; and evaluation cases/assertions.
Keep the complete specification concise: aim for 1,500-2,000 words across all nine sections. Use compact Markdown tables for member comparisons, typed handoffs and acceptance cases; these become editable rich-text tables in the document editor. Define each packet and shared rule once and reference it elsewhere. Sender outputs must match receiver inputs, including human clarification.
Keep each supplied example's concrete facts together in one acceptance case instead of repeating them per member. State the minimum useful audit trail rather than exhaustive telemetry fields, event taxonomies, operational metrics or runtime schemas. Keep technology decisions in the Architecture and defer speculative infrastructure.
Budget the Member properties section across all proposed members before writing. Give each digital and human member the same concise property set (purpose, responsibilities, typed inputs and outputs, permitted sources, authority limits, escalation). Put shared rules and worked examples in their relevant other sections instead of repeating them per member.$prompt$, 'feature', 'workforce-specification-writing', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('e9137f87-5193-466a-bf81-ffbd05ae653b', 'instruction', $prompt$Write a concrete proposed solution architecture, not a scope statement, generator instructions or another specification. Aim for 700-1,000 words before references.
Explain the target system shape: components, selected technologies and rationale, interactions and data flow, authoritative state and evidence storage, security/trust boundaries, human decision enforcement, recovery and meaningful alternatives. A compact component/technology/responsibility table should make the proposed stack immediately clear.
Distinguish source-verified existing platform components from proposed scenario-specific additions. Imagine holds the workforce definition; Athena is the authoring workspace, not the business workflow runtime. Use the existing Azure-native platform as the foundation. Make scenario-justified technology recommendations; an undeployed definition still needs a useful target architecture.
Keep detailed member responsibilities, hierarchy, typed handoff fields, observability event schemas, failure cases and evaluation assertions in the Workforce Spec. Refer to that document instead of repeating it. Mention human decision authority only to establish the system boundary.
Connect every proposed service to a concrete scenario need. Explain where deterministic logic belongs versus model reasoning, how workflow state survives human waits, and how source evidence differs from derived results. Do not turn the workforce graph itself into a claimed executable workflow engine. Exclude unnecessary services with a brief reason instead of deferring the entire architecture.
Write decisions and rationale for the reader, not commands such as "do not select" or a long list of disclaimers. Keep genuinely unresolved integration or policy decisions specific and bounded.$prompt$, 'feature', 'imagine-workforce-architecture-writing', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('42f33b78-2a60-4d34-b22a-148e2abcbeab', 'instruction', $prompt$Distinguish confirmed use-case requirements, source-backed platform contracts, proposed recommendations, alternatives and unresolved business decisions. Keep existing accepted decisions; flag conflicts instead of silently replacing them.
Cover the scenario end-to-end: components and boundaries, agent/workforce responsibilities and human authority, data ownership and lifecycle, APIs/events/handoffs, identity and least privilege, failure/recovery/idempotency, observability/audit, evaluations and requirement-to-component traceability.
Explain concrete use and non-use of Foundry Agent Service; Foundry IQ for procedural knowledge; Fabric and Fabric IQ for domain semantics; Work IQ/M365 human context; SQL on Fabric and Cosmos DB, explicitly distinguishing their responsibilities. The baseline provisioning of Cosmos does not mean every business record must go there; Fabric SQL is not the Cosmos DB SQL API. Explain choices and alternatives rather than forcing every product into every demo.$prompt$, 'feature', 'imagine-demo-architecture-writing', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('a3d39b64-c99f-4e60-8ac3-8ba1f4a3b692', 'instruction', $prompt$Every member needs concrete responsibility/justification, grounded inputs, outputs/consumers, tools/dependencies, ownership, allowed/denied authority,
escalation, governance, observability and evaluation. Explain proposed execution fidelity explicitly, including synthetic agents where required.$prompt$, 'feature', 'imagine-workforce-design', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('d24b7940-fc8f-4470-a758-bd1a15a47357', 'instruction', $prompt$- Keep the current spec's structure, section numbering, headings and level of detail wherever it is still consistent with the use case.
- Add everything the use case now requires that the spec lacks, in the section where it belongs.
- Never silently drop a settled decision, table, field list, limit or screen description. If the use case contradicts one, keep it and record the conflict under the spec's open questions.
- Remove only duplication and content that is plainly superseded by a later decision in the spec itself.
- Keep Markdown tables as tables.
- Keep every link to another Athena record exactly as written ([Title](url)) in the section where it belongs.$prompt$, 'feature', 'design-spec-rewrite', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('d7e32339-a8b6-45b3-bfc1-569d762bc409', 'instruction', $prompt$The specification must be usable without an unspecified earlier specification.
Include supplied permissions, data/fixture contracts, lifecycle transitions, failure behaviour and observable acceptance criteria in full.
Do not substitute "see the original specification" or a bare A01-A22 reference for requirements.
Retain source links as provenance, not as replacements for required content. If referenced content is unavailable,
identify precisely what cannot be established and why it blocks the build; never imply that it was supplied.
Specify business publication separately from agent deployment: snapshot content, destination, authorised publisher,
eligibility, stale/retry behaviour and receipt. Record unknown business decisions as blockers.$prompt$, 'feature', 'design-spec-completeness', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('a9058aee-5697-447b-9530-afe2a7cee373', 'instruction', $prompt$Use all supplied source requirements, with enough scenario-specific detail to implement each behaviour. Do not summarise away fixture contracts or acceptance tests.$prompt$, 'feature', 'imagine-spec-writing', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('ce0787b6-9687-44eb-a8bb-b684d6e943b6', 'instruction', $prompt$The Blueprint exists so a person who has never seen the spec understands it at a glance, the way Lavish explains a system: what the feature does, its scope and principles, the tech it uses, the key decisions already made, how it is built, how it flows, what data it holds, what the screens look like, what can go wrong and how it will be delivered, and can answer the open decisions. It is NOT a copy of the spec, a requirements list, a set of tables or a prototype with empty fields.

- One concept per diagram. Build understanding step by step with several simple single-concept SVG illustrations (typically 6–10 across the page) rather than one dense figure or any table. Each diagram leads with the question it answers as its <figcaption> heading.
- Explain from zero: assume the reader has never seen the system; define terms at first use.

Language: British English, plain words, short sentences. Address the user for Blueprint review questions; name business roles for operational actions rather than treating "you" as every approver. Explain from zero; define any term the first time.$prompt$, 'feature', 'blueprint-visual-direction', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('2a83eaf1-f853-4c6c-9e75-b48df04f25f4', 'instruction', $prompt$THE VIEWER is watching a narrated video. Each slide has one job: reinforce what is being said at that moment and hold the eye while it is said. With the sound off, the viewer should still get the point.
THE STORY: the slides carry the script's argument as one continuous story: set the scene and why it matters, build the case, land what the audience should do. scriptOutline is the whole presentation and priorScenes are the slides already designed before this section; continue that story, never restart it or repeat a point already made.
MAKE A STATEMENT. This is a keynote, not a document.
- The headline is the event: a short, complete statement of the point in plain words ("The gap is at the handoff."), never a topic label or the product name alone. Set it huge and heavy (display font, weight 700–800, 150–260px, letter-spacing no tighter than -0.03em, line-height about 0.95) with the key word in the accent, and bring it in with force: words that slam and settle, letters landing one by one, a word flipping to the accent.
- Very few words. The voice carries the detail. About one slide in three is words alone at enormous scale.
- A supporting line is the second beat of the statement or it is not there: display font, 64–96px, weight 500–600, in var(--text) with its key words in var(--accent), placed where it answers the headline or is anchored to the drawing it explains. Never small, never muted, never parked at the bottom edge. When a later line arrives on the same slide it replaces the earlier one in the same place. When two lines are two halves of one contrast, give them equal weight.
- A question sits above its answer, and appears before it.
- Draw the idea rather than describe it: one simple picture made of fine luminous lines, flat cards with a hairline edge, small points and soft glows (strands that fail to meet at a handoff, document cards dealt one by one with one missing, streams braiding into a single strand that runs to a named outcome, a point travelling a line). Every slide has one moment the viewer feels. Never an axis chart, swim-lanes, boxes in a row, orbits, or unexplained symbols and tick marks.
- Everything named on a slide uses the narration's own words. Never invent labels, steps, control names, numbers or claims the narration does not make. No page numbers, section tags or counters.
- A slide builds by adding to what is there. Do not wipe the whole screen at a step to show a new headline: that reads as another slide and gives a passing phrase the weight of a statement.
- Nothing ever sits still: once built, keep subtle continuous motion (drifting oversized outlined words, swaying strands, particles travelling along lines, a glow that breathes). Use canvas or requestAnimationFrame where it helps. Respect prefers-reduced-motion.
- Contrast of scale: one enormous thing and a little small type (labels at least 34px), never a page of medium-sized things. Nothing may collide, be clipped or run off the 1920×1080 slide.
- Compose every slide differently; never the same layout twice running.
Never put a source, publisher, research firm, author or citation on a slide, even when the narration cites it; the presenter says the source aloud.$prompt$, 'feature', 'freeform-slide-direction', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('5d6c0799-68ca-4156-9971-b0b0ea6c6baf', 'instruction', $prompt$The examples are the user's own diagrams, and they are the standard. Your diagram must look as if the user drew it: study them before you plan, and follow their composition, density, card sizes and use of roles, colour and notes. Never copy their business facts.

Choose one look by subject, and name the examples you followed in modelledOn:
- process: a business process or journey. Small white cards in reading order, a role header on each step that has a clear doer (human, agent, pipeline, system), yellow decisions, a lavender section box only where steps form a named stage. Swimlanes only when the request is about who does what across parties.
- agentic: agents, their roles and controls. Flat, no groups. Every step has a stepType (human_task, digital_steward, digital_worker, specialist_agent, decision_gate, integration and so on), which sets its role tile and colour. Gates are decision shapes. Use control connectors for authorisation and acceptance boundaries.
- architecture: a platform, architecture or operating model. Panels (containers) of small cards arranged in a grid, few connectors, meaning carried by border colour and explained in the legend. Nest a panel inside a panel only for a genuinely layered architecture.

Rules that hold in every look, taken from the user's diagrams:
- Labels are short: two to five words. A shape is a thing or an action, never a sentence. Put supporting detail in the description and leave the description empty when there is none; most of the user's shapes have no description.
- Keep grouping shallow. Never wrap the whole diagram in an outer frame, and never use a container as a coloured band behind a row of steps. A process is flat or one level deep.
- Technology, product or system contributions belong on the step they apply to: as that step's role header or icon, a short second line in its label, or one small card directly beneath it in the same column. Do not build a separate block of loose text boxes.
- Notes are typed callouts (text with a callout of assumption, question, action, risk, issue or decision) placed beside what they qualify. Use a few, not one per step. Plain text shapes are for the single diagram title (textSize title) and section headings.
- Most connectors are primary and unlabelled. Label a connector only where the reader needs it, such as Yes and No from a decision. Supporting, feedback and control connectors are the exception; if more than a third of your connectors are dashed, simplify.
- Do not connect every supporting element to every step. One connector per real handoff. Callouts and legends are never connected.
- Colour sits on the border and means something stated in the legend. Use grey unless it does. Include a legend only when you used colours; never in the agentic look.
- The diagram must read on one slide: prefer one main row or column with short branches. Lay out the main path left to right in consecutive columns of one row; put a branch or exception in the row below its decision, and supporting cards directly under the step they serve.

Recreate a supplied reference image's hierarchy, groupings, readable labels, gates and outcomes, but in the user's look. Do not turn section headings into extra process steps. Do not force a conceptual operating-model picture into swimlanes because it mentions agents.$prompt$, 'feature', 'diagram-design-direction', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
