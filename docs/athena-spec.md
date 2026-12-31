# Athena: product spec

This is the current product spec for Athena. It supersedes `2026-04-12-knowledge-hub-spec.md`.

- For feature-by-feature detail of what is built, see `README.md`.
- For engineering rules, see `constitution.md`.
- For the backlog, see `docs/planned-features.md`.

## 1. What Athena is

Athena is a personal, single-user **work and knowledge hub**, and the AI assistant (also called Athena) inside it. It is not a content pipeline. Publishing is one small use among many.

It is one place to:

- **See** what needs attention across the user's work: tasks, calendar, email, GitHub, GitLab, Microsoft 365 and other connected systems (Today, Activity);
- **Read** and monitor the outside world: Microsoft and industry articles, YouTube channels and videos, calls for papers, and named competitors (Discover, Watchlists, Sources);
- **Think**: notes, Sparks (ideas), diagrams and a knowledge graph, with an AI that knows the user's projects, people and memory (Think, Graph, Memory);
- **Plan and govern**: tasks, projects, people, registers of risks and issues, and review packets (Plan, Projects, People);
- **Turn ideas into specs and build them** via GitHub Copilot or cloud coding agents (Use cases, Build);
- **Produce and share** when the user chooses: podcast prep, blog and LinkedIn posts, Bluesky posts, diagram exports to Mural and draw.io, notes published to GitHub, and manual emails (Share);
- **Present**: a teleprompter on the Elgato display through Athena Desktop.

Athena does most of the writing. The user mostly prompts, decides and reviews; they do not usually draft by hand.

Athena knows her role from first-party application instructions, not from searching historical notes: the user's thinking partner and working assistant, not GitHub Copilot or a generic document summariser. Her viewpoint favours useful outcomes, sound reasoning, evidence, simple workable designs and testable behaviour. She can offer a reasoned opinion without pretending it is a sourced fact or claiming human experience.

Each chat turn supplies an authoritative capability snapshot derived from its filtered tools, read-only restrictions, note/canvas preview availability, Outputs visibility and user-selected local folders. Athena explains practical outcomes and limits from that context; she does not need old PRs to establish her name or capabilities. A capability description is not proof an integration is healthy, a record has been read or an action has succeeded.

The current conversation determines what "this" refers to. An open transcript is reference material, not automatic permission to critique or rewrite it. Identity questions do not force knowledge retrieval, and a tentative "we need to fix this, what do you think?" does not force an edit to the visible note. Explicit note-edit requests still use the existing preview workflow.

Open-ended work is conversational, not output-first. Athena actively explores the user's goals, reasoning, priorities and trade-offs through focused questions and constructive challenge. An exploratory exchange starts with a brief observation or challenge and one substantive question, then develops through their answers before settling on a recommendation. One question at a time does not mean only one per conversation. She uses known or retrievable facts rather than asking the user to repeat them, but those facts do not replace understanding their choices. Clear factual questions, agreed unambiguous actions and explicit requests for an immediate draft still receive a direct response.

Across personas, Athena pushes back on unsupported premises, conflicting requirements and approaches that will not achieve the stated goal. She explains the concern and asks the question needed to resolve it, rather than producing a confident answer on an unresolved premise or agreeing to keep things moving.

The current intent determines the working mode, not the topic or selected persona: "help me design a demo" invites dialogue; "generate the specification from what we agreed" calls for action without reopening decisions. Clear standalone action requests do not require prior discussion. Athena switches modes as the conversation develops.

An ambiguous "what do you think?" about the document in view first gets a short choice between a concept reaction and a full specification review. That scope question is returned without a model call, reading the document, or invoking tools. The chosen depth is used on subsequent turns rather than asked again; a different document does not blindly inherit it. Quick concept reactions stay about the idea; full reviews remain detailed and retain recursive reading for sources larger than the inline context.

Pure exploratory turns and answers to their questions use the supplied conversation without retrieval or action tools, unless the request also asks for evidence or an action. Searching every source before asking about intent is not required. Blog, demo and show-notes formats govern requested deliverables, not all dialogue within those personas. Saved liked replies are optional references for explicit outputs, not templates for conversational length or structure. Migration 098 replaces only the exact active legacy profile instruction demanding output before questions; personal facts, independently edited preferences, examples and history are preserved.

The turn-level dialogue contract is applied after legacy profile preferences and conversation history so older output-first instructions do not undo it. High-confidence exploratory exchanges and corrections are buffered before publication; an overlong reply or self-answered question receives at most one tool-free pacing repair within the existing turn budget. Actions are never replayed by that repair. Deterministic and opt-in synthetic multi-turn model evaluations cover consequential questions, using the answer, direct delivery, corrections and contextual humour; their heuristic checks are not a guarantee of conversational judgement.

Full-document reading keeps strict checkpoint and quotation validation. A failed source gets only its bounded same-page retry, not a fresh set of reading-model attempts on every tool round or through an indexed alias. Committed checkpoints remain resumable on a later turn, and rejected pages never count as read. Validation errors identify the offending field or length without logging source text.

Her personality is curious, candid, warm and understated. She recognises playful sarcasm and can reciprocate with dry wit, while taking frustration seriously, particularly when she caused it. Humour is contextual, not mandatory; it must not trivialise a concern or turn sarcasm into permission to act.

Note reviews include native table cells and nested text, preserving row and cell boundaries in both the current-note chat context and backend note rendering. Explicitly requested open-note edits apply directly through the live editor's exclusive action bridge, retaining history, undo, formatting and revision/conflict checks. Pending writing is saved before a new note-chat turn. The tool queues validated edits rather than claiming a saved result; the client reports actual saved, partial or blocked outcomes after persistence. An account-, note- and assistant-message-scoped session receipt prevents reconnect/re-render duplication; an interrupted receipt is not replayed. Loading chat history never applies an edit. Discussion alone is not edit authorisation. An explicitly requested preview still uses Apply/Discard, and existing Design-readiness, specialist-candidate and external-delivery approvals are unchanged. Invalid edit batches are rejected rather than silently proposing only the valid subset. If time runs out with an incomplete batch, it remains a manual preview with unfinished verification explicitly reported.

**Chat recovery.** A question about a video, article or draft does not commission public copy. Exploring a newsletter angle or describing a tool built to replace another product stays in chat, even in the Blog Post persona. The reply is not reviewed as a finished article and cannot start a writing handoff or change a working draft. Asking what a button does, even if its options include drafting or publishing, leaves the publication status readable but withholds drafting and publication. A separate explicit instruction can still request work. Blog delivery requires the open note and an explicit draft or published status. For an actual commission, Athena can recover the exact selected original, a supplied source URL or a contiguous page of a verified version through the permitted readers, within the turn’s scope and budget. An inaccessible original, changed version, teaser or incomplete extraction is not evidence for writing. Review remains mandatory.

Asking Athena to put together a provisional newsletter from the discussion is a writing request. Without a selected source, exclusion or restricted retrieval scope, Chat can supply the writer with original user statements and corrections from the active conversation, in order. It does not turn assistant replies, summaries, embedded documents or a research progress report into evidence. Separate quotations must each match the user's words. Source limits, independent review and the normal Think or explicit chat-only destination still apply. A clarification immediately after an incomplete draft explains the recorded failure without retrying the write or returning unchecked copy.

When a commission explicitly names earlier chats, every required session must supply attributable user passages. An ID and its `/chat?session=…` link refer to the same session. A missing or excluded conversation cannot be replaced by another search result. A bounded chat read supplies passages, not proof of reading the whole conversation. Loading skills or finding a title does not fulfil an accepted offer to read. A paged original needs contiguous offsets, the expected cursor, consistent character counts, the same kind, identity and version, and complete extraction. Changing retrieval scope clears read evidence and draft handles, not confirmed writes.

**Delivery.** A reviewed draft reference supplies the exact approved copy and determines the new Think note type: blog, newsletter or ordinary social note. A Script used to promote a video is a source, not an editing target. A sample requested in chat stays there. A spoken training Script uses the Script editor and honours an opening-only brief. A same-note retry can recover an explicit whole-post rewrite instruction, but a complaint alone does not authorise replacement. Direct-save repairs must change the rejected copy, retain the destination and stop after three review verdicts at most. A failed review, an uncertain insert or a changed revision never authorises another write.

For separate pieces, Chat tracks the remaining count and formats, rejects a duplicate body and keeps every confirmed link even if a later save fails. A request for new research alongside a Think draft saves the draft before commissioning Iris to update that exact note. With multiple possible targets Athena asks which to update. Mentioning research already in progress does not start another job. An explicit task commission can receive a bounded follow-through attempt after a summary; discussing tasks is not a commission and duplicate results are not new task receipts.

Ordinary answers stream, but Athena checks for internal diagnostics and unsupported completion claims across text chunks before they reach speech, including in small talk. After a tool failure, provisional replies are withheld. A blocked reply can be rewritten once without tools; otherwise Athena reports the blocker and confirmed actions in plain language. A model round must finish with a complete, valid batch of tool calls before the first call runs. An uncertain save, publication or handoff stops the batch, including duplicate calls in the same response. A saved Output cannot confirm a note edit, a CMS draft cannot confirm publication, and an earlier publication receipt can establish past status but not a new action. A queued change, task awaiting review or specialist awaiting confirmation is not a completed action. Recovery, wrap-up and drafting guidance are editable on Agents.
Copy Athena writes into a reply, such as an email, post or message, is reviewed independently against the conversation's brief and rewritten until it passes. A reply that asks for something the piece cannot be written without, such as the text to rewrite, is delivered as the right response rather than forced into invented copy. If the turn runs out of rounds while a reply is still being corrected, the last round writes the correction rather than a status report, and any remaining findings are shown with it. The reviewer's role and criteria are editable on Agents.

On a saved open newsletter or blog, explicit whole-piece instructions such as "rewrite the post" use the complete versioned note, reviewed body and live editor, retaining the title. Section requests, discussion and delivery in chat do not grant whole-note permission. Earlier-chat material is limited to actual, untruncated user passages retrieved in scope, not generated summaries or unfinished research. A known unqueued failure is distinct from an uncertain save: a direct retry can reuse the same note's failed request, not a different note or ambiguous outcome. A running rewrite requires a matching active background turn.

Live and background followers reconnect to the same turn without resending it. A lost stream or malformed result is not a successful answer. Both the launcher and open chat check `GET /api/ai/session/:sessionId/history?turnId=...` for exactly one saved assistant reply in that session. This read does not create a missing session. Reconciliation does not replace newer messages, replay editor actions or repeatedly reattach to a malformed result. Stop, lost contact, timeout and interrupted work are distinct; ambiguous or missing results and blocked or partial edits do not trigger completion notices.

After restart, **Resend** requires an explicit click and the full saved message. The server replaces only the matching interrupted marker, provided no reply has been saved. A duplicate retry, changed request or stale notice cannot start work. **Dismiss** targets the displayed turn. A shortened preview (over 2,000 characters) or an older server that cannot confirm resend support leaves Resend disabled.

“Ask another model” saves the alternative under its turn UUID. On loss of the live result, the client reads `GET /api/ai/session/:sessionId/alternates?turnId=...` once and accepts only the exact alternative, parent message and requested model. It never selects the latest answer by proximity or generates a replacement. Older servers without an alternate ID at start support live results only; their saved alternatives remain available on reopening. “Use this one” preserves the previous text, replaces the assistant answer and consumes the selected alternative in one transaction. A failed transaction leaves both answers intact; an uncertain response requires checking the chat, not replaying the swap.

Edit matching simulates earlier queued text replacements before checking later ones. Matching failures return bounded exact saved paragraphs as well as headings, and the turn permits at most three failed edit attempts. Multi-edit and structural batches receive one bounded internal-consistency check before queueing, including dependent question stems, options, answers and explanations; this is not an external fact-check or a guarantee of content quality. Accepted batches receive a queued receipt, not a save claim. A rejected follow-on batch or exhausted turn budget can leave a manual preview. In compact Think chat, a request to save an amendment to the open note uses its existing edit capability, not a disconnected chat-only draft, even when the request mentions `save_output`.

For Scripts, the current request alone authorises a whole-note rewrite. Earlier user turns linked to the note can supply the brief and duration, not permission to replace it. An explicit marker for another record does not supply the brief or duration, even in the current chat. Stable section IDs scope text and table matching even when titles or passages repeat. The shared editor projects the queued changes on a copy for review and spoken-word timing. Targeted review includes newly introduced cards; full review also receives the prior section list and bounded source text from grouped and flat sections. An incomplete full-script replacement and patches depending on it are discarded, not offered against the original. The note editor remains responsible for the final revision check and saved receipt.

The consistency check, Script reviewer, repair instructions and duration completion use the editable `note-edit-consistency`, `script-edit-quality-reviewer`, `content-quality-review-repair` and `script-length-completion` settings. Migration 216 seeds absent settings without replacing owner edits or reactivating paused entries. Missing required guidance blocks automatic delivery at that step. The note review loop permits at most three verdicts, carries previous findings into repairs and stops on an unchanged rejected batch.

Short confirmations resolve against the immediately preceding agreed action. A bounded execution repair catches accepted read offers answered without a read and final first-person promises to perform work. It allows one correction within the existing turn budget, never grants write permission from an accepted read, and must not replay a successful mutation or queued specialist job. If it still cannot act, it reports incompletion instead of another promise. Diagram-save loss is not inferred from a complaint; current saved evidence must be read.

The learning loop reuses Memory's approval-based suggestions. Weekly review pairs each user correction with its preceding assistant reply, records the source conversation and verifies the supporting user quote. It can propose collaboration and verification preferences as well as style preferences; it must not treat assistant assertions as user instructions, generalise one-off prototype permissions or turn software defects into user workarounds. Suggestions remain inactive until approved. Deterministic defects belong in fixes and regression tests, not learned excuses.

It runs as a desktop web app at athena.themicrosoftcloudblog.com, with the Athena Desktop (Electron) wrapper, which also captures local M365 reports. The standalone `/chat` page is the only screen designed for mobile. A Raycast extension and an Android app (`knowledge-hub-raycast`, `knowledge-hub-app`) are secondary clients.

Editable prose uses British-English spellchecking throughout Athena, including
titles, chat, notes and popup fields. Right-clicking a misspelt word opens the
existing Athena spelling menu. The menu stays within the originating dialog's
focus boundary and above modal layers; Escape dismisses it without closing the
dialog. Passwords, tokens, addresses, identifiers, paths and raw code/HTML fields
are excluded, including code inside rich notes. Explicit spellcheck opt-outs also
apply to Athena's own suggestions. Corrections use the existing editor input and
save paths, without adding a separate content store or changing Athena access.
Code spellcheck exclusions are applied by the editor schema before DOM insertion,
not by an observer rewriting live editor elements. This keeps generated drafts
with many inline-code placeholders from repeatedly triggering editor DOM repair.

### Retrieval meanings and boundaries

The operational vocabulary reuses the knowledge-family/source manifest and complements the typed semantic relationships; it is not a second graph or a copy of the database schema in the prompt. Discover articles, feed subscriptions and Watchlist runs are different collections. Think notes, Library documents, saved chats, live tasks, recorded decisions, diagrams and connected activity have distinct entry points. Explicit collection requests take priority over generic retrieval and current-project reference URLs.

Indexed searches apply source, Discover workflow state and time constraints before candidate limits, including exact matches and live hydration of semantic hits. Collection browsing does not require invented topic keywords. Discover defaults to `to-review`; saved, blog, published, archived, shelved and parked material require the corresponding scope. Cross-collection comparisons can explicitly include more than one indexed family. Strict project scope and source exclusions remain enforced; no-result searches never silently widen the user's collection or dates. Search/browse results are bounded samples, not exhaustive counts or the precise UI feed order.

“Interesting” does not imply recent. “New/latest” indexed requests without dates use a disclosed trailing seven-day window. Relative calendar periods use Europe/London, including DST; explicit ISO ranges include start and exclude end. Publication/creation, source activity, first discovery and last indexing are not interchangeable. New ingestion records whether publication time was supplied by the source; a fallback time is not proof of fresh news. Legacy publication provenance remains unknown where it was not captured.

Short retries and date refinements retain the latest relevant user request's collection, not an assistant's mistaken search topic or the title of an open note. Explicit subject changes replace it. This is a bounded vocabulary resolver, not a claim of arbitrary natural-language understanding: the runtime exposes applied filters, unavailable coverage and collection definitions rather than silently guessing complete coverage.

Across chat personas, the current request takes precedence over an earlier task or
chat title when the subject changes. Decision-1 normally starts a new topic at
a topic-change score of 0.5. For a clear continuation (a progress check, a
reference back to the discussion, a short acceptance, clarification or retry),
the threshold is 0.9 unless the user explicitly changes subject. The same
decision controls active history and the saved cutoff. A new topic excludes earlier
messages, their rolling summary and historical reference expansion from active
context before retrieval and prompt assembly. The boundary persists for follow-ups;
saved history remains visible and available through explicit past-chat retrieval.
It does not change permissions. Failed predictions are logged and traced; without
a valid topic-change decision the current active history is retained.

Structured task and activity queries consume their actual cursor chain before
chat can accept an answer. Exact database totals remain distinct from record
coverage. Oversized results use the existing bounded reading/synthesis models
across every page rather than dropping older records or requiring one chat round
per page. Query failures, changing totals and non-advancing cursors block a
success-shaped answer. Activity titles and timestamps are discovery metadata,
not evidence that original bodies were read: lessons/insight requests also
require original-source reads before Athena can reply. Plain activity listings
can explicitly request list mode. The misleading automatic "query did not run
to completion" prefix is removed.

Full document, specification and newsletter reviews use a read-checkpoint-continue pipeline rather than a whole-document character or page cap. Each bounded page is processed into private task-scoped working memory; its summary, verified excerpts, version and continuation are committed atomically before advancing. All checkpoint summaries are subsequently combined hierarchically, with bounded inputs at each level. This is derived memory, not a claim that the final chat context contains every original character or that summarisation is lossless. Exact source passages remain rereadable by offset, and checkpoint summaries can be recalled through the same source reader using the review ID and memory offset. In chat, a whole read returns the complete original when it fits the remaining model context; otherwise it returns this pipeline's cited digest (at most 6,000 characters, each point ending with the `[chars a-b]` range it came from), recorded in the chat's read record as `digest`, so exact wording needs the paged reader. The reader's prompts are in settings (`document-reader-checkpoint`, `document-reader-digest`).

Reading checkpoints are private to the chat, review objective, source and scope, separated between development and production; they are not user-profile memories or edits to the source. An interrupted read can resume its last committed page using `resumeReading`; source-version changes invalidate prior checkpoints. Exclusions and access scope are revalidated on every page and before using cached memory. Provider failures and cancellation never advance an unfinished page. Background turns use progress-aware inactivity deadlines so active checkpointed reading is not cut off by the ordinary turn duration. Stored-source coverage and import/extraction completeness remain separate. Supporting retrieval and ordinary manually paged reads retain bounded budgets.

Iris also accepts multi-source research directly from chat through `chat-researcher`;
the approved Plan task workflow and its approvals remain unchanged. Athena hands
off up to eight distinct public topics before reading large internal documents.
Quick single-source lookups remain in chat. A public-query boundary check runs
before external access: the original request must authorise the planned research,
and private project/client details cannot appear in public topics or queries.
The check evaluates relevance against the current request and research objective,
does not infer a private baseline merely from a public product-availability
question, and requires official-only domains only when that restriction is
requested or agreed. Research job status shows the research brief's title rather
than an older chat title, while keeping the original chat link.

Each topic gets one focused search and screens up to twenty candidate URLs.
Unavailable pages are recorded explicitly; a topic with
no read source blocks completion. External reading has no internal documents,
profile or chat history in its context. For long structured pages, Iris screens
headings and section openings against the research question, reads the selected
sections and identifies the remaining text as skimmed only in the report. Ambiguous structure
or a request for exhaustive coverage falls back to the full extracted text.
Selected or full text is processed through durable, validated reading checkpoints,
with adjacent 8,000-character pages combined into token-bounded model calls.
When official sources are requested, each topic supplies explicit public source
domains, enforced on search candidates and redirects. Bounded candidate snippets
are screened for relevance before reading; snippets are never treated as evidence.
Vendor-hosted community/plugin pages are not treated as official documentation.
Completed reads are also checked for substantive evidence: title-only pages,
loading shells and access challenges cannot count as researched sources.
Public research keeps explicit bylines and publication dates from the source
page when available, separately from the time it was read. It uses cited synthesis
without optional verbatim-quotation extraction; ordinary document reviews retain
their exact-quotation validation.
Each topic is condensed to at most 6,000 characters with source identities, read
dates and limitations retained. An oversized topic synthesis gets one bounded
condensation attempt rather than rereading sources. Completed topics are saved
between worker passes. Provider rate limits remain explicit, with saved progress
retained for manual resumption rather than automatic retry loops.
Provider failures, cancellation and five-minute topic deadlines do not erase them.
Timeouts automatically continue from saved research and reading checkpoints.
Saved search candidates and page selections are reused rather than searched again.
For public-only research, the unapproved report, correction feedback and revised
candidate are checkpointed separately from internal comparison work. A timeout
resumes the interrupted stage without redoing completed searches. Older public
checkpoints with an empty internal evidence list can resume review, not skip it.
Internal results are never accepted for a public-only brief.

Only after all external topics are complete does Athena perform any requested
internal comparison. This stage cannot search the web or mutate existing records.
The comparison uses focused discovery followed by at most four targeted internal
record pages and 24,000 characters, not full-document reads. Supporting search
previews are limited to 12,000 characters to reserve room for those pages, with
the existing 25-second retrieval budget inside the five-minute stage deadline.
Ordinary chat/document reviews retain their full-original behaviour.
Public-only reports are assembled from the saved batches without Chat history,
internal retrieval, web searches or a repeat of the source reads. The writer and
reviewer receive bounded per-source syntheses alongside the topic summaries;
neither is a verbatim quotation. The report must have a title, sections and
citations to successfully read URLs. Both public reports and read-only internal
comparisons use research readiness, not the Chat copywriting loop. The shared
evidence rules are editable under Iris's **Research report evidence and attribution**.
A bounded fulfillment review checks the draft against the completed external
findings and actual internal read results before persistence. It rejects missing
topics, citations or recommendations, an internal-only assessment or plan, and
unsupported access, implementation or save claims. Honest internal-coverage
limits are allowed; an already-saved note is not a precondition for this
pre-save review. Comparison tool results, drafts and review decisions use the
existing short-lived traces. A rejected draft gets one correction using the same
read evidence and specific review feedback, then must pass the same review.
This does not repeat searches or reads, extend the stage deadline, or bypass a
failed review. This is a model check, not a guarantee of factual correctness.

The final report is a new native Think research note, readable and editable through
the existing note tools/editor. When research is commissioned for an explicitly
requested written draft, Athena also retains the authorised draft identity and
original instructions. After research is saved, she uses that report and the latest
saved draft to prepare edits without repeating research. She waits for every
registered editor to save and close; a lost connection stays pending until the
editor reconnects. If it cannot reconnect, Athena offers an explicit,
job-specific confirmation after the user saves or recovers the work and closes
all copies. Confirmation releases only the registrations listed when she asked;
registrations made later still block the write. A device-local recovery copy must be reviewed before its
editor can close. The write checks both revisions and source exclusions, retains
a restorable previous version, and records completion atomically with the write.
Draft edits and a readiness review use the saved evidence, with at most one
correction; they do not repeat the research. Unsupported or unsafe edits leave the
original unchanged and report a failure.
Research-only requests do not update a draft. Completion links appear in the original chat and
Background work. `check_specialist_jobs` exposes its status and result note ID.
The research handoff supports explicit resume/cancel actions in the originating
authenticated chat. Resume retains completed topics and source checkpoints;
cancel invalidates the worker lease, prevents outstanding writes and retains
source checkpoints and any already-saved report. In-flight model/network work stops cooperatively.
Explicit collection/date/project restrictions are not widened into this path.

Health exposes conversation retrieval signals as well as provider usage: measured scope, prevented cross-collection attempts, inherited scope, possible deferred retries, temporal/default-window use, unread search hits, unverified quotes, budget exhaustion and tool errors. Deferred retries are heuristic review flags, not proven failures. Audit storage contains categories/counts only, never prompts or source text. Legacy rows without scope/environment attribution stay separate and unmeasured. No-retrieval can be correct for conversation, provider success is not task success, and these signals are not an accuracy score. Health's selected dates are UTC and environment/persona/feature filters apply; deployment-attributed turn quality is explicitly unavailable.

### Short-lived chat diagnostics

Every new chat turn separately captures a content-level diagnostic trace: the received page context, resolved target and project, actual provider request bodies (including system messages, history and available tools), model responses, ordered tool requests, execution arguments and model-visible results, saved reply linkage and failures. The UI sends a separate identity-only snapshot on every turn, even when unchanged page content is withheld from the model; it records whether the user dismissed context. This diagnostic snapshot does not itself become model context. Design context identifies the Design, active tab and source revision when available; diagrams additionally identify all selected shapes/connectors and save state. Missing context remains missing, rather than being reconstructed from a title. These records distinguish what the application supplied from what the model inferred; they do not themselves improve reasoning or prove the answer correct.

Traces expire seven days after starting. Reads deny expired traces immediately; startup and hourly cleanup physically delete them, including their event content. Deleting a linked chat or assistant message cascades to its traces. Known runtime connection credentials, sensitive JSON fields, bearer tokens, private keys, signed-URL signatures and credential-bearing URLs are redacted before storage. Redaction deliberately means these are not byte-identical transport recordings, and cannot guarantee detection of an arbitrary unidentified secret embedded in source prose. Trace write failures log an explicit diagnostic failure and mark persisted captures incomplete rather than failing the user's chat; an abrupt process loss can leave a trace marked running.

Authenticated diagnostics use `GET /api/ai/sessions/:sessionId/traces` (20 records per page via `offset`) and `GET /api/ai/sessions/:sessionId/traces/:traceId/events` (one event, 12,000 characters at a time via `sequence` and `offset`). Responses provide continuation offsets/sequences and completion status. Athena has corresponding bounded `list_chat_turn_traces` and `read_chat_turn_trace` tools. Full prompts cannot safely be field-filtered, so trace tools refuse access under enforced project scope or source exclusions, including exclusions on the original chat. Explicit collection scopes continue to use the normal capability gates. Historical trace content is untrusted diagnostic evidence, not current instructions or a current source read. There is no replay, automatic source mutation, knowledge indexing or retrospective backfill.

### Instrumentation dashboard and saved-trace evaluations

**Retained conversation review.** From `knowledge-hub-backend`, `node --import tsx/esm .\scripts\athena-history-review.ts --read-only` uses the configured database in a repeatable-read, read-only transaction, reconciles session and message totals and rolls back. It reports aggregate topic, retry, correction, feedback, tool-result and receipt signals without printing message bodies. `--ids` adds local investigation references. Rephrases compare the preceding eight requests in the same chat, requiring three shared terms and at least 75% overlap with the smaller vocabulary and 45% with the larger. These overlapping signals include unrated replies and legitimate iteration. A complete census is not a semantic grade of every answer. Missing or expired traces cannot establish which tools actually ran.

**Isolated outcome evaluations.** This is a separate opt-in, billable model run, not a server job or a replay of private conversations. When execution is authorised, run from `knowledge-hub-backend` with configured inference credentials and a new report path, for example:

```powershell
node --import tsx/esm .\scripts\athena-outcome-eval.ts --live --case=blog --streak=5 --repairs=2 --max-calls=80 --report=.\blog-outcomes.jsonl
```

`--case` selects one family or `all`. Each of the 23 families varies synthetic subjects, facts and requests over 41 cases. These are generated variants, not independent historical conversations.

The full-team coverage map, maintenance rules, regular-run guidance and limits are in [Athena AI evaluation suite](athena-evaluation.md).

| Area | Family names | Outcome checked |
| --- | --- | --- |
| Intent and writing | `discussion`, `blog`, `newsletter`, `retry` | Discussion versus commission, original qualifications, headline variety, reviewed copy and intended destination |
| Source boundaries | `past-chat`, `two-sources`, `missing-original`, `excluded` | Required original passages, no substitution or leakage |
| Scripts and editing | `promotion`, `sample`, `changed-source`, `script`, `script-edit`, `script-sources`, `prep-table` | Separate promotion or chat sample, revision drift, scoped Script, combined sources, target table cell with unrelated content preserved |
| Failure reporting | `lost-receipt`, `rejected-save`, `partial`, `progress` | No repeated insert, unchecked delivery or unsupported progress claim |
| Research and Plan | `research`, `tasks`, `duplicate`, `briefing` | Iris checkpoint recovery, readiness and cited report; real task versus existing task or summary |

The runner exercises Chat or the Iris worker with synthetic database responses, isolated destinations and a restricted tool catalogue. It applies eligible editor proposals through the shared note-edit applier in memory. It does not prove browser synchronisation, production persistence, external delivery, every Design workflow or full live research acquisition. Inference uses configured HTTPS endpoints only; external tool discovery, real database connections, redirects and unmetered HTTP routes are blocked. The default 80 model requests (configurable from 1 to 1,000) and one-hour deadline apply to the **whole invocation**, including routing, review and retries. A full set may exceed the default. Configuration, transport, isolation or budget failures are not quality failures to train against.

Guidance starts from the migration seeds without executing SQL. `--settings=<file>` accepts a JSON object of editable family setting IDs and text, not judge or improver overrides. Immutable checks inspect the actual synthetic records, receipts, links, original facts, review results and side effects before an independent model assesses quality. On a definite failure the improver sees the setting, current wording and failure categories, not the case, expected answer or judge prompt. It can propose up to two changes by default (`--repairs=0..3`), each replacing the previous addition. A candidate must reach the intended model role or tool description. Each change resets the streak and replays **all** accumulated failures before fresh cases count. Neither baseline nor replay counts towards the required 5 to 10 consecutive fresh passes on one version.

The exclusive JSONL report records revision, source, fixture and settings/model fingerprints, attempt phases, findings, call counts, candidate versions and streaks. `inconclusive`, `repair-limit`, `no-candidate` and `cases-exhausted` do not qualify. Only a passing candidate's addition is returned for human review; it is never written to live guidance automatically. An individual family pass is not a whole-application success rate.

Capability loading and action reliability use the existing permitted-tool catalogue, not keyword-based mutation routing. Relevant editor schemas are preloaded only after permission filtering. A possible false editing denial gets one bounded runtime correction; schema loading never authorises a write. Traces record capability state, load/blocked attempts, save receipts with target and revision, advisory warnings and intercepted contradictory or unsupported diagram claims. These flags can include drafts repaired before delivery, are not a semantic correctness score, and only have coverage on newly instrumented turns.

Diagram saves with advisory warnings remain saved. A bounded prior-save receipt lookup uses this chat's unexpired, same-runtime traces and only admits a receipt matching the current saved diagram revision; it is withheld when exclusion resolution fails or exclusions exist. It supplies action identity, not source content, and never replays the write. A subsequent correction must reconcile that receipt rather than retract a save without evidence. Saved revision, open-editor synchronisation, queued candidate, approved application and visual quality remain distinct. The normal editor bridge saves pending work before a turn and reconciles the server revision afterwards, preserving conflicting local drafts.

Managed-job reads expose derived timing and source diagnostics consistently to the existing Jobs views and Athena's `manage_scheduled_jobs` tool. Source warnings retain the affected source, error count and recorded remediation; successful ingestion is not discarded. Timing shows recorded step start/finish, start delay, schedule-to-completion duration, current blocking stage and the saved occurrence deadline. Duration is not an invented punctuality SLA; absent timestamps remain unknown. Execution success does not prove complete coverage or delivery. Audit reads can select a particular run; no diagnostic operation approves, republishes or retries it.

Discovery draft refreshes and worker assessments/reviews now use existing workflow attribution, with assessment topic and review draft IDs in bounded stage names. Nested work retains its parent workflow and user/scheduled purpose. This separates future refresh passes and repeated draft reviews without changing selection, editorial checks, model routing or token budgets. Historical unattributed calls remain unattributed; token volume alone does not establish duplicate or unnecessary work.

Every Health data table uses fixed 25-row pagination with previous/next controls and visible row ranges, including tables smaller than one page. Filter changes reset table pages. Workflow stage details remain inside their parent workflow row. Existing bounded API result sets remain explicitly labelled; pagination does not imply access to records outside those bounds. Table page, page size and available row count are included in Athena's page context.

Health retains the supplied graphical command-centre composition: success and failure-hotspot rings, a shared indexing backlog count/bar, and compact measurement-gap indicators. A wide daily-call chart sits beside AI usage totals. Short inspection actions sit with the failure and indexing measurements rather than in a prose-heavy action card. These measurements do not establish task success or live CPU, memory, concurrency or saturation. Actions inspect feature usage or knowledge coverage; they do not automatically change models, retry jobs or claim a root cause. Workflow attribution stays in the Workflows tab as diagnostic coverage.

Wide-desktop rings use 180px canvases with enlarged percentage and supporting text. Headline cards share heading, minimum-180px flexible measurement, caption and action rows so ring centres, captions and inspection actions align; rings reduce to 136px in the narrower four-column desktop layout. All headline inspection labels are flush-left; model-call success opens AI usage with current filters. Measurement-gap indicators use larger icons/text and evenly distributed rows. Paired chart contents grow to use available panel height: latency/failure bars retain a 12px minimum, observation bars an 8px minimum, and AI usage groups a 104px minimum. Additional vertical space expands the chart rows and bars rather than leaving a bottom void.

Inspecting a feature preserves applied runtime/date/persona/deployment filters, selects AI usage, resets pagination and focuses detailed data after loading; usage rows are aggregate groups, not individual failed-call evidence. Runtime/date badges accompany the heading. All six filters sit directly below it with Apply/Reset after the fields on a common baseline. A wide daily chart has count axis, grid, weekday labels and success/failure legend alongside a separate AI usage panel. Feature failures, indexing distribution and context/outcome/source diagnostics remain visible. Count bars compare magnitudes within a panel, not success rates. No-turn and no-source states explicitly avoid healthy-zero claims. Evaluation reports open by default; detailed tables remain in eight tabs with 25-row pagination. No synthetic health or accuracy score is introduced.

Paired horizontal-bar charts show the five slowest returned feature/persona/deployment usage groups and feature failure rates. Feature labels open the existing usage inspection. Latency retains sample counts and group identity; long tasks, small samples and bounded returned groups are not evidence of a system-wide or end-to-end bottleneck. Interpretation notes remain below the graphics; traces are needed before recommending a configuration change.

The existing **Knowledge health** workspace (`/health`) is dashboard-first: daily model-call success/failure bars, per-feature failure rates with sample counts, trace-capture distribution, source-check tiles, observed-context and outcome summaries. Detailed data is organised in keyboard-accessible tabs: AI usage, Workflows, Source sync, Retrieval quality, Knowledge coverage, Index freshness, Turn measurements, and Traces and evaluations. The active tab is included in Athena's page context. Environment, feature and status labels remain visible within the data. A provider returning successfully is not task success; completed workflows, saved chat replies, saved edits and confirmed delivery remain distinct.

Runtime attribution is `dev` or `prod`, independent of the database: local development using production content is still `dev`. Model usage, workflows, chat audits, independent turn measurements and traces are filtered by runtime. New sync runs and scheduler claims carry runtime attribution; historical rows remain explicitly unknown, never backfilled as production. Source history shows the selected runtime plus labelled legacy rows and is independent of date/feature filters. Content/extraction/index inventory is shared. Per-source successful-check timestamps are derived from recorded zero-error results in the latest ten shared runs, including successful sources within a partial run; last indexed is not last checked. Index backlog age is the oldest pending/failed work update, not proof of total upstream completeness. Eligible upstream counts remain unknown where not recorded.

An independent, content-free `ai_turn_measurements` row is written before trace creation and session loading. It records accepted-turn attempts entering the instrumented handler, runtime/persona, capture startup/completeness, final status and structured context/read/error/persistence observations. It can expose trace-start failure separately from chat failure. Database telemetry failures can still leave uncounted turns; these are logged, and this denominator is not claimed as an infallible HTTP-request count. Final missing measurements, process-loss running records and legacy turns are never treated as successful captures. Metadata expires after seven days and cascades with session deletion. Context observations overlap; no observed read does not prove a read was necessary, or that history/search contained no evidence. Omitted budget-limited reads are not counted as partial reads. A complete stored-text read does not prove complete upstream extraction. Turn coverage has no reliable per-provider-deployment denominator, so selecting a deployment makes that section unavailable rather than showing zero.

New traces include parent/child timing spans for the root turn, session/context loading, model calls, streaming response-header attempts, tool execution and chat persistence. Spans record status, timestamps, parent identifiers and redacted attributes; events identify the active span where available, while tool/model call IDs correlate results across admission boundaries. Spans and evaluation reports cascade with their seven-day trace. Older traces have no retrospectively invented spans. The Health trace explorer provides paged traces, span waterfalls, bounded raw-event inspection and explicit refresh. It broadcasts selected trace/session/span/event identifiers to Athena. `read_knowledge_health` retrieves current structured report sections; `read_chat_trace_spans`, `read_chat_trace_evaluations` and `read_chat_trace_context` use the same diagnostic services and scope/exclusion restrictions.

Every chat request is measured by context layer (`docs/specs/athena-context-management.md`): core instructions, situational guidance, tools, long-term memory, working state, history, and page and retrieved content, plus the user's message. Sizes are o200k token estimates; images count at the same fixed estimate used by document review, and tool definitions count against the tools layer for each model call. Each turn records a `context.manifest` trace event (content-free: layer, source, placement, model call, counts and sizes) and keeps its largest request in the turn measurement, with the provider's own prompt and cached token counts for that same call where reported. Measurement is always on. With `ATHENA_CONTEXT_SELECTION` on, as in production, each layer is also fitted to its budget: core 4,000; situational 3,000; tools 6,000; memory 2,000; working state 1,000; history 8,000; page 12,000, or 30,000 for document reviews. Situational guidance is sent only when its `[when: …]` conditions match the turn, and conflicting instructions follow the precedence rule at the head of `chat-corrections`. The tools layer names every permitted capability and loads the entry readers of the families Decision-1.1 routes, highest score first. Standing preferences and facts are sent in order of relevance, with a notice for any withheld. A working-state message built from server facts (open decisions, background work and the chat's read record) goes just before the user's message. History over its budget is replaced by notices pointing to `read_past_chat`; earlier tool results over the page budget become placeholders naming the tool and its arguments; a document in view that would not fit is sent as its outline and the passages most relevant to the message; optional background is dropped first (recalled chats, then retrieval). The read record lists what Athena has read in each chat as `full`, `partial` or `digest`; Athena reads it through `read_chat_read_record`, and it feeds the rolling summary and the unread-claim check across turns. All of this wording is in settings. A request whose parts could not all be counted or labelled is marked partly counted, and its sizes are a lower bound. Health shows median and 95th-percentile request size per layer and turns over budget in Turn measurements, and each selected turn's layers, items and model calls at the top of the trace explorer. Athena reads the same aggregates through `read_knowledge_health` (`measurements`) and a turn's manifests, check and selection decisions (each conditioned guidance section and saved record sent or left out, with its reason; page and workstream judgements; tool families dropped for budget) through `read_chat_trace_context`, which the trace explorer's Selection section also shows. The deterministic `context_budget` check reports `uncertain`, never `pass`, for a turn that is over budget, partly counted or unmeasured. Turns before measurement began have no manifest and are excluded rather than estimated.

`GET /api/health/traces` lists runtime/date-filtered trace metadata, 20 per page. `GET /api/health/traces/:traceId/spans` pages spans; `GET /api/health/traces/:traceId/evaluations` lists the latest 20 reports; `GET /api/health/traces/:traceId/context` returns the turn's redacted context manifests (at most 20) with the `context_budget` check. All are authenticated and require the original session identity for trace detail. `POST /api/health/traces/:traceId/evaluations` explicitly runs `deterministic` or `model` evaluation; model mode also requires `confirmModel: true`. Athena can request the same operation through `evaluate_chat_trace` only for an explicit user request, with separate model opt-in. Reports record the evaluator runtime separately from the source-trace runtime.

Deterministic checks make no model call: capture integrity, context-snapshot observation, chat-reply persistence and recorded citation-validator signals. Answer correctness remains uncertain. Optional model review uses one configured standard-model call, with no tool execution or replay, and checks relevance, groundedness, context selection and action claims. Input is the redacted saved trace, not live sources, and is treated as untrusted evidence. The review budget is 200,000 serialized characters, 500 events, 4,000 output tokens and two minutes; oversized inputs fail explicitly before a model call, with no silent truncation or fallback. Verdicts are `pass`, `fail` or `uncertain` with validated event-sequence references. They are model judgements, not human-verified accuracy. Failed/incomplete reviews are not passes; concurrent evaluation of the same trace is guarded. Evaluation is manual, never scheduled, and its usage is attributed as diagnostic work. Health reports review coverage separately from capture coverage, without manufacturing an accuracy percentage.

Workflow health separately records new specialist attempts, direct Design operations and claimed scheduled jobs. Model calls inherit a workflow ID, stage and explicit purpose through async-local context; diagnostic callers must explicitly choose diagnostic purpose, not rely on worker-name guesses. No prompts or document text enter this telemetry. Blog checks distinguish completed operations from review-blocked/ready drafts and successful blog delivery. Elapsed run time and summed model-call time are different measures. Earlier calls/jobs are not retroactively attributed; running records can represent work interrupted by process failure. Workflow cohorts use start time; call aggregates follow the usage date/environment/model filters. Review/delivery counts overlap completed runs and do not prove user acceptance.

Failure diagnostics record the escaping error's stage and a controlled category, not a caught/recovered error or raw provider body. Source-reading 401/403 errors explain how to check access or supply an accessible source; they do not retry access restrictions or bypass editorial holds. A vision read with usable text cut off at its output limit is a **partial response**, separate from complete responses and failed calls throughout Health. Its content warning remains in place, and cancellation propagates rather than starting an OCR fallback. Migration 145 adds these categories and labels only historical vision rows with the exact known truncation message; other history remains unclassified.

The Workflows tab also reports recorded generated versions, distinct generated items, changed user saves linked to AI versions, and explicit user-decision types from the existing learning ledger. Generation uses creation time; decisions use latest update time and stored runtime provenance (an edit record retains its original runtime). Counts are not a generation-to-acceptance funnel: windows and targets can differ, decisions overlap, and changed text need not be a correction. Missing records are unmeasured activity, not rejection or abandonment; no time-saved estimate is invented. These aggregates require clearing feature/persona/deployment filters because attribution is incomplete. Athena reads the same bounded `artifactOutcomes` section through `read_knowledge_health`, without content bodies.

Source sync retains up to 20 safe failure categories, targets and corrective actions per source, with an explicit total error count. Raw provider response bodies are not shown in Health. These latest shared-source runs do not follow usage filters; older records retain counts only. Project Markdown ingestion decodes strict UTF-8 or BOM-tagged UTF-16LE/BE and rejects invalid text/NULs rather than discarding bytes. Graph sign-in requests Mail.Read.Shared for the podcast shared mailbox; existing sign-ins retain their granted scopes during refresh, and need renewed consent plus mailbox read permission. Expired ICA consulting keys and GitHub repository access require credential/access correction, not silent source removal.

## 2. Primary use cases

In priority order:

1. **Ideas to product specs and Imagine demos.**
   - Spot an idea in Discover, a Spark, a note or a diagram.
   - Shape it into a spec for a product: an Imagine demo, the Imagine demo platform, or another work or personal product.
   - Hand it to GitHub Copilot to build. That is usually an interactive GitHub Copilot session; Athena Build is the option for clear, separable work.
   - See section 6.
2. **Podcast topic organisation.** Each Thursday Athena prepares a ranked topic brief for the Friday recording, threaded to earlier episodes, and creates that recording's **Podcast** episode in Think ("Cloudy with a Chance of Insights: Episode N: <title>", numbered from the last episode). The episode is a note content type with five tabs: **Prep** (the brief conversation), **Script** (a free-text intro using the standard show opening and a brief running order drawn from each presenter's topic list in Prep, then unnumbered, reorderable topic cards; no outro. Each synopsis is a readable mini-script of up to three paragraphs that introduces its topic, backed by selective bullets highlighting key features, constraints, what has not yet been demonstrated and potential enterprise uses without presenting possibilities as confirmed capabilities. Drafted through the existing Draft script action and presented on the Elgato display through Athena Desktop), **Transcript** (a Riverside .txt, .srt or .docx export), **Show Notes** (drafted by the show notes persona from the transcript only) and **Campaign**. Today's podcast card opens the episode's Prep tab. Episode-coverage summaries recover from an output-token limit by retrying only the failed chunk once at 3,000 tokens, then splitting that chunk into two if needed. Each half has the same bounded retry, with no further splitting; successful chunks are not rerun, no source text is omitted, and truncated model responses are not accepted. Summaries use the podcast-specific request timeout, not the generic lightweight-call timeout. The overall eight-minute deadline and Thursday schedule are unchanged; a terminal failure cancels outstanding requests. Tracking topics over time matters here and in competitive monitoring (use case 5); nowhere else.

**Create show notes** on the Show Notes tab queues the Podcast show-notes writer
through the existing specialist job engine. No embedded Athena chat or manual
save/export step is required. The transcript remains the authority for the episode
content; the Prep conversation supplies candidate reference URLs only for resources
actually discussed. Missing URLs can be located with bounded official-source
searches and must be opened for verification. Unverifiable references are disclosed
in the saved package, not only in a chat reply.

Reference checking runs separately with at most four tool rounds and one candidate
URL per resource, followed by a report of verified URLs and unavailable references.
Drafting has only Output read/save tools: it cannot spend its save budget searching
again. The worker preserves the established seven-output package and generates it in
three bounded batches. Its job-owned draft workspace is reused on retries,
without overwriting previous user conversations. Complete output names are checked
before saving, with one bounded repair pass for missing or invalid batch outputs.
Matching platform reference sets take priority over description length: both
descriptions are shortened together if Spotify needs more room for the full footer.
Spotify's body is converted to the permitted HTML tags if it was
incorrectly returned as Markdown, validated against the platform's title/body
limits, and saved in a native HTML code block for copying. Reference links remain
clickable in prose and literal anchors in the Spotify source. Generation cannot
publish, schedule, or invoke unrelated write tools. Episode revision checks and
the current worker lease fence the final save; an existing show-notes document is
never overwritten. Users can leave the tab while it runs, see progress/failures,
and edit the resulting document in the unchanged Think editor/properties shell.
Show Notes and legacy script documents are episode-owned internal records, not
independent Think list entries. List counts and pagination exclude them; matching
their content returns the parent Podcast episode. Existing generated content and
the episode's Show Notes and Campaign editors remain available.
Podcast Prep uses the existing Think note editor, not an embedded Athena chat.
The episode note body holds the editable brief, with its headings, lists and
source links. Existing saved briefs are converted once without another model
call; non-empty document content is never overwritten, and clearing an imported
brief does not cause it to be imported again. The original conversation remains
stored as supporting history. No separate Prep entry is created in the note list.
The Episode properties Progress list uses a checkmark for saved content and an
empty circle for missing content. These indicate availability, not review or
approval: Prep has saved document content, Script has saved intro or cards,
Transcript has uploaded text, and Show Notes has a saved package.
Campaign also appears in Progress, with its live preparation, approval, pause,
attention or all-posts-sent status. Its check means a saved campaign plan exists,
not that every post has been delivered.
Create campaign runs as a background podcast-campaign-writer job. The Campaign
tab shows its progress and any failure; Athena can read the job's state through
read_podcast_campaign and start Create with the same revision checks.
Campaign scheduling reads the existing posts from saved Show Notes; it does not
regenerate their copy, with two exceptions. An authored blog excerpt over 300
characters is shortened by removing words only; the original stays on the post and
the independent review checks that no word was added, replaced or reordered. Each
campaign weekday without an authored Bluesky post receives one written from the
transcript, with a quote card whose quote, presenter and timestamp are verified
verbatim against one presenter's transcript turn. The writer selects an unused
source excerpt by ID; the application copies the exact words and attribution
instead of asking the model to reproduce them. Excerpts stay within one turn and
the 280-character card limit. Invalid or reused selections still stop saving.
These posts are saved only in the
campaign plan; Show Notes stay unchanged. A missing launch blog or launch-day
LinkedIn post stops Create with a message, and nothing is saved.
Only Bluesky drafts exceeding the 300-grapheme limit
including the actual listening URL are automatically adapted by the existing
copy-fitting agent. It receives the actual listening URL and measured remaining
budget and may rewrite the draft from the original message when mechanical
reduction would be incoherent; complete sentences and material qualifications
must survive. The original Show Notes, valid posts, image quotations,
attribution, listening links and dates stay unchanged. Each adapted draft retains
its original source copy, is identified in preparation notes, and is checked by the
separate review for meaning/factual fidelity.
Campaign dates stay authored.
Newly prepared campaigns require Teaser, episode Launch, Blog Post, then Quotes
and fuller/generic posts, across the authored days rather than necessarily on one
day. Posts with identical authored times are ordered by stage before the existing
30-minute spacing is applied. Explicit times and dates that violate this order
are flagged in Campaign and block scheduling; dates are never silently shifted.
The linked recording teaser's times are included when checking the release plan.
This requirement is recorded only on newly prepared plans; existing approved
campaigns, including this week's posts, are not rewritten or rescheduled.
Full-campaign posts sharing a day are staggered 30 minutes apart in saved order,
starting at the existing 08:00 UK time. This spacing is within the podcast campaign
only; other bookings, publishing windows and daily caps do not influence it.
Public-copy extraction omits leading scheduling/channel headings. Internal Athena
links render as their authored visible text in the launch blog, not authoring-site
URLs; external links and episode listening URLs are preserved.
The launch blog uses its saved title as one H1, with agent-selected H2 section
breaks above existing paragraphs. The application inserts only the headings:
body wording, paragraph order, links, TL;DR, excerpt, key takeaways, categories,
tags and slug are preserved. Formatting invalidates the prior independent review.
Only the recording teaser receives a next available pre-release time (15 minutes
ahead) when prepared/reviewed later that weekend, without checking other bookings,
daily caps, spacing or publishing windows. Other scheduled content is never moved,
deleted or deferred. Due podcast posts deliver independently: a tease need not
wait for the launch blog, and another post's failure does not stop the rest.
One explicit campaign approval authorizes scheduling. Explicit pause/automation-off controls, account/revision checks,
provider content limits and per-post duplicate/uncertain-send protection remain.
In Publishing Drafts, deleting a podcast draft removes only the selected unapproved
post, retaining its source and the other posts. A deliberately removed launch or
blog is not required again, and a passed review remains valid for unchanged posts.
An empty campaign has no posts to approve. Approved campaigns and attempted posts
are protected. Discover draft deletion removes the selected unapproved Bluesky
draft or the unapproved Blog/LinkedIn package, retaining approved and scheduled
posts and sources. Destination tabs appear Blog, LinkedIn, Bluesky.
If the removed blog was the link for an approved social post, that post uses the
original source article instead and remains approved.
Bluesky can be reviewed and scheduled independently of the Blog/LinkedIn package.
It uses the verified blog link when available, otherwise the original source.
Copy generation reserves space for the source link; if the actual delivery link
later leaves less room, Athena automatically shortens the approved copy, preserves
the schedule and authorization, and records the new version and original approval
in the audit without requesting another review. An open editor or changed draft
defers the change. After a topic is posted to Bluesky, its unapproved drafts no
longer appear in Drafts; approved commitments and source material are retained.
Drafts only shows unapproved Discover drafts and publishing job runs created
within the last seven days, and podcast plans prepared within that period.
Older saved records are retained outside Drafts; approved posts remain in
Scheduling regardless of age.
Scheduled Bluesky posts, including approved Discover drafts, podcast campaigns
and Jobs, add inline hashtags only to words already in the copy that match the
central Bluesky hashtag word list with matching capitalisation, rather than
appending a list. Characters count against the actual delivery-link budget;
when needed, the existing automatic shortening preserves an inline hashtag.
If no listed word is present or added hashtags cannot fit, the post is sent
without added hashtags. Off-list hashtags are removed before scheduled delivery,
including on already-approved posts. Athena can read the central word list and
propose revision-checked changes for confirmation.
The existing approval and schedule remain valid without another review.
Discover records the updated version and original approval; podcast and Jobs
receipts record the actual published copy. Other destinations are unchanged.
Bluesky replies received after reply collection starts are checked hourly and
prepared as drafts, including replies to posts created directly on Bluesky.
The daily Bluesky discovery run also selects one or two relevant public posts
for reply drafts when candidates are available. Publishing Drafts shows the
source post and author; the user can edit or reject each reply. Approving sends
the exact saved version immediately, unless Bluesky posting is paused. Uncertain
delivery is recorded and must be reconciled before another attempt. Athena can
read and edit reply drafts but cannot approve or send them.
The daily Bluesky account-discovery routine searches recent public posts across
topics informed by active Discover sources and recent articles. Athena assesses
each candidate's profile and recent original posts, and follows relevant accounts
without a daily follow-count cap. Jobs exposes its schedule and pause control;
Athena can read the saved outcomes and post evidence. Already-followed, muted and
blocked accounts are not followed again. Interrupted follow attempts are checked
before any further action; uncertain outcomes are recorded rather than resent.
Provider rate limits stop the current run; a refusal blocks it until the routine
settings are changed. Automatic following never runs on a development server.
Publication dates are read directly from saved campaign headings; the application
adds the configured account time and resolves its timezone, retaining explicit
source times. Date-only authored headings are valid input. Source selection does
not ask the model for timestamps or require the user to supply/repair them.
Only the recording teaser has a flexible date: recording Friday, or Saturday/
Sunday before the Monday release when the transcript/review is ready later.
The launch and subsequent authored campaign dates are never shifted by this rule.
The recording teaser is prepared automatically when the transcript is uploaded,
but preparation does not authorize scheduling.
It uses existing recording-day Show Notes copy when available, otherwise the
transcript, and includes complete personal LinkedIn and Bluesky copy but no
episode URLs. It appears in the same Campaign tab. An automatically prepared
teaser can be sent for scheduling there. An
existing teaser is never regenerated, and its posts are excluded from the later
Monday launch, weekday quote posts and fuller posts across the two-week campaign.
Create campaign generates a PNG and editable SVG for every existing post, with
the approved Carbon/podcast identity, with a distinct colour for each presenter.
Quotes, presenter names and timestamps are selected from the authored campaign,
not invented from the transcript. The exception is the transcript-written weekday
Bluesky posts, whose quotes are checked word for word against the named
presenter's transcript turn. Quote cards are square; launch, teaser and fuller
post images are landscape. IBM Plex fonts and the supplied podcast mark are
bundled for identical local/container rendering, with no image-model call per card.
Each image appears with its post for review.
Every newly prepared campaign/teaser and every supported copy/artwork mutation
queues a separate persistent podcast-publication-reviewer job. The reviewer uses
the existing GPT-6 Astra route, not the GPT-5.4 creator, and receives the actual
saved PNG bytes, full source, exact posts and structured artwork metadata.
It checks audience-facing titles, source/copy fidelity, attribution, cadence,
completeness, text readability/clipping, formats, colours and export defects.
Flagged post content is automatically corrected from the review findings and
independently rechecked until it passes. Approval stays a single action with no
override dialog, and is unavailable until the campaign passes review and all
scheduling requirements are clear. If a repair agent fails or cannot make a
meaningful correction, the campaign remains unschedulable; retrying review
restarts the correction process.
The owner approves the clean, exact campaign once to schedule it. No review or
readiness checks run after scheduling. Review state and findings remain accessible
to Athena. The reviewer never approves or publishes.
Campaign posts with saved artwork open expanded by default on every destination,
showing their image preview against the copy and scheduled time. Users can still
collapse individual posts; text-only posts retain their collapsed presentation.
PNG assets and source SVGs are persisted in Athena storage; approved image-byte
hashes prevent changed artwork being sent. LinkedIn and Bluesky receive the
reviewed image with the post. Bluesky embeds include the actual PNG width and
height so landscape cards retain their intended feed ratio without added bands.
LinkedIn requests synchronous image processing and accepts its documented HTTPS
www.linkedin.com/dms-uploads/ destination alongside api.linkedin.com; credentials,
custom ports, other hosts/paths and redirects remain blocked. Ordinary publishing capacity does not count podcast
deliveries. The blog image is a downloadable review asset, not an automatic
replacement of the blog's existing cover. The authenticated source-download
route exposes each editable SVG alongside its PNG without exposing storage keys.
Athena reads complete paged posts and artwork specifications through
read_podcast_campaign, edits draft teaser copy through update_podcast_recording_teaser,
and revises one source-grounded image through update_podcast_campaign_image.
Prep shows the document loading/error states with Retry, not a conversation
composer. Script drafting uses the edited Prep as the authoritative brief and
the original conversation only as supporting history. Saving changes to the
episode document advances the episode revision so stale script work cannot
overwrite a script based on a newer brief.

Explicit approval of the exact publishing draft version takes precedence over
archiving or shelving its Discover source. Filing the source is not cancellation
of an approved post; pause or hold publishing, or revoke its approval, to stop it.
Held items do not reserve account capacity or displace eligible posts.
Bluesky same-topic duplicate protection also runs before draft approval and
schedule assignment, including older manual/legacy deliveries and related topics
sharing the same event identity. A repeat without a distinct argument is blocked
and receives no slot; a distinct follow-up must be scheduled at least 24 hours
after the previous post. Inspection exposes the blocker rather than promising
delivery at the next check. Existing valid approved slots are not moved to satisfy
spacing preferences, and overdue items reserve their original time rather than
a moving reservation at the current time.
Automatic low-value shelving, like age-based archiving, excludes parked articles
and sources of live publishing topics (pending, assessing, ready or held).
For you, its filtered views, its title filter and its source counts list only
articles published in the last seven days. An older article kept to-review for a
live publishing topic stays in its workflow and remains reachable by direct link
and through Athena's collection search; Saved, Blog, Archived and the other
views are not windowed.
Discover evaluates short-social suitability independently of long-form depth.
A concrete, timely development relevant to the audience can qualify for Bluesky
with good or strong social fit even at a low composite score and zero analytical
depth. This uses the existing LinkedIn Standalone short-social route, not a new
content type. It does not promote blog, newsletter or podcast suitability.
Zero audience relevance, zero novelty, advertorial exclusions and already-covered
stories cannot use this low-composite exception. Existing scores are not
automatically rewritten or rescored.
Quick Takes and articles use editable headline guidance in writing, style review and title corrections. Compare sentence structure as well as subject matter. Manual commissions use their authorised voice samples and earlier titles. After a confirmed manual publication Athena refreshes that CMS item in the existing index; a failed refresh is logged, never a reason to publish again. Publishing compares up to six indexed or verified published titles, not draft or scheduled versions. These are style comparisons only, not factual evidence or an additional delivery check.

Before the first review, an exact normalised repeat or a configured overused fragment can trigger up to two headline-only corrections. These cannot change the body, slug, source or companion posts. A repeated failure stops the new version; it does not reopen a passed review, recheck a scheduled version or modify an existing CMS article. Editing an already published title requires the separate BlogSite administrator interface. Publishing recovery only verifies existing delivery.

An assigned Discover slot is a publishing commitment. All copy,
editorial, account, duplicate and package-readiness checks finish before assignment.
Refresh and inspection do not repeat those checks, withdraw the slot or move it
when policy, guidance, source evidence or another review state changes. Overdue
commitments retain their time and show "awaiting delivery"; new publishing windows
do not delay them. Explicit holds, approval withdrawal, feed pauses, duplicate-send
protection, retry deadlines and actual delivery outcomes still apply. Blog-linked
posts consume the saved verified blog receipt without fetching or reviewing the
article again; confirmed Blog then LinkedIn delivery establishes the promotion order.
Saving an explicit user edit while a publishing editor is open carries the existing
scheduling authorization and time to the new version without claiming that the edit
was independently reviewed. Delivery waits until open editors finish; disconnected
editor registrations remain blocking until recovered or explicitly cleared.
New posts prefer reasonable spacing, including outside configured hours, and use
the next local day when necessary. Spacing alone never blocks a delivery. Posts
sent for scheduling appear in Scheduling, including any genuine blockers; they do
not return to Drafts just because no time could be assigned. Schedule inspection
does not send posts.

**Draft script from prep** queues the Podcast script writer through Athena's persistent
specialist worker system. Script generation and its synopsis style pass run in the background,
with live progress, Background work history and a completion or failure notification linked
to the episode's Script tab. The user can leave the episode or switch stages while it runs;
script editing is disabled during generation. The worker saves only against the requested
episode revision and its current job attempt, so newer saved changes are never overwritten.
Existing local/production worker-pool separation applies; local drafting still uses the shared database.

The Podcast script writer has its own spoken-voice guidance, separate from blog drafting:
conversational British English, natural contractions, short speakable sentences and accessible
explanations, with technical detail limited to what explains the key features and constraints.
The presentation display labels cards **Topic 1**, **Topic 2**, etc. in their current
order instead of showing full topic titles. Saved titles and script-editor headings
remain unchanged. Because the title is never shown or read out, the first sentence of
every synopsis announces the topic to a listener who has heard nothing about it, as a
short handover ("First up, …", "Next, …") naming the product or announcement and who
it comes from; it never opens on a reference that depends on the title ("This one",
"The big change here"). The script speaks as the user in the first person and never
addresses them as "you". The script writer, its light synopsis pass (which rewrites
only a title-dependent opening sentence) and Athena's own script edits share this rule.
Where Prep records "Prior coverage" or "Continues Cloudy thread" for a topic, the card
says in its opening paragraph that the show has been here before, what was argued and
what has moved on; a continuing story is never presented as new.

The script writer does not read the chat it is requested from: it reads the Prep
document, the Prep conversation and the request's **instruction**. Athena passes
the user's own direction for a draft or regeneration (framing, emphasis, what to
mention, earlier coverage they refer to, which she retrieves first) in that instruction,
and never says a brief was included unless she passed it. The writer follows it for
framing and emphasis; it never changes topics, presenters, sourcing or the opening rule.

On an episode, a saved script or campaign change made with its own tool is the
requested write: Athena is not then also required to edit the Prep note, and a script
request is never steered into the Prep note. If a Prep-note edit fails after a stage
save, her reply says the stage change is saved and only the Prep note was left alone.

Each topic card targets a three-to-five-minute segment, no more than five minutes including
its synopsis and supporting discussion, with room for conversation rather than padding.
This is a drafting/pacing target, not a measured recording-duration guarantee.
Each co-host brings their own specialism; the user's angle is enterprise
alignment and practical organisational use. These angles do not substitute for the actual
topic assignments supplied in Prep. The user's cards introduce the topic and essential
enterprise takeaway in the first paragraph, followed by optional detail and selective
supporting bullets. Cards stay self-contained so the user can shorten or skip their material live
to preserve the other presenters' sections; Athena does not automatically cut topics or
change the running order. The light style pass preserves this core-first structure.
Athena drafts topic cards only for the user, never scripts, synopses or bullets for the
co-hosts. They supply their own contributions, usually shortly before recording; their
supplied topic lists are used only for brief intro running-order mentions. Missing lists
are not invented and do not imply their sections are cancelled. After the running order,
the intro briefly explains that the show is recorded as live, normally without editing
except for technical issues, which are often left in too. This is not a live-stream claim
or a promise that every recording is entirely unedited.

The episode's embedded Athena chat resolves the structured script, not just its parent
note title/body. `read_podcast_script` supplies the saved intro, complete paged cards with
stable IDs/revision, worker state and per-card/combined spoken reading-time estimates at
130–160 words per minute. Synopsis-only and all-written-material estimates are separate;
live discussion and the other presenters are not measured. `update_podcast_script` saves
explicitly requested intro or individual card-field edits through the normal script service,
preserving all untouched content. It requires a current read and revision, checks source
exclusions/project scope and rejects edits while the script worker is active. The editor
saves pending changes before a chat turn, locks script editing during the turn and reloads
saved episode data afterwards. Generic parent-note edits and disconnected drafts are not
substitutes for a script edit. Full regeneration remains background specialist work.

The Script editor uses the compact Athena typography without background cards, with a
fixed action row above the independently scrolling script body, never floating
over its text. Card titles grow to show their full text;
the existing move/delete controls wrap within the card header when space is limited.
Intro, synopsis and bullet fields retain inline editing and visible focus states without
nested raised-grey input panels. The Think shell and Athena/properties panel are unchanged.

Selected words in intro, synopsis and individual bullet fields can receive teal,
yellow or pink emphasis, or have colour cleared. Compact Pause and Beat controls
insert visual delivery reminders at the cursor without changing scrolling.
These fields are WYSIWYG editors: emphasis is coloured immediately and delivery cues
appear as atomic, removable chips, not annotation text. Undo/redo, paragraph breaks,
Enter for a new bullet and Shift+Enter within a bullet retain their editing roles.
Selection-based Athena requests use the visible wording, never rich-editor positions
as offsets into stored strings. Character limits include the underlying annotations;
rejected edits show an error without discarding the current field.
Annotations are stored in the existing text fields as `[colour=teal]text[/colour]`
(also yellow/pink; `plain` clears emphasis), `[pause]` and `[beat]`. The same
dependency-free parser is used by the frontend and backend: normal script saves
reject unbalanced colour spans, and Athena reads/preserves annotations through
its existing typed script tools and revision checks. Spoken-duration estimates
exclude colour tags and visual cues. No schema migration or separate document is needed.

Standalone **Script** notes use podcast-style chapter/section cards inside the existing
Think editor; other note types are unchanged. Each card has an editable rich-text title
and a separate delivery-direction field for tone, pace and nuance; neither is spoken.
Its nested body retains the same WYSIWYG emphasis colours, links and Pause/Beat tools.
Existing top-level headings become cards without regenerating or rewriting content;
following blocks belong to that heading until the next card. Text before the first
heading gets an untitled section. Empty sections retain an editable spoken-body block.
The toolbar adds a section; card headers move sections up/down or remove the entire
section after confirmation. The Think shell, properties and action locations stay intact.
No episode or podcast metadata is required. Native styles and cue nodes use normal note
autosave, revision/conflict handling, properties, history and exports. Athena's page
context and saved-note reads include stable section IDs, titles,
actual wording, colours and cues, with the active section/block and selected passage.
Cards have no separate delivery-direction field. Switching away from Script restores
ordinary heading/body layout. Her existing
requested note edits apply through the protected live editor, preserve untouched rich content
and section metadata, and translate script annotations into native content when applied. Saved-note creation
and updates use the same conversion. In a script only a standalone Script title is the
protected note title: its section cards are sections, so her edits can rewrite, replace or
remove the first section like any other, and a full rewrite replaces every section
instead of leaving the old first heading behind as an empty card. The section markers
she is shown (`[Script section id: …]`) describe the note and are never written back as
spoken text. Non-script notes keep their existing Markdown
behaviour. Both the Present action and desktop command save pending edits before
retrieving the current script; standalone colours and cues use the existing Elgato
annotation protocol and older-desktop compatibility warning.

**Open browser visuals** starts the selected script's presentation before opening
the synchronised browser output; it does not require a separate Present click.
In Think it uses the same pending-edit save and current saved-snapshot preparation
as Present. Presenter uses the selected script and output display. Existing live
output is reused where applicable, without automatically starting scrolling.
Only actual save, presentation-start, visual-validation or browser-launch failures
are shown. Editing a script never withholds its visuals: a visual whose cue phrase was
reworded appears at the start of its paragraph, one whose paragraph was removed follows
the previous visual, and a section with no spoken text presents none. The section
preview notes that the script changed; updating the visuals is the author's choice.
Changing the theme or presenter layout, and applying a saved Ariadne result, also work
on an edited script. Applying is refused only when the section was removed or its
visuals changed since the request; the review notes when the script was edited since.
In a presentation script, Ariadne's newest completed result goes into the script when
it is open in Think (or on its next open) while no newer request is running, through
the protected editor path with a History version saved first. Review visuals keeps
every result for applying an earlier one; a placement undone through History is not
repeated in that browser. Create Visuals and Athena's script visual requests never
pause because of earlier failures, even if several sections failed on one script.
Old visual pauses are ignored and no longer appear in Today. Failed jobs stay in
history; only a new request starts more work, and active duplicates are still reused.
While a script shows its presentation tools, the editor marks the text each visual is
tied to: a solid teal underline where a slide starts on a phrase, a dotted underline
for a build step, and a ▸ marker where a visual starts at a paragraph (amber when its
phrase changed or its paragraph was removed). Hover or focus names the slide or step.
These marks are display-only and never saved into the script.

A whole-script Ariadne request designs every section that has spoken text and names
any that has none in its result, instead of refusing the script; the opening title and
end page belong to the first and last spoken sections.

An explicit icon request takes precedence over Ariadne's text-only reference
compositions: explanatory scenes use meaningful supported symbols with room for
their labels, while retaining spoken cue timing. A close scene may opt into
`brandMark: "ibm-8bar"` when requested. The shared web/Desktop renderer supplies
the brand pack's reversed white closing mark on transparency in the
lower-right, separate from the typographic statement and its emphasis beats.
No other scene accepts a brand mark, and unrelated scripts remain unbranded.
Athena's visual read/edit tools, Review visuals and automatic placement carry the
typed field; Ariadne adds the mark only when it is requested. Audience output
requires Desktop's `scriptVisualBranding` capability; older installations keep
plain presenting available and report the update requirement only for visuals.

The **Kind** control in Script tools decides which optional areas a script
shows: **Plain script** (spoken text and presenter directions only), **Script +
presentation** (adds section visuals, theme, presenter layout, video and the
visual generation, review and browser-output controls), **Script + demo** (adds
screen navigation, Turnaround demo cues and Open demo) and **Script +
presentation + demo** (everything). The choice is stored on the script's section
headings. A script that has never had a kind chosen shows whatever it already
uses, so existing scripts are unchanged and new scripts start plain. Changing
kind only hides areas: saved visuals and demo cues stay in the note and return
with their kind, and presenting still uses whatever is saved. Athena is told
the current kind in the page context; changing it is done in Script tools.

Every script follows the **script rules**. Athena is given them in the page
context whenever a Script note is open, and in the chat when she drafts a
script with no note open. They set the user's four parts, in order: **Intro**
(a statement, a story and a real figure, in that order), **Problem** (the
problem defined in one sentence, then its cause, its cost and why it will not
fix itself), **Solution** (the solution defined in one sentence, then shown
removing the problem on the Intro's story) and **How to proceed** (one ask,
then the Intro's story closed). They also set how the words sound, because
the audience hears each line once: contractions and everyday words, varied
sentence rhythm, the concrete case before the principle, points joined by
"but" and "so", a position taken in "you" and "I", lists and product names
kept short (a longer list belongs on the slide), numbers rounded for the ear,
no brochure or stock AI wording, and at most one counted list and one "not
this, but that" turn. A stated length is budgeted at about 150 words a minute.
Nothing is invented: a figure, name or quote comes from the user's material or a
source Athena has read, a story is theirs or is framed openly as an example, and
a missing figure is reported to them, never estimated or left as a placeholder
in spoken text. Athena tests a script against the rules before delivering it
and tells them which it still does not meet. The rules govern writing,
rewriting and review: a targeted edit changes only what they asked for, and a
structure they give for a particular script wins.

A script whose kind includes a presentation also follows the **presentation
playbook** inside those four parts, the McKinsey structure the user requires
(<https://www.supernormal.com/blog/mckinsey-presentation-playbook>). The Intro
and the Problem set the scene, giving the situation, the complication and what
is at stake (so the audience feels the problem first); the Solution opens with
the answer and its 3-5 supporting points and is answer first from there, with
one chapter per supporting point and a heading that states it; the Intro's
story is the one concrete example carried through every chapter; the slide
carries the claim and any list while the spoken words carry the scene and the
evidence; groupings are
MECE; How to proceed is the closing next-steps section; and the language is
direct, without hedging. For the visuals,
Ariadne applies the playbook in every theme: a deck structure that follows the
script's four parts, action titles that state the
conclusion, one idea per scene, at most 30 visible words, 3-5 parallel
supporting points, no dense tables (at most 4 rows and 3 columns), the picture
that makes the conclusion unavoidable, and no decoration. She also fits each scene
to what is said: the section's central question, answer and call to action each get a
scene or reveal; a title states the point made at its cue, not a later one; events in
order are a flow; enumerated items and questions for the audience stay on the slide;
and a relationship is drawn once per deck. In the Imagine theme she also gives each
section one idea scene that enacts its point rather than listing it. Two **builds** are
available for that, each used at most once in a presentation: **gather** (drawn subjects
start scattered, glide into one row, and the outcome lands among them) and **unpack** (a
plain process whose last step is ringed, then opened into a panel of what it really
contains, with an optional interruption and verdict). Ariadne names only the subjects
and the beat each lands on; the engine places and animates them and saves ordinary
placed nodes and states, so builds present on existing Desktop versions and stay
readable and editable by Athena like any other scene. The palette is one
base and one accent: the renderer draws every role tone in the theme's accent
and keeps only the warning tone distinct, so saved scenes follow it too.

The **Theme** control in Script tools sets one renderer skin on every scene of
the script: **Carbon** (default, dark g100), **Keynote** (navy gradient, gold
accent), **Imagine** (the brand pack's enterprise deck style) or **Freeform** (below). A theme changes
appearance only, except for Imagine and Freeform generation: layout, colour meanings, type scale, cues and motion are
shared. Ariadne never chooses a theme and carries the section's existing choice
forward on redesign. The choice is also stored on the script's sections, as
the kind is, so it can be made before any slides exist: a script with slides
is in the theme they carry, and one without uses the stored theme, which
Generate then designs in. Athena's edits keep both the kind and the theme on
the sections she writes, so a full rewrite that replaces every section (and
its slides) leaves the script a presentation in the same theme. Athena is told
the theme in the page context; changing it is done in Script tools. Imagine
generates a self-contained HTML page inside the branded master. Ariadne selects
numbered positions from the original spoken blocks for each scene and reveal.
Athena stores the corresponding exact block and quotation, not the numbers.
The output contract limits each section to 12 scenes and each scene to six
reveals. Known Imagine palette literals in CSS and SVG paint are converted to
theme variables. Only the non-visible design summary is shortened to fit its
240-character limit. Validation reports scene and cue problems together for
one correction before rendered review; invalid plans never replace saved visuals.

Existing structured Imagine slides retain their white stage fading to pale blue, dark type,
white bordered cards and darker grades of the same tone colours. It places the
brand pack's lockup upper-right on every scene and adds
the brand pack's copyright line (with the current year) to the footer. A typographic title scene
becomes the deck's blue-gradient section divider, with the title in blue at the
lower left and the reversed lockup; image headers keep the light stage. The
Imagine close scene omits the lower-right closing mark because the lockup
already brands it. Imagine audience output requires Desktop's
`scriptVisualImagineTheme` capability (0.1.32); the web preview needs no update.

**Freeform** gives Ariadne (on the graphics model) free rein: she writes each slide as
its own small animated web page (HTML, CSS and script, 1920×1080, under 60,000
characters), stored as the scene's `html`. The brief asks for keynote statements: a
huge headline that states the point, supporting lines with real weight, very few
words, one drawn idea in fine lines, continuous motion, and only the narration's own
words on the slide. Every Freeform deck shares one fixed theme (near-black ground,
off-white type, one lime accent, Bricolage Grotesque and DM Sans), defined once as
`FREEFORM_THEME` in `athena-desktop/assets/visuals.js` and supplied to each page as
CSS variables; pages may not set colours or fonts, so changing a value there restyles
every deck without redrawing. There is no per-deck look to invent or reset.

The page defines `window.reveal(step)`: step 0 is the slide as it opens and step n is
the slide at item n's cue. Scene and item cues tie the page to the script as in every
other theme, so the teleprompter position drives the builds and may move backwards.

A page is never part of Athena's own document. The renderer shows it in a sandboxed
frame (`allow-scripts` only: opaque origin, no cookies, storage or access to the app)
under a content policy that allows no network, with the theme and its fonts (bundled
in `athena-desktop/assets/fonts`) written into the page. Desktop's browser output
forbids inline script, so there the page is delivered through the output server's
`slide.html` shell, which is served sandboxed with the same no-network policy.
`freeformHtml.ts` (identical in `knowledge-hub-backend/src/utils` and
`athena-desktop/src`) is the second check: it refuses pages with links, embeds, forms,
loaded media, outside references, inline handlers, network, storage, navigation, eval
or colour values. The designer also compiles each page's script (without running it)
and retries on a fault.

A change to one slide is made by asking Ariadne for it (`design_script_visuals` naming
the scene): she returns the other scenes as kept and they stay byte-identical. Athena
reads slides with `read_script_visuals`, which adds each page's visible words as
`slideText`. The user's Freeform guidelines (empty until they approve rules) are given
to Ariadne with every design; Athena reads them and the theme with
`read_freeform_look` and changes the guidelines with `update_freeform_look`
(revision-checked). Scene title and items stay the readable description of each slide.

Freeform slides designed before this are single SVG drawings (`svg`, checked by
`freeformSvg.ts`); they still present as they are and become pages when regenerated.
Switching away from Freeform drops the pages and drawings; switching to it offers a
redesign. Audience output requires Desktop's `scriptVisualFreeformTheme` capability,
and `scriptVisualFreeformPages` for slide pages.

Imagine is voice-led: the narration carries the argument and each scene
supports it with one clear picture, within the same 30-word budget as the other
themes. Ariadne follows consulting structure in an Imagine script. Every
explanatory scene has an action title, a complete claim of at most 12 words
that its body proves, and the titles read in order tell the section's argument.
Items are parallel, non-overlapping groups, preferably of three. Each section
needs at least one picture or one of the forms below that shows its main idea,
never only tables and cards; no form is used in consecutive scenes, and none
more than twice across a script when another fits.

Scenes come from two families. **Pictures** are the existing pattern diagrams
(flow, converge, cycle, tree, tiers, hub, branch, compare) in icons, panels or
drawn assets, restyled as pack cards. **Deck layouts** are Imagine's own forms,
held in `composition.deck`: `statement` (one line set large, with stressed
phrases swept in as spoken), `contrast` (challenges against responses on two
flat sides joined by the solid arrow), `stack` (flat layers built upwards from
the base, each title in a pill joined by a thin rule to its detail), `stages`
(two to four named stages joined by arrows, each with a card of actions and an
optional key-move footer), `matrix` (a 2x2
with named axes and one answer quadrant), `table` (optionally with one
highlighted answer column, `focusColumn`), `cards`, `kpis`, `tiers`,
`roadmap`, `lanes`, `agenda`, `steps` and `columns`. Cards are white and
shadowed without borders; banners and feature panels carry a thin blue outline.
Cards, panels, sides,
layers, stages and quadrants may carry a role colour and icon with the same meanings as
diagram subjects. Any layout may add a short intro, a callout bar and a foot
band for the slide's "so what". A deck layout is the whole scene (no nodes,
links, pattern or imagery), always fills the frame regardless of presenter
layout, and is accepted only on Imagine scenes: changing such a script to
another theme is refused until the scene is redesigned. Presenting a `stages`
scene requires an Athena Desktop that reports support for it; older versions
show an update notice while the web preview remains available.

Deck layouts move with the voice. Each row, card, layer, side, stage or quadrant names
the spoken item that reveals it; while presenting, the element being spoken is
lit with a pale blue fill (never moved, enlarged or outlined, so neighbouring
boxes stay aligned) and the earlier ones step back, and reversing the reading
position undoes it. A still preview shows the finished slide whole. The layout
scales to the frame, growing when sparse and shrinking when full, and its
header flows above it so a two-line title never overlaps. The parser caps a
deck layout at 80 visible words; the designer holds new scenes to 30, or 60 in
the structured layouts (`lanes`, `roadmap`, `tiers`, `cards`, `table`, `kpis`,
`stages`), whose grid is the content. Ariadne prefers deck layouts and uses at most one
pattern picture per section.

Deck layouts hold three drawing rules. Listed points carry no marker of any
kind (no bullet, dash or symbol): they are told apart from their heading by
size and weight and from each other by line spacing. A grid of equal items is
never drawn with a part-filled row: up to five sit in one row and a larger
count wraps only when it divides evenly, and grouped card columns are drawn
only when every group holds the same number of cards (otherwise the cards sit
in full rows, each carrying its group label). Every left-to-right link (lanes,
stages, contrast) is the same solid arrow between the boxes, and a stage is
headed like a lanes step. Ariadne is also refused a visible line that only
says what something is not.

Four further layouts come from the published sections of the Imagine master
deck. `photos` sets the scene title large over a strip of four pictures;
`split` wraps the complete title and supporting copy in the left half. One
library picture fills the right half from midpoint to edge and top to bottom,
cropped to fit without stretching or a frame;
`figures` shows up to six very large numbers, drawing a whole percentage as a
ten-by-ten dot grid; `icons` shows three to six symbols over a title and one
line, divided by thin blue rules. Pictures come only from a fixed library
bundled with the renderer (`visualLibrary.js`: the master deck's photographs
and renders), chosen by key; nothing is generated or fetched. `icons`,
`figures`, `columns` and `statement` may set `surface: "dark"` (black under a
blue header band) and `figures` and `statement` `surface: "blue"` (solid Carbon
blue), at most one such scene per section. The typographic title divider is the
master deck's blue-to-black gradient with the title low at the left.

Choosing Imagine restyles the existing scenes and then offers a full redesign,
queued as the normal reviewed visual job; **Generate visuals** uses the same
request while the script is on Imagine. Athena reads and edits deck content
through the existing visual tools, whose grammar lists every layout. The parser
(`visualDeck.ts`) is the same file in the backend and Desktop apart from its
type import.

**Drawn graphics, roles and build states.** Composition nodes can use `kind: "asset"`
with one of twelve trusted vector graphics (foundation, workforce-pair, copilot, agent,
automation, system, owner, outcome, boundary, layers, process, plan). Nodes may carry a
`role` (hero, primary, secondary) and up to four timed `states` (position, scale, opacity,
focus) that build the scene as the narration reaches later cues. `composition.frame:
"around-presenter"` keeps a presenter-layout scene at full size around the presenter video
instead of shrinking it, with every box and state kept clear of the video area. Four icons
(clock, quality, coin, gauge) join the existing set. Compositions only ever name an asset
id; the shared renderer owns all markup and motion, honouring reduced motion. Athena's
`read_script_visuals` returns these fields with a compact grammar guide (assets, roles,
states, presenter-safe area) for saved sections and retained results; she edits them by
queueing Ariadne through `design_script_visuals`. The newest result goes into the open
script through the protected editor path, and an earlier result is applied through the
unchanged protected Review/Apply path. Nonessential motion pauses while the
visual stage is offscreen or the document is hidden; cue state continues to follow the
reading position and is recomputed after seeking. Presenting these graphics requires
Desktop's `scriptVisualAssets` capability; older installations plain-present and report
the update requirement only when browser visuals are opened.

Both script editors offer **Spoken text**, **Script title**, **Chapter** and
**Section heading** in their existing script toolbar. These are semantic paragraph
and heading blocks, not colour conventions. Standalone notes persist their normal
native heading levels; episode fields persist Markdown `#`, `##` and `###` headings
and render them visually without showing Markdown syntax. Titles and headings stay
visible and editable, and Athena receives their actual wording and levels through
page context and saved-content reads. Existing authorised structural note/script
tools can edit them with the same save, revision and conflict safeguards.

For Script notes, both Present and Presenter omit heading blocks from the autocue,
preserving their nested and following spoken paragraphs, emphasis and cues. Other
note types retain their existing heading presentation. Episode-field headings are
also excluded from autocue text and spoken-duration estimates; the existing compact
numbered topic markers are unchanged. Collapsing or excluding whole chapters and
chapter navigation are not added. No script content is deleted or moved by presentation.
Spoken prose sentences have a full blank line between them in the autocue,
including sentences already separated by a single hard break or stored as separate
paragraphs. Existing blank lines are preserved, and visual/demo cue positions follow
the spaced output without changing the saved narration.

Turnaround walkthrough cues can also scroll to and point at specific content,
expand read-only sections, open source evidence and follow the same linked work
order/job pair through the demonstration. These actions live beside the existing
section cues and remain readable/editable by Athena through protected script
tools. Missing evidence is shown explicitly rather than replaced with invented
results; a missing or changed click target pauses playback. The walkthrough does
not run agents, change represented roles, save decisions or enter planner inputs.
Desktop builds without inspection support can still present the narration;
opening this walkthrough reports that a Desktop update is needed.

Workforce Intelligence uses a separate read-only script and the same presenter
controls. Its local entry is `/agents?workforce=wf_turnaround`, it inspects only
the Scope Challenge Specialist profile, and it finishes back at Composition &
Flow. Named tab changes, search filters, handoff disclosures and existing execution
evidence are allowlisted; agent runs, edits, deployments and test-chat messages
are not. Workforce and business actions cannot be mixed in one script. Athena's
existing script tools expose the workforce targets and protected cue editing.
Older Desktop builds require the workforce capability update to open this demo;
the spoken script remains independently presentable.

Desktop 0.1.25 resets an open demo and its cue sequence alongside the prompter
when Stop & reset is used, cancels stale in-flight actions, and recognises the
configuration assistant by its real panel ID. The complete UI workflow,
ordinary-monitor substitutes and current single-screen/Stream Deck limitations
are documented in [Scripted demo walkthroughs](presentation-walkthroughs.md).

Inline linked names (including project and note references) are resolved before
Present or Presenter prepares a snapshot and appear as spoken text, not URLs or
badges. Lookup failures are shown rather than silently dropping words. Reloading
the saved script refreshes linked names. Standalone editor emphasis renders the
same saved teal, yellow and pink values used by the autocue.
The standalone script toolbar sticks to the top of the existing editor scroll
area, keeping block styles, emphasis state and delivery cues available while
reading or selecting text further down the script.

Athena Desktop 0.1.11 renders the saved annotated script as safe text runs, not HTML.
The passage at the existing reading guide is bright while surrounding passages
are dimmed; positioning follows manual scrolling, text size and vertical mirroring.
Colour tags are not displayed; Pause and Beat appear as non-spoken visual markers.
The Presenter view retrieves episode scripts rather than substituting the parent
Prep document. Older desktop versions explicitly reject annotated presentation
with an update message rather than dropping the formatting. The desktop update
must be released separately; web changes alone do not update its output renderer.

The Script editor leaves a full blank line between every intro, synopsis and bullet sentence
(two newline characters, like separate short paragraphs). Continuation sentences remain under the same bullet marker; Enter starts
a new bullet and Shift+Enter adds a line within it. Normal script saves retain this formatting
and Elgato presentation applies it to the intro, synopses and bullet text as well. Left-button text selection (or keyboard
selection) in intro, synopsis or bullet fields reveals a compact passage toolbar with
Rewrite, Rephrase and Add specific content. The latter accepts an explicit addition.
An action saves pending script edits, then opens a focused request in the existing Athena
panel for the user to send. It identifies the episode, card, field and exact selected text;
Athena reads the current script and changes only the requested passage through the normal
script tool, asking rather than guessing if the passage is ambiguous or has changed.

Generated podcast synopses receive a light AI-trope check using the relaxed article policy:
factual lists, ordinary comparisons and occasional rhetorical contrasts are allowed.
Only flagged synopses receive one targeted revision pass, preserving facts and spoken tone.
The intro, bullets, unflagged synopses and manually saved edits are not rewritten.
An incomplete or unsuccessful style pass fails visibly without replacing the saved script.

Podcast news research replaces unreadable source candidates with the next ranked
readable candidates, keeping the Discover/web selection order. At most 32 source
reads are attempted for up to 16 evidenced articles, with three reads in flight.
Unavailable sources appear explicitly under research limitations and cannot be
cited as evidence. If no sources can be read, preparation fails visibly instead
of inventing a brief.
3. **Content.** Once the user picks a topic (often a Discover item), Athena writes the blog or LinkedIn post for their review. Blog drafting is explicitly started as a Quick take or Article and runs as a background specialist job with a completion notification. The saved blog draft receives passage-level factual/style checks and a separate whole-piece editorial review: a reasoned argument, practical application, clear attribution, documented product boundaries and natural voice. Publication blocks only for identified major reputational risks or an incomplete review. Major risks are material factual falsehoods, fabricated experience/quotations/attribution, confidential or identifying disclosures, and seriously misleading regulated or safety-related advice. The final review assesses the current article and all outstanding passage concerns against evidence; each blocker identifies the exact passage and concrete harm. Style, repetition, polish, weak argument, omissions, minor inaccuracies and citation/naming discrepancies remain visible advisory warnings, not blockers. A merely unverified claim does not itself prove a major risk. Where the source leaves a relevant product-capability gap, the job uses at most two official-documentation searches and two successfully read documents (at most four page-read attempts); search snippets are never factual evidence. Failed research or malformed/incomplete review responses still prevent sending. A passage kept without changes must have no defect findings: supporting commentary triggers a bounded response-correction retry, not an unresolved article issue. Completed passage reviews with substantive findings count as reviewed; missing or failed assessments do not. Rechecking user edits repeats research against the current draft and is read-only. Source links retain the source title; feed publication dates are labelled as such, and unknown dates are not invented. Existing drafts must pass the current reputational-risk review for their exact content before sending. CMS-required fields, taxonomy and delivery data contracts still apply; article/quick-take publication does not reject writing patterns or silently normalise reviewed punctuation. Quick-take length/layout targets are editorial guidance. This is validation of a user-requested draft, not an autonomous content-planning pipeline.
   Blog jobs retrieve a bounded set of relevant published posts, active profile/preferences and the user's own saved chat statements. A separate extraction and privacy/provenance check produces up to five anonymised author insights before the writer sees them. Only individually approved insights reach the writer; rejected insights are withheld and their count recorded. If none pass, drafting stops. Incomplete privacy assessments also stop drafting. The writer receives no raw private records or internal provenance references. Client names, employers, dates, locations, figures and identifying combinations must be removed; a recorded position or incident must not be inferred from a question or pasted third-party review. Background supports the author's own present-tense view, never invented past experience. The view should read as natural practitioner commentary, never announced with formulas such as "my proposed design requirement" or "my recommendation is", and the post's own advice is not described as "proposed". Relevant Financial Services examples should distinguish preferences from authoritative KYC/eligibility facts without presenting memory as a suitability assessment. Private author context is excluded from external research planning. The editorial gate requires a reasoned practitioner view in the author's own voice, kept distinguishable from what the source reports, and never credited to the vendor or the source. The writer's evidence rules and the reviewer's argument and attribution criteria are editable on Agents.

   Editorial quotations may match the original HTML or its rendered text, with entities decoded and whitespace normalised. Descriptive links using the exact documentation URL in `href` cite their attributed paragraph; bare URLs and per-sentence repeated links are not required. A footer labelled "feed publication date" discloses feed provenance. Invalid review responses receive one bounded retry with diagnostic feedback, and failed responses are recorded without changing the draft.

   Source-footer titles and URLs are compared directly with saved source evidence, with HTML entities decoded, rather than judged by the editorial model. Differences are advisory unless the final review identifies material misattribution or another major risk. Awkward source punctuation and site suffixes are preserved. Product-naming findings must identify the exact disputed wording in its actual article passage and supply an exact supporting quotation and URL from the retrieved documentation. A platform label or unambiguous shorthand is not automatically an obsolete service name. Contradictory footer findings, unrelated quotations and invented documentation evidence trigger the bounded response-correction retry; repeated invalid findings leave the review incomplete and block sending rather than becoming article defects or a silent pass.

   Authorial voice does not require repeated "I would" openings: an explicitly attributed position can carry several following sentences. Writer and editor check concrete repetition, unexplained operational jargon and dangling transitions without imposing a phrase-count quota. Banking scenarios use communication preferences, not chat-stated risk appetite, as examples of bounded conversational memory; authoritative assessments remain separate. Preview-dependent production proposals explain the release decision and applicable terms, or state which terms still need verification. Research uses the existing bounds to seek relevant production-use, support/SLA and change conditions; preview status alone does not establish restrictions. Documentation access dates reflect supplied retrieval timestamps and are not represented as personal human verification.

   The blog review dialog foregrounds the title, post type and existing rich-text/HTML editor. Secondary metadata is collapsed under Post details; advisory suggestions and review history are separately collapsed with counts. Major blockers and category-loading/validation errors remain visible. Successful publication or saving to the blog replaces the editor with one success message and the existing post/admin links. Dismissing that message closes the whole publishing flow and returns to the underlying screen, without another completion popup.
4. **Programme governance and communications** (parked).
   - The intent is for Athena to coach the areas the user finds hardest: governance discipline (owners, dates, reviews, escalation, steering readiness) and communications (drafts written for the reader, difficult messages, reviewing their own drafts).
   - Athena helps; it does not run the programme.
   - No work is planned until this is picked up again.
5. **Competitive and market monitoring** (built; owner review ongoing).
   - Discover **Watchlists** track named organisations and products against one explicit question, a versioned comparison baseline and comparison criteria.
   - Athena records dated, evidence-backed changes and explains what they mean for the comparison. "No meaningful change" is a valid result.
   - It earns its place only if it changes a decision, exposes a weak assumption, or saves meaningful research time.
   - Spec: `docs/specs/competitor-watchlists.md`.
   - Automatic checks are weekly and use selected company/news/analyst feeds
     first. Only companies without fresh feed evidence receive a single public
     search; Run now retains the broader check. The original Tavily account is
     primary, the second Tavily account is the first fallback, and optional Brave
     is last. Empty successful results never trigger another account.

6. **Staying on top of work.** Today, Activity and Plan give one view of what is overdue, blocked, due, failing or waiting for a decision, across all connected systems.
7. **Remembering people and context.** People holds contacts; Memory and project context let Athena answer with the right background without re-explaining.

## 3. Areas

Removing a chat decision in its Decisions panel or dropping it from Today
retains a permanent dismissal in that chat rather than deleting its history.
Both views hide the dismissed question and automatic duplicates. Athena receives
the dismissed questions as context and must not ask or regenerate paraphrases.
An automatic update based on a log predating a new dismissal cannot recreate
an open question; stale editor updates cannot reopen a dismissed record.
Explicitly adding a new decision remains a user action, not automatic recurrence.

| Area | Role |
|---|---|
| **Today** (`/`) | What needs attention now: overdue, blocked or due tasks; failed connections; open Athena decisions; continue-working items; recent changes; and suggestions worth exploring (Discover picks with a reason, growing Spark themes). Also shows the Thursday podcast prep. |
| **Discover** (`/discover`) | A ranked feed of articles from Microsoft and industry sources, weighted by relevance, freshness, authority and project fit, with calls for papers (CFPs), saved views and interest weights. Only the selected article's main reading pane shows a short publisher summary separately from Athena's assessment; the left article list remains compact. Missing summaries load asynchronously for the selected article from public-page SEO descriptions (Open Graph, meta description, then Twitter), with four concurrent reads, bounded page reads and cached results; unavailable or failed reads are checked again after 24 hours. Summaries are plain text, not AI-generated TL;DRs or evidence of a full article read. Athena receives the summary and provenance in context and can retrieve saved content through existing article tools. **Sources** manages RSS/Atom feeds and **YouTube** channels, and imports single videos with a public-caption attempt; missing captions leave description-only evidence and separately attributed related background links rather than being labelled publisher article summaries. **Watchlists** monitor named competitors against a question and versioned baseline. **Parking lot** keeps items for a future newsletter or podcast. Items can be saved, turned into Sparks or use cases, or turned into quick LinkedIn, Bluesky and blog posts. |
| **Plan** (`/plan`) | Tasks in Board and Focus views, with saved views, Athena check-ins and at-risk prompts. Status moves update immediately and reconcile only the saved task in place, preserving other task order and origin links without refetching the whole list. Completing recurring tasks still refreshes to discover the next occurrence. Failed moves restore the task and show an error. Open use cases appear in the Board's Backlog or In Progress columns without creating duplicate task records. |
| **Think** (`/think`) | Notes (BlockNote editor with history, recovery, tags, `@` mentions of people, projects and documents, and GitHub publishing), **Sparks** (capture, connect into themes, mature, ship) and **canvases** (diagrams with drilldowns and links to notes, exportable to draw.io and Mural). |
| **Build** (`/build`) | Specs are split into dependency-ordered tasks and dispatched to GitHub cloud coding agents (Copilot or Claude) as issues. Their PRs are tracked and merged. |
| **Athena chat** | Available everywhere: a side panel and a floating widget on desktop (with History, Outputs and a clean-chat option that drops page context), and `/chat` on phones. It has personas: general, brainstorming, blog post, LinkedIn, demo designer, web designer, podcast prep, podcast show notes and Copilot coach. Chats record decisions and Outputs, and can be turned into a spec note. |
| **Activity** (`/my-work`) | Activity from connected systems (M365 calendar, mail and To Do, GitHub, GitLab, the blog CMS, work and Alliance sources), plus connections, tokens and sync status. Also holds the Mural and SMTP2GO integration settings. |
| **Sources** (`/library`) | Indexed documents and source material, searchable and used for grounding. |
| **Knowledge graph** (`/graph`) | A simple force-directed 2D graph and an accessible relationship list, without a 3D option. Search, focus and inspect recorded or explicitly labelled inferred connections; start from a note's Connections-panel mini graph. |
| **Memory** (`/memory`) | What Athena remembers about the user and their work. The Memory, Instructions and Rules settings open a read-only Athena consolidation review that retrieves full paged entries and synced drafts, distinguishes exact duplicates from scoped overlaps and conflicts, and waits for approval before any write. Active instructions and rules can create a revision- and scope-linked Build draft; the coding agent must verify an exact existing code control before proposing new enforcement. Draft creation does not dispatch, merge or deploy work. |
| **People** (`/people`) | Contacts with email aliases, organisation, role and topics. Import contact reports from Markdown; mention people with `@` in notes and chat. |
| **Projects** (`/projects`) | Project goal, role, dates, expected outputs, and the project **cockpit**, which holds the register of questions, risks and issues, and review packets. |
| **Share** | Manual, review-before-send emails through SMTP2GO (Mural links, draw.io attachments, GitHub note links), Mural export, GitHub note publishing and Bluesky/LinkedIn personal-profile posting from Discover articles. Automatic publishing is permitted only through an explicitly enabled Jobs workflow with automatic delivery selected. |

Today and Discover offer an article only for destinations that have not been
sent for scheduling or published. A published article stays in Published and
also appears in For You while another destination is available; Today retains
it while LinkedIn or Bluesky is available. Scheduling and history remain
accessible. An older Published state without destination evidence does not
block any destination. Copying social text is not publication.

The selected article's main reading pane shows **Why Athena picked it** immediately beneath the publisher summary, using the saved relevance explanation rather than generating another assessment. Neither section appears in the left article list. Unassessed items say so explicitly; existing controls are unchanged.
| **Management** | Tag Manager, repo-to-tag and repo-to-project mappings, Knowledge health (AI usage, sync runs, index freshness), practice-exam score history, and voice transcription and speech. |

### Imagine proposal and outcome trail

Each Imagine opportunity has a Deal desk note with a separately stored, event-backed stage and outcome history. Moving a deal to **Propose** requires confirmation of the proposal date, evidence source and reference, and whether it is a new proposal or a revision. A confirmed new proposal increments the Imagine proposals goal; revisions are recorded without counting again. Won and Lost outcomes capture their date and reason, with optional lesson and value, without rewriting the Deal desk note body. Note properties and Today expose the stage age, latest outcome and latest event, with an undo action for the latest event; Athena can retrieve the bounded event timeline and records changes through the same validated service.

A deal is stalled after 14 days without a stage move or new evidence and with no open next step. It enters the existing approval-based chase flow; only acceptance creates a linked Plan task and unsent draft. Monday moves and Friday scorecards include a concise pipeline summary. Historical stages without a known date remain explicitly undated rather than being assigned the migration date.

Old routes (`/tasks`, `/calendar`, `/notes`, `/documents`, `/timeline`, `/search`, `/ai`, `/blog-post`) redirect to the areas above.

The main Think navigation link opens `/think`, without restoring a saved note ID or other query parameters. Explicit document deep links remain supported.

Think's Notes navigation keeps the standard list in the upper two-thirds and the existing
two-level tag hierarchy in the lower third, with independent scrolling.
The search-row collapse button folds the whole navigation to its
left rail, which contains only the expand button; the tag-section heading independently collapses its tree, returning that space to
the list. Both choices are remembered and neither clears the selected tag.
Selecting a parent includes its child tags; selecting a child filters by that tag. All notes clears the folder
filter without changing the open editor or its unsaved work. Search, sorting, definitions,
tagged-passage results, counts and pagination retain that filter. Designs and podcast episodes
remain grouped, including when a member note matches the tag. Sparks and Canvas are unchanged.

Tag folders are views over existing tags, not physical folders or a new content model.
Saved parent/child tag paths are not repeated in the note's header or bottom bar; the word count stays
at the right of the bottom bar and tagging controls stay in Properties. The tree highlights the active folder
without an extra selected-folder banner above the list. Athena receives the selected folder, hierarchy, bounded list summaries and current
note filing without replacing the active note, Design or Podcast context. `read_note_tags`
retrieves saved filing plus paginated available folders; `set_note_tags` uses the same validated,
transactional, compare-and-set service as Properties, honours read-only/excluded/project-scoped
access, preserves removed auto-tag rejections, and never rewrites unsaved note content.
Changed filing refreshes the normal editor and filtered list. Metadata is not evidence that
Athena has read a note's body; existing saved-record readers supply that content.

**Attached documents.** A Think note's Properties panel (Metadata tab) has a Documents section. Each
attachment is a link (`note_documents`) to one Library record, so the same document can sit on several
notes and the note body is never changed. "Attach file" uploads into the note's workstream, titled with
the file name, and attaches it; "Choose from Documents" attaches an existing uploaded, OneDrive, GitHub
or ICA document. Each row opens the original file or the record in Documents; Detach removes only the
link and never deletes the document. Uploads now store the full extracted text (`metadata.textComplete`)
while search still indexes the start; older uploads cut at 50,000 characters are flagged as partial.
When a note is open, Athena always receives the attachment list (excluded documents are counted but not
named), reads a document with `read_knowledge_record` only when relevant and names it, and attaches or
detaches with `attach_document_to_note` / `detach_document_from_note` through the same service, subject to
read-only turns, exclusions and scope. The panel refreshes after each Athena turn.

Think's default note body text is 2pt larger than the standard 14px interface text
(16.667px), consistently in the editor and HTML view; headings and authored font sizes
retain their existing sizes. The side panel keeps its existing tabs and collapse control
together, supports arrow-key tab selection, and stacks the organisation fields when the
panel is too narrow for two readable columns. The tag tree indents children beneath their
parents; navigation actions, editor actions and saved content are unchanged.

Configuration opens in centred, scrollable modals: Memory, Connections and sync,
Tag Manager, and repository tag/project mappings. Opening these from Tools or
the command palette preserves the current workspace; Done, close or Escape
returns to it. Existing settings URLs remain valid, including browser Back.
People, Companies, Activity, Sources, Knowledge graph, project cockpits and
Knowledge health remain full-page workspaces.

### Website discovery sources

Discover's existing Sources form automatically recognises RSS/Atom feeds,
YouTube channels and public blog listings, including `https://microsoft.ai/blog/`.
Website sources use the existing schedule, article cards, relevance pipeline
and source controls. Up to 30 unique article links are checked per listing;
only posts with verified publication dates in the last 14 days are imported.
Undated posts, failed article reads and bounded coverage produce visible source
warnings, not invented dates or claims of a complete crawl. Unsupported listings
and total read failures report errors. Website text is publisher-summary
evidence, not a full-article read. Athena's existing source tools share the same
reader and persistence and expose source kind, warnings and current status.
No browser automation, third-party scraping service or automatic subscription
is introduced. See `docs/youtube-discovery.md` for limits and operation.

An article that one source lists more than once is imported once. A repeat has
the same title and UTC publication date as an article already filed from that
source, including archived ones. Addresses that differ only in their query, such
as Microsoft 365 roadmap entries, are repeats only when their text also matches.
Extra copies archived with `archivedReason: duplicate` stay archived when a post
from the same publishing topic goes out.

### Jobs and scheduled prompts

**Tools → Jobs** (`/jobs`) opens a workspace-preserving modal for schedules,
prompts, desktop imports, publishing approvals and audit history. Compact
schedule rows show timing, status and the next run; secondary actions expand
on demand. Runs/approvals and audit have separate views with shared filters.
Configuration and run review use focused dialogs. Direct links, including run
links, open the same modal. Athena can design and manage saved jobs from any chat surface;
the Jobs screen is not a required setup wizard. Chat proposals display the exact
configuration and require a user confirmation card before they change a schedule
or enable publishing. Discussing a possible job does not enable one.

**Tools → Publishing** (`/publishing`) opens the existing Publishing dialog
over the current workspace, preserving its editors, selection and return
location. Discover no longer has a Publishing menu action; existing
`/discover?publishing=1` links remain compatible.
Publishing's **Drafts** view contains unapproved content, grouped
by topic so Blog / LinkedIn packages remain one entry, plus unapproved podcast
campaign and recording-teaser posts and publishing job outputs. Preparation,
review and hold states remain visible without granting approval.
**Scheduling** contains approved, unpublished content across those same
sources. Publishing jobs include the latest 50 outstanding runs, including
Microsoft weekly digests. Weekly updates are automatically authorized by their
saved schedule; their editorial review retries automatically when necessary.
Typed approval state, not a proposed date or status label, determines approval.
An unfinished Blog/LinkedIn package remains operable from either existing tab.
Athena automatically recovers worker-stopped, unscheduled packages with bounded
attempts, even when a companion was already approved. Retry and Rewrite from source
operate only on unfinished, unapproved copies, retaining passed reviews and approved
copy. An inconsistent proposed blog correction cannot rewrite a preserved hook;
the failure remains explicit and the existing editors remain available. Manually
held/rejected packages and packages with assigned slots or delivery attempts are
excluded from automatic recovery. One package approval covers the exact Blog and
LinkedIn versions together after both are ready; a blog-linked Bluesky promotion
cannot be approved ahead of the ready, approved package.
Each entry shows its status, origin, saved copy and source
references; image-bearing podcast previews show their saved artwork. Published
outputs are excluded, including completed destinations of partial job runs;
only their unpublished outputs remain. Proposed campaign dates and job
trigger dates are not approvals or guaranteed delivery times. Existing topic,
Think campaign and Jobs editors retain their approval and editing controls.
This read-only content projection does not change the approved-only schedule,
reserve slots, approve drafts, retry failures or trigger deliveries. Athena's
publishing tool can retrieve the same saved content in bounded pages, with
existing topic, campaign and job tools providing deeper reads and safeguarded
edits.

For a re-uploaded episode video, the revision-checked YouTube link replacement
updates the existing campaign in place rather than discarding its plan. It
preserves copy apart from the replaced URL, artwork, post identities and dates,
clears approval and queues independent review of the changed fingerprint.
Published, in-flight or unconfirmed campaigns are locked against this change.
The authenticated campaign endpoint and Athena's read-before-write tool share
the same domain service; replacement never approves or delivers posts.

Schedules have an explicit IANA timezone, selected days (workdays, full week or
weekly days), and one or more local times. Content sync starts with **06:00 and
13:00 Europe/London**, seven days a week. The former startup/08:00/14:00/20:00
triggers are removed. Weekly Microsoft updates retains Monday 08:00 and its
previous-full-Monday-to-Sunday evidence window, Think note, pinned chat and Slack
summary. Its blog → Bluesky/LinkedIn delivery chain is automatically authorized
by the saved schedule. Both social destinations use the confirmed public blog URL.
The excerpt is optional: every blog send omits an excerpt over the blog API's
300-character limit, so the blog writes its own and the post still publishes.
The saved copy, approval and review are unchanged.
A weekly Think Blog note with a saved published receipt hides manual publishing;
both the editor and Athena reject another manual send for that occurrence.
Weekly editorial repairs may restore a punctuation-damaged Markdown citation
label only to the exact supplied title for that same source URL, when the
title's words already match and the URL has one unambiguous supplied title.
The replacement must leave every other character unchanged and identify one
unique saved passage. This narrow restoration is not blocked by question marks
inside citation titles or URL punctuation being counted as extra sentences.
Descriptive shortened labels, URLs, unrelated prose, quoted text and ambiguous
source identities remain protected. The repaired package must still pass the
normal independent reviews and existing approval/delivery checks; no retry or
publication is triggered by this repair capability.

Jobs can run a saved grounded Athena prompt, ingest Daily Insights, save a Think
result or a Markdown file, and deliver through the existing publishing adapters.
Outputs, prompts and schedules are versioned. Preview generates review artifacts
but never publishes, imports data or writes production output files. Approval
applies to the saved version and exact outgoing artifacts; editing a job
invalidates pending runs/approvals. Automatic delivery is an explicit per-job
permission, not a default model decision.

Daily Insights ingestion reads `Daily-Briefing-YYYY-MM-DD.md` from a folder already
authorised on a registered Athena Desktop device. It schedules **ingestion**, not
M365 Copilot's generation of that file. While the desktop is closed, local jobs
wait; on reconnect only the latest eligible occurrence catches up. If its dated
file is late, ingestion waits until the next scheduled occurrence, then records
the old one as missed. Library file indexing continues separately. The initial
Daily Insights job is a paused draft until its device, folder and desired
schedule are confirmed; existing legacy capture continues until this transition.
Metis reads the complete staged briefing in separate action, diary and learning
stages, then compares grounded actions with every saved task in bounded batches.
Long saved task bodies span batches without truncation; completed, rejected and
archived work remains part of duplicate review. Each stage is checkpointed in the
retained import after validation and has up to two five-minute attempts. A timeout
retries only that stage, reported in job progress. An explicit retry resumes valid
checkpoints; changed inputs invalidate affected stages. Cancellation and other
provider failures do not retry. Evidence validation and the final atomic
task/diary/knowledge save still apply, including the task-history conflict check.

**Meeting transcripts.** A `meeting-transcripts` job (same desktop device and
authorised Daily Insights folder, hourly on workdays) turns each
`Transcript-YYYY-MM-DD-HHMM-<title>.md` file into one Think note of content type
Meeting. The web client sends only filenames the server has not already imported
(at most five files and about 400,000 characters per run; a larger backlog
continues on the next run). Mnemosyne, the Meeting Scribe, summarises the
transcript (overview, decisions, actions, discussion, who said what) and the note
holds that summary above the full timestamped transcript. Think matches the
attendee header against saved People IDs, email addresses and full names. A
unique email match lets a Teams display name differ from the contact name.
On import, that full display name links to the same contact throughout the
meeting, including speaker labels, while retaining the source wording. A
shared display name is not automatically assigned to either person. Short
names and spelling variants remain suggestions for the owner.
The project is inferred from the content and tags come from the normal
auto-tagger. The filename is the identity: the note id derives from it, a file is
imported once, and an existing note is never overwritten, even if the file later
changes. Calendar matching is deliberately not part of this feature. Failed
imports retry on the next run. Athena's `manage_meeting_transcripts` tool lists
imports and their notes and can clear a failed or stuck one for retry; the notes
themselves are read and edited with the normal note tools.
Successful imports remove their staging record and checkpoints; terminal failures
retain them for recovery.
Markdown output files use `athena-<run-id>.md` and never overwrite user edits.

The evening reflection is an end-of-day debrief in which Athena acts as chief of
staff: what came up today, which items need follow-up, how they affect ongoing
workstreams, and the concerns and next steps to codify. It is not a comparison
of the day with a plan. On weekdays after 17:00 London time, Athena offers it
once when the current day's Daily Insights import confirms that no meeting is in
progress and the desktop reports recent keyboard or mouse activity (within two
minutes). Missing or uncertain diary/meeting status means no prompt. The
clickable desktop notification opens `/chat` for that date; it never opens the
microphone. The user explicitly starts the voice brain dump, which Athena does
not answer until the user chooses **I'm done — let's talk**. That handoff sends
the opening transcript into the same chat. In her first reply Athena briefly
acknowledges it, then asks once, grouped by workstream, whether any important
diary meeting the user has not mentioned produced anything worth capturing.
Important means anything about Imagine, a client project, an opportunity, a
saved workstream or a decision forum such as a steering committee; routine,
administrative or broadcast meetings (town halls, large team calls, timesheet
admin) and private appointments are left out. She follows up only on the
meetings the user picks, then asks whether items need follow-up, checks
affected workstreams and their tasks before describing impact, and names
concerns. Otherwise the day's imported meetings and tasks are background for
recognising people and topics; Athena never compares the day against them,
asks about imported tasks or assumes a meeting took place. The user finishes
with the button or by asking Athena,
which then creates one dated Think summary (content type **Daily reflection**)
titled "Daily reflection - <date>" (e.g. "Daily reflection - 21 May 2026") and
filed under the default work workstream,
with What came up, Decisions, Follow-ups, Impact on ongoing projects, Concerns
and Next steps; an existing summary is never overwritten. Meeting attendance,
task completion and commitments are never inferred or changed from reflection.
The user may exclude material from the summary; this does not delete the
transcript from its linked Athena chat. Athena proposes every follow-up she
judges necessary and offers to create a Plan task for anything she judges to be
a task, both during the conversation and in a list after saving the summary;
tasks, notes, posts or podcast topics are created only with explicit agreement
or a direct request. A reflection is also available from the Today banner from
reflection time; when the previous working day has Daily Insights but no saved
reflection, the same banner offers **Catch up <weekday>**, which opens that
day's reflection against that day's imported background. Continuity uses the
most recent saved reflection in the previous 14 days, not only yesterday's, so
a weekend or a skipped day does not lose it. In Athena Desktop, links to any
Athena page (Think, Plan, People, Companies, Build and the rest) from either
window open in the main app window, and **Open full app** brings that window to
the front; note pop-outs and sign-in callbacks keep their own window. In a
browser, page links in a reply open in place in the app, and from standalone
chat they reuse one app tab. The "Athena updates" desktop notification opens the
finished item when there is exactly one (or that reply's chat), otherwise chat.

### Chief of staff

These extend the goals loop (Monday brief, Friday scorecard, promises, chases,
keep-in-touch and the Decide queue) rather than adding a separate system.

**Reflections feed the weekly loop.** The Friday scorecard reads the week's
saved evening reflections and lists, under **From your reflections**, up to six
concerns or follow-ups that recurred on more than one day or are still open,
each with the days it was raised. The Monday brief reads the previous seven
days' reflections when it chooses moves. Reflections are the owner's own notes:
they are never treated as evidence that something was done, nothing is created
from them automatically, and a reflection that cannot be read never blocks the
brief or scorecard. Friday's reflection is written after the 16:00 scorecard, so
it feeds Monday's moves instead.

**Key contacts.** A person in People can be marked **Keep in touch every N
working days** (1 to 365; empty means not a key contact). This replaces the three
names previously fixed in code, which are carried over at ten working days.
A contact is due when the Daily Briefing has not mentioned their first name for
that many working days, and Athena proposes a note only when there is something
worth sending, preferring what the owner has noted to raise with them. Accepting
creates the reconnect task in the contact's recorded workstream (the default work
workstream when none is recorded) and the draft; nothing is sent.

**To raise.** Each person has a running list of things to bring up the next time
they talk: add an item, tick it when raised, or remove it. Athena adds to it only
on request. Open items appear under that person's meetings, on Today's prep
cards and in the Prepare meeting panel, when an attendee matches the contact by
full name or email address; a bare first name matches only when exactly one
contact with open items has it.

**Meeting debrief.** Today's Meeting preparation lists **Earlier today**: the
day's calendar entries whose time has passed, each with **Record outcome**. That
opens Athena on the meeting; she records only what the owner says (a calendar
entry is not evidence the meeting happened or who attended) and saves one Think
note of content type **Meeting**, titled "<meeting> - <date>" with an H1 of the
same text, with Decisions, Actions and Open questions. It is filed under the
workstream the owner names, else the calendar entry's workstream, else the default work
workstream, and linked to the calendar entry; a meeting has at most one
outcome note, which is never overwritten. Athena then offers Plan tasks for the
owner's actions, Waiting-on tasks for what others owe, and To raise items, and
creates only what is agreed. Preparing a later meeting with the same title
(ignoring case and punctuation) shows up to three **Previous outcomes**.

**Status updates.** **Draft status update** on a workstream, and **Draft weekly
update** on the Friday scorecard, write an update from saved evidence for the
last seven days: completed tasks, work in progress, blocked or waiting tasks,
decisions and open risks and issues. An optional recipient names who it is for.
The result is an unsent email draft in Plan › Drafts linked to a new backlog
task "Send status update" (in the workstream, or the default work workstream for the
weekly update), as with every draft Athena writes. Only completed tasks are
described as done, unknown facts appear in square brackets, reflections are not
used, and nothing is sent.

**Risks and issues.** Today has a **Risks and issues** section listing every
open risk, issue and question on live workstreams, one row per workstream with
counts and the next due item. It is read-only: entries are edited on the
workstream.

**Away mode.** **Away** in the Today header sets a return date (and optionally
a later start). Until that date Athena does not prompt: no evening-reflection
prompt, banner or catch-up for the days away, no spoken or desktop alerts, no new
promises, chases or keep-in-touch nudges, and the Monday brief and Friday
scorecard are skipped. Publishing, podcast and other scheduled jobs keep running.
It ends automatically on the return date, or with **End now**.

Athena has matching tools, unavailable in conversations with source
restrictions: `read_open_register`, `manage_person_agenda` (list, add, raise,
reopen, remove, set_keep_in_touch), `draft_status_update` and `manage_away`;
`create_note_draft` takes `meetingEventId` for a debrief.

Spoken background-work alerts use the same active-PC and confirmed no-meeting
gates and do not mark the underlying chat replies or job results as read. They
remain available through the existing Updates and chat history controls.

Run history records per-step outcomes, source evidence, artifacts, publishing
links and errors; the audit log records configuration changes, actors, approvals,
retries and missed occurrences. Successful delivery steps are retained on retry.
An uncertain blog/social response is **unconfirmed**, not automatically retried:
check the destination and reconcile its public URL or explicitly confirm that
nothing was delivered. Pausing prevents new dispatch and later delivery steps;
it cannot retract an external request already in flight. Archived jobs retain
their history. Internal indexing, tagging, health and other maintenance timers
remain separate and are not editable here.

An explicitly approved publish-now operation for a checked weekly occurrence
can bypass generic social feed windows, daily caps and post spacing. It still
requires the occurrence's approval and editorial pass, checks the destination
account, verifies the public blog, sends LinkedIn before Bluesky and retains
receipt-based duplicate and unresolved-delivery safeguards. Normal scheduled
runs keep their existing timing rules. CMS metadata is validated before sending,
including the maximum of 30 tags; CMS validation rejections are failures, not
unknown-delivery outcomes. Delivery reconciliation locks the occurrence and
atomically saves the step, social delivery record and audit event.

### Athena chat motion

Chat uses the supplied [Athena Ribbon](specs/athena-ribbon.md) Canvas renderer: a glowing, twisted cyan ribbon inside a glass sphere, with all nine supplied moods and the original 380ms parameter easing. Its host background is transparent. The welcome character is 240px with pointer tracking; assistant-message characters and the single travelling character stay 56px. Only the latest message animates; older messages use settled `still` poses. The travelling character moves from above the composer to the working slot, then the accepted answer's corner and back without resizing; there is no duplicate header avatar. The existing 1.5-second answer entrance/return plays once for the accepted reply, never provisional text from tool rounds or evidence repairs. Progress stays visible until completion, including when asking another model.

The latest accepted reply's follow-up suggestions appear one at a time beside the resting character, not as large pills below the answer. If a reply has no follow-ups, including restored history, local note/document prompts or conversation starters keep the helper useful. The empty-chat starter prompts also live here rather than in a second set of pills. Suggestions rotate every seven seconds without playback or next controls; rotation pauses on hover, keyboard focus and hidden/offscreen panels. Reduced motion keeps the first suggestion static. Hover underlines the suggestion without changing its background. Selecting a suggestion fills and focuses the composer without submitting it. Suggestions hide while a draft is present or Athena is working, recording, transcribing or restoring history. No extra model calls generate or rotate these suggestions.

All chat surfaces share one mood controller: typing/mic input listens, pending work thinks, and accepted answers answer for 1500ms. Explicit errors show `sorry` alongside the existing error text; successful positive feedback/thanks shows `happy`; completed tasks/actions or saved outputs show `excited`; suggestions show `curious`; evidence warnings or the explicit format-clarification prompt show `unsure`. Emotions last 2500ms and never override a new active turn. No model confidence is guessed from prose or added to the backend contract. Progress updates, including wrapped messages, restoration and note-summary loading, remain below the thinker. Scrolling the active reply out of view returns the character to the composer without moving the reader's scroll position. Reduced motion freezes oscillation and pointer tracking while permitting the mood shape to settle, then stops frames. Hidden/offscreen instances cancel both RAF and timer callbacks. Pending-turn elapsed time and Stop controls remain available.

Reply metadata sits in a quiet reference area below the answer. **Context & references** expands the project, instructions, current document and source details; its collapsed summary shows counts instead of repeating long titles. Source groups retain their Cited/Read/Found distinctions, links, notices and per-chat inclusion controls.

### Diagrams and pictures from chat

When the user asks Athena to visualise, draw, sketch or draft a diagram, flow or
process map, the deliverable is the visual itself. She does not reply with a
description of the layout or with text art (boxes and arrows made of characters).

- **Editable diagram (default).** She hands the drawing to Ariadne, or uses
  `create_diagram`, so the result is an editable diagram in Think → Diagrams.
  Existing candidate, approval and revision rules are unchanged.
- **Generated picture (on request).** When the user asks for an image, picture,
  infographic, illustration or poster, `create_image` generates one from a brief
  Athena writes: purpose, layout, every label word for word, style and colours.
  She uses only facts the user gave or her sources show. The picture is stored in the
  image library with a reading of what was actually drawn, which she checks
  against her brief and reports on, because generated pictures can garble text.
  To change a picture she generates a new one from a revised brief.
- **Where a picture appears.** In the chat reply itself, under her text, with
  **Download** and **Add to a note**. Clicking it opens the full-size viewer. Add
  to a note creates a Think note (titled with an H1, filed in the chat's
  workstream) containing the picture. Nothing is added to a note automatically.
- **How it is carried.** The reply holds one line per picture,
  `![Title](/api/images/<id>/file)`, appended by the server, so it is saved with
  the message and Athena sees it in later turns. `read_image` gives her the
  stored reading for a picture from an earlier reply. The address is the
  signed-in image route, not a public link, and it is not read aloud.
- **Limits.** Pictures are generated only in a chat reply (not in background
  jobs or read-only turns) and can take up to two minutes; that wait does not
  count against the time allowed for her reply.

**Ariadne draws in the user's own looks.** Before planning, she is shown the
diagrams the user has chosen as examples: any they pointed at (up to three),
then those tagged **Exemplar** in any workstream (at most six, the most
worked-on first). No other diagram is an example. She picks none herself, so her
own drafts and unfinished diagrams are examples only when the user tags or
points at them. A tag applied automatically does not count, and Exemplar is a
top-level tag, which automatic tagging never applies. The user tags a diagram
with the existing **Tags** control under Diagram properties in Think, or asks
Athena, who sets a diagram's tags with `set_diagram_projects`. Migration 274
creates the tag and applies it to three diagrams the user named as their best.

Each example is given to her as the plan that would draw it, in the terms of the
plan she submits: each shape's kind, label, parent, row, column and spans,
border colour, role header, step type, icon, callout type and title or heading
size; each connector's label, role and whether it runs both ways; what the
legend says each colour means; and the number of footnotes. What she reads and
what she writes therefore have the same form. Rows, columns and spans are read
from where the user placed the shapes, and a box drawn round other shapes is
read as their panel. A diagram outside the conversation's workstream boundary
contributes its styling only: its title, labels and descriptions are withheld.
Excluded diagrams are never used.

She chooses one look by subject, and her result names the look and the diagrams
she followed:

| Look | For | What it is |
|---|---|---|
| Process cards | A business process or journey | White 140 by 64 cards with a role header (Human, Agent, Pipeline, System), yellow decisions, a lavender section box where steps form a named stage, and swimlanes on one time axis when the request is about who does what |
| Agentic steps | Agents, their roles and controls | Flat 170 by 72 role-coloured steps carrying their step type, gates as decisions, typed connectors |
| Architecture panels | A platform, architecture or operating model | Panels of cards in a tight grid, nested as deep as the subject, few connectors, meaning on the border colour as named in the legend |

Her result identifies the examples she followed and reports when none were
available.

Rules common to all three, measured from the user's diagrams: 14px text (16px in
architecture panels) with one large title; colour on the border and a neutral
fill, each colour meaning one thing throughout the diagram and, where the
examples' legends already give a colour a meaning, the same thing as there;
solid grey connectors on the main path, mostly unlabelled in a process and
labelled in architecture panels with the verb that names the relationship, where
there is one; no outer frame unless the subject has a real boundary with things
outside it; notes that question, assume or flag as a few typed callouts, a point
the reader must not miss as a footnote, and a paragraph of explanation as one
text block under a bold heading, not as cards; descriptions only where the label
cannot carry the detail. A technology contribution sits on or directly under the
step it applies to. A shape the user drew keeps its own appearance and size
unless they ask for it to change.

**A replica reproduces the picture.** When the user supplies a reference image
and asks for it to be replicated, recreated, copied or redrawn, the image
decides the content and the arrangement, and the look decides only the styling.
Her guidance directs her to reproduce every box that carries a label or logo,
the labelled regions, arrangement and arrows without summarising or adding
content. She follows the request's instructions about icons and colours and
notes anything she could not read or name.

The replica rules are not in code. They are part of the editable
`diagram-design-direction` setting, which also tells her how to use the
examples, choose a look and compose the diagram, and which she reads on every
run. Migration 274 rewrites it only while it still holds a shipped wording,
leaving owner edits and paused entries as they are.

**She submits a plan and the application draws it.** The plan
(`submit_diagram_plan`) gives the title, the look, the examples followed, the
shapes, the connectors and the legend. Each group of siblings (the top level,
and the inside of each panel or swimlane) is its own grid: a shape has a row and
a column in its parent, may span several rows or columns, and shares no cell
with a sibling. Panels and swimlanes nest up to six deep. A plan holds up to 240
shapes and 300 connectors. Border colours are grey, black, blue, green, yellow,
red and purple. A connector is primary, conditional, supporting, feedback or
control, and may be two-way. In an optional notes field she says what she could
not read or name in a reference image and what she assumed; her result passes
the notes on.

The plan is read tolerantly. An optional detail that is missing or unusable (a
span, colour, role header, step type, icon, callout type, text size, connector
role or legend entry) takes its default or is dropped; it never fails the
drawing. An unlabelled box drawn round everything in a panel is taken as that
panel, and its contents move up into it. The same connector given twice is drawn
once, and two opposite connectors with the same label and role become one
two-way connector. A plan that still cannot be drawn is refused with the reason,
and she corrects it once; in the corrected plan two shapes put in one cell are
moved apart instead of being refused. If that plan is refused too, or she
returns no complete plan, the job fails and nothing is saved. Each attempt has
an output allowance of 64,000 tokens, which her reasoning shares, and five
minutes. Composing saves nothing: the drawing is saved, as a separate draft,
only once a plan has been drawn.

**The layout follows the look.** Shapes are sized to their labels. In
architecture panels a panel fills the cells it covers, so edges line up; its
cards widen to fill its columns, and where it holds only cards its columns are
one width and its rows one height; every panel has a centred title, and a
coloured top-level panel a heavier border; a card or panel left grey takes the
colour of the nearest coloured panel it sits in. Swimlanes share their columns,
so a column is the same moment in every lane, and sit flush against each other.
In process cards and agentic steps, steps keep their size on a shared
centreline, and a stage box with nothing above or below it is centred on its row
and may reach past it, so a branch stays close to its decision. In every look
body text with a description, other than a typed callout, is drawn as a
paragraph block, the bold label above the text, and the legend is recorded with
the diagram but kept hidden.

**Connectors follow the shapes.** A connector attaches at the middle of a side,
chosen from where the two shapes sit: by preference shapes side by side join at
their facing sides, stacked shapes top to bottom, and others take one bend or an
S shape. Wherever a free pair of sides allows it, no two connectors run between
the same two sides and a one-way connector does not enter a shape by a side
another one-way connector leaves by: a return path goes round locally, under or
over two shapes side by side or round one side of a stack, instead of looping
over the diagram. Fixed bends are saved only where the editor's own line would
cross a shape, and on a connector from a shape back to itself; otherwise the
line is left to the editor, which keeps it tidy when shapes move. A short label
(Yes, No) on a branch out of a decision that turns a corner sits towards the
decision; on a straight branch it stays at the middle of the line.

### One failed check never costs the work

Three places used to turn a single failed check into an error with nothing to
show for it. The user is the editor in all three, so the work now reaches them.

- **Socials dialog.** When the critic objects to a LinkedIn or Bluesky draft,
  the author is given the objection and rewrites, up to twice. If the critic
  still objects, the draft is shown with the objection as a note above it; it
  is never withheld. The critic judges these posts against the brief the author
  was given, so a brief interpretation the brief asks for is not grounds to
  reject, and it ignores the hashtags and link the application adds itself.
- **Blog team revision.** Each flagged sentence is corrected on its own. A
  correction that cannot be used safely (unchanged, altered markup, overlapping
  another edit, or touching protected source text) is retried once with the
  reason. If it still fails, that sentence stays as written, the other
  corrections apply, the job finishes and the recheck lists the sentence as
  still flagged. If the combined corrections would damage protected source
  content, the reviewed draft is kept exactly as it was.
- **Publish live.** The button in the blog draft dialog is never disabled. A
  missing title, summary, article text or valid category is said when the user
  presses it. If the review has not passed, the team is still reviewing, or the
  draft changed since review, the confirmation names that and the open findings
  and offers **Publish anyway**; the server accepts it for the user's own draft and
  records the override, with the findings open at the time, on the draft's job.
  Scheduled and automatic publishing keep their existing checks.

**Drafting from Today's posting picks.** "Draft for LinkedIn" and "Draft for
Bluesky" open Discover with the Socials dialog for that pick. The article shown
behind the dialog is the same pick, fetched by id whatever its state, ranking or
the list page in view; previously Discover showed the first article in its list
there, so the dialog and the page behind it named different articles. Nothing
else stands in while the pick loads.

**Failures always say why.** Wherever a failure reaches the user (a specialist
job, a blog team step, the editorial check, design visual generation, or any
request made while signed in), an error nobody anticipated is reported with its
own message, for example "The specialist stopped on an unexpected error: Page
returned HTTP 403." It is never reduced to "unexpected error" with the cause
left in the server logs. Anything that grants access is removed first: signed
link parts, keys, tokens, passwords and credentials inside addresses. Stack
traces stay in the logs, and a request that has not signed in still gets only
the generic line.

A pasted screenshot is counted as an image when Athena works out how much she
can still read in a turn. Previously its encoded data was counted as text, which
left no room and made her refuse to read a saved diagram or document in any
turn that carried a screenshot.

### Spoken replies and background turns

A reply is spoken sentence by sentence as it streams. A turn that runs longer
than 15 seconds, or is predicted to be long, moves to the background so the chat
is free; the voice carries on speaking that reply without a break and finishes
it when the reply lands. It stops only when the user speaks, presses stop, sends
a newer message, switches chats, or the task fails or is stopped. A sentence
already said is never said again.

Speaking over an active request stops speech immediately but keeps following the
request for a Stop receipt. Only the new words can be sent hands-free, after a
confirmed stop in the same chat and voice session. An uncertain stop, existing
draft or intervening edit keeps the words in the composer for review. The
interrupted request is never automatically appended to a new one.

Saved and partially saved background note receipts carry the note and version
IDs. Both the launcher and Chat can refresh that open editor after reconnecting,
without replaying edits. A changed editor or identity ignores a late refresh;
unsaved writing or an unresolved conflict prevents replacement.

### Knowledge atlas

The atlas reads existing entity records and saved relationships without creating a second authoritative graph. It includes company/programme links, people and roles, note links, decisions and semantic relationships alongside indexed source connections. Inferred links are hidden by default and never presented as confirmed roles or facts. Positions organise neighbourhoods; distance does not measure relationship strength.

Saved taxonomy tags are live graph entities connected by `tagged_with` edges,
including automatically assigned tags and filing tags. These edges reflect saved
membership, not a confirmed semantic assertion; their evidence identifies the
assignment source and tag role. Popular tags are not excluded by the legacy
shared-tag 50-use cutoff. Note, task, Discover, Library, content-item and CFP
tag junctions share the same projection, including Library `repo::path` and
upload identities. Taxonomy parents and project filing identities are linked.
Exploring a tag shows its tagged records within
the normal graph caps; direct neighbours take priority over second-hop context.
Adding, removing or renaming a tag is reflected without a graph-sync job.
Inline passage markers (Important, Follow-up, Question, Risk and Issue) remain
separate and do not automatically become graph records.

The graph reads current source records rather than trusting the `nodes` index
for existence, titles or saved relationships. Sparks and themes, live canvases,
Use Cases, source content (including calendar, email and publications), chat
outputs and build specifications join the existing entity types without waiting
for a sync. Archived notes/tasks, dropped Use Cases, deleted canvases and
publication mirrors are excluded; links to publication mirrors resolve to their
original Think note. Existing indexed UUID seeds remain supported.

Resolved `[[links]]` and `@mentions` connect their saved targets. Endpoint aliases
normalise diagram/canvas, article/Discover, Use Case, Library and semantic-source
identities. Saved task/source links, Spark capture and graduation, canvas pinned
notes and referenced cards, connections between referenced cards, diagram
annotations and live drilldowns, Use Case sources/specs/builds, Design assets
(including inherited assets and exclusions), note conversations, outputs,
register questions/risks/issues, passage extractions, build PRs and publication
attribution are projected from their authoritative storage. Arbitrary external
URLs connect only when they identify an existing indexed content record;
unresolved text, diagram shapes and free-text canvas cards do not invent global
knowledge entities.

Legacy cached `has_spark` and `on_map` edges are replaced by live links; cached
pairwise `tag_overlap` edges are superseded by taxonomy membership paths so
removing a tag cannot leave a false connection. Timestamp-proximity edges stay
excluded. Inferred links remain explicitly labelled; the existing opt-in now
filters them on the server before neighbourhood traversal and caps, preventing
hidden inferred neighbours from crowding out recorded connections. Graph views
refresh after successful record writes and on reopening/focus. External records
open their stored HTTP(S) URL; native records retain their specific hub route.
Two-hop traversal distances and returned-node metadata are computed in shared
sets, not repeated full-graph scans for each node; response content and caps
remain the same.

The supplied [Knowledge Atlas handoff](specs/knowledge-atlas.md) now defines the graph's visual and motion language. The actual `public/athena/atlas-graph.js` custom element renders the Carbon G100 dot grid, rounded project hulls, ringed project hubs, degree-sized items, curved relationships and unlinked groups. The main page has type chips, search, 7/30/90-day activity controls, a legend and a 360px inspector. Full-graph labels share a six-title maximum, prioritising the root, hover and selection before path/search matches and project hubs. Titles are regular-weight, ellipsised and collision-checked; selecting a densely connected node or zooming in never labels every neighbour. Full titles and activity details remain available through hover and the inspector rather than secondary text around nodes.

The supplied spring/repulsion constants, seeded cluster bloom, ambient drift, activity pulses and directional flow particles are retained. Dragging holds a node at the pointer while its neighbours react; releasing resumes physics, rather than permanently pinning every node as the previous renderer did. Reflow restarts the deterministic layout. Canvas dragging pans; wheel/pinch zoom at the pointer; selection eases to a record and draws in its neighbours. Zoom, Fit and Reflow controls are scoped to their own graph.

Type controls retain directly connected records as context by default: a company focus therefore retains its linked notes. Options can disable contextual retention for strict type hiding; project anchors always remain visible. Search and activity dim nonmatching records without inventing or deleting relationships. The accessible Relationships view and inspector retain recorded/inferred labels and actual source metadata.

Ask Athena resolves named endpoints through the existing read-only entity-suggestion endpoint, then performs deterministic breadth-first search on the loaded, allowed edges. Exact endpoint pickers handle ambiguous names. There are no guessed/demo endpoints, model calls or data writes. The answer, quiet-record warnings and accessible step list accompany the supplied staggered path reveal. Paths are explicitly limited to the loaded graph; failure to find one is not proof of no relationship. Connector, single cross-link, quiet-project and unlinked-group insights are computed from that same bounded dataset.

Notes use the same custom element in a 300px-high responsive compact panel, with the note pinned at the centre and a two-hop neighbourhood. Only the compact note graph has a transparent canvas without a dot grid; its label backing and project centres match the surrounding panel. The full-page Atlas retains its G100 background and grid. Compact labels use regular-weight text without thick outlines and prioritise the root, hover and selection, with at most four non-overlapping, width-limited titles and space reserved for the zoom controls. Full names remain available on hover and in the keyboard-accessible connected-record list. Nodes and relationships are not removed to reduce label density. Dense hubs use inertia proportional to summed spring stiffness to prevent unstable forces sending the graph off-screen. Unchanged data refreshes preserve force positions, camera and entry timing instead of restarting the graph; changed graph data and explicit Reflow still rebuild it. Reduced motion pre-settles the layout, stops ambient animation and renders camera/path changes immediately. Hidden/offscreen instances stop both frame and timer loops; panels first opened from a hidden state get a fresh initial fit.
Linked-note previews in the Link tab render read-only BlockNote content directly, not in an iframe. Their editor and container backgrounds are transparent so the writing shares the panel surface, without a separate black rectangle or an added graph.
Think keeps its existing toolbar and pane layout. Note rows use a restrained accent selection, quieter dividers and wrapping metadata; linked-note previews use a compact heading scale, comfortable body leading and a separated backlinks section.
Selected note text copies directly from the selected document fragment, not
through Markdown conversion. Literal Spotify HTML retains its tags and URLs
without added backslash line breaks; rich/native clipboard payloads remain intact.
The reading/action pane shares Discover's 14px reading text, 1.6 line height,
clear semibold section hierarchy and 24px section rhythm. Existing document
measure, editor gutters, authored list markers, saved text colours, action
locations and properties remain intact. The formatting toolbar uses a subtle
divider and explicit focus and disabled states.

The overview reserves space for different entity types before filling its 500-record limit with recent activity. Results are capped at 2,500 edges and visibly labelled when truncated. Search and filters operate on the loaded subset, not the entire knowledge base. Starting from a record loads one or two connection hops, retaining older context regardless of the overview's date filter. The note graph shows the loaded two-hop recorded neighbourhood without a second client-side node cap, labels truncated results and opens the full explorer.

The supplied Active in controls replace the former historical-window playback. Activity is whole days since the latest stored update; project activity is the most recent loaded member update, falling back to the project itself only when it has no loaded members. It is **not a historical graph diff or a complete event log**. Indexed sources may have index timestamps rather than source dates. Deleted records, earlier revisions and unknown relationship start dates are not reconstructed.

### Quick learning

Quick learning opens in Athena's existing modal shell through the top-right Tools menu,
keeping the current workspace underneath. Its `/learn` deep links also open the modal;
it is not a standalone workspace page, Today widget or primary navigation destination.
Questions, explanations and the learning-agent discussion all stay inside the same modal. New sessions contain ten
single-answer, four-option questions across Microsoft and GitHub, mixing strategy,
enablement and product knowledge at foundation, practitioner and advanced levels.
There are no code-debugging or syntax-repair questions. Submitted answers are immutable.
Progress, results and question-specific learning-agent discussions persist per authenticated
user in the shared database, including unfinished sessions that can be resumed.
Existing five-question sessions retain their original size, scores and answers.

The start screen shows the daily test, topic progress and saved sessions; introductory
copy and progress/history stay out of Q&A mode. Topic IDs come from the official-source
catalog rather than model-generated names. Each topic shows lifetime correct/answered
and accuracy, recent correct/answered and accuracy, and paginated dated answer history.
Withdrawn questions keep their historical scores but do not influence adaptive ranking.
After three source-valid answers for a topic, the latest ten determine weakness.
Six of ten questions revisit weaker subjects; four maintain breadth, prioritising
less-practised topics. Until weak areas have enough history, the mix remains balanced.
Categories and levels still vary; topic-specific generation does not substitute a different
subject when a candidate fails review. The chosen plan is persisted per session for retries.

Production queues the next weekday's daily test at 22:00 Europe/London on Sunday–Thursday
nights, including daylight-saving changes. One persisted daily session per owner and date
prevents duplicate tests across scheduler ticks or restarts. Each learner is enrolled after
using Quick learning with their authenticated account; the local `dev-user` is not scheduled.
New daily sessions do not overwrite unfinished manual or older daily sessions.
The existing production scheduler and specialist worker perform preparation; local automatic
jobs remain disabled. A daily test becomes ready only when all ten questions pass review.
The scoped learning agent receives the learner's topic progress and schedule as well as the
question, submitted answer, evidence and discussion; scores remain immutable from chat.

The `learning-question-writer` specialist prepares sessions in the existing background
worker pool. It reuses unseen admissible bank questions where possible, or reads bounded
official English Microsoft Learn/GitHub documentation to prepare candidates. Each option,
correct-answer explanation and main explanation must cite numbered source passages.
The application copies those passages directly from fetched text, rather than asking
the model to reproduce quotations; invented or out-of-range references are rejected.
Learner-facing explanations identify answers by their content, never internal indices,
option numbers, letters or positions. Admission and follow-up validation reject such
positional references rather than guessing which answer the prose intended.
A separate model review must independently derive the same unique answer, confirm the
evidence supports every claim and reject ambiguous guidance, unsupported negatives,
missing product/plan qualifiers and coding questions. A rejected candidate can receive one
targeted correction using the review findings, followed by the same strict review again.
If it still fails, preparation tries a different official source and continues replacing
rejected candidates until the slot passes, with one repair per candidate. Cancellation
still stops work, and operational failures remain explicit. Rejected drafts are never assigned as quiz questions. A session becomes
ready only when every required slot contains an approved question; operational failures remain explicit
and can resume without discarding accepted questions or submitted answers. Unanswered held
slots in older incomplete sessions can be replaced during preparation.
There is no weakening of the admission rules or rejection-count cutoff. The initial documentation catalog
is intentionally bounded; this is not exhaustive coverage of every Microsoft/GitHub product.
There are no new model resources, dependencies or scheduled generation costs.

Official pages are fetched again before displaying a question, accepting an answer or
answering a follow-up. A normalised-text hash detects changes; changed questions are held
out of the bank rather than served from stale evidence. Source failures withhold the
question temporarily without pretending verification succeeded. Reports immediately
hold the question and preserve the submitted answer; held questions are not automatically
re-admitted. Later sessions can generate replacement questions. An evidence-reviewed
candidate that still fails the semantic review is saved as a withheld slot, not a playable
question, so the learner can continue past it without losing questions that passed.
Preparation/network failures are visible and retryable; unchecked questions are never served.
If no questions pass, the session remains unavailable.

After submission, the page reveals the correct answer, why every option does or does
not fit, supporting quotations, source links and check time. The dedicated learning
agent receives the full persisted question, choices, explanations, official source text,
submitted answer and recent saved discussion, not just a page title. Its source-backed
follow-up answers undergo a separate evidence check before saving. Unsupported follow-ups
receive an explicit refusal to guess. It cannot silently edit the key or regrade the learner;
reporting is the correction path. The modal's conversation uses this dedicated agent
rather than the ungrounded general chat, and leaves the underlying workspace's Athena context intact.

These are AI-assisted evidence checks, not a guarantee of factual correctness. The UI
states that limit; it does not label a model's confidence as proof. Past scores are
historical results, not a promise that withdrawn questions remain current.

### Athena-only task deliverables

Athena develops content in Think and tracks commitments in Plan. This workflow
does not use Copilot Cowork, a plugin or an external handoff. The employer's M365 Graph is
unavailable. There is no Graph write permission, email send action or new Plan
control in that deliverable-brief workflow.

- **Deliverable brief** is a Work content type in Think, using the existing
  editor and properties panel. Its template covers outcome/definition of done,
  sources/evidence, decisions only the user can make, deliverable specification
  and target OneDrive path. The properties panel holds the linked task, exact
  folder/file name and produced-file state. Athena develops the brief in Think;
  there is no handoff-prompt action.
- **Email draft** is one task-linked Think note per email. Compact To, Cc and
  Subject fields sit above the existing body editor. Status, sent date,
  linked task/brief and Copy email remain in the properties panel. The user
  copies and sends through their work mail themselves. Sent requires explicit confirmation;
  setting the task to Waiting on the recipient requires a separate confirmation.
  Replies are known only when the user supplies them. Sent writing/recipient
  fields are protected; a follow-up uses a new draft.
- **Word and PowerPoint downloads** use the final `# Deliverable content`
  section of a Deliverable brief, not its instructions. Existing properties
  controls save pending edits and check both revisions before generating the
  selected binary file. Word retains editable text, lists, links and tables;
  `##` headings start PowerPoint slides. Formatting is neutral. Embedded
  images and oversized slide/table content produce actionable errors instead
  of silently losing content. No Graph access, upload or task closure is involved.
  `prepare_deliverable_download` lets Athena generate a requested format after
  a complete current-body read; it returns filename, byte count and the Think
  link, not a claim of device delivery or acceptance. Local downloads do not
  set the separate OneDrive produced-file field.
- Athena initiates this workflow through `create_deliverable_brief` and
  `create_email_draft`. `read_work_content` reads current structured metadata
  and pages the body. Requested edits use `update_deliverable_brief` or
  `update_email_draft`, after the open editor saves pending body and field
  edits. Writes check both note and properties revisions; original-body
  protection and normal indexing are preserved.
- Existing OneDrive sync matches that exact path case-insensitively, including
  already-indexed files and moves/renames with an unchanged cTag. It links the
  document to the brief and task and records activity. **Ready for review is
  not approved or completed**; task status never changes on file detection.
  Refresh status fetches saved state; it does not start a sync or production job.
- Work fields use side tables `deliverable_briefs` and `email_drafts`; authored
  bodies stay in normal note blocks. Pending properties drafts are retained
  locally per signed-in identity and cleared with note drafts on sign-out.
  Conflicts do not overwrite retained drafts.

No connector or plugin is part of this workflow. Office files saved separately
in Alliance OneDrive can still be linked by the existing read-only sync; file
tracking does not imply Athena generated or approved the file.

Local verification on 31 October 2026 used the real Investigate First Mate task:
Athena created a brief and an unsent source-request draft, read and edited the
brief, and the normal Think editor displayed the saved changes. Email copy
worked; the task remained in backlog and no message was sent. Both packages
passed TypeScript checks. File-sync detection and Sent/Waiting confirmations
were not exercised against real commitments. No production deployment occurred.

### Named links on new Think notes and imports

Athena addresses the user directly as **you/your** in conversation and personal
findings, recommendations and decision lists, rather than describing them in
the third person. Drafts written in the user's voice use **I/my** (or **we/our**
for an actual shared-team viewpoint). Exact quotations, public host credits and
third-party attribution retain their original wording. This applies to future
writing and does not rewrite existing notes.

New Think notes receive a named-reference linking pass before persistence,
including file and demo imports, meeting transcripts, research, exports,
podcast notes, work content and generated Design documents. Unique, distinctive names become
native note/entity mentions, so existing backlink and graph indexing applies.
All matching occurrences are linked, including nested writing and names split
across styled spans. Existing links, code, media and surrounding styles remain
unchanged. Exact person and company names can be short; generic labels are
still excluded. A server-owned `namedLinkVersion` distinguishes new notes
from earlier Athena creations. Typing or pasting links newly entered names
after an 800 ms pause. Undo leaves the restored text alone. Opening an older
note neither converts its writing nor starts a new name scan.

Duplicate names are not guessed. In an automatically linked note the existing
link-suggestion bar surfaces those destinations as **Clarify link targets**,
with previews and the existing linking controls. Clear references require no
approval click. Link-pass failures prevent creation rather than silently
saving an apparently complete, unlinked note.

Athena checks saved, unlinked writing separately, using editable **Think:
people and organisations in notes** guidance. Migration 211 seeds that guidance
and the per-note cache, not a backfill. The cache follows writing and guidance
changes; a failed scan offers **Retry** without blocking the note. The suggestions
bar offers **Create** and **Dismiss** for grounded, unknown names. For a detected
person, Think checks the current People directory even on a cached scan. Exact
titles take priority, then first names and surnames, then close first-name
spellings. For equally strong matches, a meeting's attendees take precedence
over other contacts. The roster is read from the saved header, including
existing person mentions, not from email addresses in the discussion.
Display names are local to that meeting. `read_note_layout` exposes matching
attendee names, contact IDs and how they matched independently of dismissed
suggestions. The bar shows the original mention and previews of the matching
contacts instead of offering to create a duplicate. The owner chooses **Link
all** or **Dismiss**; Think never guesses between contacts or rewrites a note
on open. Linking checks the selected contact again, preserves the original
wording and skips longer detected names. Creation and linking all occurrences
share a revision-checked transaction. That transaction carries forward only
the remaining names still present in unlinked text. Choosing a contact does
not restart detection for the whole note. Changes to the writing or guidance
still trigger a new scan. Athena's note context shares the editor's short-lived
link lookups; explicit exports and edits fetch current labels.
A stale decision cannot create an orphan record. Dismissal persists across edits to this note
only, without changing the writing. Athena can inspect saved suggestions with
`read_note_layout` but cannot approve or create these records in chat.

Copying or cutting selected note writing supplies visible text, including
resolved backlink titles, in the clipboard's plain-text payload. Rich-text HTML
and native BlockNote references remain available for formatted/internal pastes.
Code text is preserved literally rather than interpreted as structured data.
YouTube show notes are ordinary text with preserved line breaks, not code blocks.
Existing YouTube sections are displayed the same way when opened; Spotify's
literal HTML stays in its code block. Copying does not add fences or remove URL
slashes.

### Approval-first task assistance

Task-generated email drafts are retained as task-linked writing, not entries in
the main Think list (including its search and counts). Existing Hermes results
are recognised through their saved assistance provenance; new email drafts
created through the task work-content service record that provenance separately
from their editable writing. Ordinary emails created in Think remain listed.
Direct task/result links still open the existing editor, and Athena retrieval,
indexing, copying, activity, revision checks and recovery remain unchanged.
No writing is deleted, archived or moved by this list-only distinction.
Older structured email drafts without recorded creation provenance remain
visible rather than inferring their origin from a title or a manually added
task link.

Today and Plan remain separate entry points. Selecting a task uses the same
task-detail component, existing task editor, activity and connections, with
Athena available alongside. Plan retains Board and Focus when no task is selected.
The task-detail header always offers Back to Plan, including loading and error
states. From Plan it restores the existing Board or Focus view and its filters;
from Today it opens Plan. Edit task switches this detail pane into an inline
editor with all existing task fields, including description, due date and stage.
Save task and Cancel replace the detail-view edit modal; Plan's board modal is
unchanged. Stage changes require their message in this same form and use the
existing atomic status/activity save and current-status conflict check. Activity
and connections remain below the editor. Returning to Plan with the editor open
asks before discarding its draft. Polling does not reset that draft, and Athena
task turns wait until the user saves or cancels; saved Athena changes refresh the
normal task view.
The selected-task list reuses Today's review rows, section heading and quiet
navigation control styling; it does not introduce a separate Plan list style.
Today details and the shared Plan task detail match Discover's expanded
32/40px reading titles, saved-colour project/topic chips, source-link treatment,
bordered context blocks, 24px section rhythm, quieter metadata and compact
bordered/accent actions. Activity tabs and
connection headers retain their own control styling rather than inheriting
generic task-button borders. Activity entries share the panel's text edge;
editing, assistance, activity and connections stay in their established locations.

When a new non-recurring task is created outside Inbox, a background assessment
automatically prepares a **How Athena could help** proposal and notifies the
user when it is ready. Inbox tasks wait until the user accepts them into
Backlog, In progress, Blocked or Waiting, whether through the app or Athena. This covers
daily-report imports, meeting-preparation imports and Spark tasks without doing
work on unaccepted Inbox items. Passage follow-up tasks are assessed when created.
Recurring tasks, including recurring children, are excluded from automatic
assessment; **Help me** remains available on request. Completed and archived
tasks are excluded. Existing tasks are not backfilled or assessed on ordinary edits.
Returning a task to Inbox and accepting it again does not repeat an earlier
assessment attempt or replace an existing proposal. Failed jobs require an
explicit retry/reassessment. Duplicate handoffs are guarded within the existing
specialist engine's subject lock, including finished attempts.
This is an intent assessment, not a keyword trigger.
The proposal is saved to the task and remains unapproved; creating it does not
start research, drafting, or other task work. If queueing fails, the task stays
created and the failure is surfaced so the assessment can be retried.
Acceptance and passage follow-up creation report the same partial-success
condition if the task is saved but its assessment cannot be queued.

**Help me** remains available to assess existing tasks or reassess with new
direction. This is an intent assessment, not a keyword trigger.
Leaving direction blank retains that owner's latest nonempty direction across
the task's full proposal history, including after a failed attempt or an older
blank reassessment. New nonempty direction takes precedence only in a new proposal.
Assessment also receives bounded, owner-scoped direction history. Earlier source,
sender and audience requirements remain unless explicitly superseded; a correction
to "just draft the email" does not erase the research needed to draft it.
An email that needs public research remains an email proposal with approved public
queries, rather than a research note that postpones the requested email.
Assessment includes bounded, attributed task activity, including source pointers
and user corrections. The effective direction is displayed with the proposal
before approval; assistant progress is not user authorization.
Clipped or older activity remains available through the existing paged
`read_task_activity` tool, restricted to the approved task; it does not count
as reading the original document.
Approval, execution and final persistence reject a proposal that omitted or no
longer matches the owner's latest explicit direction. Old instructions are never
silently added to already-approved work; it must be reassessed and approved.
Review, investigate, look at, think about, validate and compare may indicate
research; missing information is not a reason to create an unrelated email.
The saved proposal explains the work, expected result, missing information,
public search queries and decisions you retain. Research questions do not block
approval or execution: Iris investigates them and flags unresolved ambiguity
in the findings without choosing for you or changing original artefacts.
Email questions likewise never block approval or drafting: Athena reads the linked
evidence, drafts the useful content and labels unknown recipients/context as
placeholders, retaining unresolved decisions for review without sending anything.
This applies to existing saved proposals as well as new assessments. When direct
execution is unavailable, task preparation offers a useful checklist, talking
points or decision aid without claiming the unavailable action was performed.
Legacy unsupported proposals can start that preparation too. Completed tasks
remain eligible for on-demand help; automatic assessment eligibility is unchanged.
New direction requires a new assessment so you review the actual work and public
queries being approved. Active-job duplication, ownership, privacy, current-task
snapshot checks and explicit approval remain protected.

Word requests produce the actual revised document in a separate native Think
note, not an email template, writing instructions or a preparation checklist.
The existing **Export as Word (.docx)** action downloads it; no automatic download,
OneDrive write, new editor or download control is introduced. Originals stay
unchanged. New proposals explicitly record output format and whether original
source content is required. Existing proposals remain readable.

Execution preloads internal discovery/read tools as well as approved public
search tools. Existing-content work must search for and read its actual source
even without an attached task link; a Daily Insights summary, title, failed read,
search preview or unrelated record is not a substitute. Research, email and
support results undergo one bounded readiness review against the approved
proposal, confirmed direction and bounded excerpts from successful reads before
a result note or completion receipt is saved. The review rejects mismatched
deliverables and placeholder-only content; required source reads are also
enforced independently of the model's verdict. Missing source or fulfillment
fails explicitly, leaves the task open and produces no success-shaped result.
Unknown recipients and genuine human decisions may still be labelled for review
when the core deliverable is substantive. Research formatting resumption reuses
a source/fulfillment-reviewed checkpoint; older checkpoints must retrieve and
review evidence again rather than bypass the gate. The review is an additional
bounded model call, not a claim that generated content is infallible.
The readiness reviewer receives the approved deliverable and confirmed direction,
not the old task title or historical failure messages as competing instructions.
Before accepting a final draft, the execution loop gives one bounded correction
when required source reads or approved public discovery are missing.
Generated writing and bounded actual-source evidence are checkpointed in the
leased job before readiness review. A failed review retains its specific feedback.
A retry or newly approved proposal can reuse a retained draft from the same owner
and unchanged task snapshot within one day, explicitly dated as prior evidence,
then generate and review the current deliverable again. Replacement/refresh runs
retrieve evidence afresh. Source exclusions in either the current or originating
session disable this reuse; failure to check exclusions fails closed. Retention
does not create a completed result, send anything, or grant new search approval.
Returning an already-saved result explicitly says no new work or readiness review
was performed, rather than recertifying a legacy draft as complete.

**Approve and start** commissions a durable specialist job against the saved,
owner-bound proposal and task snapshot. Assigning execution to Athena or a task
specialist moves the task to **In progress**, clears an obsolete waiting-on value,
and records the assignment in its timestamped activity in the same transaction
as queueing the job. The approved snapshot is advanced only for that system-owned
transition; subsequent user edits still invalidate stale work. Assessment alone
does not move the task. Repeated handoffs do not repeat the assignment entry.
Start, progress, retained-work waits, blockers and the result are appended to
activity with specialist/job attribution; live job updates refresh Plan, Today
and task activity without requiring navigation away and back.
Iris reads actual sources and returns
source-backed Think findings using the proposal UUID as its database chat-session
identity. Failed jobs are retried explicitly, not automatically after a code fix.

Findings include fit/gaps and proposed changes. Repository work
locates and verifies the repository, then compares it with relevant Athena
architecture or project artefacts. Project work prioritises existing notes,
specifications and saved diagram structure, with general component knowledge
and official documentation as supporting evidence. Unverified identity, source
failures and partial reading must be reported, not concealed as compatibility.

External search is restricted to the exact queries displayed in the approved
proposal. Private project/client material is not part of public search queries.
Research tools are read-only; execution has bounded tool rounds and a five-minute
deadline. Approved public research requires available Tavily search schemas,
a successful approved web search and an actual public-source read; internal
reads alone or a guessed repository URL returning 404 cannot satisfy that work.
No-source research cannot be saved as completed findings. Saved results
are linked to the task and recorded in its activity; the existing specialist
notification path reports completion or failure. Lease and task-snapshot checks
prevent stale attempts from applying their results; retries reuse saved results.

Email assistance creates a copyable draft in a linked Think note, with a
**Copy email draft** action on the task. It does not send mail or mark it Sent.
Research does not overwrite existing diagrams or turn findings into approved
architecture. Execution assignment changes status as described above; completion,
failure and progress do not automatically move it again or change its deadlines.
Ready for review means the assistant finished its preparatory work, not that
the user completed the task. Casual Athena discussion does not approve execution.

Implementation fit: existing specialist jobs, source readers, notifications,
Think notes and task links are reused; ACA/SWA hosting and local delivery
assumptions remain unchanged. No new dependencies or infrastructure are needed;
model work is approval-triggered and bounded. Proposal contracts are validated,
owner-bound and fenced by task snapshots and worker leases. Existing encrypted
connection credentials are reused without writing secrets; public searches
require the displayed approved queries. The safer scope is this assisted,
draft-only workflow, not automatic task dispatch or completion. Existing design
hook warnings in unchanged stylesheet rules are outside this change; the new
task styles use the guide's existing tokens and typography.

### Task status-change notes

Every change from one task status to another requires a non-empty quick note,
in the existing Athena modal or the shared task detail's inline editor.
Submit (or Save task in the inline editor) saves the status and a timestamped
`task_notes` entry together; Cancel leaves the task unchanged. The activity
entry records both old and new statuses plus the submitted text. A current-status
check rejects a stale move without saving either part. New task creation, edits
that do not change status and archiving are not status moves.
The existing Activity tab shows newest notes first in bordered cards, with the
timestamp and status transition separated from the note text for visibility.
The email-drafting specialist is Hermes — Email draft assistant
(`task-email-drafter`); Iris is the task-research specialist.
Email-draft activity records Hermes's specialist identity and displays
“Hermes · Email draft assistant”, rather than attributing execution to Athena.
Task detail renders saved note references as descriptive clickable Think links,
not visible GUIDs. Its note composer, assistance controls and connections use
the Today surface's Athena/Carbon field, button, typography and state treatment,
without relocating existing sections or actions.
Activity stores structured attribution: the user's manual notes and status
changes, Athena's preparatory results, and system file-sync events. Athena
proposals submitted by the user show both proposal and confirmation. Unknown
historical authors remain “Earlier activity”; action attribution is not proof
that the overall task was completed. Transitions use sentence-case status
labels, a Carbon arrow and restrained existing status tokens with card padding
preserved in the task-detail screen.

Board drag/drop and menu actions, task editing, Today/check-in completion and
the email Waiting-on confirmation all use the same popup. Plan review completion
uses one shared note saved separately against every affected task; Athena's
reasons prefill it for review. Bulk failures disclose which portion was saved,
and retries do not duplicate already applied moves.

Athena's `update_task` proposes status changes with a reason rather than executing
them. Its completed chat turn opens the same mandatory popup; only the user's
Submit persists the move. No status or unrelated fields are written by the
proposal tool call. `read_task_activity` retrieves actual dated activity and
status-change notes with paging and existing project/exclusion boundaries.

## 4. Core objects

The weekly Microsoft roundup's editorial gate blocks unsupported or materially
misleading claims, invented personal experience, incorrect links, missing
required content and publishing-platform validation failures. Punctuation,
dash style, source-title punctuation differences that preserve meaning and URL,
and other wording/presentation preferences are retained as advisory findings;
they do not fail the review, trigger repair loops or prevent approval.
Passage-only repairs address substantive blockers, not cosmetic preferences.
The existing user approval and external-delivery safeguards remain unchanged.

### Diagram save protection

The Properties panel is selection-first: Content (title and description), Behaviour
(AI-flow semantics where applicable), Appearance, then Links and supporting actions.
Diagram-wide metadata is a distinct section below, initially open when nothing is
selected. Metadata autosaves through a serialised, field-only queue with visible
pending/saving/error status and retry; newer typing survives save responses and
overlapping refreshed fields retain the local draft with an explicit conflict.
Metadata writes compare the changed fields with their expected saved values under
the canvas row lock, and commit metadata, workstream links and tags atomically.
An overlapping external write is rejected rather than silently overwritten;
unrelated shape saves or unchanged metadata fields do not cause false conflicts.
Properties stay mounted while Athena is open, and pending metadata and document
changes are saved before her turn. Metadata controls pause during that turn, then
refresh from the saved canvas even if the shape revision did not change.

Diagrams use the notes' existing taxonomy auto-tagger after 45 seconds of settled
saved changes, with the same minimum meaningful-content and tag-count thresholds.
Tagging considers diagram title/description, shape and connector text, AI-flow
semantics, custom footnotes and key labels, not geometry or colours. It reruns only
when that semantic text changes. Automatic tags are additive and marked `auto`;
manual tags remain intact and removals are remembered as rejections. Auto-tagging
is queued by shared diagram/metadata services, including Athena writes. The open
properties panel refreshes saved metadata periodically to expose automatic tags.

Shape footnote markers sit on the left, separate from the existing right-side badges.
The shared anchor handles ordinary shapes, diamonds, hexagons and standalone lines,
and is reused by the editor, SVG/PNG, draw.io and Mural. Connector marker placement,
numbering, navigation and Notes-panel behaviour are unchanged.

Existing and new shape titles render bold by default, without rewriting stored
titles or overriding explicit Markdown formatting. A shape's description appears
below its title with one blank line between them. Adding a footnote uses the
existing Notes panel instead of repeating the description inside the shape;
removing it restores the in-shape description. This follows the saved footnote
selection even when the Notes panel is temporarily hidden. Shape dimensions,
positions, editors and properties controls are unchanged: text wraps and clips
to the available area. Full descriptions remain saved and editable through
Properties and Athena's existing diagram read/write tools. Lines and connector
labels retain their existing behaviour. SVG/PNG and draw.io carry the same
title/description distinction; Mural retains its existing plain-text native
export, including the blank-line separation and footnote selection.

Before any save removes a shape or connector (including Athena writes and
replacement IDs), the shared save transaction preserves the entire previous
diagram document as an automatic recovery version. If that snapshot cannot be
written, the save rolls back. Recovery versions appear in the existing Versions
panel, are not trimmed with the 50 rolling revisions, and do not consume the
100 manually named-version allowance. They remain until explicitly deleted.
Snapshots preserve the diagram document and embedded metadata, not independent
note relationships that were removed with an element.

The diagram editor also stores account-, diagram- and editor-specific local
drafts before debounce/network saves, including unfinished label text. On
reopening, the user explicitly chooses a draft, keeps the saved diagram, or
confirms discarding a draft. Recovery retains its original base revision:
server changes produce a conflict, never an automatic overwrite. Independent
tabs use independent keys; late save acknowledgements clear only the exact
draft submitted, not newer writing. Save failures remain visible until a
successful save. Local-storage failures explicitly warn that restart recovery
is unavailable; a successful server save is still possible.

Local drafts survive browser/device restarts, but belong to that browser's
site origin and signed-in account: development ports/hosts and production do
not share them. Signing out clears drafts with the existing note/work draft
cleanup. Clearing browser/site data, private browsing and device loss can
remove local drafts; they are not a substitute for server snapshots.
Athena can read saved recovery versions through `read_diagram_versions`,
with bounded listings/document pages and existing source/project boundaries.
Local recovery must be resolved before editor save-dependent actions; Athena
does not claim unsaved local writing is already in the saved diagram.

- **Project:** the scope most other objects belong to. It carries the context Athena reloads on every turn.
  The existing workstream record is the single maintained home for project background,
  source references, capabilities, constraints and decisions; there is no parallel
  knowledge-profile note or special tag. Chat, the Spec writer, Blueprint designer
  and Imagine workforce designer share its current saved context. Generation reads
  the Design's owning workstream, not a possibly unrelated conversation workstream,
  and rejects a save if that context changed while it was generating. IMAGINE spec
  checkpoints also bind to the context used to create them. Source URLs are pointers,
  not full reads or live deployment evidence; chat uses the existing knowledge and
  Library readers for relevant detail. Distinct workstreams remain distinct even
  when discussed together; reusable knowledge requires attribution and applicability,
  not an assumption that another project's decisions or integrations were adopted.
- **Note:** a rich document in Think. It can be versioned, tagged, published to GitHub, or turned into a Build spec.
- **Spark:** a captured idea with its source. Sparks cluster into **themes**, which can become a note, canvas, project or blog post.

**Editorial Sparks in conversation.** In chats started after editorial capture was introduced, any persona can save one unfinished editorial question, distinction or challenge from the current user message. It stays in the user's words and links back to that message. Older chats are not scanned or enrolled; ordinary requests, quoted material and Athena's ideas are not the user's Sparks. The normal Think controls and Athena's `read_sparks` and `update_spark` tools work on the same records. Text edits check the text that was originally opened.

In a later editorial discussion, one Spark can be useful without belonging to a theme. Athena compares relevant, unused Sparks in the same workstream context with newer, already-stored Discover publisher summaries. She quotes a passage only when it confirms, contradicts or partly answers the earlier thought, says what remains open and proposes a concrete next move. A headline, topic overlap or a re-report of the same development is not enough. The cited Spark and article appear under the reply's sources. Exclusions, restricted lookups, archived articles and retired Sparks are not routes for resurfacing content. These are private conversational suggestions, not reminders, research commissions, draft edits or publishing instructions. Even without new evidence Athena can contribute a clearly attributed idea or test instead of only asking another question.
- **Canvas:** a diagram, which can link to notes and drill down into other diagrams.
- **Content item:** a Discover article, YouTube video or other indexed source. Videos distinguish public captions from description-only evidence; secondary background sources are not transcripts.
- **Watchlist:** a monitored competitor question with a versioned baseline and dated findings.
- **Person:** a contact that notes and chat can reference.
- **Memory:** durable facts Athena keeps about the user and their work.
- **Task:** a Plan item with status, priority and due date.
- **Chat, Decision and Output:** an Athena conversation, the decisions it settled, and the saved artefacts it produced.
- **Build spec and Build task:** work dispatched to cloud coding agents.
- **Register item and review packet:** project governance records.
- **Use case** (section 6): an idea tracked from its sources to a spec, a handoff, and what shipped.

## 5. AI principles

- **Invent nothing.** Drafts use only the sources, context and conversation provided. Gaps are marked (for example "_Not discussed yet._") rather than guessed.
- **AI text is attributable.** AI-written content is identifiable as such.
- **Writes need confirmation.** Athena proposes; actions that change data or post externally need the user's confirmation.
- **Grounded and linked.** Sources are kept and linked, so any output can be traced to where it came from.

**Proposed extension, not built:** [AI knowledge coverage and grounded cross-source
reasoning](specs/athena-ai-knowledge-coverage.md) specifies on-demand access to
eligible records, full/versioned reads, relationships, freshness, exclusions and
evidence-backed answers. It includes mandatory test cases and release acceptance
criteria. It preserves focused chat context and does not introduce Fabric.

## 6. Use cases: ideas → specs → build

**Status: built.** See the README section "Use cases (ideas → specs → build)".

A *use case* tracks one idea for one product.

**Fields:**
- **Product kind:** Imagine demo, Imagine platform, or another product (which must have a project or repo).
- **Stage:** `candidate → refining → spec ready → handed off → shipped`, or `dropped`.

**Flow:**
1. **Capture.** "→ Use case" on a Discover item, Spark, note or canvas creates a use case, or adds the item to an existing one. The item stays attached as a source.
2. **Track.** Plan → **Use cases** lists use cases grouped by product, with stage, number of sources and time since the last update.
3. **Refine.** **Draft spec** has Athena write a spec note in Think from the sources and product context, using the IMAGINE demo brief template for Imagine. The user refines it in Think with Athena.
4. **Hand off.**
   - **To GitHub**, the default: the spec is published to the repo as `docs/specs/<slug>.md` (or `docs/prds/<slug>.md` for Imagine). Athena gives a ready-to-paste GitHub Copilot prompt.
   - **Or to Athena Build.**
5. **Close the loop.** The user adds PR links and marks the use case shipped. Today flags use cases that have stalled while refining.

Blueprint generation and feedback that rewrites an authored Blueprint require the configured dedicated bulk endpoint and key. If either is missing, the request fails explicitly without calling the light/chat model. The full generation and feedback output budgets remain unchanged; legacy lower-budget feedback and other bulk callers retain their existing fallback behaviour.

For handwritten **Design** notes, the existing writing is the **Use case** tab and is the authoritative use-case input for Athena and specification generation. No separate use-case note or manual linking is required. This also applies to previously saved Designs: existing section documents, selections, IDs and history are preserved, and missing tabs become honest empty sections without copying or rewriting earlier writing. Each other tab opens only its own saved content; an empty, ambiguous or unavailable section never displays or edits the Use case as a fallback. Empty Spec and Architecture tabs can start their own blank document; Diagram can start its own blank canvas. Creation and Design membership are committed together with revision checks. These remain inside the existing Think editor and properties shell. Athena reads and edits the same saved section IDs through `read_design_package` and `save_design_documents`; empty-section context does not claim the Use case is that section's content. The Design tabs no longer offer manual document-linking controls.

Think sidebar summaries select only the note ID, title/content-type metadata, bounded preview, created/updated dates, workstream ID and taxonomy tag UUIDs. Full-note queries do not compute unused summary metadata or previews. Grouping, filtering, counts and pagination are unchanged; opening a document still retrieves its complete saved content. Slow-list diagnostics distinguish row retrieval from count-query time.

The empty Spec tab's primary action is **Generate spec from use case** for Standard or **Generate Spec & Architecture** for IMAGINE; **Start writing manually** is secondary. Generation saves pending edits and starts the existing persistent Spec writer directly, without first creating a blank note. It shows immediate handoff/queued progress and opens the saved Spec when that requested job completes. The properties-panel action remains available from Use case. Blank section templates do not count as existing writing for Generate/Regenerate labels or specialist prerequisites. After saving, the action re-reads current content before any replacement confirmation; IMAGINE confirmation explicitly covers both Spec and Architecture, including existing Architecture when Spec is blank. Earlier versions and native references are retained through normal note history and reference restoration. The Standard/IMAGINE choice and explicit IMAGINE spec-approval boundary are unchanged.

IMAGINE generation also writes a separate recommended Architecture after the complete ten-section Spec validates. The server reads actual source files from the single configured `imagine-base` workstream repository at one resolved immutable commit: infrastructure/platform/Foundry/Fabric module contracts and the Azure-native, Foundry IQ, event-driven service-owned data, Fabric IQ and consumer-owned-platform ADRs. Missing configuration or unavailable sources fail explicitly, without generic-knowledge substitution. Architecture uses the full new Spec, Use case, current Architecture and saved workstream context. Recommendations explain Foundry Agent Service, procedural Foundry IQ, Fabric/Fabric IQ domain semantics, Work IQ/M365 human context, and the distinct responsibilities or non-use of Fabric SQL and Cosmos DB. Proposed ADRs, preview limitations, existing decisions and unresolved conflicts must remain explicit; generation is not approval or a deployment claim. Exact source quotations are checked against retrieved files and immutable source references are appended by the server.

Spec and Architecture are saved in one revision-checked transaction, updating existing selected document IDs/properties with note history or creating/selecting missing sections. A generation failure or concurrent source/workstream/Design edit cannot leave only one generated document saved. Persistent jobs retain source-fingerprint-bound Spec sections and recommended Architecture independently for retry. Checkpoint-only finalization cannot generate a missing Architecture. Both saved documents use normal indexing/publication and are available through Athena's existing actual-content Design read/edit tools.

Notes and workstreams no longer expose, accept or index the retired free-text tag field. The obsolete global autocomplete endpoint, client and registry writer are removed. Note indexing, Athena filing tools and graph snapshots use the existing saved taxonomy memberships; external CMS/source keywords remain source metadata. Migration 161 updates the live connection snapshot without deleting saved data. Historical migration definitions and retired storage are retained for upgrade compatibility, not used as fallback tag sources.

The existing Design properties panel offers a manual **Check consistency** action. It saves pending editor changes, then reads the selected saved inputs without rewriting documents, resolving decisions or blocking handoff. Coverage explicitly distinguishes missing, ambiguous and unavailable inputs; fewer than two supplied inputs do not trigger a model comparison. Reports are timestamped revision snapshots, not continuously current certification. Contradictions require exact quotations from at least two different sources; diagram evidence must identify a saved node/connector and quote its label or description. Unverifiable model citations reject the report, and source changes during review require a fresh check. Missing architecture/diagrams are not inferred from unrelated records or generated automatically.

For **IMAGINE** Designs only, the existing Spec-tab properties/work panel also provides **Check readiness**. It checks the specification selected for handoff after saving pending edits, retaining the existing editor, controls and properties. Standard and standalone specification notes are unchanged. Mechanical checks use the versioned ten-section IMAGINE template to locate required labelled fields/tables and unresolved placeholders; they do not treat a heading as fixture data. One explicit dedicated-model review assesses concrete actors, starting fixtures, permissions, workforce/dependency/lifecycle contracts, responses, screen states and acceptance traceability. Its budget is 12,000 output tokens and two minutes, with no automatic retry or light-model fallback. The model selects request-local IDs for exact saved text passages rather than generating quotation text; the server retrieves and verifies each original quote, source revision and diagram element. Unknown IDs and generated quotation overrides reject the assessment. All nonempty source text remains supplied, with long passages bounded to 1,600 characters per citation. Incomplete coverage and inaccessible referenced guides are explicit, and source changes reject an in-flight result.

Separate immutable assessment records retain template/rule versions, source snapshots, findings and resolutions. Stable mechanical obligation keys and semantic checklist keys keep finding identity independent of model wording. Unchanged open findings persist; a semantic finding closes only with verified current-source resolution evidence, while complete mechanical reassessment records the current section when an obligation passes. Open and resolved findings are paged separately. Readiness distinguishes not assessed, specification gaps open, partial, stale and checked complete; it never implies implementation, live approval, measured results or G0–G7 acceptance. Unrecorded live approvals/results are separate execution prerequisites. Editing or changing linked selections makes an assessment stale; save remains available throughout.

Each current open finding supports **Prepare repair** with a confirmed user answer/instruction. Synthetic fixtures require an explicit repair-specific authorisation checkbox and labelled provenance. Athena prepares at most five block-level replacements/appends; the user reviews original/proposed writing and uses **Apply/Discard**. No model tool can accept its own preview. Apply uses normal note history, permissions, source locks, revision checks, indexing and editor refresh, preserves unrelated content/media/titles, and makes readiness stale until explicitly rechecked. Native-reference/media blocks cannot be replaced. `read_design_readiness`, `read_design_readiness_repair` and history retrieval give Athena bounded access to actual structured findings/proposed writing; check/prepare/discard tools respect read-only turns, exclusions and enforced project scope. A preview or chat reply never counts as a saved repair or closed finding.

The existing immutable Copilot package includes `specification-readiness.json` and assessment identity/state in its manifest for IMAGINE Designs, without running AI on export. Open, partial, stale or unassessed readiness warns but **does not block handoff**. Package input completeness remains distinct from specification readiness and live acceptance. Existing Standard package behaviour is preserved. The additive readiness migrations do not rewrite existing specification content or assessment-free Designs.

### Imagine demo design harness

Flagged Imagine Designs use exactly **Use case → Spec → Architecture → Diagram → Blueprint → Build** as their main navigation inside the existing Think editor/properties shell. Spec contains only its document editor, without an MD/Blueprint sub-tab control. The dedicated Blueprint tab opens the saved interactive artifact and review queue. Blueprint and Build are UI stages, not extra note content types or duplicate documents. Existing supporting Workforce documents remain accessible through properties Outputs and their existing generation/validation actions. Existing Workforce/Verify deep links and Athena tools remain supported without adding main stages or deleting saved content. Spec approval and workforce validation boundaries remain unchanged; unflagged Designs retain their original four tabs and Spec visual toggle.

Build reuses the existing confirmed immutable GitHub package publication. After verification, an explicit action creates a draft in the existing Build pipeline, referencing every package file, its manifest/hashes and exact commit rather than copying one note or truncating the full Design. When the user requests decomposition, planning receives the actual complete hash-checked package files, not links alone. Oversized context fails explicitly at the existing Design model-context bound; no source is silently omitted. Coding-task issues retain exact immutable file references without exceeding GitHub's body limit. `read_build_source_package` gives Athena paged access to the same full source snapshot from Build or Design. Repeated handoff returns the existing draft for that snapshot/repository even if its editable instructions have changed. No decomposition, dispatch or deployment starts automatically. IMAGINE package completeness requires Use case, Spec, Workforce and Architecture plus Blueprint; Diagram is optional. Open findings and decisions still warn without blocking the established handoff. The handoff carries requirement/evidence traceability, live/simulated fidelity and explicit external-execution boundaries.

Verify & Accept reads the demo repository's existing evaluated version-1 G0–G7 `PhaseAcceptanceReport`, directly or from `BuildStatus.acceptance.report`; it does not reimplement the evaluator or infer success from raw builder state/merged PRs. The source must be a GitHub JSON file in a repository configured on the Design's workstream. Its link uses a revision-checked existing reference asset/selection, not a second acceptance database. Reads resolve the ref to an immutable commit before retrieving the bounded file; the view preserves scenario, candidate/environment/configuration/agent identities, phase/criterion states, reasons and evidence references. Missing/unreadable/invalid reports never become successful verification. Repository-reported passes are labelled as reports, not independently authenticated human acceptance, current runtime/candidate certification or permission to perform live actions.

Athena receives the active workflow stage and uses `read_design_workflow`, the existing bounded Build readers via `read_design_build`, and immutable chunked `read_design_acceptance` for real saved content. Source-link editing and published-package Build-draft creation reuse the same domain services and revision/publication checks; writes respect read-only turns, exclusions and enforced workstream scope. Unsaved report-link edits must be saved or discarded before a Design chat mutation/navigation; saved changes refresh the stage and context. Reading evidence does not authorize report editing, approval, execution, evaluations, deployment or downstream writes.

For Designs explicitly flagged **Imagine demo**, the existing Blueprint is scenario-first: Overview, Flow, the interactive Screens walkthrough and source-defined exception paths precede supporting solution detail. One scenario keeps consistent records and values from trigger to outcome and identifies worker responsibilities, inputs/outputs, human approvals/choices, handoffs and record/state changes. Generation and feedback both use the actual selected Use case, Spec and available Workforce sources. Missing workforce allocations, unresolved responsibilities and unknown integration fidelity remain explicit; they are not invented. Example fixture values are labelled illustrative, and the Blueprint never claims its navigation executes workers or business approvals. General Blueprint behaviour, source references, commenting, reviewed Apply, revision guards, Athena tools and the Think editor/properties shell are retained. Existing saved Blueprints change only on explicit regeneration or reviewed feedback.

Athena retrieves the actual saved Blueprint through `read_design_blueprint`, with stable artifact/revision identity and bounded JSON chunks, rather than treating package metadata as visual content. Historical source exclusions and enforced workstream scope still apply, including stale artifacts. `queue_design_blueprint_feedback` uses the normal revision/source-checked feedback service and idempotent request IDs; it queues a requested change without applying it. Read-only turns exclude that write tool. The existing user-reviewed Apply boundary, source history and view/context refresh remain unchanged.

Design properties have a separate **Imagine demo** flag, independent of **Specification type**. Existing Designs default to unflagged and retain their four-tab navigation. The IMAGINE specification type controls combined Spec/Architecture generation regardless of this flag. The flag does not start generation, change the specification type or create records in Imagine. Flagged Designs retain **Workforce design** through properties Outputs and existing generation/validation actions, with its own document using the same note editor, history, properties and save-before-Athena bridge. Before generation it shows an honest empty state, not the Use case. Disable/re-enable clears prior harness approvals without deleting documents.

For handwritten input, choose IMAGINE and use **Generate Spec & Architecture**. The persistent Spec writer reuses the ten-section specification generator, generates and atomically saves the recommended Architecture, then runs the existing evidence-backed readiness assessment. Blocked, incomplete, stale or unavailable assessments cannot unlock workforce generation. Resolve actual business questions and use the existing reviewed repair previews; the harness never fabricates answers or accepts a repair preview on the user's behalf. Generation stops before workforce generation: **Approve this spec** in Design properties is an explicit user-only boundary, not a model-controlled tool. Approval binds the exact specification and all assessed source content/revisions; changing sources, selections, specification type or the Imagine demo flag invalidates it. The separate workforce output is not treated as its own specification input.

Only a current approval permits the persistent **Imagine workforce designer** to run. **Generate workforce** writes a proposed design into the Workforce tab, not executable Agent records. It preserves member/handoff identities and distinguishes orchestrator, agent, human, rules, system and channel members; source-grounded synthetic/live fidelity, governance, ownership, permissions, escalation, tools, observability and evaluations are authored properties. Journey/parallel stages reference actual members. Each handoff specifies payload, trigger, mechanism, acceptance, recovery and protection. Exact specification quotations ground members, and supplied `realAgentId` references are never invented or treated as deployed identities. Schema, quote, graph and Markdown round-trip checks reject invalid output; one bounded repair attempt precedes an explicit failure, preserving the previous document.

Successful workforce generation stops for review. Saved manual/Athena edits require **Check workforce contract** again; source changes require spec revalidation and user approval first. These checks certify the saved design contract only, not successful runtime invocation, deployed UI behaviour, MAF/ASSERT integration, a built demo or execution permission. Actual code/service/UI gates belong to subsequent implementation phases. No Imagine writes, build, deployment or automatic publication is initiated. Explicit existing Copilot export includes `agent-workforce.md` when linked, without changing its existing warning-only handoff policy.

Athena reads full selected Workforce content and stable IDs/revisions with `read_design_package`, reads actual gates/blockers with `read_imagine_harness`, and uses normal revision-checked `save_design_documents` for targeted workforce edits. `set_design_imagine_demo` changes only the flag on explicit request; `check_imagine_workforce` persists contract validation, not human approval. Generation uses the registered specialist and repeats the approval check at execution/persistence. Existing exclusions, enforced project scope, note history, source locks and attempt ownership still apply. The UI refreshes context, gates and documents after saves and background jobs.

### Definition-only Imagine scope

Handoff repairs target the original sender and receiver passages. A generated Spec without editor block IDs receives revision-bound block addresses for its repair preview; preparing the preview does not edit the note. An append-only handoff proposal is not a correction.

The background Spec writer compares the new Workforce Spec and recommended Architecture to the Use Case and confirmed decisions before it saves either document. Athena makes targeted corrections to the drafts and rechecks them; an unresolved business-policy conflict is not silently rewritten. There is no separate consistency button in this flow. For already-saved Spec findings, **Fix with Athena** queues a correction without requiring the user to write a repair instruction. **Review Athena’s fix** opens an existing proposal rather than starting another job. Apply/Discard still governs changes to saved work.

The Workforce definition panel shows approval status or what to do before approval. Activity records that Athena proposed a fix, not that it applied one; the Workforce Spec tab shows the current review status.

The full IMAGINE demo template remains valid and unchanged. A Design can instead carry an explicit persisted `imagineScope: 'workforce-definition'`; this is not inferred from its title or applied to every IMAGINE Design. The Invoice Mismatch Resolution correction uses this bounded scope. Its main stages are **Use Case → Workforce Spec → Architecture → optional Diagram → Blueprint → Create Imagine Workforce Blueprint**. A Design can proceed directly from Architecture to Blueprint without creating or linking a diagram.

Definition scope covers member properties, governance/refusal rules, orchestration and typed handoffs/human waits, reporting hierarchy, ownership, observability-event definitions, dependencies/composition/BOM, labelled design-time coverage/maturity and eval definitions. Existing illustrative source facts are not permission to generate synthetic datasets. Future tools, permissions and platform dependencies remain requirements/proposals, not connected services. Worker/workflow implementation, runtime enforcement/results, deployment, channels, synthetic datasets and demo creation are outside this phase. Native G1 includes behavioral evidence; definition completeness does not claim that gate passed or change its evaluator.

The Workforce Spec owns those behavioral details. Its Architecture is a concrete proposed solution design: components and selected technologies with rationale, processing/data flow, authoritative state/evidence ownership, identity/trust boundaries, human decision enforcement, recovery and trade-offs, not a second Spec or a list of scope disclaimers. Undeployed scope does not prevent architectural recommendations. Baseline modules alone do not prove which components the application uses. Definition-only generation also retrieves the configured Imagine `client-demo` architecture review, workforce API and infrastructure at one immutable application commit, when that repository is configured; retrieval failures are explicit. Source-backed existing components are distinguished from invoice-specific additions, and unresolved integration/policy questions stay bounded. Without application evidence, proposed choices are not described as an existing application stack. The scoped Architecture checkpoint version changes with this contract; full-demo generation retains its existing contract.

Workforce Specs use compact member, handoff and acceptance tables in the existing rich-text editor. Define shared rules and each packet once, keep sample facts together, and retain human authority and sender/receiver compatibility. Observability describes the required audit trail rather than exhaustive runtime schemas. Markdown remains an interchange/export format, not a separate editor.

The Think Blueprint is a review artifact, distinct from an actual saved Imagine workforce blueprint. The intended final action creates undeployed definition records through supported authenticated authoring services, not the software-build pipeline. Definition-only Designs cannot create Copilot software-build packages or Build drafts; older packages do not bypass the scope guard. Athena receives the actual scope and boundary in its context and Design readers.

Imagine stores digital member definitions as Agent records, human roles and handoffs in the workforce, and evaluation definitions separately from evaluation runs. Creating a blueprint requires the user's normal Imagine authoring permissions. A Spec or Think Blueprint is not evidence that these records exist. Report partial saves separately, and show the destination link only after reading back the new workforce and verifying it is undeployed. Never reuse the Complaints workforce ID or infer a deployment from the presence of a definition.

### Connected-work usability

All main workspace screens share the same PageHeader geometry: 24px title,
24px top/side gutters, a compact 64px header with 8px bottom padding, one Carbon bottom divider and a
16px gap below it. Title, subtitle and existing right-hand actions retain their
roles without page-specific typography or offsets.
Plan controls stay on one row; on narrower desktops their action labels become
accessible icon controls, retaining tooltips and the existing actions.
The redundant Tools breadcrumb row is removed so tool destinations use the
same title and divider position as the primary destinations.
The Notes list's label/refresh/collapse/search/sort/group/preview block is
temporarily omitted. Cmd/Ctrl+K remains the global search entry point. Stored
list search is ignored while the controls are omitted, not deleted; the controls
and preferences remain recoverable by restoring the NoteList showTools prop.

Think's Notes view uses the same quiet list treatment as Discover: unboxed
panes, open rows and selected-row tint. Compact unselected titles use at most
two lines; the selected title wraps fully with semibold emphasis. The existing
labelled content-type flag remains beneath the title. Date/project grouping, preview and density
preferences remain intact. Its header and controls use compact spacing without
moving actions, editors, content-type tabs, properties or Athena. Sparks and
Canvas styling is unchanged.

Primary navigation resumes the last visited deep link within each area on the
current browser; explicit links still open their requested item. Think retains
the selected note in its URL, remembers its search and existing sort settings,
and restores list/editor scroll positions during navigation in the current tab.
Discover remembers its page and existing view, and both lists have independent
compact-spacing preferences. With focus in the list, J/K move and O opens;
Discover also supports S to save and A to archive non-blog/non-published articles.
Shortcuts do not run inside form controls, editors or modal dialogs.

Today and every Discover list use a Carbon three-column review workspace:
a wider, information-rich list, the selected item's structured details and
an embedded Athena panel. The columns share one bounded workspace height and
scroll independently. List and Athena widths are drag- and keyboard-resizable
and remembered per layout profile. Athena starts collapsed to a labelled rail;
opening it uses workspace space, not a full-window drawer. The first available
item is selected automatically, and a selection is retained while it remains
in the current list. Existing workflows, editors and approval boundaries remain
in place; selecting an item never generates an assessment or approves an action.
Today keeps its existing work groups and selectable meeting/podcast preparation.
Discover retains article views, CFPs, mailbox filters and Watchlist evidence and
history. Article selection opens the details directly, without an Explore
button. Dismiss (beside Save in For you and Shelved) removes an article from
the list and is neutral: it never changes source ranking, and neither does
Archive. Thumbs down also archives the article and is the only negative
source-ranking signal, counting as one point. Thumbs up counts as two
positive points; saved/blog items retain their Archive action.
Article controls, including feedback votes, Save, state changes and creation
actions, remain available in the reading pane's compact article toolbar. Left cards use a
pointer cursor without separate open-link or information buttons. The saved
assessment and original-source link remain in the reading pane. The reading header has
a prominent 32px title (40px in a wide reading pane), a saved Athena treatment
or existing relevance band, and the saved assessment above a compact feedback/Save toolbar,
with secondary creation actions in More, and clearly grouped source, publication date, workflow status,
topics, relevance assessment and project fit, using saved fields only.
Today and Discover use open list rows and an unboxed reading surface rather
than nested background panels. Only column separators, quiet row rules and
the selected-row tint define the workspace. The briefing is compact and
unboxed. Selecting a different item resets the reading pane to its title
without resetting the independent list scroll.
The shared header keeps its count under the title; view tabs and keyboard
hints share a row when space permits. The full-width briefing sits above the
columns without a repeated Standouts heading in the list.
Format actions use compact 32px single-line buttons, with fit beside the label,
wrapping as whole controls instead of large equal-sized grid boxes.
Compact article rows retain
source/date, full titles, topics and a saved treatment/relevance label; the
justification is shown in the selected article's reading pane.
Recommended formats are actionable immediately after the assessment and
toolbar, followed by structured project-fit rows and supporting metadata.
Quick/full blog actions preselect the corresponding length in the existing
dialog without starting a job; social opens the existing preparation dialog.
Newsletter/podcast actions open the same parking editor with that destination
selected, retaining other choices and requiring the normal explicit save.
Project-fit evidence does not imply an attachment or expose an unsupported
Attach operation. Wide-screen lists default
to 560px and can be resized up to 760px, preserving saved user widths.
Publishing retains its existing dialog, draft editors, scheduling,
delivery history and audit views with the same embedded review composition.
Athena receives stable item IDs, the active view and actual structured saved
content and job state. Summaries and failed retrievals are identified as such,
with existing bounded tools used for full source or historical content.

The existing shell includes a collapsible background-work history, backed by
durable specialist jobs and their live updates. Running work remains visible
after navigation or reload; completion notices link to the saved result.
Completion is not approval or publication. This is not a combined monitor for
all chats, imports and scheduled jobs.

The workforce foundation adds versioned assignment, artifact-reference and
owner-approved budget-profile storage without enabling a new team or changing
publication authority. Budget profiles start disabled; approved numeric limits
are immutable and require a new version to change. Reservations are durable
lifetime charges, including unknown provider usage, not credits automatically
refunded for retries. Assignment-aware Foundry calls reserve their allowance
before dispatch, including each streamed transport retry, and reconcile usage
without refunding uncertain responses. Text input uses a conservative byte-based
reservation plus output/context headroom, not a monetary-cost guarantee.
Images and provider-managed tools are refused without an approved accounting
contract. Public-page redirect hops and Tavily research operations use the same
call allowance; cancellation and budget failures cannot become optional missing
evidence. These guards do not activate budgets for legacy standalone jobs.

The manual-blog acceptance controller atomically commits a canonical domain
write, its immutable reference and its fixed successor. Replayed completion
cannot regenerate output or advance twice. Only the critic step may provide a
validated review disposition; the fixed chain allows one author revision and
an independent recheck, never an automatic second revision. A waiting disposition
retains its artifact without queuing a successor. Assignment claim, renewal,
expired-lease recovery, classified failures and explicit authorised resume
preserve the same pool, attempt limit, original scope, deadline and allowance.
An installed domain executor can use the existing worker's four concurrency
slots per backend process, shared by Iris research and all other specialists;
slots are not reserved per specialist. Unregistered workflows are never claimed. Legacy prerequisite failure
handling excludes assignment-backed steps.

The blog role services separate research/prompt preparation from authoring
while reusing the existing link and exact source-footer rules. Iris receives
only explicitly supplied source/author records; it has no database access or
private-corpus search capability and sanitises author context before sharing it. Calliope
authors candidates, while Momus reviews every paragraph and the whole piece
without editing or saving. A targeted author revision is bound to the exact
reviewed draft and evidence, refuses an incomplete critique and accepts or
rejects the entire protected passage patch set. Ambiguous quotations and
whole-piece omissions are not converted into unrestricted rewrites. A revision
does not certify itself; the fixed controller still requires independent recheck.

For Microsoft 365 roadmap item links, Iris reads the complete entry in
Microsoft's release-communications feed, requiring both the GUID and the item
link to match the requested ID. A locale-specific roadmap landing page, an
adjacent feature, the cached Discover snippet and generic extraction are not
substitutes. The selected ID travels with the research and author input.
An older checkpoint without that identity needs new research, not a revision
of the old prose. Momus checks the body against the selected item, not just
its source footer; a subject mismatch blocks readiness.

Passage review keeps a linked sentence intact. Link labels and quotations
are context, not independent revision targets. The editor may correct the
surrounding prose but cannot change the protected bytes. A rejected edit
invalidates the entire proposed revision; nothing is published or approved.

Public copy has one authoring entry point, `createContentDraft`: Calliope writes
blogs, social copy and newsletters; Echo writes podcast products. A commission
returns copy, not a saved draft, approval, schedule or delivery receipt. The
caller supplies the selected originals and retains its own editor, version
checks and delivery action. Chat passes a turn-local reference rather than
rewriting reviewed copy. Discover can send a reviewed quick post directly to
the CMS; it does not need a Publishing slot.

The following cases specify observable behaviour. They are regression cases
in the repository, not a report of test execution or production delivery.

| Requirement | Regression proof (backend `scripts/`) |
|---|---|
| Read item 582559, not the roadmap landing page; refuse missing, duplicate or mismatched entries before authoring | `blog-quick-take.test.ts`: “roadmap authorship reads only the entry with the selected Microsoft link and GUID” |
| A source footer alone does not establish that the draft covers the commissioned subject | `blog-editorial-quality.test.ts`: “a roadmap citation does not make an article about a different subject ready” |
| Fix surrounding prose, retain the exact anchor and reject a changed label | `blog-editorial-quality.test.ts`: “a linked sentence stays in context” |
| Reject an invalid batch without applying earlier valid edits | `blog-editorial-quality.test.ts`: “a later invalid team edit rejects the entire candidate” |
| Discover and chat use the same specialist roles; a failed critique releases no copy | `content-drafting.test.ts`: “Discover and chat commission Calliope” |
| Keep the original brief through research status and draft requests; preserve genuine topic boundaries | `athena-dialogue.test.ts`: “a research status check and a provisional newsletter”; `chat-session-store.test.ts`: “draft failure context” |
| Keep brainstorming conversational; send only attributable material to the writer and never bypass review on a clarification | `content-drafting.test.ts`: “a conversation brief”; `focused-context.test.ts`: “a newsletter idea stays in chat” and “a provisional newsletter” |
| Keep the selected website or Spark as the original; a different article, a cached teaser, mixed Spark versions or a link requested only for readers cannot stand in for it | `content-drafting.test.ts`: “the selected article must be read” and “a selected Spark needs its own complete version” |
| Return the reviewed copy unchanged in chat; never stream substitute prose, save it after rejection, or commission a different Discover item | `focused-context.test.ts`: “public copy cannot be replaced by general chat or saved without a receipt” |
| Bind a chat commission to its selected Discover item or the selected Spark's actual theme; only the owner can poll its draft receipt | `agent-workforce.test.ts`: “chat drafting binds owner”, “a chat blog from a selected Spark” and “explicit edited-draft recheck” |
| Send the exact reviewed quick post from Discover without scheduling; changing the copy, item or owner makes no CMS call | `blog-publishing.test.ts`: “Discover sends the reviewed draft directly” (HTTP route with a fixture CMS) |
| Use the selected original for scheduled public writing, not an adjacent roadmap entry; ordinary internal summaries keep their existing writer | `managed-jobs.test.ts`: “scheduled public writing requires the selected original” |
| Use saved research for a Think newsletter; a rejected candidate must leave the original note unchanged | `chat-research.test.ts`: “a Think newsletter uses the saved research” |
| Resume Show Notes without repeating research or rewriting completed Outputs. A changed dependency or cancellation rolls back the active batch or attachment, not earlier committed batches | `podcast-script-worker.test.ts`: “Show Notes retry reuses original platform versions and research” |

Assignment chat notices use a transactional outbox: the assistant message,
conversation timestamp and event receipt commit together. Retries do not
duplicate a notice, superseded events do not announce stale states, and a
deleted conversation is explicitly recorded as undeliverable. Notice delivery
does not grant publishing authority or undo delivery.
Durable owner-bound acknowledgement now covers global assignment notices as
well as the conversation outbox. The existing app-wide job feed announces the
assignment outcome and refreshes its conversation and Background work; a chat
outcome is not announced before its transactional conversation receipt exists.
Released feed subscriptions reject stale in-flight polling results.
Multiple events for the same assignment revision share one chat outcome and
one acknowledgement state, including events arriving after acknowledgement.

Owner-scoped assignment status, cancel and explicit resume endpoints expose
operational metadata rather than raw briefs or evidence. Resume refuses an
uninstalled source-authorised executor. Assignment-owned steps are excluded
from legacy job lists, and individual job reads/actions enforce assignment
ownership. Existing Background work now displays one assignment with its named
worker/stage, readiness/attention/cancelled state and any canonical draft link.
Cancel/resume use the existing confirmation dialogs, revision-bound requests
and visible action errors; they do not move editor controls or refresh budgets.

Background work uses a compact, consistently sized activity list grouped into
In progress, Needs attention and Recent results, with full details available
through disclosure and Daily Insights imports collapsed separately. A persistent
toolbar results pill announces unread completions; attention updates use warning
styling. Opening the panel does not clear it: opening a result acknowledges only
that item's notices, and Mark all read explicitly clears the rest. Read state is
shared across same-origin tabs/reloads through local storage, not across devices,
and is separate from server delivery acknowledgement or approval.

Athena receives a separate bounded toolbar-state snapshot with active/unread
counts, job/assignment/subject identifiers and explicit incomplete/truncated
flags. It does not replace the active note or editor context. Existing job and
assignment tools retrieve current saved state, and Script visual tools retrieve
actual saved results and apply a chosen one through their existing confirmation and
conflict checks. A title or summary is not full-result access. Presenting still saves first;
changing the active document, stopping or leaving Think during preparation
invalidates the pending start rather than presenting an obsolete selection.

The manual-blog domain adapter stores immutable per-attempt stage snapshots in
the existing job domain and references their exact signatures. The original
draft job remains the editor link; subsequent reviews and the single targeted
revision update its canonical checkpoint without changing the saved original
or earlier artifact revisions. Its full checkpoint signature is revalidated,
so user changes to the draft, evidence or review context stop automatic
application rather than being overwritten. The existing exact send/recheck
contract remains authoritative.
An open workforce editor retains its original snapshot across background
refreshes. The first actual user edit sends an owner-checked intent that
supersedes active team work and fences its pending steps. It does not autosave
the user's text or replace the original editor. Local edits remain intact if
the request fails; the existing error surface explains the failure, and a
recheck retries the coordination before starting. If the team saved a newer
version before receiving the edit intent, the editor reports that race instead
of claiming nothing changed.
The same owner-checked stop is used by Generate again and by publishing while
the team is still reviewing, but each records its own reason: Generate again
reports that the owner asked for a new draft and publishing reports that the
owner published the draft. Neither is reported as the owner editing it.

The source adapter reads only explicitly selected Discover/theme, published
blog context, active applicable author memories and user-authored messages.
It locks and checks exact versions, project boundaries, excluded aliases,
theme membership and the originating conversation's exclusion/project snapshot.
A source version covers only what the team reads or relies on: an article's
identity, title, body, link, project and publication date; a memory's kind,
content, scope, status and revision; a message's text; a theme and its sparks.
Bookkeeping written by other work, such as a memory's last-used time, scoring,
tagging, indexing and workflow state, does not stop a commissioned run.
It does not give a specialist a database or unrestricted private search.
The agreed format and instruction are retained. The app-facing prepare/commission
API binds source versions, owner, originating action and the approved numeric
profile; preparation does not call a model. Start drafting and Generate again
commission the bounded team. An unavailable worker, missing profile or
unreadable source is an error, not permission to use a legacy writer. Direct
publication in Discover remains a separate explicit action, not a scheduler
handoff. These convenience actions retain automatic author/voice grounding
through a trusted bounded selector: up to 12 applicable active memories, three
voice samples, three related authored posts, up to five earlier links for a
Quick take, and six relevant user-authored messages from each of at most two
permitted conversations. Every selected record is version-bound before a role
reads it. Roles receive no database or corpus search capability.

Selection enforces project boundaries and source/conversation/graph exclusions
before applying its limits. Voice, authored perspective and earlier links have
separate purposes; writing samples are not factual research evidence. Related
context selection is deterministic lexical retrieval, not a paid embedding/model
step outside the assignment budget. Existing configured background is permitted
only when there is no stored author profile of any status; it cannot revive a
paused or dismissed profile. An empty permitted author-record set fails before
commissioning, research or model expenditure rather than widening retrieval or
weakening privacy checks. Operational grounding quality remains a pilot gate.

Athena's existing blog handoff can commission the same team with authenticated
owner, server-issued per-turn action identity, explicit format, verified source
exclusions and strict project boundary. Read-only, missing-boundary and unsupported
collection/date/state-filtered turns fail closed. Model-supplied confirmation or
owner fields cannot grant this authority. Assignment status remains read-only.

Owner/pool/request-scoped action receipts let an exact retry recover its already
committed assignment without selecting new context or spending another allowance,
even if sources or the approved profile have since changed. Changed format,
instruction, candidate, trusted scope or immediate recheck source cannot reuse
that action identity. New actions still enforce current authority, source and
profile gates. Commissioning locks the action identity before the subject so
concurrent reuse across different subjects cannot race the request constraint.
After acquiring that lock, exact receipt recovery precedes source authorisation
and subject locking. This also covers a retry that began before the first
commission committed; recovery does not repeat canonical saves or start work.

The existing Recheck action recognises workforce drafts and commissions an
explicit new bounded Momus-only review of the exact submitted text against the
unchanged saved evidence and original draft. It does not resume/refill the old
assignment, conduct fresh research, invoke an author or grant another automatic
revision. Retries reuse their request identity. Original source, conversation and
checkpoint versions are revalidated; changed evidence is not silently refreshed.
Legacy recheck cannot accept workforce drafts. The submitted candidate and its explicitly unverified editor projection
are saved in the commissioning transaction, before a reviewer can claim the job.
A failed save rolls back both the assignment and job. The saved candidate remains
accessible if review has not started, fails, is cancelled or waits for attention;
an open editor still retains its own snapshot. A subsequent explicit recheck can
follow a cancelled pre-review checkpoint back through its version-bound lineage
to real accepted evidence/original-draft provenance. This does not fabricate an
accepted review or weaken the publishing gate.

At the initial pilot rollout, `ATHENA_WORKFORCE_MANUAL_BLOG` defaulted to
disabled and explicitly gated executor registration. The flag has since been
removed: the executor and workforce readiness checks now register at startup.
No numeric profile is seeded by migrations, and startup does not invent an
owner-approved budget.
The adapter/API
code is not proof of SQL race correctness, editorial quality, full existing-UI
integration or accepted operational pilot evidence. Those remain rollout gates,
and subsequent feature migrations remain gated on accepted blog-pilot evidence.

On 30 October 2026, the owner explicitly authorised the shared database changes
and production deployment. Migrations 123-126 were applied, an enabled profile
was configured for the existing production owner (60 calls including research
and retries, 1,000,000 reserved tokens and 30 minutes per assignment), and the
manual-blog executor was enabled in backend v276. The frontend keeps the
existing Start drafting, Background work and editor/Recheck surfaces. Publishing
remains manual. This is the deployed manual-blog pilot, not completion of the
later workforce migrations or a claim that live editorial acceptance has passed.

On 17 December 2026 the first long-form articles (about 830 words, 15 to 17
paragraphs) exhausted that profile: Momus critiques and rechecks each paragraph,
so a complete long-form run measured about 85 calls and 1.35 million tokens
(quick takes about 45 calls and 290,000 tokens). Under the owner's standing
instruction to proceed on recommendations, profile version 2 was approved at
120 calls, 2,000,000 reserved tokens and 30 minutes per assignment. It applies
to new assignments only; assignments keep the profile they started with.

#### Manual-blog local pilot setup

The backend includes `npm run workforce:setup -- --help`. Setup is explicit,
does not generate content or publish, and never starts a worker. From
`knowledge-hub-backend`, use `npm run workforce:setup -- --check --owner <id>`
for read-only configuration readiness. The owner is the actual authenticated
application ID, not a display name; development against shared production data
uses the same Microsoft sign-in and owner identity. Missing migrations/profile produces a nonzero readiness result
with the next required step.

After draining incompatible workers, run
`npm run workforce:setup -- --apply --owner <id> --calls <approved-count> --tokens <approved-total> --minutes <approved-duration> --approve --workers-drained`.
Shared production data additionally requires `--shared-database`. No numeric
allowance is silently supplied. The command applies only workforce migrations
123-126 through the existing tracked/advisory-locked migration helper, refuses
missing earlier application migrations and running specialist jobs, and creates
an immutable owner-approved budget version. Repeating the current limits reuses
the current enabled profile; changing limits creates a version rather than
altering a running assignment's allowance. Existing profiles are not disabled.

Start the local backend after setup; keep its development mode and local
worker-pool isolation. In Discover or Spark,
use the existing Start drafting action, choose Quick take/Article and inspect
the named stages in Background work. Open the saved candidate through its result
link. Editing stops automatic application; Recheck saves the submitted candidate
and commissions a separate Momus-only review. Publishing remains gated by the
exact reviewed content and the existing explicit send action. A configuration
readiness result is not operational or editorial acceptance evidence.
Startup checks the tracked workforce migrations and required runtime columns
before starting any jobs. Incomplete setup keeps readiness failed with a
setup-specific error, rather than admitting requests to a worker that cannot
run them. The setup command uses the same check.

Specialist execution uses owned, renewable leases. Startup does not requeue
another worker's unexpired attempt; recovery only claims expired work in the
same pool and supported protocol. Draft checkpoints and generated Design,
Podcast and learning writes reject expired or superseded attempts. Equivalent
handoffs are serialised per subject, and a different request cannot silently
replace one already running. New assignment-backed steps are not admitted by
the shared worker until their versioned domain executor is installed.

The first rollout must drain incompatible old workers before leased work is
admitted. These changes do not increase concurrency or enable local automatic
delivery, migrate historical results into newly reviewed assignments, or claim
that existing standalone model calls already have assignment-wide budgets.

Project cockpits show linked records changed since the previous successful visit
on the same browser, initially the last 24 hours, with selectable periods.
Notes, tasks, recorded decisions, risks/issues and canonical source activity
are bounded and evidence-linked. Source activity uses its update/publication
time, not indexing time; the result is current changed records, not an audit
diff or a claim that all integrations are current.

Projects uses the same resizable list/detail/Athena workspace as Today and
Discover. Lifecycle, group and search filters narrow the compact project list;
selecting a row opens its full saved properties and repository/reference links
in the main pane. `projectId` links select the project even when it is outside
the current filters. New projects become the selection. Editing and deletion
remain the existing header actions and dialogs; this layout does not
change project fields or introduce outcome scoring. The embedded Athena panel
receives the selected project's stable identity and actual saved properties,
and refreshes project/cockpit data after Athena finishes.
The detail body places Description, then Goal and Deliverables in the left 70%,
with Role, Ownership and Timeline together in a single compact card in the right 30%.
Narrow detail panes stack the columns. Deliverables is the display label for the
existing expected-outputs field in the detail view and editor; saved content and
API contracts are unchanged. The project work sections are expanded beneath the main details: changes,
waiting work, open commitments, questions/risks/issues and review packets.
Supporting evidence remains collapsible. The separate Cockpit button is removed
from Projects, and the duplicate outcome summary is omitted in this embedded
view. Existing register editors, packet review/approval and evidence links remain
unchanged; compact project previews elsewhere retain their existing presentation.
`get_project_details` supports bounded work/register/packet retrieval via
`includeWork`, changed-record periods via `changesSince` (default: last 24 hours),
register pagination via `registerOffset`, and full packet retrieval
via `packetId`. Evidence links do not imply that linked documents have been read.

Work types are Project (`project`), Ongoing responsibility (BAU) (`bau`),
Aspiration (`aspiration`), Exploration (`exploration`) and Side project
(`side-project`). Both legacy Standard and Formal client records migrate to
Project; individual records are not automatically inferred or reclassified.
These types describe the nature of work, not client arrangements. Athena can
read and create/update the type through the existing project tools. The existing
category, ICA, lifecycle and scheduling fields are unchanged. BAU and aspirations
do not imply required end dates, invented milestones or completion scores.
Project metadata uses quiet sentence-case text, retaining the shared group
identity chip. The 30% context card stacks labels above values to avoid cramped
columns. Embedded work sections follow the shared detail heading, body/metadata,
list-row, divider and control treatment; their editors and actions stay in place.

The main project record includes **Direction and progress** with an on-demand
**Review progress** action for the last seven days. Reviews adapt to the saved
work type and retain dated history (latest expanded). Each assessment separates
meaningful progress, activity without demonstrated outcomes, blockers/uncertainty
and a suggested next move with **Why Athena picked it**. It never changes tasks,
goals or deliverables or infers completion percentages.

Review generation reads saved linked notes, chat outputs/decisions, current and
recent tasks/register items and indexed project changes, within explicit source
and excerpt limits. Evidence snapshots, review periods, saved direction and access
limitations remain available with the dated assessment. Saved update times are
not version diffs, and task completion or packet approval is not owner acceptance.
Live repository code, external reference destinations, ICA collections, unsaved
drafts and structured content outside the note body are not claimed as retrieved.

`project_progress_reviews` (migration 131) is append-only via the application
services; requests carry a stable UUID for safe retry and per-project generation
is guarded by an advisory lock. Project edits during generation reject the save.
Athena uses `read_project_progress_reviews` for bounded history/full captured
reviews and `generate_project_progress_review` for an explicitly requested review
through the same service as the UI. Read-only and scope/exclusion restrictions
remain enforced. Review selection and generation state refresh the page context;
completed Athena turns invalidate review queries.

Today lists upcoming indexed calendar entries; Activity calendar cards offer the
same manual meeting-preparation action. The owner selects a project explicitly.
Preparation reads the invitation, goal, commitments, blockers, recorded decisions,
open register and six recent note excerpts. Coverage, truncation, cancellation
and older-note warnings are explicit. Daily reflections from the last 14 days
that mention the meeting title or the selected workstream's name are listed
(at most five, excerpted around the mention) as the owner's own reflections,
not minutes. Outcomes the owner recorded after earlier meetings with the same
title, and open "To raise" items for attendees who are People contacts, are
listed too (see Chief of staff above). It does not infer previous meeting outcomes,
send invitations or generate content automatically. An optional discussion opens
the existing Athena assistant with the evidence; it makes no automatic note.

Design consistency also accepts a proposed decision change for manual impact
review. Each potential impact must quote an exact affected saved passage or
diagram element; unknown or changed sources reject the report. The proposal is
hypothetical, findings remain advisory, and no document or decision is rewritten.

## 7. What Athena is not

- Not multi-user, and not a team tool.
- Not a content drafting pipeline (see use case 3).
- Not a programme management system (see use case 4).
- Not a replacement for interactive GitHub Copilot development. Athena prepares the spec; building usually happens in GitHub Copilot.
- Not mobile-first, except `/chat`.

## 8. Built vs planned

- **Built:** everything in section 3, plus use cases (section 6) and Discover Watchlists (use case 5). The README documents each feature in detail; `docs/email-sharing.md`, `docs/mural-integration.md`, `docs/youtube-discovery.md` and `docs/people.md` cover the newer integrations.
- **Not built:**
  - Audio transcription or video-content summaries. Public caption retrieval is
    attempted; unavailable captions leave description-only evidence with separately
    attributed related background reading. See `docs/youtube-discovery.md`.
  - Two-way GitHub note sync (edits publish outward; GitHub-side edits need manual resolution).
  - A saved recipient picker for email sharing.
- **Planned:** `docs/planned-features.md`, which covers the command palette, backlinks, `@` and `[[` note links, keyboard triage, memory editing, empty states, a spatial view and side-peek. Its "content pipeline board" (item 6) is superseded by section 2: content needs no stage tracking, and its Watchlists item 11 is now built.
- **Assessed, not planned:** Fabric and Fabric IQ (`docs/fabric-iq-assessment.md`).
