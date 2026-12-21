# Athena context management

**Status:** Approved by the owner on 21 December 2026 for implementation of all phases (0–5). In progress: Phases 0 and 1 complete; Phase 2 `p2-conditions`, `p2-core`, `p2-consolidation`, `p2-precedence`, `p2-catalogue`, `p2-core-tools` and `p2-standing` complete; Phase 3 `p3-history` complete. **Resume from section 11.**
**Scope:** What Athena's chat sends to the model on every turn, how it is selected, measured, budgeted and compressed, and what she remembers she has actually read.
**Tracking:** This document is the durable tracker. The phase checklist in section 7 is updated as each item lands; an item is ticked only when its code, settings migration and documentation are complete. Decisions taken during implementation are recorded in section 8.

## 1. Problem

In the podcast chat "Rewriting intro and synopses" Athena discussed a recording transcript that no tool had returned to her. The request she was working from was overloaded rather than missing information:

| Measure (production) | Size |
|---|---|
| System prompt, median turn | about 130,000 characters |
| Whole request, median / 75th / 95th percentile | about 198,000 / 252,000 / 295,000 characters |
| Turn #3811 system prompt | 143,757 characters, of which the capability catalogue was 41,800 |
| Always-loaded tool schemas | about 36,000 characters |

The December context-selection work only turns three blocks on or off (page, workstream background, project memories) and clears history on a topic shift. When routing is undecided, everything is sent. Nothing measures the whole request, nothing enforces a limit, and the record of what was actually read is discarded at the end of each turn.

## 2. Failure modes

From the owner's note "Context Engineering Explained" and the sources in section 10.

| Failure | How it appears in Athena today |
|---|---|
| Poisoning | A claim from an earlier reply ("I've read the transcript") is replayed as history and believed; the per-turn evidence ledger is discarded, so nothing contradicts it. |
| Distraction | 130,000+ characters of instructions and catalogue bury the user's actual request and the page content. |
| Confusion | Guidance, catalogue descriptions and tool rules for features unrelated to the turn are always present. |
| Clash | Standing preferences, feature guidance and hard-coded wording overlap and sometimes disagree, with no precedence rule. |

## 3. Principle

Curate the smallest set of high-signal context for each turn instead of continuously adding instructions. Content the user is asking about is never dropped silently: when it cannot be sent in full, Athena is told what she has (outline, excerpt or digest), what she does not have, and the tool that reads the rest.

## 4. Layers and budgets

Budgets are initial values in tokens (o200k encoding). They are reported from Phase 0 and enforced from Phase 3. Typical turns should use 15–20K tokens against today's median of about 50K.

| Layer | Budget | Contents |
|---|---|---|
| 1. Core instructions and guardrails | ≤ 4K | Identity, voice, evidence rules, safety, precedence rule. Stable; placed first so it can be served from the prompt cache. |
| 2. Situational guidance | ≤ 3K | Page, persona, tool or task rules selected by conditions. Generalises `[when:]` and `[tools:]`. |
| 3. Tools | ≤ 6K | Small core tool set, a name-only index of other families, and `load_tools` for just-in-time definitions. |
| 4. Long-term memory | ≤ 2K | About-you and standing preferences, selected by scope and relevance. |
| 5. Working state | ≤ 1K | Read record (what was actually read, and how completely), date, the chat's Decisions panel, background work and running tasks, a verified prior diagram save and the loaded web build. A separate system message directly before the user message. Written by the server from tool results and stored state, never from model claims. |
| 6. History | ≤ 8K | Recent turns verbatim, older turns summarised with the conversation's goal, decisions, open questions and read-versus-claimed provenance. |
| 7. Page and retrieved content | ≤ 12K (≈ 30K for document reviews) | Over budget becomes outline plus relevant excerpts, a partial notice and a read tool, or a reader digest (Phase 4). |

## 5. Mechanisms

1. **Request builder with a manifest.** Every part of the request is a typed item recording its layer, source, size in characters and tokens, priority and the reason it was included. The manifest is saved per turn, shown in the trace explorer and checked by a deterministic over-budget check.
2. **Read record across turns.** The per-turn evidence ledger (Found → Read → Cited) is persisted per chat, with completeness (full, partial, preview, digest). The unread-artifact claim check uses it.
3. **Core versus situational guidance.** Every guidance section declares when it applies. The capability catalogue becomes a name-only index. Done together with the guidance consolidation and a precedence rule held in settings: the current user message, then standing preferences, then feature guidance.
4. **Compression.** Size-based history; the summariser keeps decisions, open questions and read-versus-claimed provenance; earlier tool results within a turn are replaced by restorable placeholders (record id and the tool to re-read it) once the turn is over budget.
5. **Reader isolation.** A document over budget is read in a separate model call that returns a cited digest of 1–2K tokens. The read record marks it as a digest, so exact quotes still require the paged reader.
6. **Cache-stable ordering.** Stable text first, volatile content last; tool definitions are not swapped part-way through a turn.
7. **Failure-mode evaluations.** Cases for poisoning, distraction, confusion and clash.

## 6. Rules that apply to every phase

- No model wording in code. All instructions, notices and summariser prompts are feature guidance in `athena_memories`, registered in `operationalGuidance.ts` with `defaultGuidance: ''` and seeded by migration. Code holds only mechanics.
- Content the user is asking about is never removed without a placeholder naming it and the tool that reads it.
- Everything stays behind the existing `KNOWLEDGE_ORCHESTRATION` and `ATHENA_CONTEXT_SELECTION` flags. Budgets are report-only until Phase 3.
- Design decisions are asked one at a time and recorded in section 8 before implementation.
- Evaluations that call models are run only with the owner's approval.

## 7. Phase checklist

Ids match the session tracker. `[x]` means code, settings and documentation are complete.

### Phase 0: measure everything

- [x] `p0-manifest` Typed context items assembled for every model call; existing blocks wrapped without changing their text.
- [x] `p0-measure` Tokens per layer including the rolling summary, dialogue turn contract, tool schemas, page and turn blocks, and growth per tool round.
- [x] `p0-budgets-report` Layer budgets evaluated report-only; over-budget layers flagged in the manifest.
- [x] `p0-trace-check` Deterministic `context_budget` check in `health/traceReview.ts`.
- [x] `p0-ui` Per-turn context breakdown visible in the application, and readable by Athena through `read_chat_trace_context`.

### Phase 1: remember what was read

- [x] `p1-read-record` Server-written per-chat read record from the evidence ledger and the dedicated read tools.
- [x] `p1-inject` Working-state block placed last in the request; wording in settings.
- [x] `p1-summary` Rolling summary keeps decisions, open questions and read-versus-claimed provenance; summariser instructions in settings.
- [x] `p1-claim-check` Unread-artifact claim check consults the persisted read record across turns.

### Phase 2: guidance and tools

- [x] `p2-conditions` Every guidance section declares page, persona, family or tool conditions and is selected per turn.
- [x] `p2-core` Core instruction layer within its 4K budget on every measured turn; the hard-coded wording in the core path (`contextBuilder.ts`, the evidence rules and the workstream background) moved to settings.
- [x] `p2-consolidation` Production guidance re-read; duplicates and conflicts resolved row by row (in autopilot on the owner's instruction); applied by migration 267, which only updates unchanged rows.
- [x] `p2-precedence` Precedence rule in settings: it leads `chat-corrections`, and the framing of saved rules, memory, preferences, liked replies and agent lessons moves to `saved-guidance-framing` (migration 268).
- [x] `p2-catalogue` Name-only tool index replaces the described catalogue.
- [x] `p2-core-tools` Smaller always-loaded tool set.
- [x] `p2-standing` Standing preferences selected by scope and relevance within the memory budget.
- [ ] `p2-situational-wording` Remaining hard-coded situational wording moved to settings: the `conversationService` prompt blocks, the podcast editorial rules, the Copilot import caution and the Design harness output instruction.

### Phase 3: compression and enforcement

- [x] `p3-history` Size-based history budget and summary trigger.
- [ ] `p3-tool-results` Restorable placeholders for earlier tool results within a turn.
- [ ] `p3-page` Page and retrieved content budgets with partial notices in settings.
- [ ] `p3-enforce` Budgets enforced: lowest-priority optional items dropped first; requested content never dropped silently.

### Phase 4: reader isolation

- [ ] `p4-reader` Over-budget documents read in a separate call returning a cited digest; recorded as a digest.

### Phase 5: evaluations

- [ ] `p5-evals` Cases for poisoning, distraction, confusion and clash (run only with approval).

### Completion

- [ ] `docs-update` `docs/athena-spec.md` and `docs/specs/athena-ai-knowledge-coverage.md` updated.
- [ ] `verify-static` `tsc --noEmit` in both packages, `scripts/check-prompt-guidance.mjs`, `scripts/check-source-boundaries.mjs`.
- [ ] `commit-work` Committed after checking `origin/main` for migration-number collisions.

## 8. Decision log

| Date | Decision | Choice |
|---|---|---|
| 21 Dec 2026 | Context budget fix | Narrow options (flag only, flag plus cap, defer) rejected; layered context management designed from the owner's note and approved for all phases. |
| 21 Dec 2026 | Phase 0 display | A Context section in the Health trace explorer: per-layer tokens against budget, an expandable item list, one row per model round (our count against the provider's prompt and cached tokens) and the check verdict. Aggregates in Health > Turn measurements. Athena reads the same data through `read_knowledge_health` (measurements), `read_chat_turn_trace` (`context.manifest` event) and the trace evaluation tools. The "no new tools" part is superseded by the Athena access decision below. |
| 21 Dec 2026 | Budget storage | Code constants. Each turn's manifest records the budgets it was measured against; changing a budget needs a release. |
| 21 Dec 2026 | `context_budget` verdict | Uncertain while budgets are report-only (Phases 0–2), naming each over-budget layer with its tokens and budget; fail once Phase 3 enforces budgets. Pass when every layer is within budget. |
| 21 Dec 2026 | Layer mapping | **Core:** identity, voice, corrections, tone, evidence calibration, unseen references, formatting, constructive challenge, general tool and reasoning rules, conflict and authority rules, dialogue turn contract. **Situational:** persona prompt, evening reflection, meeting debrief, Discover sources, source reading, Design package, Podcast episode, persona skills, no-Outputs note, local folders, runtime guidance, spoken-reply note, runtime notices added during tool rounds. **Tools:** capability catalogue, per-tool usage rules, tool schemas, retrieval contract. **Memory:** about you, standing instructions and liked examples, mandatory rules and agent lessons, workstream background and the saved workstreams list. **Working state:** date, Decisions, background work and running tasks, verified prior diagram save, loaded web build (Phase 1 adds the read record). **History:** rolling summary, earlier messages, linked script brief, topic-change and withheld-history notices. **Page and retrieved:** page context, Think navigation, definitions, background retrieval and recalled chats, canvas or diagram, note insights and attachments, Outputs, screens and screen images, spreadsheets, referenced records and supplied reference material, mentioned people and companies, withheld-item notice, tool calls and results within the turn. |
| 21 Dec 2026 | Manifest storage and scope | Every chat turn is measured, independent of the context flags, because measuring never changes the request. The summary is saved as a `context.manifest` trace event plus turn-measurement signals, not in `context_used`. A trace can hold more than one manifest (for example a retried turn); measurements keep the largest request. Replies held back during tool rounds count as History; screen images are counted in the round that sent them. |
| 21 Dec 2026 | Turn measurements aggregates | Full: measured, over-budget and incompletely measured turn counts; a table per layer with its budget, median and 95th-percentile tokens and turns over budget, plus a whole-request row; and a comparison of our median estimate with the provider's median prompt and cached tokens. |
| 21 Dec 2026 | Context section placement | Directly under the trace selection bar, before Span waterfall. |
| 21 Dec 2026 | Athena access to a turn's context | A new read-only tool, `read_chat_trace_context`, beside `read_chat_trace_spans` and `read_chat_trace_evaluations`. It returns what the Context section shows (the turn's manifests and the `context_budget` check) from the same `readTraceContext` service, under the same scope and exclusion restrictions. Like the other trace tools it has no routing family, so it is listed by name and loaded on demand. |
| 21 Dec 2026 | Read record sources | Every content reader writes to the read record: the 12 tools the evidence ledger already records, plus one declared adapter per dedicated reader (podcast, Design, build, Think, files and media, companies, people, Discover and similar readers). Status and diagnostic reads are excluded, for example Health, traces, activity, agents, integrations, skills, analytics, the Today schedule, the content pipeline and Podcast Prep status. |
| 21 Dec 2026 | Read record storage | A new table, `ai_chat_read_record`: one row per chat and item, upserted at the end of each turn from that turn's ledger and deleted with the chat. Items excluded from Athena are withheld whenever the record is read. Items that were only found, never read, are not stored. |
| 21 Dec 2026 | Read completeness and staleness | Each entry is full, partial (characters read out of the total), preview (an excerpt only) or digest (Phase 4). Pages of one version read on different turns combine. At the start of each turn the shown items' current versions are checked with one query per kind; a changed item is marked as changed since it was read and must be re-read before Athena relies on it. Kinds without a version show only when they were read. |
| 21 Dec 2026 | Working-state block | A separate system message directly before the user message, after history and the turn contract, so the stable system prompt stays cacheable. Server facts only: the read record, date, the chat's Decisions panel, background work and running tasks, a verified prior diagram save and the loaded web build. The conversation's goal and open questions stay in the rolling summary because they are the model's interpretation. When the read record exceeds the budget, the most recent entries that fit are shown with a count of the rest, and a new read-only tool, `read_chat_read_record`, pages through the whole record. Framing wording is in settings; the record is sent as structured data. |
| 21 Dec 2026 | Working-state format and flag | The message is the `chat-working-state` settings wording followed by one JSON object of server facts: date, loaded web build, Decisions (decided, open and dismissed lists), background work, running tasks, a verified prior diagram save and the read record. The wording is split into `[when: …]` sections, each sent only when its fact is present. The previously hard-coded wording of those blocks moves into that entry with its existing text. `chat-background-tasks` is unchanged and is sent with the running tasks. Small-talk turns send the same block with only the date and web build. Behind `ATHENA_CONTEXT_SELECTION`: when it is off, the same facts and wording go at the end of the system prompt as before, without the read record. |
| 21 Dec 2026 | Rolling summary provenance | Structured summary: the summariser returns the goal, decisions, open questions, a narrative and the items it says were read. The server checks each read claim against the read record and marks it verified or unverified. Summariser instructions, payload labels and the history prefix are in settings. |
| 21 Dec 2026 | Unread-content claim check | Generalised from the transcript to every current-page item with a dedicated reader. When a reply discusses such an item that was never read, or has changed since it was read, the reply is repaired by forcing that reader. Repair wording is in settings. |
| 21 Dec 2026 | Rolling summary format | Stored as versioned JSON (`goal`, `decisions`, `openQuestions`, `narrative`, `reads`) in the existing summary columns; a summary written before this is kept whole as the narrative until its next rollup. Caps keep the newest 12 decisions, 12 open questions and 30 read claims, 400 characters per item and 3,000 for the narrative. A read claim is verified when the read record holds the item by kind and id, or by a title matching exactly one entry (case and spacing ignored); it then carries the record's identity, title and completeness. An unverified claim keeps only its title. Claims are rechecked at every rollup, so an item excluded later becomes unverified. The user-only summary never sees the read record and holds no claims. Summariser wording: `chat-rolling-summary` (sections `read-record`, `user-only`). History wording: `chat-history-summary` (sections `reads`, `conversation`, `user-only`), followed by the summary as one JSON object with empty fields left out. Migration 263 replaces the shipped summariser seed only when unchanged, otherwise appends once. |
| 21 Dec 2026 | Unread-item check details (decided in autopilot on the owner's instruction) | **Items:** the open episode's transcript (`read_podcast_transcript`, when uploaded), script (`read_podcast_script`, when it has content and is not itself the open note), campaign and teaser (`read_podcast_campaign` with `kind`), the open Design's latest Blueprint (`read_design_blueprint` with `artifactId`, looked up only when the reply mentions a Blueprint) and the open company (`read_open_company`). Each is recognised by whole-word mentions (transcript, script, campaign, teaser, Blueprint, company or the company's name). Open notes and drafts are already on the page and are not checked. **Read:** a read beyond a preview, either this turn (the turn's read collector) or earlier in the chat (the read record) when the item's stamp has not changed. If the record cannot be checked, only this turn's reads count. **Skipped:** excluded items and items whose reader is prohibited, outside the retrieval scope or not loadable; the company when a retrieval scope is declared; turns that saved or started background work; the final round. One repair per turn, naming every unread item with its state (`never-read`, `preview-only`, `changed-since-read`) and forcing the first item's reader; trace event `evidence.unread_item`. **Setting:** `chat-unread-item-repair` (migration 264) replaces `chat-unread-transcript-repair`, whose shipped row is dismissed only when unchanged; this supersedes the earlier note to keep the old id. **Known limit:** under a strict project scope a forced podcast or Blueprint read can fail; the repair wording then has Athena say plainly what it could not read. |
| 21 Dec 2026 | Guidance conditions (decided in autopilot on the owner's instruction) | **Grammar:** a line of its own `[page: …]`, `[persona: …]`, `[family: …]` or `[tools: …]` starts a section sent only on turns it matches, up to the next header; `[always]` returns to text sent on every turn. Conditions joined by `;` in one header are alternatives; values are comma-separated and case is ignored. Any other bracketed line, such as `[when: key]`, stays ordinary text. `page` never matches when no page is sent; `persona` is `general` when none is selected; `family` matches every family while routing is undecided; `tools` matches an always-loaded tool or a tool in a routed family, regardless of permissions. Family names are not validated. **Scope:** chat-turn guidance only (the main turn, small talk and the dialogue turn contract); `chat-tool-usage` keeps its own `[tools:]` grammar, and the summariser, export and history-summary loads are unchanged. Small talk selects with no routed families. With `ATHENA_CONTEXT_SELECTION` off every section is kept and only the header lines are removed. A heading is dropped only when the turn's selection emptied its entry; a page excluded late in the turn keeps its page-conditioned text. **Measurement:** kept conditioned sections are measured as situational guidance and the rest of their block as core; a section whose `{{name}}` placeholders were filled is measured with its block. The `context.selection` trace event records kept and dropped section counts. **Migration 265** updates only rows still holding the shipped wording: `chat-podcast-outside-prep` on podcast turns; `chat-source-weighing` on knowledge, library and past-chat turns; the lead-in and first two bullets of `chat-thinking-not-retrieval` on retrieval and result turns (knowledge, library, past chats, diagrams, tasks, calendar, Discover, web), its history, ambiguity, push-back and plain-writing bullets on every turn; in `chat-evidence-calibration` the M365 summary paragraph on knowledge or library turns or a note or meeting-debrief page, and the meeting and note actions paragraph on knowledge, task or calendar turns or a note, meeting-debrief or calendar-event page; the evidence-choice paragraph of `chat-conversational-engagement` on searching turns (knowledge, library, past chats, web, Discover); in `dialogue-policy-template` the two note-edit sentences, moved into their own paragraph, on a note or canvas page or a routed note edit, and the Spark paragraph on a note page or note edit, knowledge, web, handoff or publishing turns, with `{{pacing}}` and `{{example}}` on every turn. Local development against production never runs migrations, so no line-ending guard is needed; the test fixture applies 265 to the seeds and fails if a seed no longer matches. |
| 21 Dec 2026 | Core layer and wording (decided in autopilot on the owner's instruction) | **Scope:** headings, labels and JSON field names stay in code; every sentence of model wording under them is feature guidance. Migration 266 seeds 20 entries in place of the `contextBuilder.ts`, `evidenceAuthority.ts` and `projectContext.ts` constants: `chat-runtime-identity`, `chat-persona-boundaries`, `chat-sarcasm-consent`, `chat-colleague-exactness`, `chat-formatting-renderer`, `chat-html-source`, `chat-small-talk`, `chat-outstanding-work` (tasks and calendar turns), the persona output entries (`chat-mockup-output`, `chat-web-designer-output`, `chat-demo-designer-handling`, `chat-demo-designer-saving`, `chat-demo-designer-github`, `chat-podcast-prep-deliverable`), `chat-page-document` and `chat-workstream-frame` (with `[when:]` sections for the document and withheld-background states), `workstream-context`, `chat-evidence-rules` (on the families that return records or research: knowledge, library, past chats, diagrams, tasks, calendar, Discover and web) and the evening reflection and meeting debrief processes. `workstream-context` is sent only when a workstream is assigned; the Design specification, artifact and Imagine pipelines read the same entry. Migration 257, which production has not applied (its last applied migration is 254), is rewritten in place to `$prompt$` quoting with fixed ids. **Trims:** guarded UPDATEs shorten `chat-conversational-engagement` (its subject-change paragraph is covered by `chat-subject-tracking` and `chat-corrections`), `dialogue-policy-template` (including its Greetings paragraph), `chat-reading-tone` (a shorter cue list), `chat-athena-voice`, `chat-evidence-calibration`, `chat-unseen-references`, `chat-thinking-not-retrieval`, `chat-formatting`, `chat-colleague-register`, `chat-capabilities-overview` and `chat-subject-tracking`, and condition the retrieval-only paragraphs of the evidence-calibration, unseen-references and thinking-not-retrieval entries on the result families. Each UPDATE applies only while the row still holds the production wording; 266 runs after 265, and the test fixture fails if a seed no longer matches. **Result (o200k):** core is 3,864 tokens with no routed family, 3,891 undecided, 3,884 on a knowledge turn, 2,023 for small talk and 3,995 for brainstorming, whose turn contract is longer; every case is within 4K. **Accepted:** family-conditioned text is absent on turns with no routed family while the 17 always-loaded tools stay callable, until `p2-core-tools` shrinks that set. Situational guidance still exceeds 3K for the brainstorming, Demo Designer, Web Designer and Podcast Prep personas because the persona prompt is counted there; that is left to `p2-situational-wording` and `p3-enforce`, budgets being report-only until then. |
| 21 Dec 2026 | Guidance consolidation (decided in autopilot on the owner's instruction) | Migration 267 reduces the 54 active standing instructions to 38. Each change applies only while the row is active and still holds its production wording and scope. Merged-away rows are dismissed (kept and restorable) only once the merged text is in place. A rolled-back dry run against production changed exactly the 31 targeted rows. **Merged (kept row ← dismissed rows):** drafts `9f3e9d78` ← `c26ee7e5`, `14242d94` (write the full draft into the open note when it is the agreed target, otherwise in the chat; the 2 October ban on mentioning an Outputs panel predates the Outputs tab, so it becomes a ban on claiming something was posted there unless it was saved); answer directly `30badd30` ← `ec531a5e`, `d52ed5ed`; context source `8046fbb5` ← `745c54dc`, `31aaa82d`, `2242b9cf` (real-world facts for general questions, the visible item first for questions about it); workstream scope `775c34c9` ← `4a104510`; read before judging `b73b2c19` ← `904b9692`, `7150da7e`; GHCP prompts `b93fad9c` ← `df32407e`; daily dump and meeting list `4c0f046c` ← `dcd126cb`; integrating changes into the full piece `2a34f2fe` ← `6acdda69`, `e1db3238`. **Reworded:** `68e02c23` (fuller answers) now gives way to requests for brevity or a quick verdict (`9a3f4144`, `55a113c7`). `47d55762` (render HTML rather than fence it) conflicted with `chat-html-source`; chat cannot render raw HTML, so a request to see HTML rendered now produces an HTML Output, shown rendered in the Outputs tab, while a request for the HTML itself gets copyable source. **Re-scoped:** project-scoped rows match workstream ids, so rows scoped by name never applied: 'Athena / competitor analysis' → `athena`, 'CLOUDY' → `cloudt-with-a-chance-of-insights` and 'RECKITT workshop' → `reckitt`, each only if that workstream exists; 'Think' is not a workstream, so that row becomes global; the script line-break rule `50946ed5` moves from global to output scope 'script regeneration'. **Dismissed:** `70a099b3` (a complaint, not an instruction) and `64d7c4a3` (covered by `chat-discover-sources`). **Feature guidance:** the `search_ica` bullet's dangling "called out above" reference is corrected in migration 257, which production has not applied; `chat-podcast-outside-prep` was already conditioned by 265. **Deferred:** `f8f76b1b` (recent over older instructions) and the overlap of `chat-corrections` with the turn contract go to `p2-precedence`; the capability catalogue, runtime capabilities and denial repair overlap, the asset bullet and the Capabilities section go to `p2-catalogue`; the suggested 'House Manual' row is left alone. |
| 21 Dec 2026 | Precedence (decided in autopilot on the owner's instruction) | **Order:** within the app's safety and approval checks, the user's latest message, then their earlier ones, then their saved rules and standing preferences (newer first), then feature guidance; older assistant replies, retrieved documents and memories are background, not instructions. Saved rules rank with standing preferences because both are the user's own words (production has none yet). The rule leads `chat-corrections`, renamed "precedence, corrections and the latest request", which migration 268 rewrites only while it holds its 258 wording. **Framing in settings:** the sentences introducing saved rules, memory, standing preferences, liked replies and agent lessons (`athenaMemory.ts`, `agentContext.ts`) move to a new entry, `saved-guidance-framing`, with one `[when: key]` section each; it is registered with the operations guidance because agent runs read it too, and a missing section leaves only the heading and the records. The preferences and liked-replies wording now defers to the current request and review depth, and lessons give way to current instructions. An agent run with no rules, memories or lessons does not load it. **Dismissed:** standing instruction `f8f76b1b` (prioritise recent over older standing instructions), only while active, global and unedited, and only once the new `chat-corrections` wording is in place. **Turn contract:** its opening sentence claimed to govern pacing even over an older profile, example or standing instruction saying "output first" or "never ask questions", which ranked guidance above the user's own words; no active profile, preference or rule says either, so it now states only its scope and that it does not relax evidence requirements or tool permissions (guarded UPDATE on the 266 wording). **Accepted overlaps:** the turn contract's sentence on correcting a premise in discussion and its ban on "if you want" offers stay beside `chat-corrections`, which covers finishing a corrected request; together they cost about 20 tokens. **Result:** the core layer is unchanged at 2,023–3,995 tokens (corrections 77 → 110, turn contract 1,396 → 1,363 for brainstorming). A rolled-back dry run of migrations 255–268 against production ends with both entries in the 268 wording, the framing seeded and `f8f76b1b` dismissed. |
| 21 Dec 2026 | Capability catalogue (decided in autopilot on the owner's instruction) | **Index:** the catalogue lists every permitted capability by name only, one line per routing family in the families' fixed order and then "other", with `[loaded]` marking supplied schemas. Descriptions arrive with the schema `load_tools` returns, so the spoken-reply description limit and the per-family description rules are removed. The family labels are mechanics; the reading direction stays in `chat-capability-catalogue`. `catalogueListsTool` in `toolCatalog.ts` reads this index and the earlier one-entry-per-line format, so the saved-trace capability-denial review still reads older traces (it previously missed bare-name entries). **Tool usage rules** keep their in-focus selection, because their "when to use" rules must be visible before a tool is loaded; their size is left to `p3-enforce`. **Overlap:** the rule that every listed entry is available and that a missing schema is never a reason to refuse is stated once, in `chat-capability-catalogue` (migration 256, now seeded with `$prompt$` quoting and a fixed id so the measurement scripts and test fixture read it). `chat-runtime-capabilities` (259) keeps only "Only the supplied tools can perform actions." for action turns, and its loading section becomes `[when: save-reports]`, keeping only the rule on reporting diagram changes from successful saves. `chat-capability-denial-repair` stays, because it is sent only after a detected false denial. The asset bullet in `chat-tool-usage` (257) now opens "These tools create and change app content:" instead of repeating the never-refuse rule. Production has applied none of 256, 257 or 259, so they are rewritten in place, as 257 was before. **Already resolved:** the ICA "called out above" reference was corrected by 257, and the 15.7K-character Capabilities section is now `chat-tool-rules` plus per-tool `chat-tool-usage` (257). **Result:** the catalogue is 909 tokens in every routing state, including its direction of about 300 tokens; before, it was 1,800–6,548 tokens without the direction. The tools layer is 6,908 tokens with no family routed (was 7,799), 7,042 for knowledge (was 8,308) and 8,559 while routing is undecided (was 14,213). The loaded schemas (4,627 tokens) keep it above the 6K budget until `p2-core-tools`. The runtime block loses about 370 characters. A rolled-back dry run of 255–268 against production ends with all four entries in the new wording. |
| 21 Dec 2026 | Core tools (decided in autopilot on the owner's instruction) | **Evidence:** in the 163 production turns with a routing decision in the retained seven days of traces, none was undecided, but Decision-1.1 often missed retrieval: knowledge tools were used without the knowledge family predicted in 16 of 33 turns, library in 4 of 4, past chats in 2 of 4 and web in 2 of 4. **Core:** `CORE_TOOLS` keeps only the five retrieval readers (`search_knowledge_base`, `read_knowledge_record`, `search_library`, `search_past_chats`, `read_past_chat`), with `load_tools` and `read_skills` still supplied. **Entry readers:** the other twelve former core readers (`search_diagrams`, `read_diagram`, `get_today_schedule`, `get_podcast_prep`, `list_tasks`, `knowledge_count_tasks`, `knowledge_list_tasks`, `get_discover_sources`, `get_discover_watchlist_records`, `fetch_web_page`, `read_output`, `knowledge_list_changes`) load through `ToolCatalog.loadEntryReaders` when their family is routed, and for every family while routing is undecided, matching the rule that undecided routing selects every family's guidance. With `ATHENA_CONTEXT_SELECTION` off every entry reader stays loaded, as before. A message containing a link also loads `fetch_web_page`. Any other reader is a `load_tools` call away, as before. **Result (o200k, tools layer):** 4,162 tokens with no family routed (was 6,908), 4,750 for knowledge (was 7,042), 5,917 for tasks and calendar, 5,019 for web, Discover and podcast; undecided routing is unchanged at 8,559. **Accepted:** a turn routed to four families can still exceed 6K (knowledge, tasks, calendar and diagrams measure 7,221, mostly task usage rules and schemas); enforcement is left to `p3-enforce`. |
| 21 Dec 2026 | Standing preferences (decided in autopilot on the owner's instruction) | **Measured in production** (o200k, after 267 and 268): 18 global instructions (722 tokens), 8 output-scoped (182), 10 workstream-scoped (304, mostly `imagine`) and 1 persona-scoped (23); no active rules or saved facts. The profile is 703 tokens and the saved-workstreams catalogue about 450, and the two latest liked replies per persona are 211 (general), 135 (blog post), 509 (brainstorming) and 501 (demo designer) as sent. A general turn's memory layer measured about 2.4K against the 2K budget, more with an active workstream. **Scope:** unchanged: global, output, the turn's persona and the turn's workstream. An unrelated workstream still withholds only its saved facts, not its rules or instructions, as `memory-suggestions.test.ts` requires. **Selection** (`src/ai/memorySelection.ts`, with `ATHENA_CONTEXT_SELECTION` on): rules and the records scoped to the turn's persona or workstream are always sent. Global and output-scoped preferences and facts then follow in order of relevance to the turn, and liked replies come last, while they fit the standing budget; an item that does not fit is skipped and the rest still tried. Relevance is the shared words between a record (with its output type) and the turn's message, previous message, page type and title and routed families, rarer words weighing more, with ties to the newer record. Rendering keeps the existing sections and newest-first order. The standing budget is the 2K memory budget less the profile and workstream blocks, but never below 1K; small talk, which sends neither, gets 2K. **Placeholder:** anything left out is counted in a new `[when: withheld]` section of `saved-guidance-framing` (migration 268, unapplied in production, rewritten in place), which points to `list_memories` (it lists every saved record, liked replies included); the notice is paid for from the same budget whenever something is left out. `last_applied_at` now marks only the records sent, and a `context.memory` trace event records kept, withheld and the budget. Editorial and podcast show-notes prompts, and every turn with selection off, are unchanged. **Result** (production rows, general persona, no workstream, budget 1,000): the standing block falls from 1,361 tokens to 988–998. Three sample turns withhold both liked replies and three to six of the 27 global and output-scoped preferences, keeping those that match the turn (the blog and CMS preference for a blog draft; the GHCP and M365-transcript preferences are dropped for a diagram tidy-up). The memory layer is about 2,150 tokens. **Accepted:** the profile and workstreams catalogue are not selected here; their size is left to `p3-enforce`. |
| 21 Dec 2026 | History budget (decided in autopilot on the owner's instruction) | **Send-time budget** (`src/ai/historyBudget.ts`, with `ATHENA_CONTEXT_SELECTION` on): the history gets the 8K history budget. The rolling summary, a linked script brief and the latest exchange (from the user's last message) are always sent whole. Older messages are then sent newest first while they fit; one longer than 6,000 characters that does not fit whole goes as its first 2,000 characters when that fits. At the first message that fits neither way, it and everything older are left out, never a message from the middle, and one system notice in their place gives the count. **Placeholders:** both notices name `read_past_chat` with this chat's id and a query naming what is needed (the tool is a core reader and reads the current chat), so the model reads back what it needs rather than guessing. Their wording is the new `[when: shortened]` and `[when: withheld]` sections of `chat-history-summary` (migration 263, unapplied in production, rewritten in place); without the wording or a chat id nothing is shortened or left out. This moves the hard-coded notice of `shortenOldLongReplies` (removed) to settings: with selection off, older long replies outside the latest six are still shortened as before, but the notice now points to `read_past_chat` instead of asking the user to point to the part. **Summary trigger:** with selection on, the rolling summary also folds when the unsummarised messages exceed 6,000 tokens (three-quarters of the budget, leaving room for the summary), keeping up to eight of the newest messages within 4,000 tokens and always the latest exchange; the count trigger (more than 24 messages) still applies. The user-only summary kept while sources are excluded is measured on the text it would send. A batch holding only deferred pending-receipt replies is never folded, since its last id would move the summary back. A `context.history` trace event records what was left out or shortened. **Unchanged:** small talk still sends only its latest six messages, now fitted the same way; the topic-change and withheld-history notices stay in the system extras (measured as history) and are outside this fit. |

## 9. Earlier fixes this design builds on

| Fix | Layer |
|---|---|
| Catalogue scoped to routed families (migration 256) | Tools |
| `[tools:]` per-tool rules and runtime wording in settings (migrations 257, 259) | Situational guidance |
| Discover rules only on Discover turns (migration 258) | Situational guidance |
| Tab-correct podcast context; Think navigation separated from page content (migration 260) | Page and retrieved content |
| `read_podcast_transcript` and the unread-transcript claim check (migration 255; generalised to every page item by `p1-claim-check`, migration 264) | Feed the read record |

## 10. Sources

- The owner's Athena note "Context Engineering Explained".
- LangChain, "Context Engineering" (write, select, compress, isolate).
- Anthropic, "Effective context engineering for AI agents" (smallest high-signal set, context rot, compaction, tool-result clearing, structured notes, sub-agent digests).
- Drew Breunig, "How to Fix Your Context" (tool loadout, quarantine, pruning, summarisation, offloading).
- Manus, "Context Engineering for AI Agents" (stable prefix for caching, mask rather than remove tools, restorable compression, recitation at the end of context, keep errors in).

## 11. Handoff: resume here

**State on 21 December 2026.** The earlier fixes (migrations 255–260) and Phase 0 are complete. `p1-read-record` is implemented as described in 11.1–11.7: migration 261, `src/ai/readRecord.ts`, the two `conversationService` hooks, the `chatTurn` collector and upsert, and the `read_chat_read_record` tool. `p1-inject` is implemented: `src/ai/workingState.ts` builds the working state from server facts (`listDecisionsState`, `backgroundWorkContext`, `runningBackgroundJobs`, the prior diagram save and `loadReadRecordFact`), migration 262 seeds `chat-working-state`, and `assembleMessages` / `assembleSmallTalkMessages` send it as its own system message before the user's when `ATHENA_CONTEXT_SELECTION` is on. Its proofs are in `scripts/athena-dialogue.test.ts` (written, not run). `p1-summary` is implemented (see 11.8; migration 263). `p1-claim-check` is implemented (see 11.8; migration 264), completing Phase 1. `p2-conditions` is implemented: `src/ai/guidanceConditions.ts` holds the grammar, `conversationService` selects the chat guidance for each turn, `contextBuilder` measures kept sections as situational guidance, and migration 265 conditions six shipped entries (section 8). `p2-core` is implemented: migration 266 moves the remaining core wording out of `contextBuilder.ts`, `evidenceAuthority.ts` and `projectContext.ts` into 20 settings entries and trims the shipped core entries, so the core layer measures 2,023–3,995 tokens (section 8). `p2-consolidation` is implemented: migration 267 merges, rewords, re-scopes or dismisses 31 standing instructions (section 8). `p2-precedence` is implemented: migration 268 puts the precedence rule at the head of `chat-corrections`, moves the saved-guidance framing out of `athenaMemory.ts` and `agentContext.ts` into `saved-guidance-framing`, aligns the turn contract with the rule and dismisses `f8f76b1b` (section 8). `p2-catalogue` is implemented: `ToolCatalog.describe` lists every permitted capability by name, grouped by routing family, and migrations 256, 257 and 259 (unapplied in production) are rewritten in place so the availability rule is stated once (section 8). `p2-core-tools` is implemented: `CORE_TOOLS` in `toolCatalog.ts` keeps only the five retrieval readers, and `ToolCatalog.loadEntryReaders` loads the other former core readers when their family is routed (section 8). `p2-standing` is implemented: `src/ai/memorySelection.ts` orders global and output-scoped preferences, facts and liked replies by relevance, and `buildStandingInstructionsBlock` sends them within the standing budget with a withheld notice from `saved-guidance-framing` (section 8). `p3-history` is implemented: `src/ai/historyBudget.ts` fits the history to its 8K budget behind `read_past_chat` notices from `chat-history-summary`, and the rolling summary also folds by size (section 8). Continue from `p3-tool-results`. Line numbers are approximate, so search for the named symbol.

### 11.1 Migration `261_chat_read_record.sql` (table only)

`ai_chat_read_record`: `session_id UUID NOT NULL REFERENCES ai_chat_sessions(id) ON DELETE CASCADE`, `item_kind TEXT NOT NULL`, `item_id TEXT NOT NULL`, `title TEXT`, `project_id TEXT`, `completeness TEXT NOT NULL CHECK (completeness IN ('full','partial','preview','digest'))`, `unit TEXT NOT NULL CHECK (unit IN ('chars','items'))`, `amount_read BIGINT`, `total BIGINT`, `ranges JSONB NOT NULL DEFAULT '[]'`, `version TEXT`, `stamp_source TEXT`, `stamp_key TEXT`, `stamp TEXT`, `tool TEXT NOT NULL`, `first_read_at TIMESTAMPTZ NOT NULL DEFAULT now()`, `last_read_at TIMESTAMPTZ NOT NULL DEFAULT now()`, `last_turn_id TEXT`. Primary key `(session_id, item_kind, item_id)`; index `(session_id, last_read_at DESC)`.

Guidance seeds for later items go in migrations 262 onwards, alongside the code that reads them. Register an id in `promptGuidance/chat.ts` only once its seed exists, because `check-prompt-guidance` fails on an unseeded id.

### 11.2 Module `src/ai/readRecord.ts`

- `ReadObservation { kind, id, title, projectId, tool, completeness, unit, ranges: [number, number][], total, version, stampSource, stampKey }`.
- `ReadCollector` merges observations by `kind:id`. `withReadCollector(fn)` and `currentReadCollector()` use AsyncLocalStorage, copying `activeManifest.run` / `getStore` in `contextManifest.ts`.
- `recordRead(tool, args, result, ctx)` is a no-op without a collector and does not depend on the orchestration flag. `ctx = { noteId, podcastOwner, designOwner, buildSpecId, useCaseId, openCompanyId, openWatchlistId }`, derived from `toolContext` and `pageContext`.
- `upsertReadRecord(db, sessionId, turnId, observations)` stamps with one query per source, then in one transaction runs `SELECT … FOR UPDATE`, merges, and runs `INSERT … ON CONFLICT DO UPDATE`.
- `loadReadRecord(db, sessionId, { limit, offset })` withholds ids returned by `getExcludedSources` (`contextUsage.ts`) and returns the total.
- `changedReadItems(db, rows)` compares stamps per source at the start of a turn.
- It is a domain module, so it may call `db.query`; routers may not.

### 11.3 Merge and persistence rules

- `version` is the identity the reader reports. A different version resets the ranges. Within one version, ranges are combined and completeness is never downgraded (full > partial > digest > preview). An entry becomes full when its combined ranges cover `[0, total]`.
- `stamp` always comes from the per-source stamp query: at upsert for items observed this turn, and at turn start for stored items.
  - A null stamp source means there is no staleness check.
  - A stored non-null stamp whose item no longer returns a row counts as changed.
  - Athena's own edits in the same turn count as current.
  - At upsert, a stored entry whose stamp differs from the current stamp is replaced, not combined, so an earlier full read of an older state never makes the current state look fully read. The stamp acts as a version for readers that report none.
- Never record budget-exhausted results: `{ partial: true, note }`, and `observeResult` with `code: 'budget_exhausted'` (`conversationService.ts` ~1859–1877).
- Persist only from `chatTurn`, after `appendTurn`. Log a failure with `console.warn`; never throw. Alternates (`chatPanel.ts`) and non-chat callers (`taskAssistance.ts`, `chatResearch.ts`) have no collector, so they record nothing.

### 11.4 Stamp queries (one per source)

The epoch form is `(extract(epoch FROM x)*1000000)::bigint::text`. For UUID sources, filter ids with a UUID regex, lowercase them and use `= ANY($1::uuid[])`. For text-id sources, use `$1::text[]`.

| Source | Stamp | Keyed by |
|---|---|---|
| note | `notes.updated_at` | `id` (uuid) |
| task | `tasks.updated_at` | `id` (text) |
| content-item | `content_items.updated_at` | `id` (uuid) |
| project | `projects.updated_at` | `id` (text) |
| output | `'v' \|\| max(version)` from `chat_output_versions`, grouped by `output_id` | `output_id` (uuid) |
| chat | `max(id)::text` from `ai_chat_messages`, grouped by `session_id` | `session_id` (uuid) |
| podcast-transcript | `COALESCE(epoch(transcript_uploaded_at), 'none')` from `podcast_episodes` | `note_id` |
| podcast-script | `COALESCE(epoch(n.updated_at), 'r' \|\| e.revision)` from `podcast_episodes e LEFT JOIN notes n ON n.id = e.script_note_id` | `e.note_id` |
| podcast-campaign | `revision::text` from `podcast_campaigns` | `note_id` |
| use-case | `use_cases.updated_at` | `id` |
| build-spec | `build_specs.updated_at` | `id` |
| build-task | `build_tasks.updated_at` | `id` |
| diagram | `revision::text` from `canvas_diagrams` | `canvas_id` |

The note-part kinds (script-demo, script-directions, script-visuals, freeform-look, note-layout) and work-content use the note source, keyed by the note id. Local files use content-item, keyed by `contentItemId`.

These have no stamp: sparks, watchlist drafts, watchlists, companies, people, Design artefacts, images, web pages, ledger records, progress reviews, diagram versions, build task lists and source packages.

### 11.5 Reader adapters

Skip a result that is not an object. Also skip a result that has any of these:
- `error`, `failedToolResult`, `available: false` or `found: false`;
- a `status` of not_found, unavailable or excluded;
- `partial: true` with a `code`;
- `{ partial: true, note }` without content.

| Tool | Result shape | Record |
|---|---|---|
| `read_knowledge_record`; `read_diagram` with `fullDocument` | `{ status, coverage: { totalChars, returnedChars, complete }, record: { ref: { kind, id }, title, projectId, fields, version, content, startOffset, endOffset, totalChars, nextCursor } }`; review form `{ status, review: { ref, title, version, complete, excerpts } }` | Kind from `ref.kind`: `item`, `content_item`, `content-item` and `source` become content-item, with a `content_item:` id prefix stripped. For `read_diagram` the id is `args.diagramId`. Version `record.version` (outputs: `v${fields.version}`). Chars `[startOffset, endOffset]` of `totalChars`; full when `coverage.complete`; skip when 0 characters were returned of a non-zero total. Review form: full if `complete`, otherwise partial with no range. |
| `read_diagram` (plain) | `{ results: [{ id, title, project, url, content, version }] }` | diagram. Full when the content contains `"omittedShapes":0,"omittedConnectors":0,"truncatedDetails":false`; otherwise preview. |
| `read_output` | `{ id, title, format, version, content, totalChars, offset, nextOffset }` | output; version `v${version}`; chars `[offset, offset + content.length]` of `totalChars`. |
| `read_past_chat` | `{ title, fromThink, messages[], href }` | chat, id `args.sessionId` lowercased; items, amount `messages.length`, total null. Full only when there is no `args.query`, fewer than 40 messages (`PAST_CHAT_READ_DEFAULT_MESSAGES`) and none `truncated`; otherwise partial. |
| `fetch_web_page` | `{ success, url, title, content, truncated }` | web, id url; full unless truncated, in which case preview. |
| `list_tasks` / `find_files` | `tasks[]` / `files[]` | task / content-item per row, preview. |
| `get_project_details` | `{ project: { id, name } }` | project, full. |
| `knowledge_list_tasks` | `items[]` (`id`, `title`, `projectId`) | task per row, preview; only when `status` is absent or `ok`. |
| `read_podcast_transcript` | `{ noteId, available, filename, uploadedAt, offset, text, nextOffset, totalCharacters }` | podcast-transcript, id `noteId`; version `uploadedAt ?? filename:total`; chars. |
| `read_podcast_script` (linked document) | `{ noteId, scriptNoteId, revision, noteRevision, offset, content, nextOffset, totalCharacters }` | podcast-script, id `noteId`; version `revision:noteRevision`; chars. |
| `read_podcast_script` (legacy cards) | `{ noteId, revision, cards[], nextOffset, totalCards }` | podcast-script; items from `args.offset ?? 0`; with `args.cardId`, partial with no range. |
| `read_podcast_campaign` | args `{ kind: 'teaser' \| 'campaign', offset? }`; result `{ ...campaign (revision), plan: { posts } \| null, totalPosts, nextOffset, workers }` | podcast-campaign, id `${args.kind}:${noteId}`, with stamp key noteId. For a teaser, noteId is `ctx.podcastOwner`; for a campaign it is `result.noteId` when that is a string, otherwise skip. Items `[offset, offset + posts.length]` of `totalPosts`; version `String(revision)`. |
| `read_build_spec` | `{ specId, revision, offset, markdown, nextOffset, markdownChars, title? }` | build-spec; chars of `markdownChars`. |
| `read_build_tasks` | `{ specId, tasks[], total, offset, nextOffset }` | build-task-list; items `[offset, offset + tasks.length]` of `total`. |
| `read_build_task` | `{ id, title, bodyMarkdown, offset, totalChars, nextOffset, updatedAt }` | build-task; version `updatedAt`; chars. |
| `read_build_source_package` | `{ specId, json, nextOffset }`; skip `{ sourcePackage: null }` | build-source-package; chars from `args.offset ?? 0`; the total is known when `nextOffset` is null. |
| `read_design_workflow` / `read_design_package` / `read_imagine_harness` | `{ designId, revision }` / `{ designId, parentNoteId, title, revision }` / — | design-workflow / design-package / imagine-harness, id `ctx.designOwner`, full. |
| `read_design_acceptance` | `{ sourceCommit, json, nextOffset }` | design-acceptance; version `sourceCommit ?? 'none'`; chars from `args.offset`. |
| `read_design_blueprint` | `{ artifactId, revision, offset, content, totalCharacters, nextOffset }` | design-blueprint, id `artifactId`; chars. |
| `read_design_readiness_repair` | `{ proposalId, changeIndex, markdown, nextOffset }` | design-readiness-repair, id `${proposalId}:${changeIndex}`; chars from `args.offset ?? 0`. |
| `read_imagine_blueprint_mapping` | `{ binding, content, nextOffset }` | imagine-mapping; version `binding`; chars from `args.offset`. |
| `read_work_content` | `{ ...current (revision, noteRevision, title, type), body, offset, nextOffset, totalChars }` | work-content, id `args.noteId`; version `revision:noteRevision`; chars; note stamp. |
| `read_use_case` | `{ ...useCase (id, title?, summary, updatedAt, projectId) }` | use-case, id `useCase.id ?? ctx.useCaseId`; version `updatedAt`; full. |
| `read_open_watchlist_draft` | `{ content, offset, totalChars, nextOffset, baseRevision, savedRevision }` | watchlist-draft, id `ctx.openWatchlistId ?? 'new'`; version `b${base}:s${saved}`; chars. |
| `read_shared_watchlist_draft` | `{ found, content, offset, totalChars, nextOffset, version, revision? }` | watchlist-draft, id `args.watchlistId ?? 'new'`; version `String(version)`; chars. |
| `get_discover_watchlist_records` with `args.watchlistId` | `{ watchlist, runs, companies }` | watchlist, preview; list mode skipped. |
| `read_project_progress_reviews` with `args.reviewId` | `{ id, projectId, createdAt, … }` | progress-review, full; list mode skipped. |
| `read_diagram_versions` with `versionId` | `{ diagramId, versionId, name, revision, content, totalChars, offset, nextOffset }` | diagram-version, id `versionId`; chars; list mode skipped. |
| `read_image` | `{ imageId, title, whatItShows }` | image, full; skip when `status` is set. |
| `read_script_demo`, `read_script_directions`, `read_script_visuals`, `read_freeform_look` | whole content on success | own kind, id `ctx.noteId`, full; note stamp. |
| `read_note_layout` | — | note-layout, id `ctx.noteId`, preview; note stamp. |
| `read_sparks` | `{ sparks: [{ id, body, totalChars, version, nextOffset, title? }] }` | spark per row; chars `[args.offset ?? 0, + body.length]` of `totalChars`. |
| `read_people` with `personId` | `{ person: { id, name? }, relationships }` | person, full; search mode skipped. |
| `read_open_company` | `{ company: { name, … }, people[], nextOffset }` | company, id `ctx.openCompanyId`; items `[args.offset ?? 0, + people.length]`; the total is known when `nextOffset` is null. |
| `read_local_file` | `{ path, title, contentItemId, text, truncated }` | local-file, id `contentItemId`. Full when not truncated (total `text.length`); otherwise partial with a null total. content-item stamp. |
| `read_ai_ledger_record` | `{ found, id, type, totalChars, offset, nextOffset, content }` | ledger-record, id `${type}:${id}`; chars. |

These are not recorded:
- `review_decisions`, `knowledge_count_tasks`, `knowledge_list_changes`, `read_discover_picks` and every search;
- status reads: `read_design_readiness`, `read_design_readiness_history`, `read_note_tags`, `read_open_register`, `read_note_blog_publication`, `read_task_activity` and the trace tools.

### 11.6 Hook points

- **`conversationService.ts`:**
  - **Main point:** at the end of the per-call loop, beside `if (used !== undefined) recordToolSources(...)` (~2280), call `recordRead(call.function.name, requestedArgs ?? parseToolArgs(call.function.arguments), result, ctx)`.
  - **Recovery read:** beside `observeResult(read.name, read.args, admitted.result)` (~1997), call `recordRead(read.name, read.args, admitted.result, ctx)`.
  - **Context:** the `toolContext` type is at ~411–436 and `openCompanyId` at ~571. Use `openWatchlistId = pageContext?.type === 'watchlist' ? pageContext.id : undefined`.
- **`chatTurn.ts`:**
  - Wrap the `handleConversationTurn` call (~325) in `withReadCollector`.
  - `appendTurn` (~390) returns `{ assistantMessageId, userMessageId }`. Immediately after it, call `upsertReadRecord(db, sessionId, String(assistantMessageId), observations)` inside try/catch, logging failures with `console.warn`.

### 11.7 `read_chat_read_record` tool

- Define it in `chatToolDefinitions.ts` with args `{ offset? }`.
- Execute it in `chatTools.ts` `executeTool`, beside the `TRACE_TOOL_NAMES` dispatch (~263), using `turn.sessionId`.
- Give it no routing family in `toolCatalog.ts`.
- Block it under scope (`supportsScope`, `conversationService.ts` ~799–807).
- It never records itself in the read record.

### 11.8 Remaining Phase 1 items

- **`p1-inject`:**
  - **Insertion:** `assembleMessages` (`contextBuilder.ts` ~785–910) returns `[system, ...history, dialogue-contract, user]` and calls `setBaseMessages`. Insert the working-state system message before the last user message and tag it with a new `'working'` `ContextPlacement` (`contextManifest.ts` line 18). It must be part of the base messages, because `addMessage` labels unlabelled system messages as runtime notices.
  - **Adjustments:** update `lastUser` (~707–722) and `initialSize` (~971).
  - **Working-state blocks to move:** `dateBlock` (~533), `decisionsBlock` (~553), `actionBlock` (~559), the working-state parts of `volatileExtras` / `systemExtras` (~644) and of `chatTurn` `referenceParts` (~288–301).
  - **Turn start:** run `changedReadItems`.
  - **Wording:** seed the framing as `chat-working-state`.
- **`p1-summary`:** done. `src/ai/rollingSummary.ts` holds the structure, caps, claim verification and rendering; `rollUpConversationSummary` sends JSON input with the `rolling_summary` (or `user_only_summary`) schema and checks claims with `findReadRecordEntries`; `getModelHistory` renders the stored summary with the `chat-history-summary` wording that `chatTurn` loads. The `[pending-editor-replies: …]` header written by `joinSummary` is a storage marker stripped before the model sees it, so it stays in code. Proofs are in `scripts/chat-session-store.test.ts` (written, not run).
  - **Summariser:** `rollUpConversationSummary` (`conversationService.ts` ~2456–2481, `client.chat('light', msgs, 400)`). Move its wording to settings, request structured output through the sixth parameter (`jsonSchema`) and raise the token limit.
  - **Provenance:** the server marks each read claim verified or unverified against the record.
  - **Hard-coded prefixes:** move the two in `getModelHistory` (`chatSessionStore.ts` ~783–850) and the `splitSummary` / `joinSummary` ones (~262) to settings.
  - **Excluded users:** that path must not use the record.
- **`p1-claim-check`:** done. `src/ai/unreadClaims.ts` lists the open page's items (`pageItems`), decides which a reply discusses without a read behind it (`unreadPageItems`, `findUnreadPageItems` using the turn's collector, `findReadRecordEntries` and `changedReadItems`) and shapes the repair facts. `conversationService.ts` (`unreadPageItemsIn`, and the check after `replyContentGate`) holds the reply once, sends `chat-unread-item-repair` with the items and forces the first item's reader. `latestArtifactIdentity` (`designArtifacts.ts`) gives the Blueprint's id and sources. Proofs are in `scripts/unread-claims.test.ts` (written, not run).

### 11.9 Checks

During development, run typechecks only:
- `npx tsc --noEmit` in `knowledge-hub-backend`, followed by `npx --no-install tsc --noEmit -p tsconfig.proofs.json`;
- `npx tsc --noEmit` in `knowledge-hub-web`;
- from the repository root, `node scripts/check-prompt-guidance.mjs` and `node scripts/check-source-boundaries.mjs`.

The Phase 0 trace test has been written but not run. Before the final commit, check `origin/main` for migration-number collisions from 255 upwards.
