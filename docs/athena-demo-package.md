# Athena demo package: contract for scripted application demos

This is the contract for building a narrated, synchronized application demo for
**any web application** and importing it into Athena. A coding agent working in
the application's own repository reads the application's source code and produces
a **demo package**. Athena imports that package as a new Think **Script** note,
and Athena Desktop plays the walkthrough on a separate demo display, in step
with the teleprompter. Desktop moves a visible cursor; points and hovers; opens
pages, tabs and panels; types and chooses declared values; and clicks only the
buttons the manifest declares. The presenter makes no clicks.

The contract is versioned: `athena-demo-manifest/1` and `athena-demo-plan/1`.
Athena rejects structurally invalid packages before creating a note. Source-code
checks, narration quality and live application behaviour still require the
authoring agent's review and a rehearsal; the import validator cannot prove them.
The validator in `knowledge-hub-backend/src/utils/scriptDemoPackage.ts` is the
source of truth for the machine-checked package fields and limits.

The Turnaround and Workforce walkthroughs described in
[presentation-walkthroughs.md](presentation-walkthroughs.md) are separate and
unchanged. They do not use this package format.

## What the agent produces

1. **A way to find every element the demo uses.** Either give the element a
   stable `data-demo-id` attribute or, when the application must not be changed,
   locate it by its visible text (see *Text locators*). Markers are the only
   change allowed in the application. Do not change behaviour, styling, data or
   routing.
2. **A zip file**, `<app-id>.athena-demo.zip`, containing exactly three files at
   its root:

| File | Purpose |
| --- | --- |
| `manifest.json` | The application: its origin, routes and demo targets |
| `script.md` | The spoken narration, split into sections |
| `plan.json` | Each section's non-spoken presenter directions and its ordered walkthrough actions, with exact cue phrases |

There must be no folders, duplicate entries, other files or `__MACOSX` entries.
Both the zip and the unzipped total must be at most 1,000,000 bytes. All files are
UTF-8 JSON or Markdown. `manifest.json` and `plan.json` each have a separate
200,000-character limit; `script.md` has a 300,000-character limit.

## What the other Copilot window needs

- The target application's source repository and its applicable instructions.
- The audience, desired narration length, selected user workflow and final ask.
  Obtain real figures and their sources from the presenter or material actually
  read; do not infer business evidence from sample data.
- The exact application origin, startup instructions, sign-in requirements and
  stable records already available for the demonstration. Keep credentials and
  access tokens out of all three package files.
- The actual routes, components, event handlers and search/filter behaviour.
  Trace every proposed click, choice or typed value. Anything that persists data
  or triggers a job, approval or other business action must be a `button` target
  or a `setup` step that the presenter has agreed to (see *Buttons, choices and
  setup*).
- Access to an approved running instance for checking markers, if available.
  If not, report the unverified routes and targets rather than claiming success.

No application name is needed by Athena in advance: derive it in the target
repository and put it in `manifest.app`.

### Playback prerequisites and current availability

The target application must be reachable from the PC running Athena Desktop.
`localhost` means that PC, not the machine where the package was authored.
Playback requires a presenter display, a separate prompter display and a third
demo display, plus the paired Stream Deck for Play in the installed app.
Sign-in is manual. The runner permits same-origin pages and Athena's existing
Microsoft sign-in hosts; other external identity-provider flows are not
implemented by this contract. Report such a flow as a compatibility blocker.

`button` and `choose` targets, text locators and `setup` need a Desktop release
that advertises `appDemoControls`. With an older release, Athena presents the
script without the demo and asks the presenter to update Desktop. Notes need the
same release; an older release plays the demo without them.

The Athena-side implementation is prepared in source, not a claim of deployed
availability. Import/storage require the matching backend and frontend, and
playback requires a Desktop release advertising `scriptAppDemo`. The new
`notes.demo_manifest` column must exist before that backend is used. **Do not
deploy, apply migrations or start this backend to validate this handoff:** backend
startup automatically runs migrations. Package authoring needs none of those
actions, and this document grants no permission to perform them.

## How it is imported and played

1. In Think, open any Script note. Select **Import demo package** in the Script
   toolbar, next to the demo icon, and choose the zip. A **new** Script note is
   created in the current note's workstream and opened. The current note is not
   changed. Importing the same package again creates another note.
2. The manifest is stored with the new note and cannot be edited afterwards, by
   you or by Athena. To change routes or targets, change the application, then
   generate and import a new package.
3. Narration, presenter directions and cue phrases are normal Script content.
   Edit them in the editor or ask Athena. Athena can read the manifest and read
   or replace each section's walkthrough actions and notes. Actions may use only
   the imported routes and targets.
4. In Athena Desktop, choose the output and demo displays in **Presentation**.
   Then use **Open <app name> demo** from the Script toolbar or the presenter. The
   demo window opens the manifest's start route and waits for its ready target.
   If the manifest has `setup`, it runs next, behind a cover (see *Setup*). The
   demo then stays paused. Start playback the same way as the existing
   walkthroughs. In the installed Desktop, that means Play on the paired Stream
   Deck.
5. Each action runs when the teleprompter's reading position reaches its cue
   phrase. An action's `note` appears as a caption on the demo display. A missing
   or changed target pauses playback and shows the actual error. Athena never
   substitutes a different element. **Stop & reset** reopens the demo, which runs
   its setup again.

## manifest.json

```json
{
  "schema": "athena-demo-manifest/1",
  "app": { "id": "acme-orders", "name": "Acme Orders", "origin": "http://localhost:5173" },
  "start": { "route": "home" },
  "routes": [
    { "id": "home", "label": "Home", "path": "/", "ready": "home-summary" },
    { "id": "orders", "label": "Open orders", "path": "/orders?view=open", "ready": "orders-table" },
    { "id": "order-1001", "label": "Order 1001", "path": "/orders/1001", "ready": "order-header" }
  ],
  "targets": [
    { "id": "nav-orders", "label": "Orders link", "kind": "link", "to": "orders", "description": "Orders item in the left navigation" },
    { "id": "home-summary", "label": "Summary tiles", "kind": "point", "route": "home", "description": "The four KPI tiles at the top of Home" },
    { "id": "orders-table", "label": "Orders table", "kind": "point", "route": "orders", "description": "Open orders grid" },
    { "id": "orders-tab-late", "label": "Late tab", "kind": "tab", "route": "orders", "description": "Tab filtering the grid to late orders" },
    { "id": "late-badge-help", "label": "Late badge tooltip", "kind": "hover", "route": "orders", "description": "Info icon explaining the late badge" },
    { "id": "orders-search", "label": "Search orders", "kind": "search", "route": "orders", "values": ["Contoso", ""], "description": "Free-text search box above the grid" },
    { "id": "order-1001-link", "label": "Order 1001", "kind": "link", "route": "orders", "to": "order-1001", "description": "Order number link in the first row" },
    { "id": "order-header", "label": "Order header", "kind": "point", "route": "order-1001", "description": "Order number, customer and status" },
    { "id": "order-history", "label": "History expander", "kind": "disclosure", "route": "order-1001", "description": "Collapsed change-history panel" },
    { "id": "whats-new-close", "label": "Close What's new", "kind": "dismiss", "route": "home", "description": "Close button on the What's new banner" }
  ]
}
```

### Fields

| Field | Rule |
| --- | --- |
| `schema` | Exactly `"athena-demo-manifest/1"`. |
| `app.id` | Identifier (see *Identifiers*). It also names the zip. |
| `app.name` | 1–80 characters. Appears in button labels such as **Open Acme Orders demo**. |
| `app.origin` | Exact origin, with no path or trailing slash: `http://localhost:<port>`, `http://127.0.0.1:<port>` or `https://<host>[:<port>]`. Desktop asks the presenter to approve an HTTPS origin the first time it is opened, and remembers the choice. Remove an approval under **Approved demo addresses** in Presentation. Local origins need no approval. Any other origin is rejected. |
| `start.route` | The `id` of the route the demo window opens first and returns to on Stop & reset. |
| `routes` | 1–50 routes. Each has an `id`; a `label` of 1–120 characters; and a `path` that starts with `/`, is at most 500 characters, and has no `//` prefix, `#` fragment or origin. Each also has a `ready` field: the id of a target that must be visible before the route counts as loaded. |
| `targets` | 1–300 targets. Each has an `id` equal to the element's `data-demo-id` (or, with `text`, any unique name); a `label` of 1–120 characters; a `kind` (see *Target kinds*); and a `description` of 1–500 characters saying what the element shows and, for a `button`, what its click changes. `route` is optional: it is the route id where the target appears. Omit it only for elements present on every route, such as the main navigation. `gone` is reserved and cannot be an id. |
| `to` | Required for `link` targets: the route id the link opens. A `button` target has exactly one of `to` (the route its click opens) or `after`. No other kind may have `to`. |
| `after` | `button` targets only. The id of the target the click reveals on the same page, such as a dialog's content, or `"gone"` when the click removes or hides the button itself. It cannot be the button's own id or a target on another route. |
| `doneWhen` | Optional, `button` targets with `after` only. The id of another target on the same page that is visible only once the click's result has already happened, such as a "Plan approved" banner. When it is on screen, Desktop points at it instead of clicking (see *Buttons, choices and setup*). |
| `values` | Required for `search` and `choose` targets, and allowed only on them: the 1–20 exact strings the demo may type or choose, with no repeats. Each is at most 100 characters. For `search`, `""` means clear the field. For `choose`, each value is an option's exact visible text. |
| `text`, `within`, `withinLabel`, `inDialog`, `first` | Optional on any target. They find the element by its text instead of a `data-demo-id` (see *Text locators*). |
| `setup` | Optional, top level: 1–24 actions run each time the demo window opens, before playback (see *Setup*). |

Every object in `manifest.json` and `plan.json` may contain only the fields
listed in this document. The validator rejects any other field.

Identifiers (`app.id` and route and target `id`s) match `^[a-z0-9][a-z0-9-]{0,63}$`,
which means lowercase letters, digits and hyphens. Route ids and target ids must
each be unique. Every referenced id must exist.

### Route matching

A page is on a route when its pathname equals the route's pathname. Every query
parameter written in the route's `path` must also have that value. Extra query
parameters are ignored, so a tab that adds `?tab=late` stays on the same route.
A route's `path` is the concrete page shown in the demo, such as
`/orders/1001`. There are no wildcard or parameterized routes. Choose the
specific records to show and give each detail page its own route.

### Target kinds

Desktop enforces these interaction rules whatever the manifest says. Choose the
kind that matches the element.

| Kind | Element requirements | What the demo does |
| --- | --- | --- |
| `point` | Any visible element. | Scrolls it to the centre of the screen and moves the demo cursor to it. It never clicks. |
| `hover` | Any visible element that shows a tooltip or popover on hover. | Scrolls to it and hovers the mouse over it. It never clicks. |
| `link` | An `<a href>` (the marked element or its closest anchor) on the same origin. Its href must match the `to` route. | Clicks the link, then confirms that the `to` route is reached and its ready target is visible. |
| `tab` | An enabled element with `role="tab"`. A button associated with a form must be `type="button"`. | Clicks it unless `aria-selected="true"`, then confirms it is selected. The pathname must not change. |
| `disclosure` | An enabled `<button aria-expanded>` or a `<summary>`. A button associated with a form must be `type="button"`. | Opens it if closed, then confirms it is open. It never closes an open disclosure. The pathname must not change. |
| `dismiss` | An enabled `<button type="button">` outside any `<form>` and with no form association, such as a close or "x" button on a banner, dialog or panel. | Clicks it, then confirms that it disappears. The pathname must not change. |
| `search` | A text or search `<input>` (`type="text"`, `type="search"`, or `role="searchbox"`) that is not disabled or read-only. | `inspect` points at it. `type` focuses it, clears it and types one of the declared `values`. The demo never presses Enter and never submits a form. |
| `button` | An enabled `<button>`, or an element with `role="button"` or `role="menuitem"`. A `<button>` associated with a form must be `type="button"`. | Clicks it and confirms the declared result: the `to` route loads and shows its ready target; the `after` target appears; or, for `"gone"`, the button disappears or fewer elements match it. Desktop waits while the button is disabled. If the button's `doneWhen` target is already on screen, Desktop points at that instead and clicks nothing. **The click can change the application's data.** |
| `choose` | A custom dropdown: an element with `role="combobox"` or `aria-haspopup`, a `<button>`, or a container holding one. Its options have `role="option"`. A native `<select>` is rejected because Desktop cannot open it. | `inspect` points at it. `type` opens it, clicks the option whose visible text is exactly the declared value, and confirms that the dropdown then shows that value. If it already shows the value, nothing is clicked. |

The runner sends only these interactions. It never presses Enter and never clicks
a button that would submit or reset a form. Only `button` targets and `setup`
steps may change data, and only as agreed with the presenter (see *Buttons,
choices and setup*). Every other target must leave the application's data as it
is. Element kinds are not proof that application event handlers are read-only: a
tab, link, choice or search change can still invoke arbitrary application code.
The authoring agent must check those handlers; declaring a kind does not make
them safe. Do not place another interactive control inside the marked click
area.

### Marking elements

```tsx
<section data-demo-id="home-summary">…</section>
<a href="/orders?view=open" data-demo-id="nav-orders">Orders</a>
<button role="tab" aria-selected={late} data-demo-id="orders-tab-late">Late</button>
<input type="search" data-demo-id="orders-search" … />
```

- Each `data-demo-id` value must be unique on the page whenever the demo needs it.
  Desktop uses the first visible match.
- Put the marker on the element that satisfies the kind's requirements, or, for
  `link`, on an element inside the anchor.
- Markers must be present in the build the demo runs against, which may be a
  development server. Do not gate them behind feature flags that differ between
  rehearsal and recording.
- Mark elements that are visible when they are needed. A `point` target that is
  taller than half the screen is pointed at by its first heading.

### Text locators

When the application cannot be changed, find a target by its text instead of a
marker. Give it `text`, at most one scope and, if needed, `first`:

| Field | Rule |
| --- | --- |
| `text` | 1–200 characters. It matches a control whose accessible name contains the text (its own text, `aria-label`, `aria-labelledby`, `<label>`, an input's placeholder or an input button's value), or an element whose own visible text is exactly the text. Matching is case-sensitive; runs of whitespace count as one space. |
| `within` | Search only inside the first visible element with this `data-demo-id`. It need not be a declared target. |
| `withinLabel` | Search only inside the first visible element whose `aria-label` is exactly this text (1–120 characters). |
| `inDialog` | `true`: search only inside the open dialog (`role="dialog"` or `role="alertdialog"`, `<dialog open>` or `aria-modal="true"`). If several are open, the last innermost one is used. |
| `first` | `true`: when the text matches several elements, use the first in page order. Without it, several matches pause the demo with an error. |

Scopes and `first` need `text`. If the scope is not on screen, the target is not
found. Desktop also applies these rules:

- Only visible elements count. Hidden and `aria-hidden="true"` content, such as
  a closed tooltip, never matches.
- Text inside a control, such as a heading inside a clickable tile, resolves to
  that control. For `point` and `hover` targets, text outside any control can
  match too; for other kinds it cannot.
- For `button` and `choose` targets, an enabled match is preferred over a
  disabled one.
- A wording change in the application breaks a text locator. Prefer markers in
  applications you can change.

### Buttons, choices and setup

`button` targets and `setup` steps can change the application's data, for
example an approval, a reset or a new run. Use them only for clicks the presenter
has agreed to. Trace each click's handler, say in the target's `description` what
it changes, and note whether other users of the same application instance will
see the change. Do not declare clicks that send messages or email outside the
application, spend money, delete real records, or change permissions or
settings.

At each cue, Desktop:

1. waits up to 10 seconds for the element to be visible, enabled, still and
   uncovered (it moves the pointer aside when a tooltip covers it), then pauses
   with the actual problem;
2. moves the demo cursor to the element and shows the action's note, if any;
3. clicks, then waits up to 10 seconds for the declared result (15 seconds for a
   button's `after` or `"gone"`) before pausing with an error.

Write each `button` so that its result can be confirmed. Give `to` when the click
opens another route; `after` with the target that appears when it opens a dialog
or panel; and `"gone"` when the button disappears, or when one of several
identical buttons is used up, such as the first **Approve** in a list.

#### One-way clicks

Some clicks cannot be undone without resetting the application, such as an
approval or a status change. Prefer a `setup` reset so that every run starts
from the same state. When the application has no reset the demo can use, give
the button `doneWhen`: a target that is visible only after the result has
already happened, on the same page. Before each search for the button, and again
just before clicking it, Desktop checks for that target. If it is on screen, it
points at it, shows the action's note and moves on without clicking. A later
rehearsal therefore shows the finished state instead of stopping because the
button has gone.

```json
{ "id": "approve-next", "label": "Approve", "kind": "button", "route": "review", "after": "gone", "doneWhen": "plan-ready", "text": "Approve", "within": "approval-list", "first": true, "description": "Records an approval for the first pending reviewer; every user of this instance sees it." },
{ "id": "plan-ready", "label": "Plan ready", "kind": "point", "route": "review", "text": "Plan ready for execution", "description": "Banner shown once every reviewer has approved" }
```

`doneWhen` must name a different declared target on the button's page and
cannot be `"gone"`. Choose a target that cannot appear before the click's result
has happened: if it is on screen too early, the click is skipped.

### Setup

`setup` holds 1–24 `navigate`, `inspect` or `type` actions without phrases or
notes, such as opening a reset dialog and confirming it. The same route
simulation checks them from `start.route`. Each time the demo window opens, and
on every **Stop & reset**, Desktop:

1. loads the start route and waits for its ready target;
2. covers the window with "Preparing the <app name> demo…" (the start page can
   show briefly first);
3. runs the steps behind the cover, without the cursor or notes, allowing 60
   seconds to find each element and 120 seconds for a button's `after` or
   `"gone"` result;
4. reloads the start route, which removes the cover.

If a step fails, the window closes and the error says why; nothing plays. The
presenter's account in the demo window must have permission for every step.

```json
"targets": [
  { "id": "reset-open", "label": "Reset data", "kind": "button", "after": "reset-confirm", "text": "Reset data", "within": "run-panel", "description": "Opens the reset dialog. Changes nothing by itself." },
  { "id": "reset-confirm", "label": "Confirm reset", "kind": "button", "after": "reset-done", "text": "Confirm reset", "inDialog": true, "description": "Clears approvals and tasks for every user of this instance." },
  { "id": "reset-done", "label": "Reset finished", "kind": "point", "text": "New run started", "inDialog": true, "description": "Confirmation shown when the reset completes" },
  { "id": "region-filter", "label": "Region", "kind": "choose", "route": "orders", "values": ["North", "South"], "text": "Region", "within": "orders-filters", "description": "Region dropdown above the grid" }
],
"setup": [
  { "action": "inspect", "target": "reset-open" },
  { "action": "inspect", "target": "reset-confirm" }
]
```

## script.md

```markdown
## Opening

Take a planner called Sam. It's Monday morning and she has forty orders that
might ship late, and no idea which ones matter.

## Finding late orders

Let's open the orders list. Everything that's at risk sits under the late tab.
```

- The file contains only `## ` section headings and the spoken paragraphs beneath
  them. 1–60 sections. Each section has a heading of 1–200 characters and at least
  one paragraph.
- Paragraphs are separated by a blank line. Lines within a paragraph are joined
  with a space. Each paragraph is at most 4,000 characters. The whole file is at
  most 300,000 characters.
- Plain text only. The validator rejects any line that starts with `#` or `###`,
  a list marker (`-`, `*`, `+`, `1.`), `>`, `|`, a code fence or an HTML tag. It
  also rejects Markdown links and images. Headings are editor-only and never
  spoken. Every paragraph is read aloud by the teleprompter.
- Do not put directions, stage notes or placeholders in `script.md`. They belong
  in `plan.json`.

### Script rules

Generated narration must follow Athena's script rules. The source of truth is
`SCRIPT_WRITING_RULES` in
`knowledge-hub-backend/src/utils/presentationPlaybook.ts`. They are copied
verbatim here:

> SCRIPT ADVICE. When writing, reviewing or advising on any spoken script (presentation, podcast, video or training), never recommend or apply short-sentence, one-breath or one-idea-per-sentence rules, even as general good practice; recommend natural conversational prose with varied sentence length, checked by reading it aloud. When the script or question concerns one of his projects or workstreams, retrieve and read its source material and base the advice, examples and wording on it rather than a generic example from another subject. If its sources were not retrieved, say so instead of implying the advice draws on them.
>
> SCRIPT RULES. These govern any script he will speak, because the audience hears it once. Start with his stated purpose, audience, length, outline and exclusions; preserve them. Do not turn training into a sales pitch or add a demonstration unless he asks for one. Apply these rules whenever you write a script, add or rewrite a section, or review one. For a targeted edit, change only what he asked for and leave the structure and the rest of the wording alone. The format structure below applies only when he has not supplied an outline. If he gives a length, allow about 140 words a minute and stay inside it.
>
> STRUCTURE BY FORMAT. Identify the format from his brief. Where he has supplied an outline, it wins; otherwise use the matching shape.
> - Presentation: answer first (Minto's pyramid principle). Give the conclusion within the first minute, then support it with no more than three main arguments. Where persuasion matters, move between how things are now and what they could be, so the audience feels the gap before you close it.
> - Podcast: a hook in the first thirty seconds that gives a reason to stay, a clear promise of what the episode covers, then one through-line so it never feels like a list of items. Write the opening, transitions and close in full; keep the middle conversational.
> - Training: the goal is changed behaviour, not interest. Open with an objective phrased as something people will be able to do, connect it to what they already know, then follow show it, let them do it, explain why it worked. Keep any explanation block to ten to fifteen minutes before an exercise or question, ask people to recall rather than re-presenting content, and end with how they will apply it. Exercises carry the session; explanation wraps around them.
> - Persuasive pitch, only when persuasion is the purpose and no other shape fits: establish the situation and stakes, state the problem and response, support the response with evidence, then close with implications or a next step when one is needed. A story, statistic or call to action is not mandatory; include it only when it serves the brief and is supported.
> In every format, tell listeners where they are ("three things; here's the second"), give each section a clear landing before moving on, and return to the core message at those landings rather than summarising each section. Every section opens with spoken words: never write a heading-only section break, part divider or title card, because a section with nothing to say cannot carry a slide. Put a part or chapter name in the heading of the first section that speaks it.
>
> WRITTEN TO BE HEARD.
> - Write natural, conversational prose with contractions and everyday words. Let connected thoughts flow; vary sentence and paragraph length to suit the meaning. Do not impose a one-breath limit, split every thought into its own sentence, or make each sentence a separate line. A short sentence is useful when it earns emphasis, not as the default.
> - Read the script aloud and revise anything that sounds clipped, repetitive or like written notes being read to an audience.
> - Show it before you name it. A person doing something, a time, an amount or an object comes before any principle; a specific figure or a named scenario from his sources holds attention better than "organisations often struggle with". Introduce one new term at a time, by what it does, for whom and with what result.
> - Move forward with "but" and "so", never "and also". Each point follows from the last, and each section ends on a line that makes the next one necessary.
> - Take a position. Speak to the audience as "you": they are the ones who act and he is their guide. Use "I" for what he thinks and what he is asking for.
> - Keep lists, product names and numbers easy to follow, but do not impose a fixed cap per sentence or cut useful detail just to shorten a line. Put figures in context and explain what they mean; round them only when exact precision is not important.
> - Leave out brochure and stock AI wording: unlock, seamless, leverage, streamline, journey, empower, robust, holistic, game-changer, landscape, cutting-edge, pivotal, "the real question", "here's the thing", "in today's world", "this is where X comes in". Leave out set-up-and-reveal fragments ("The result?"), closers that sum up what was just said, and unnamed sources ("studies show"). Use a "not this, but that" turn at most once in a script.
>
> SOURCE PREPARATION. Before a new script or substantial rewrite about a named workstream, inspect the current script and supplied outline, read the current workstream record, and retrieve and read relevant source material. For work projects, use both the knowledge base and ICA sources when available and relevant. A project name, source title or link is not evidence; do not claim to have read material until its contents were retrieved.
>
> NOTHING INVENTED. Figures, names and quotes come from his material or from a source you have actually read. Do not present an invented scenario as a real client outcome. If a hypothetical scenario is useful, make that clear naturally in the scenario itself rather than adding a disclaimer about it. Never estimate a figure or put a placeholder into spoken text.
>
> BEFORE YOU DELIVER, check the script against his brief: purpose, audience, structure, required content, exclusions, evidence and length. Read it aloud for flow: anywhere a reader would stumble, a listener would struggle, so rewrite it. For a presentation, a final pass against simple, unexpected, concrete, credible, emotional and story (the Heaths' SUCCESs checklist) is useful. Mention only material gaps that remain.
>
> THE VOICE, shown on an unrelated subject (an illustration only: never reuse it). Written: "Delays in the discharge process result in beds remaining occupied for longer than is clinically necessary." Spoken: "Take Mrs Patel. She's well enough to go home on Tuesday, and she knows it, because the doctor told her at breakfast. She leaves on Friday. In between, nobody's treating her. She's waiting for somebody to sign a form."

In this context, "he" is the presenter. If the source code and the conversation
do not provide a real figure, story or name, ask the presenter. Never invent one.

## plan.json

```json
{
  "schema": "athena-demo-plan/1",
  "app": "acme-orders",
  "title": "Acme Orders: finding late orders",
  "sections": [
    { "title": "Opening", "directions": "Camera only. Demo stays on Home.", "actions": [] },
    { "title": "Finding late orders", "directions": "Wait for the grid to load before speaking.",
      "actions": [
        { "action": "inspect", "target": "nav-orders", "phrase": "open the orders list" },
        { "action": "inspect", "target": "orders-tab-late", "phrase": "under the late tab", "note": "Late orders only" },
        { "action": "type", "target": "orders-search", "value": "Contoso", "phrase": "under the late tab" }
      ] }
  ]
}
```

| Field | Rule |
| --- | --- |
| `schema` | Exactly `"athena-demo-plan/1"`. |
| `app` | Must equal `manifest.app.id`. |
| `title` | The new note's title, 1–200 characters. |
| `sections` | Same number and order as the `##` sections in `script.md`. Each `title` must equal its heading exactly. |
| `directions` | Optional. Non-spoken presenter directions, at most 4,000 characters. Stored in the section's **Presenter directions (not spoken)** field. |
| `actions` | 0–24 per section, at most 96 in total. A section with no actions leaves the demo display as it is. |

### Actions

| Action | Fields | Meaning |
| --- | --- | --- |
| `navigate` | `route` | Opens the route directly, like typing its address, and waits for its ready target. To show a click instead, use `inspect` on a `link` or `button` target. |
| `inspect` | `target` | Performs the target kind's behaviour from the table above. |
| `type` | `target`, `value` | Only for `search` and `choose` targets. `value` must be one of the target's `values`. |

Every action has a `phrase`: the exact spoken words at which it runs.

Any action may also have a `note` of 1–200 characters: an on-screen caption for
the audience, never spoken. When the action runs, Desktop draws a ring around its
element and shows the note at the bottom of the demo display, or at the top when
the element is low on the screen. The ring goes once the element is clicked; the
note stays until the next action starts. Use notes for the point the audience
should take from the screen, not as a running commentary.

### Cue rules

- A phrase is 1–300 characters. It appears **exactly once**, in exactly one
  paragraph of its own section. Matching is case-sensitive and uses the exact
  characters, including punctuation.
- Actions are listed in narration order. A later action's phrase cannot start
  before an earlier one's in the same section. Several actions may share a phrase;
  they run in the order listed.
- Actions run when the teleprompter's reading position reaches the phrase, not
  when the presenter says it. Leave enough narration between visually busy
  actions. Use presenter directions for timing notes.

### Route sequence

The validator simulates the demo from `start.route` through every section in
order:

- `navigate` moves to its route.
- `inspect` on a `link` target, or on a `button` target with `to`, moves to that
  target's `to` route.
- Every other action leaves the route unchanged.
- An `inspect` or `type` target must be available on the current route: its
  `route` must equal the current route, or be omitted. So must the targets that
  a `button` reveals with `after` and names in `doneWhen`.
- `setup` is simulated on its own from `start.route`. The plan's simulation also
  starts at `start.route`, because Desktop reloads it after setup.

Write the plan so this simulation holds. For example, do not point at an order's
header before navigating to that order.

## Checklist before zipping

1. Every target can be found on its stated route in the running application:
   by its `data-demo-id`, or by exactly one text match (or the first, with
   `first`). Each element satisfies its kind's element requirements.
2. Every route's `ready` target is visible once that route has loaded with the
   demo data.
3. Every `link` target's href matches its `to` route's `path`.
4. Every `button` and `setup` click has been traced, its `description` says what
   it changes, and the presenter has agreed to it. Each button's `to` or `after`
   result is what the click actually produces, and any `doneWhen` target is
   visible only once that result has happened.
5. Every `choose` value is an option's exact visible text.
6. The section headings in `script.md` match `plan.json` exactly and in order.
7. Every phrase appears exactly once in its own section, and phrases follow
   narration order.
8. The route sequence simulation holds from `start.route`, for `setup` and for
   the plan.
9. The narration follows the script rules, and nothing in it is invented.
10. The zip contains exactly `manifest.json`, `script.md` and `plan.json` at its
    root.

After importing, rehearse the demo in Athena Desktop before recording, following
[presentation-walkthroughs.md](presentation-walkthroughs.md). Passing the import
validator is not proof that the application pages, data and timing work.
