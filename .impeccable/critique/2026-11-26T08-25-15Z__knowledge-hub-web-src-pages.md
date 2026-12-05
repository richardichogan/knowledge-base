---
target: All application pages
total_score: 23
max_score: 40
na_heuristics:
p0_count: 0
p1_count: 0
timestamp: 2026-11-26T08-25-15Z
slug: knowledge-hub-web-src-pages
---
Method: dual-agent (A: 10554157-f3ac-42f8-81ad-3021d55d00f9 · B: 0886f7e7-7f29-4d62-a12d-9b35a1d59699).

Independent source assessments were supplemented by live desktop inspection in the main session. The assessment agents could not access the canvas browser. B's alternative browser rejected JavaScript injection, so no reliable detector overlay was produced. This is a bounded critique, not exhaustive browser regression testing.

## Coverage

Inspected initial live states of all 19 routed application surfaces: Today, Discover, Plan, Activity, Think, Sources, Build, Knowledge graph, Knowledge health, Workstreams, People, Companies, standalone Chat, Quick learning, Memory, Jobs, Repo workstream mappings, Connections and sync, and Publishing. Some initial snapshots showed loading states; representative populated views and selected repair outcomes were inspected subsequently. Presenter, note popout, integration callbacks and every nested editor/modal state were not exercised end-to-end. Redirect aliases are not separate surfaces.

## Design specificity

Athena has a coherent, product-specific workbench identity: Carbon dark surfaces, teal actions, reading panels and connected workstream context. The strongest opportunity is reliability of presentation, not a new visual identity or additional controls.

The deterministic scan covered 98 files in the page and selected feature directories. Its one side-tab finding, Page.module.css:290, concerned an unused actionBanner selector, not an observed live defect. Approved 24px page headers and 32px/40px reading titles are not type-scale defects. The graph options disclosure triangle is not a decorative side-tab border; translucent black shadows are not competing brand colours. Existing off-ramp 13px connection text and some graph palette values remain review observations, not suppressed detector findings.

## Design health baseline

Assessment A's provisional, pre-repair source score is 23/40. Repairs were not assigned an invented higher score.

| Nielsen heuristic | Score /4 | Baseline issue |
| --- | --- | --- |
| Visibility of system status | 2 | Unknown counts looked authoritative. |
| Match with the real world | 3 | Build named a nonexistent creation control. |
| User control and freedom | 2 | Activity pagination disappeared after filtering. |
| Consistency and standards | 2 | Header geometry and section sizes varied. |
| Error prevention | 3 | Existing confirmations and preserved editors are strengths. |
| Recognition rather than recall | 2 | Navigation and page naming differ. |
| Flexibility and efficiency | 2 | An empty current page blocked later-page navigation. |
| Aesthetic and minimalist design | 3 | Graph and Health have dense control sets. |
| Error recovery | 2 | Retrieval failure could look like an empty collection. |
| Help and documentation | 2 | Instructions did not always match existing controls. |
| Total | 23/40 | Provisional pre-repair baseline. |

## What works

Shared shells, headers and reading detail panels establish a recognisable hierarchy. Existing retry, confirmation and draft-preservation patterns support safe work. Graph coverage caveats and Health's distinction between measurements and verified success are useful honesty.

## Priority issues and approved repairs

1. **P1 — Wrapped headers overlapped content. Fixed.** The shared header now retains its 64px minimum but grows with wrapping; Graph subtitle and filters no longer overlap. Source: knowledge-hub-web/src/styles/workspaces.scss:20. Suggested command category: /impeccable layout.
2. **P1 — Activity filtered-empty pages hid existing navigation. Fixed with explicit approval.** Existing Previous/Next controls remain in their footer. The live empty-filter state retained Page 1 of 214 and an enabled Next control; original filter selections were restored. Source: knowledge-hub-web/src/pages/TimelinePage.tsx:497. Suggested category: /impeccable harden.
3. **P2 — Failure and unknown data looked like empty/zero data. Fixed.** Build, Activity, Jobs and Repo mappings now distinguish unavailable data from empty collections; Graph and Workstream counts are withheld until known. Repo mapping failures use the existing DataNotice without adding a Retry button. Sources: BuildPage.tsx:556, TimelinePage.tsx:479, JobsPage.tsx:49, RepoProjectMappingsPage.tsx:72, GraphPage.tsx:76, ProjectsPage.tsx:634. Suggested category: /impeccable harden.
4. **P2 — Build instructed the user to use nonexistent “New spec”. Fixed.** Copy now describes writing the spec as a Think note and choosing the existing Send to Build action. Source: knowledge-hub-web/src/features/build/BuildPage.tsx:560. Suggested category: /impeccable clarify.
5. **P2 — Connection section headings used inconsistent sizes. Fixed.** Mural, SMTP2GO, connection tokens, email accounts and sync-run section headings use the 15px section token. Sources: components/connectionTokens.scss:5, styles/global.scss:60, styles/global.scss:15158. Suggested category: /impeccable typeset.

No search controls, new buttons, functional features, editor relocations or workflow redesigns were introduced. Existing scheduling, approvals and delivery settings were not changed.

## Cognitive load and emotional journey

Graph exposes many entity-type choices; Health combines several filters and detail views. These are density recommendations requiring a separate decision, not grounds for silently adding search, filters or new views. Clear pending/error states reduce uncertainty; falsely reporting emptiness or blocking navigation was the more immediate frustration.

## Persona red flags

Alex, the power user, could previously be stranded on an Activity page with no matching rows. Jordan, the first-time user, was sent looking for “New spec”. Riley, cautious about saved work, could interpret a failed fetch as missing records. The selected repairs address these without moving their existing controls.

## Minor observations and deferred decisions

Knowledge graph/Knowledge atlas and Knowledge health/Instrumentation overview have naming differences. Connection utility/prose sizing includes pre-existing 13px values. Stored chat titles include encoding artefacts. No records were rewritten, no naming decisions were assumed, and no detector exceptions or stale sidecar repairs were added.

Further recommendations are limited to /impeccable clarify for confirmed naming changes and /impeccable typeset for confirmed remaining type-ramp corrections, followed by a bounded /impeccable polish pass only if requested. No new functionality is recommended.

## Verification boundaries

Frontend and backend tsc --noEmit passed. Live confirmation covered wrapped-header separation, existing pagination in the empty-filter state, and 15px connection headings. Failed network paths were inspected in source, not deliberately forced against shared production data. No test suites, builds, commits, pushes or deployments were performed; existing local servers remain running.
