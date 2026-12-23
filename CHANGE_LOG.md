# Personal Knowledge Hub — Change Log

---

## Brainstorm: branch-led mind maps

New and existing maps automatically balance as you edit. **Map** and **Outline**
share selection, editing and Undo. **Focus** isolates a branch without changing
the saved hierarchy or exports. Enter adds a sibling; Tab adds a child.
Ctrl/Cmd-click selects branches. Drop onto a topic to change parent, or on its
upper/lower edge to reorder. Alt+arrows reorder or change levels; Ctrl/Cmd+D
duplicates branches. Cross-links stay independent of hierarchy.

Properties now includes branch boundaries, summaries, colours, markers and
priorities. Athena can read topic details and linked content, explore gaps and
propose changes for Apply/Discard. Proposals for an older map revision are
rejected rather than overwriting newer edits.

## Ariadne draws diagrams in the owner's style

Ariadne takes its style only from diagrams tagged **Exemplar** (plus any
references named in the request), and passes those exemplars to the model as
plans in the same vocabulary it must answer in. Replica requests follow the
supplied picture. The layout engine lays out uniform cards and scored
connector routes, and the design guidance lives in the editable
`diagram-design-direction` setting. Migration 274 creates the tag, applies it
to the three exemplar diagrams and seeds the new guidance.

A redraw restyles the shapes it carries over. Panels side by side connect at
their facing sides, and migration 275 adds rules to the guidance: one card per
listed item, bands in one or two rows, one label per fan-out, and the owner's
layout rules.

The layout engine applies those layout rules itself to architecture diagrams:
cards grow to fill the panel that holds them, with equal padding; gaps between
panels are equal; bands run the full width; a band of panels is one row, its
cards stacked at most three deep and all one size; the columns between bands
share their top and bottom and pillars are a single column; a flow reads one
way; panels stacked in a grid are one width; and a connector that turns does so
half way across the gap.

---

## Desktop chat in the floating window, with a clean chat

On desktop, Athena chat is the floating chat inside the workspace. Chat links
(for example **Open podcast brief** on Today), chat notifications, morning
briefings and old **Athena Chat** shortcuts open the floating chat over the
current page instead of the standalone `/chat` app, so the page and unsent
drafts are kept. The standalone `/chat` app remains for phones (640px or
narrower) and share-target launches.

The floating chat can start a **clean chat** with no page context. Chat links
and history picks open clean. Asking Athena about an item on the page
("Ask Athena about this") returns to the page conversation. The clean/page
choice is remembered in the browser.

Athena Desktop 0.1.42 removes its separate chat window. `Ctrl+Shift+C` opens
the floating chat over the current page.

## Automated application demos

Imported demo packages (see [docs/athena-demo-package.md](docs/athena-demo-package.md))
can now drive another application without manual presenter steps. Desktop
clicks declared buttons, chooses dropdown values, performs declared setup and
shows each action's note as an on-screen caption. A button's `doneWhen` target
lets Desktop point at an already-finished result, such as an approval banner,
instead of clicking again.

The Supply Chain presenter Script (note `af67c8cb-a063-41c7-a175-8a339e19c47f`)
uses this to drive the local Imagine Supply Chain app at
`http://localhost:5173/supply-chain/command`. Its spoken narration was rewritten
around the digital workforce and its agents rather than the scenario.

## App update bar and mobile chat/Tasks

When a newer web build is deployed, the installed app (Android PWA and desktop)
shows an "Update available — Reload" bar. Builds are identified by
`/version.json`, which is served uncached. An installed Android app needs one
manual restart to pick up this mechanism; later updates surface automatically.

The standalone mobile chat (`/chat`) has a Chat | Tasks switch. Tasks is a
single-column variant of Focus with an Inbox, Add task, an Undo toast after
completing a task and a full-screen task editor. "Ask Athena" attaches the task
as a removable "Viewing …" strip above the composer.

Following an impeccable review of the mobile app, the phone top bar contains
only history, the Chat | Tasks switch and a settings button. Persona, context,
action, workstream, Save to Think, voice replies and volume moved into the
settings sheet. Touch targets are at least 44px. The layout uses dynamic
viewport height so the composer stays above the keyboard, and the keyboard
stays open after sending. Android Back closes Tasks, the history drawer or the
settings sheet before leaving the app. The closed drawer is inert. Desktop is
unchanged.

## Manual social posting

Discover's manual Bluesky and LinkedIn posting actions bypass automatic-feed
spacing, using the existing independent-delivery path. Manual posts have no
application daily cap or minimum interval. Duplicate/unconfirmed-delivery
protection and provider-imposed rate limits remain enforced.

## Research note formatting

Iris research now explicitly produces Markdown with an H1 title, H2 sections,
appropriate nested lists, source links and language-labelled fenced code blocks
for actual technical content. The existing Markdown importer saves these as
native Think blocks, not literal Markdown paragraphs. Formatting issues go back
to Iris within the same research job for amendment and revalidation. The original
draft and source evidence are retained; interrupted formatting work stays pending
and resumes without restarting research or posting a completion notice. Amendments
must preserve the original findings, quotations, source links and literal code.
Existing notes and manual formatting are unchanged until a valid result is saved.

Think's search toolbar now contains only search and sorting: the spacing,
grouping and extra-content preview toggles are removed. The search row and input
have no outer left padding or margin; the text has a small internal inset.
Existing saved display preferences are retained.

Opening a Plan task now retains the normal Board or Focus content in the left
pane, including its grouping, ordering, project/tag filters, Inbox and completed
visibility. Task cards render compact Markdown descriptions instead of exposing
full raw task bodies. Saved task data is unchanged.
Compact task descriptions use a single inline formatted flow with a two-line
ellipsis, not fixed-height clipping of full Markdown paragraphs. Preview text
does not shrink beneath the tags or footer controls.

## Main workspace clarity and safety

Today opens the first posting pick, falling back to the highest-priority attention
item. Its attention count includes items beyond the five-row preview; pick angles
stay compact in the list and complete in the detail. Chosen times include a London
calendar date. The redundant header refresh is removed and Today task details show
**View in Plan** beside the project chip.

Discover distinguishes email counts from article counts, explains retention
states and searches article titles across the selected server-paginated list,
including the parking lot. Search results do not include the unrelated briefing.
Plan's header wraps on narrow desktops, Focus offers the existing task creator
and permanent task deletion requires confirmation.

Think restores its established search, sorting, grouping, density and preview
controls. Its view tabs support arrow/Home/End navigation and canvas rows support
Space without intercepting nested delete controls. Plan's **New use case** opens
the same creator in Think, with existing use case properties retained there;
Plan remains the progress tracker. Build's **New spec** opens a normal Spec note
in Think; its existing **Send to Build** workflow remains the handoff.

Build separates unavailable data from loading and empty states, offers retry,
protects unsaved drafts during navigation, and supplies Athena with the selected
spec, settings, tasks and events. Athena reads and edits use the same domain
services and source-conflict checks as the normal editors, reconcile the editor
afterward, and cannot bypass execution or merge approval.

---

## Use cases: ideas → specs → build

New **Plan → Use cases** view tracks an idea for an Imagine demo, the Imagine platform or another product
from its sources (Discover items, Sparks, notes, canvases) to a spec, a handoff and what shipped. Athena drafts
the spec as a Think note (IMAGINE demo brief template for Imagine). **Hand off…** publishes it to the repo with a
ready-to-paste GitHub Copilot prompt, or sends it to Athena Build. "Make a use case…" is available from the
right-click menu and from Discover Explore, Sparks, the note Details panel and the canvas header. Today links to
use cases that have stalled for two weeks. Backend: migration `081_use_cases.sql`, `/api/use-cases`. The Athena
product spec is in `docs/athena-spec.md`. See the README section "Use cases (ideas → specs → build)".

---

## Consistent desktop interface and Think list toolbar

One colour and icon per project or topic, unified tagging, a shared page header,
unified control heights (36px, 32px compact), shared heading/radius/scrollbar
scales, and shared side panels. Think's list replaces the Filters row with small
Sort, Group and Previews icons beside search, and loads 100 notes at a time.
Sources is paginated. Header badges for Think, Discover, Plan and Build count
items needing attention (`GET /api/nav/attention`, backend `v207`). The phone-only
back button no longer shows on desktop. Mobile and tablet layouts are out of
scope except for `/chat`. See the README section "Consistent interface (desktop)".

---

## Canvas recycle bin

Deleting a brainstorm or diagram now moves it to **Think recovery & recycle
bin** instead of destroying it. The complete canvas remains intact, including
diagram assets, linked notes, drill-down relationships and saved revisions.

The recycle bin shows deletion time, canvas type and item count. A canvas can be
restored to the active Canvas list, with response-loss retries handled safely.
Permanent deletion is a separate, explicit confirmation and only applies to
items already in the recycle bin.

## Nested diagram navigation

The Think canvas list now shows detail diagrams immediately below their parent,
indented with the owning shape's label. This uses existing drill-down links, so
Observability appears beneath Imagine Agentic Build & Run Model without copying
or recreating its content. Further nesting remains navigable.

## Automatic diagram line jumps

Connectors and standalone lines now form a small curved bridge where they cross
another line. The later-painted line hops over the earlier one; shared endpoints,
junctions and overlapping parallel lines remain unchanged. Nearby crossings share
a tidy bridge, and hops recalculate as shapes or routes move.

Line jumps are visual only: connections, waypoints, labels and arrowheads stay
intact. SVG and PNG exports use the same geometry, including transparent exports;
editable draw.io exports enable its native arc-style line jumps.

## Shape drill-down diagrams

Select any diagram shape and choose **Add drill-down diagram** in Properties.
Its internal components live in an editable detail diagram, opened in a focused
popup with the shape title, parent context and **Back to parent** control. Shapes
with details show a clickable, keyboard-accessible layers marker. Double-click
still edits the shape label.

Detail diagrams support further drill-downs, inherit the parent's project, and
remain available as ordinary canvases. Closing or pressing Escape saves pending
diagram changes first; save failures keep the popup and edits open. The parent
retains its selection and viewport. Removing a shape does not delete its detail
diagram; undo or restoring the shape reconnects it. Named versions and exports
remain snapshots of the individual diagram, not its linked detail canvases.

## Canvas Properties scrollbar correction

The Project dropdown now includes its padding and border within the available
panel width, removing the unnecessary horizontal scrollbar in Canvas Properties.
Long project names remain contained, and vertical scrolling is preserved.

## Think save confirmation without layout shift

The routine Saved message now sits at the lower-right of the editor, above the
formatting toolbar, without taking space in the note layout. Appearing and
disappearing no longer moves or resizes the writing canvas, and the message
does not intercept clicks. Save failures, conflicts and recovery warnings remain
prominent inline alerts.

## Spark card drag correction

The full loose Spark card is now draggable, not just its small grip. Buttons,
links and editing controls retain their normal interactions; the grip still
opens the theme chooser on click. Browser regression coverage now starts native
mouse drags from both the grip and card text and confirms persisted theme
membership, rather than relying only on scripted DOM drag events.

## Article-grounded Sparks and drag-to-theme

Discover's one-click Spark now reads the source article and saves a synopsis of
its argument, rather than reusing a title/feed description or relevance score.
Unreadable, blocked and thin sources produce an explicit retryable error.
Full source text up to 60,000 characters is considered; longer sources include
opening, middle and conclusion excerpts. Reading provenance is cached with the
article. Automatic grouping uses source arguments and fuller Spark/theme context,
and no longer groups solely by shared tags or 220-character openings. Existing
loose article Sparks are read when considered for grouping; unreadable ones stay
loose. Think-note sources supply their writing, not just the note title.
Chat's page-reading tool shares the bounded reader, preserves later reasoning
and conclusions, and explicitly labels partial coverage. Daily deep dives no
longer discard everything after the first 8,000 characters.

Loose Sparks have a drag grip: drop into a Growing or Developed theme to move
them. Targets highlight, saving and result messages are explicit, and failures
leave the Spark available for retry. Clicking the grip or using Add to theme
retains a keyboard/touch alternative. Theme membership and counts refresh after
the server confirms the move.

## Think note pop-out — 2026-10-14

Pop out opens the selected note in a separate content-only, read-only window,
suited to demo steps on another screen. It remains open when Think switches
notes or closes. Saved writing refreshes every five seconds without resetting
the scroll position; edits stay in Think. The launch requests a save of current
writing, uses the existing sign-in gate and reports blocked pop-ups. Load and
refresh failures are explicit, retaining the last loaded writing on refresh errors.

## Discover one-click sparks — 2026-10-14

Discover's Spark action saves the article title and existing synopsis directly,
preserving source linkage and taxonomy tags. No writing box is required. The
article description is used when no synopsis is available; title-only articles
remain capturable. Pending/saved states prevent repeated clicks, and failed
saves show an error with a retry. Manual spark composition elsewhere is unchanged.

## Same-tab Microsoft reauthentication — 2026-10-10

When silent renewal needs user interaction, reauthenticate through MSAL's
same-tab redirect flow instead of opening a separate popup window. Chat drafts
remain in session storage across the redirect; the sign-in callback bridge
completes the return to the original app route.

## Athena cross-project knowledge — 2026-10-09

Conversation projects focus the answer; they no longer fence off knowledge.
Automatic retrieval, Knowledge Base, Library and diagram searches can use
relevant material across all projects, including shared IMAGINE, Azure, M365
and Copilot references. Explicit search filters remain available. Athena must
attribute reference material and not confuse it with confirmed client decisions.
Project lookup honours the requested project; task queries and note filing retain
the conversation project as a default, not an enforced override.

## Discover Socials — 2026-10-09

Short drafts use one cohesive descriptive paragraph with a restrained,
source-grounded perspective in the user's style where space permits, not a
separate clipped observation. New claims, invented personal experience and
generic commentary are excluded from the generation instructions.

Discover's LinkedIn action is now Socials, with separate LinkedIn and shared
Bluesky/X drafts. Short copy reserves the original URL and paragraph breaks
within a conservative 280-character weighted budget. Over-limit edits cannot
be copied. Copy retains the existing Published workflow; nothing is posted
automatically. Email privacy checks remain in both draft prompts.

## Diagram properties — 2026-10-09

The Properties panel exposes diagram title, description and project separately
from selected shape/connector properties. Project assignment can be changed or
cleared explicitly, with save/load errors shown. The diagram's current project,
including No project, grounds its embedded Athena conversation on the next turn
instead of falling back to an older linked chat's project.

## Connector label text size — 2026-10-09

Connector labels now have Text size controls in Properties and the floating
Connector style menu (10–36px). Changes support undo/redo, automatic saving,
reopening and SVG/PNG exports. Older diagrams retain their 12px connector
labels until edited; connector line thickness remains independent.

## Purpose

This document captures decisions and scope changes made after the
initial spec (PERSONAL_KNOWLEDGE_HUB_v4.md) was baselined. Each
entry records what changed, why, and the impact on the build sequence
and roadmap. Pass this document to GHCP alongside the spec and roadmap
when starting each new build phase.

---

## Change 001 — Primary platform revised to PC via browser
**Date:** 2026-04-12
**Status:** Confirmed

### What changed
The primary user device is PC, accessed via a web browser. This applies
particularly to the initial usage period. Mac (personal projects) and
Android (mobile) are secondary devices.

### Why
The original spec assumed Mac as primary based on the development
environment. Clarified by the owner during the architecture review session.
PC is the primary daily driver, particularly during working hours when
the knowledge hub will be used most frequently to reference content,
manage tasks, and run AI queries.

### Impact on build sequence
The original build sequence was:

1. Backend
2. React Native (iOS and Android)
3. Raycast extension

The revised build sequence is:

1. Backend — in progress, nearly complete via GHCP
2. Web frontend — React + TypeScript, browser-based, PC and Mac
3. Raycast extension — Mac quick capture complement to web frontend
4. React Native — Android first, then iOS

### Impact on roadmap
Web frontend promoted from Tier 3 convenience to Tier 1 deliverable.
React Native demoted to Tier 2. Raycast extension remains Tier 2 but
is now the Mac companion to the web frontend rather than the primary
Mac interface.

### Technical notes
Web frontend should be React with TypeScript. This shares component
logic and patterns with React Native, making the eventual mobile build
faster. GHCP should build the web frontend as a separate project that
consumes the same backend API already being built.

The web frontend must work in a standard browser with no installation
required — this is the PC at work constraint. No Electron, no desktop
app wrapper for the initial build.

---

## Change 002 — Notes as a native content type
**Date:** 2026-04-12
**Status:** Confirmed, pending spec update

### What changed
Ad hoc notes added as a first-class native content type in the
knowledge hub. Notes are the only content type created directly inside
the app — everything else is pulled from an external source.

### Why
The knowledge hub currently aggregates external content only. Notes
fill the gap for thoughts, observations, and ideas captured in the
moment that do not belong in a task, a blog post draft, or a code
issue. They become RAG context, feed the knowledge graph, and can
be promoted to blog post drafts via the AI layer.

### Content type definition

```json
{
  "id": "note-<timestamp>-<random>",
  "type": "note",
  "title": null,
  "content": "Plain text or markdown content",
  "createdAt": "2026-04-12T10:00:00Z",
  "updatedAt": "2026-04-12T10:00:00Z",
  "tags": [],
  "linkedItems": [],
  "status": "active"
}
```

Notes are stored in PostgreSQL alongside other indexed content, not
in blob storage. They are indexed for full-text search immediately
on creation.

### Capture entry points
- Web frontend — simple text input, accessible from any screen
- Raycast extension — keyboard shortcut or voice via Whisper API
- React Native — native text input and voice capture
- Mobile share sheet — text shared from another app lands as a note

### Impact on roadmap
Notes added to Tier 1 web frontend build. Capture via Raycast and
React Native follows in their respective tiers.

---

## Change 003 — Image capture as a native content type
**Date:** 2026-04-12
**Status:** Confirmed, pending spec update

### What changed
Screenshots and images added as a first-class native content type.
Images are captured from the device camera roll, share sheet, or
direct upload and stored in Azure Blob Storage. OCR via Azure AI
Vision extracts text for search indexing.

### Why
Screenshots of slides, diagrams, whiteboards, UI, and other visual
content are a natural part of the knowledge capture workflow. Without
this, visual content either gets lost or requires a separate tool.
With it, the knowledge hub becomes a genuine capture tool rather than
a pure aggregator.

### Content type definition

```json
{
  "id": "img-<timestamp>-<random>",
  "type": "image",
  "title": null,
  "blobUrl": "https://mscloudblogs2026.blob.core.windows.net/kb-images/<id>",
  "ocrText": "Extracted text from image if available",
  "caption": "Optional user-supplied caption",
  "createdAt": "2026-04-12T10:00:00Z",
  "tags": [],
  "linkedItems": [],
  "source": "upload"
}
```

Images are stored in a dedicated `kb-images` container in Azure Blob
Storage, separate from CMS images. OCR text is stored in PostgreSQL
alongside the blob URL and is included in full-text search indexing.

### Capture entry points
- Web frontend — drag and drop or file picker, paste from clipboard
- Raycast extension — screenshot capture via shortcut
- React Native — camera roll access and share sheet
- Mobile share sheet — image shared from Photos or another app

### Notes
Blog post featured images are not affected. Those remain in the CMS
blob container and are managed via the CMS as before. This change
covers knowledge hub content images only.

Azure AI Vision for OCR is available against MSDN credits. Cost at
personal usage scale is negligible.

### Impact on roadmap
Image capture added to Tier 2 for web frontend (drag/drop/paste).
Raycast and React Native capture added to their respective tiers.
Backend image upload endpoint and OCR pipeline added to Tier 2
backend work.

---

## Change 004 — Work calendar integration confirmed as manual
**Date:** 2026-04-12
**Status:** Confirmed, documented separately

### What changed
Work calendar access via delegated Microsoft Graph API was tested
and failed. The employer's conditional access policies block access from
unmanaged devices. The integration is confirmed as manual import only.

### Detail
The manual import is served by the backend capture route
(`POST /api/capture/ibm-calendar` and `POST /api/capture/ibm-meetings`).

### Impact
The work calendar moved explicitly out of scope for automated sync.
Manual import via JSON paste remains the only viable path and is
documented as a defined workflow.

---

## Change 005 — Knowledge graph added to roadmap
**Date:** 2026-04-12
**Status:** Confirmed, documented in ROADMAP.md

### What changed
Knowledge graph added as a Tier 3 feature. Surfaces relationships
between content items — blog posts to commits, sessions to deliverables,
podcast episodes to show notes, thematically related content.

### Detail
See ROADMAP.md Tier 3 section for the full specification including
SQL schema, relationship types, build sequence, and reasoning for a
web companion graph visualisation rather than a mobile graph view.

### Impact
`relationships` table added to the PostgreSQL schema plan. No impact
on Tier 1 or Tier 2 build.

---

## Pending decisions

| Decision | Impact | Owner |
|---|---|---|
| Podcast platform migration | Must resolve before Tier 2 podcast integration | Owner |
| Sync frequency per source | Required before building sync scheduler | Owner + GHCP |
| Data retention policy | Required before finalising PostgreSQL schema | Owner |
| Write action confirmation UI pattern | Required before building AI write capabilities | Owner + GHCP |
| RAG retrieval scoring model | Required before building dynamic context layer | GHCP |

---

## Document history

| Version | Date | Changes |
|---|---|---|
| 1.0 | 2026-04-12 | Initial change log — changes 001 to 005 |
