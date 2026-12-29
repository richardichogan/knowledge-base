# Handoff: diagram parity work (Visio / Lucid / draw.io)

Start here if you are picking this work up in a new session (for example on the Mac).

## Where the work is

- Branch: `richardichogan-diagram-ai-build-style` on `origin` (merged to `main` and deployed).
- Production runs backend `imagine-demo-sandbox-api:v448` built from `main` at the 2026-12-29 hosting move, so everything below up to that commit is live. Hosting details: `docs/handoff/hosting-move.md`.

```bash
git fetch origin
git switch richardichogan-diagram-ai-build-style   # creates a local tracking branch if needed
cd knowledge-hub-backend && npm ci && cd ../knowledge-hub-web && npm ci   # Node 22
```

## Goal and owner decisions (settled; do not reopen)

The owner's use cases are **architecture, processes, brainstorming and meeting whiteboards**. In scope:

1. Import: **draw.io first, then Visio** (Lucid out of scope).
2. Shape libraries and templates.
3. Pages, layers, locking and minimap.
4. One-click tidy and layout tools, following the owner's layout rules: alignment, consistent sizes, equal spacing (shapes, lines and inner cards), symmetry, logical flow, inner cards scaled to their container.
5. PDF, PowerPoint and embedded diagrams.
6. Athena edits diagrams as **proposed changes the owner approves** (reviewed change cards, like Brainstorm).
7. Meeting whiteboard as a **separate Whiteboard content type**.

Out of scope: data-linked shapes, rulers/exact geometry tools, comments/sharing/co-editing, Lucid import.

## Done (committed on the branch)

| Commit | Phase |
|---|---|
| `ea9a2915` | Athena proposes edits to the open diagram for review (Apply/Discard, revision-checked, one undoable change) |
| `150e4196` | Import draw.io and Visio files as new diagrams, with a summary of approximations |
| `adbd8e0c` | Pages, layers (show/hide/lock), shape locking, minimap |
| `f31d6948` | Library side tab: 725 searchable Microsoft icons, saved shapes, page templates (migration `278_diagram_library.sql`); Athena can search and insert them |
| `cf2b639b` | One-click Tidy (page or selection, layout style, optional restyle), Same size; Athena's relayout uses the same engine |
| `614812c0` | PDF (one page per diagram page, raster), PowerPoint (one picture slide per page), PNG 1×/2×/3×, export current page / selection / all pages |
| follow-up | Tidy makes sibling cards one size even without restyle; relayout test updated for the Tidy engine |

## Verification state

- Both apps pass `tsc --noEmit` (plus backend `tsconfig.proofs.json`), source-boundary and prompt-guidance checks.
- Affected isolated tests pass: backend `diagram-import`, `diagram-layout`, `asset-tools`; web `diagramDrawio`, `diagramPages`.
- **Not done:** full suites, production builds, release manifest, and any browser check (PDF/PPTX output, Tidy, Library, import UI). Browser work needs the owner's permission; desktop only.
- **Migration 278 is not applied anywhere.** Local development against shared production data skips migrations, so the Library's saved shapes/templates will fail locally until a deploy applies 278 (`DATABASE_MIGRATION_MODE=apply` in the same revision update).

## Open decisions (ask the owner; do not decide)

1. **Diagram block in notes: built** (slash menu "Diagram: name", live picture, optional page, click opens the diagram, Athena reads it via `read_diagram`, Word export as a picture). Unverified in a browser.
   - **Page links built**: a shape can open another page (toolbar link control, badge on the shape, Athena `linkPage`). Unverified in a browser.
2. **Whiteboard: built** as a diagram type (`whiteboard`, New menu entry and type switch). Pen tool (stylus draws, finger pans, mouse selects) saves `stroke` shapes; sticky note button; shapes and connectors as usual. Athena can create/switch to whiteboards and sees strokes as count and bounds only (ink is not readable). Strokes render in SVG/PNG/PDF/PPTX export (via SVG); draw.io export of strokes is not handled. Unverified in a browser.

Also outstanding: the diagram style-consistency check is still blocked.

## Rules to keep (see `.github/copilot-instructions.md`)

- Ask before any design or placement decision; follow `DESIGN.md` for all UI.
- Every feature must be readable and (where sensible) editable by Athena through typed, revision-checked tools.
- No hard-coded prompt wording: seed guidance via migration.
- No test suites during development; only affected tests before a requested push; full suites only for a requested deployment.
- Never deploy without an explicit instruction. Deploy order: backend (applies migrations) then frontend; follow the runbook and `docs/operations.md` release evidence steps.
