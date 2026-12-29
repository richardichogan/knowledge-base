# Operations runbook

What is verified from repository code is marked **(code)**. Anything that needs the live Azure environment is marked **(cloud, not verified here)** and must be run as separate, explicitly permitted work. Never deploy or touch production without an explicit instruction.

## 1. Release identity

A release is the triple recorded at deploy time:

| Part | Where it comes from |
|---|---|
| Git commit on `main` | `git rev-parse HEAD` after the pre-deploy sync |
| Backend image | `imaginedemosandboxacr.azurecr.io/imagine-demo-sandbox-api:v<NN>` (increment the current tag) |
| Frontend | Vite emits `version.json` with a build ID, plus the commit when `ATHENA_RELEASE_SHA` is set for a release |

Record these in the deploy message. The backend has no version endpoint: `/health` returns only `status` and `timestamp` (code). Identify the running backend with
`az containerapp show --name imagine-demo-sandbox-api --resource-group rg-imagine-demo-sandbox --query "properties.template.containers[0].image" -o tsv`.
Identify applied schema with `SELECT filename, applied_at FROM applied_migrations ORDER BY filename`.

For a replacement, keep **one evidence record per operation and candidate**. Include
the accountable domain and release approver, source and previous compatible SHAs,
runtime and lockfiles, CI run, backend image digest and revision, served frontend
asset names and hashes, schema filenames, configuration changes (names only),
applicable client versions and artifact hashes. Attach redacted comparison, control,
recovery and delivery results. A tag or a successful build alone is not proof of
what is serving. [CI](../.github/workflows/ci.yml) checks changes; the
[manual release runbook](../.github/copilot-instructions.md#azure-deployment-runbook)
owns production targets. Provisioning is separate.

For a release, use a clean committed candidate. From the repo
root, set `$previous` to the **verified previous release commit** (not the
current branch tip). Only at the authorised release gate:

```powershell
$env:ATHENA_RELEASE_SHA = git rev-parse HEAD
try {
  npm --prefix .\knowledge-hub-web run build
  if ($LASTEXITCODE -ne 0) { throw 'Web build failed' }
  node .\scripts\release-manifest.mjs $previous --allow-migrations
  if ($LASTEXITCODE -ne 0) { throw 'Release evidence incomplete' }
} finally { Remove-Item Env:ATHENA_RELEASE_SHA -ErrorAction SilentlyContinue }
```

Keep the JSON output outside `dist` and the repository. It records both commits,
Node version, committed API/web lockfile hashes, schema and migration inventory,
approved migration filenames and SHA-256 digests, build ID and SHA-256 digests
of local web files. SQL changes are rejected unless `--allow-migrations` is
explicitly supplied for a migration-authorized release; that option accepts
only added, consecutively numbered migration files. Schema edits and changed
or deleted migrations remain rejected.
A dirty application tree, missing entry files or mismatched build stamp stops
collection. Match the
served `version.json` and asset hashes to this record after release. This is not
proof of the ACR image, live migration ledger, backup or rollback. Production
startup normally runs schema SQL even with identical files. **No-migration
releases require `DATABASE_MIGRATION_MODE=verify` on the new revision at
creation**, not in a subsequent update. Confirm the ledger verification log
and readiness. Never switch to `apply` to work around a verification failure.
For an explicitly authorized release with pending additive migrations, set
`DATABASE_MIGRATION_MODE=apply` in the same revision update that deploys its
image; verify migration completion in startup logs and the ledger.

### Release check matrix

Baseline source `9ae5882f3b7e32af25bafcc95888cea61f36d5fe`; counts below describe
the inventory after registration, **not** an executed release. Use Node 22 for
the API and web, Node 24 for Stream Deck, and the package lockfiles. Locally,
no suites during development, affected cases only
before an explicitly requested push, full suites and production builds only for an
explicit deployment. Browser work needs separate permission.

| Owner / context | Checks and limits |
|---|---|
| Engineering / repository root | Backend CI installs backend dependencies, checks `scripts/check-source-boundaries.mjs` and `scripts/check-prompt-guidance.mjs` (every registered prompt id has seeded wording, apart from the four owner-only settings) and runs `scripts/source-boundaries.test.mjs`, `scripts/isolated-test-files.test.mjs` and `scripts/release-manifest.test.mjs`. Browser CI owns `scripts/browser-viewports.test.mjs`. Root `npm run dev` starts services, not checks. |
| API / `knowledge-hub-backend` | `typecheck`, `build`, `lint:check`, `test:isolated` via npm. 138 direct files registered. Build context is this subtree only; the Dockerfile copies schema, migrations and publishing assets. Standard TypeScript checks exclude `scripts`; CI additionally checks `tsconfig.proofs.json` (all `scripts/**/*.ts` and their imports, without execution). |
| Web / `knowledge-hub-web` | Same four npm gates, with both backend and web dependencies. 90 registered files = 74 direct + 16 bundled. `run-diagram-metadata-tests.mjs` is an alternative entry, not additional coverage. Application `tsc` checks `src`; CI additionally checks `tests/tsconfig.json` (all TS/TSX tests and browser fixtures). |
| Browser / web fixtures | CI selects 10: navigation, discover, today, note-recovery, note-history, markdown-export, note-links, watchlists, chat, share-email. The other 23 modes are opt-in: people, think-save, panel-typography, project-pickers, watchlist-projects, sparks, podcast-prep, auth-session, auth-callback, note-popout, imagine-brief, diagram-theme, diagram, diagram-properties, diagram-drilldown, diagram-line-jumps, connections, think-search, note-copy, note-github, mural, mural-boards, diagram-appearance. Only chat may use a mobile viewport. Live sign-in is separate. |
| Desktop / `athena-desktop` | `npm run typecheck`, `npm test` (desktop, Daily Insights), `npm run test:elgato` (protocol, visuals); `test:navigation` needs a permitted interactive environment. Check installed-client compatibility separately. Packaging currently sets `win.signExecutable` and `verifyUpdateCodeSignature` false; signed-release instructions do not establish a signature. Do not change trust policy or publish an installer as part of a web deployment. |
| Stream Deck / `athena-streamdeck` | `npm run typecheck`, `npm test` builds the plugin and runs `test/runtime.test.mjs`; hardware pairing, revocation and older Desktop interoperability require device evidence. |
| Renderer / `screenshot-service` | `node --test slideFit.test.mjs` is a separate gate. Prove the image, browser runtime, capture bounds and cleanup separately; no claim from web tests. |
| Operations and integrations | `scripts/seed-projects.mjs`, backend non-test scripts for setup, backfills, migrations, taxonomy, storage, rescore/retag, publishing, Foundry and calendar are never auto-selected. Review each target, write set, authorisation, stop condition and recovery first. Fixture modules are helpers; evaluations and performance harnesses have independent approval and evidence rules. |

Report each run as **expected files / selected files / completed files** and
**cases passed / failed / skipped / cancelled / todo**, with reasons for every
omission. Separate top-level assertion scripts from individual `node:test` cases.
The runner uses Node's `test:summary` events alongside TAP, without forced exit.
It compares direct file summaries with the aggregate and requires one summary
per in-memory `node:test` bundle. Six direct and one bundled assertion scripts
are counted by successful process completion, not as individual cases. Direct
files have a five-minute timeout; bundles retain their 30-second timeout.
An interrupted or inconsistent batch fails the run and is excluded from the
confirmed counts. Treat missing evidence as **unverified**, not zero failures.
Compare declared cases with terminal reports, accounting for generated tests,
before signing off. The initial comparison found **1,213 backend and 13 web**
new or changed lint findings. Both non-regression checks now pass: 447
historical findings against 623 backend fingerprints and 20 against 41 web
fingerprints. Neither budget increased. The static graph checked 1,116
TypeScript files with 51 inherited cross-package private imports, no reverse
router imports and no detected runtime cycles. It does not prove dynamic
behaviour, test outcomes or a successful release.

**Source boundary register.** `node .\scripts\check-source-boundaries.mjs`
checks exact edges against `scripts/source-boundaries.txt`. The current scan
covers 1,167 TS/TSX sources. Its 47 exceptions are all cross-package imports;
there are no detected eager cycles, reverse router dependencies or router data
access. A `.query(...)` or `.connect()` call in `knowledge-hub-backend/src/routes/`
is reported as `router data access` and fails the check: routers translate HTTP
and call a domain operation, and the domain owns SQL and transactions. This covers
resolvable source imports, not installed packages, runtime IPC or assets.
The counts below group the same edges by target. They are retained dependencies,
not approvals for additional imports.

| Owner | Target modules and edge count | Why retained / condition for removal |
|---|---|---|
| Desktop and Stream Deck | `elgatoProtocol` (3) | Web presentation parsing, web bridge types and the plugin use the same protocol. Compare old/new installed clients and hardware commands before moving the contract. |
| Chat | `chatImages`, `demoBookends` (4) | Both chat and cards must parse saved replies identically. Require the same accepted and rejected payloads. |
| Script visuals | `scriptVisuals`, `visualDeck`, `scriptVisualJobs` (11) | Keep preview, scene validation and job results aligned; require saved visual and renderer round trips. |
| Application demos | `scriptDemo`, `scriptDemoPackage` (11) | Retain manifest and cue validation across import, editing and presentation until all supported versions round-trip. |
| Script editor and podcast | `scriptSections`, `scriptDirections`, `scriptAnnotations` (12) | Retain section IDs, spoken text, cues and directions through editor and presenter round trips. |
| Think persistence | `noteEditApplier`, `passageTagModel` (2) | One edit engine and tag protection for browser and worker; compare saved output, conflict and undo behaviour before extraction. |
| Library and integrations | `activity`, `contentItem`, `integrations` (4) | Preserve response types across API, Timeline and Integrations until a published contract replaces the source types. |

Retire an edge only when its last consumer has moved and the existing package
build contexts still work. Do not copy a second parser or widen the baseline.
The browser uses `features/autocue/presentationScript.ts` for runtime Desktop
parsers and `types/desktop.ts` for bridge types. A new direct import from a
card, hook or presenter must fail the boundary check.

**Domain ownership after the 2026-12 rebuild pass (local candidate, not deployed).**
Every backend router now only translates HTTP: the static check finds no
`.query(...)`, `.connect()` or transaction statement under `src/routes/`. The
SQL moved verbatim, with its transaction boundaries and post-commit side effects,
into domain modules: Jobs (`jobs/proposals.ts`, `jobs/devices.ts`, `jobs/store.ts`),
Chat (`ai/usageSummary.ts`, `ai/chatNoteLink.ts`, `ai/memoryFeedback.ts`), Knowledge
(`services/tagSuggestions.ts`, `taxonomyTags.ts`, `documentLibrary.ts`,
`navAttention.ts`, `connectionGraph.ts`, `certScores.ts`, `sourcesStatus.ts`,
`learning/sessions.ts`), Think (`services/noteList.ts`, `notePassages.ts`,
`noteExtractions.ts`, `noteGitHubResolution.ts`, `imageRecords.ts`,
`designs/designNoteIndexing.ts`, `build/specFromOutput.ts`), Work
(`services/taskOperations.ts`, `taskLinks.ts`, `taskNotes.ts`, `projectRecords.ts`,
`todayGitHubActivity.ts`) and Publishing (`services/discoverFeed.ts`,
`discoverFeedSources.ts`, `discoverScoring.ts`, `discoverPublishing.ts`,
`publishing/reconcile.ts`). Status codes, error envelopes and response shapes
are unchanged. Chat tool business operations moved out of `ai/chatTools.ts`
(2,586 → 1,496 lines) into `chatTaskTools.ts`, `chatKnowledgeTools.ts`,
`chatDraftTools.ts` and `chatWebTools.ts`; `chatTools.ts` keeps dispatch.
The Chat page delegates session state (`chat/useChatSessionList.ts`), spoken
replies (`chat/useChatSpeech.ts`), composer chips and notices, message
presentation and the reflection panel (`components/athena/Chat*.tsx`); turn
transport stays in `services/chatTurns.ts` and `athenaReplies.ts`. DOM,
classes and state transitions were moved, not redesigned. Evidence is
type-checking, lint ratchets and the boundary check; the runtime proofs listed
under R06–R11 have not been run for this candidate.

**Prompt wording lives only in settings.** Migrations 217–221 seed 249 further
feature-guidance rows (operations and knowledge 34, content 25, work and
design 70, publishing and creative 64, chat core 56), each guarded by
`WHERE NOT EXISTS` so existing or paused owner settings are never replaced.
For every moved prompt a throwaway comparison confirmed the composed prompt is
character-for-character identical once the seed is applied; model, token,
format and retry settings are unchanged. The ten former built-in fallbacks are
now empty: a read-only production check on 2026-12-18 found exactly one active
row for each, so the running service is unaffected. Code keeps only role
lines that are authority boundaries, untrusted-data wrappers, output and parser
contracts, enforced limits and tool schemas. `scripts/check-prompt-guidance.mjs`
fails when a registered id has no seeded wording; the four owner-only settings
(`owner-professional-profile`, `cfp-speaker-profile`, `chat-work-environment`,
`offering-name-rule`) are deliberately never written to a migration and each
has one active production row. Migrations 217–221 are not applied; they run at
the next backend start, so deploying this candidate applies them.

**Compatibility paths still in use.** Keep title-only chat markers for
unambiguous historical notes; the stable ID wins after a rename. Keep both
grouped Script cards and flat section bodies for editing. Keep
`publishing/legacyHistory.ts` while pre-ledger Discover and Jobs receipts may
still need reconciliation. An unconfirmed receipt is not authority to send.
Retain migration `verify` mode for compatible fallback images, and the two
client contracts in [Client assessments](#client-assessments) pending owner
decisions. None of these paths is a second live writer.

The earlier rebuild candidate run completed 136/136/136 backend files
(1,478 passed, 24 failed) and 89/89/89 web files (480 passed, 4 failed).
All eight backend and three web files implicated by that run then passed
focused reruns (72 and 61 cases respectively), without skips or cancellations.
These counts overlap the original runs; do not add them together. The updated
release candidate separately passed the migration proof (1/1), source-boundary,
selector and release-manifest checks (13/13). Use one
`--test-file=<name>` per isolated invocation. The one failed root check out
of 16 passed after the route guard was scoped to the three Chat functions
instead of including an unrelated desktop journey. That guard checks source,
not browser execution.

Desktop passed 15 core and 30 Elgato/visual cases. The shared deck parser
removes two redundant type assertions in both copies; its only emitted JS
difference is the equivalent shorthand `{ place }`. The affected 14 visual
cases passed again. Stream Deck builds the manifest's commands from the same
Desktop protocol as the plugin, using esbuild for TypeScript resolution.
Its packaged loopback check passed on Node 24, including the 80 to 82 px/s
change and reconnection without replay. No new Desktop installer, device
pairing, live send, owner edit, browser or renderer acceptance is implied.

Register specialists at executable entry points via `agents/index.ts`.
Tool definitions consume the registry without importing worker implementations.
Research requests and job control live in `work/chatResearchRequest.ts`;
`work/chatResearch.ts` executes the job. `ai/chatTurn.ts` coordinates the
turn, `ai/modelChoices.ts` resolves routing, and `ai/knowledgeMatches.ts`
owns ranked retrieval. The Plan editor and activity list belong to the
feature, not the page. Diagram drill-down receives the same editor component
from the parent, preserving nested save registration without a runtime cycle.

**Chat guidance migration:** migration 213 restores `chat-structured-reading`
and `chat-background-tasks` only when no guidance row exists for the feature.
The focused PGlite proof verifies exact defaults, repeat safety and preservation
of an existing paused custom setting. It does not overwrite customised
guidance; production confirmation is the migration startup log and a
read-only post-deploy check of the two stable setting IDs.

The initial broader no-emit survey, before the chat and People fixture fixes,
reported **349 backend diagnostics** (all
`scripts/**/*.test.ts` roots, strict NodeNext/ES2022, unchecked index and
exact optional property checks, library checks skipped) and **61 web
diagnostics** (`tests/tsconfig.json`). These are diagnostic counts, not
counts of failed cases or independent defects. Both proof projects now use
recursive includes. Keep these gates separate from execution under `tsx`:
neither a passing compiler nor a passing runtime proves the other. The repaired
projects originally compiled without diagnostics with 136 backend and 88
web registered TypeScript files. The current registration covers 137 backend
and 89 web TypeScript files, plus one JavaScript file per package.
The earlier web survey also included 32 browser fixtures.
These are source files, not journeys. `scripts/browser-fixtures.mjs` maps 33
modes to 24 distinct HTML pages because some journeys share a page. Five
pages are explicitly manual: `athena-motion.html`, `atlas.html`,
`auth-redirect.html`, `script-visuals.html` and `spelling-menu.html`.
Registration and compilation do not establish that a browser ran.
The backend scripts include another 37 TS files (174 total). This is not permission
to run data maintenance. `seed-cert-programme.ts` now reports retirement
without connecting. Both historical tag-collapse scripts reference the retired
`cert_output_tags` table; do not run them against the current schema.

The shared editor distinguishes existing blocks with stable IDs from new
content. The browser adapter owns undo and script selection. The saved-note
fixture checks that malformed children and removal of tagged text cannot
produce a saved receipt, change the revision or leave a history entry.
Table replacements must retain passage tags just like paragraphs. Bulk
replacement checks all table shapes first and only counts paragraph changes
after the editor accepts them. A rewrite and its follow-up correction share
one undo transaction. Review projections honour whole-word matching and skip
the title; a malformed formatting range rejects that formatting operation.
Demo fixtures compare paragraph index and character offset: simultaneous actions
are valid in v3/v4 walkthroughs, but not in the original pilot. These are
isolated regression contracts, not authenticated editor acceptance.

`runtime.test.ts` covers the shared goals store: a failed first write must not
change defaults, and unreadable JSON must not be replaced with an empty ledger.
It also checks UK proposal windows on both clock-change weekends. `db/transaction.ts`
owns connection release for Directory, goals mutations and the publishing
store's existing transaction API. Domain locks, decisions and writes stay with
their owners. If rollback itself fails, discard the client and reconcile the
outcome before any retry. `transactionWithEffects` queues notifications until
commit and connection release. A rollback command tag is not a commit.
The queue is process-local, not a durable delivery receipt.

Stable-ID note creation never updates the winning row on retry. Only new
inserts request indexing and attribution. Transcript staging serialises the
case-insensitive filename and commits before specialist dispatch. Completion
records the attempt and note together; recovery confirms the existing note
under lock. Design creation commits both notes and their link together.
Podcast prep serialises number allocation across recording dates, binds the
trigger-created row in the note transaction and preserves the first session
on retry. Initialising the prep document is a separate, repeatable step that
checks the locked note for user writing. A failure there does not remove the
bound episode. Reconcile uncertain provider writes by item identity and
read-back, never by resending just because the original response was lost.

For Chat edits, a pending marker is not a saved receipt. Every connected
listener must acknowledge its own flush request; stale acknowledgements
cannot release a later request. Background edits require the saved revision
and commit the checkpoint, writing and receipt together. Historical replies
show the recorded outcome without replay. Research draft jobs separately
bind completion to the draft, new revision and checkpoint in the same write.

The `think-save` fixture mounts the chat and checks cancellation, pending
controls, confirmation only after an export receipt, rejection in the chat
and preservation of the unsent message. The spec-creation and linking option
was removed in `9289ac53`; it is not part of summary export.

The IMAGINE brief browser fixture checks the supported Chat Outputs workflow:
exact Markdown copy, clipboard failure, version-specific downloads and `docs/prds/`
placement. Native Design removed the Use case composer shortcut in `1ba99620`;
its prompt preparation, persona selection and replacement-dialog assertions no
longer describe a reachable control. The backend brief fixture still checks the
source helper, skill and filename contract.

## 2. Migration compatibility

- Production startup calls `runMigrations`. The default `DATABASE_MIGRATION_MODE=apply` runs `schema.sql` and `applyMigrations` for `knowledge-hub-backend/src/db/migrations/NNN_*.sql`. Shared-production-data development skips automatic migrations and interrupted-work recovery.
- `verify` checks the packaged filenames against `applied_migrations` with one SELECT. An empty package, missing ledger, unapplied file or invalid mode blocks readiness. Additional applied files permit a compatible previous reader. No schema SQL, migration SQL or startup Deal Desk conversion runs in this mode. This is not a read-only server: normal recovery, jobs and authorised writes still run. `npm run migrate` also honours the mode. A previous image may not support it; verify that separately before rollback.
- Each file runs in its own transaction, guarded by a Postgres advisory lock, and is recorded in `applied_migrations`. A failed file rolls back and stops startup; the revision will not become ready.
- Migrations are **forward-only**. There are no down scripts. Write them additive (`IF NOT EXISTS`, new nullable columns or tables) so the previous image keeps working against the new schema.
- Compatibility rule: the schema may be ahead of the running image by one release, never behind. Deploy order is backend (applies migrations) then frontend.
- Allocate the next unused prefix from the synced migration directory, not the file count. File counts are not evidence of a database's applied ledger. Never edit an applied file.

**Migration 216, 2026-12-17 19:26:54 UTC.** With v429 serving, the only
missing packaged file was `216_script_edit_guidance.sql`. The Windows file
applied (CRLF) had SHA-256
`a348ddd5a63dc9351b5fdd977e396b851567a689bb005df1ecd75ef5da39092a`;
the Git blob in `e6ed6f5c` (LF) has SHA-256
`d422df9b10483b41b2d162f21a547501d3c63e285a3aae7e98111098ca7b9c30`.
The only difference was line endings.
The application migration runner applied just that file, without rerunning
`schema.sql`. The ledger grew from 213 to 214 entries; all 213 packaged
filenames verified, retaining the historical ledger-only entry
`156_technical_specs_to_designs.sql`. The four previously absent settings
each had one active row with the expected ID. The candidate's
`effectiveOperationalGuidance` returned the exact seeded text for all four.
This did not update the running application. Compared with `41004879`
(v429), the migration runner, schema, transaction code and Directory reader
are unchanged. All filenames required by that reader remain present. This
establishes ledger compatibility, not a rehearsal of a production rollback.
Keep 216 in the next package; the ledger prevents a second application.

## 3. Smoke checks after a deploy

1. `az containerapp revision list --name imagine-demo-sandbox-api --resource-group rg-imagine-demo-sandbox --query "[].{name:name,active:properties.active,health:properties.healthState,running:properties.runningState}" -o table` shows the new revision `Healthy` and running.
2. `az containerapp logs show --name imagine-demo-sandbox-api --resource-group rg-imagine-demo-sandbox --tail 30` shows `apply <file>` for new migrations and no errors.
3. `GET /health` returns `ok`; `GET /ready` returns 200 with `ready` (code). `/ready` returns 503 while starting.
4. Open the site, sign in, and load Today, Projects (open a Cockpit), Think and Chat. Confirm no error banners.
5. If any check fails, follow section 4.

## 4. Rollback and its limits

1. Stop promotion on a contract difference, lost edit, duplicate effect, unclear receipt, missing evidence or failed gate. Pause affected writers and workers; record leases, pending jobs, editor revisions and provider receipts. Reconcile uncertain effects without resending them.
2. Before release, rehearse on disposable fixtures: read old data, apply an additive change, write a new record once, return to the previous reader and compare IDs, content, counts and history. Write with the previous column set and verify both records after resuming the newer reader. Deliberately fail a separate fixture change and check the transaction, migration ledger and disposal of the failed connection. `runtime.test.ts` covers database mechanics, not production restore or every reader.
3. On authorised rollback, route back to the last **compatible** implementation or previous verified image and matched frontend. Keep exactly one writer. Image rollback does not undo schema, data, configuration or external effects. If compatibility is uncertain, keep writes paused; do not drop new columns, reverse migrations or restore over production.
4. Recheck readiness, old and new records, outstanding work, saved approvals and editor recovery. Record the serving identities and reconciliation result before resuming. A restore requires a separate decision.

### Receipt reconciliation before switching writers

Capture a read-only inventory before stopping the old writer and again after
its last in-flight operation settles. Compare the same identities after the
switch. Keep the detailed ledger in the authorised environment; the release
record needs counts by outcome, opaque references, owner and disposition,
not message bodies, draft text or credentials.

| Owner | Match by | Required decision |
|---|---|---|
| Chat | Session ID, turn ID and assistant message ID | Compare `pending_turn` with the scoped history read. One nonblank matching reply is display evidence. An absent or ambiguous match is not permission to rerun the turn. Stop, detach and interruption are distinct. |
| Think | Assistant message ID, note ID, expected revision and any returned version ID | Compare `note_edit_receipt` with the persisted revision and history. Pending, malformed, blocked and partial results are not complete saves. Preserve the local draft; do not reapply the batch from history. |
| Jobs | Job revision, occurrence key, run ID, step and lease owner | Compare completed steps and provider records before releasing a claim. For an uncertain delivery use the supported Jobs reconciliation action only after establishing delivery or definite non-delivery; retain the audit entry. |
| Publishing | Delivery identity and destination, draft version, approved account, slot and provider receipt | Keep an existing send and its receipt. Hold uncertain attempts for the channel owner. Do not reapprove, rerun readiness checks on assigned slots or resend to discover whether delivery happened. |

Account for each identity once, including work accepted after the first
inventory. A missing record, duplicate effect, changed approved version,
unexplained revision or unresolved delivery prevents resuming that writer.
Record the before/after totals and each exception separately. This procedure
is not evidence of a live reconciliation or restore.

## 5. Backup and restore

Repository code does not take or verify backups. Treat all of the following as **(cloud, not verified here)**:

- Confirm the database's automated backup/point-in-time-restore retention in the Azure portal or with `az`, and record the retention window.
- A restore is always into a **new** server/database, never over production. Validate the restored copy (section 3 checks against it), then cut over deliberately.
- A real restore rehearsal has not been performed. Do it as its own permissioned task and record the date, source time, duration and result here.

The isolated PGlite fixtures exercise selected recovery paths. They do not restore
a backup. For a permitted restore, isolate outbound delivery and workers before
opening the copy; compare the ledger, stable IDs, sampled revisions, blob references
and in-flight receipts against the restoration point. Record any data gap and
reconciliation decision. Never replay provider actions from restored state.

## 6. Environment isolation

- Local development uses the shared production database with the real signed-in owner. Automatic local scheduling, delivery and trace-retention cleanup are disabled; changes made locally affect shared data. The specialist worker still starts. Isolate its pool and do not use application startup for an offline comparison.
- Tests use in-memory PGlite, and the packet evaluation cases assert no non-loopback network calls (code).
- Secrets live in Container App secrets and are referenced with `secretref:`; never put them in source or committed `.env` files.
- Keep credentials in the approved local environment or secret store, never in source control. Isolated tests must not use production credentials.
- **(cloud, not verified here)** Confirm database network policy admits only approved clients, including explicitly authorised shared-data development.

## 7. Cloud verification still to do

Each needs explicit permission before running: backup retention check, restore rehearsal into a scratch database, network-isolation probe, and confirmation that rollback to the previous image works.

## Operation register

This is the **preservation contract**, not proof of current runtime behaviour.
The first column is the accountable business area and current entry point, not
a new package. Grouped paths are relative to `/api` unless noted. Cross-check
`knowledge-hub-backend/src/app.ts`, `server.ts`, `knowledge-hub-web/src/App.tsx`
and `ai/knowledge/manifest.ts` whenever adding an entry. The manifest remains
authoritative for Athena read availability, fields, freshness and exclusions.
This table grants no new permissions. Preserve all listed interfaces; replace
internals only after per-operation comparison and reversal. The two assessed
clients below are not approved replacements.

| Owner / entry | Caller and authority | Authoritative data and result | Failure invariant |
|---|---|---|---|
| Runtime: public `/health`, `/ready`; API middleware | Probe reads phase only; authenticated users need readiness; administrative operations retain their route-specific checks | Runtime phase, applied migration ledger and credential state; ready only after initialisation | No work on failed initialisation; shutdown stops scheduling and closes resources |
| Identity: `/auth/graph`, `/auth/alliance`, `integrations/alliance`, `connections` | OAuth start/callback outside API auth; owner connects, refreshes or disconnects providers | Provider consent, stored connection and account binding; explicit connection state | No credentials in UI evidence; failed refresh must not substitute another account |
| Web shell: `/`, `nav`, settings, callbacks, pop-outs | Signed-in browser or hosted Desktop, foreground selection and explicit navigation | URL and saved preferences; preserve shell, dialogs, focus and pending drafts; `/timeline`, `/search`, `/ai` redirect to Discover, `/blog-post` to chat, `/tasks` and `/calendar` to Plan, `/notes` to Think, `/documents` to Library | Unavailable routes show failure, not a discarded edit or invented selection |
| Directory: `people`, `companies` | Owner searches, saves, imports, links, deletes people and manages agenda; scoped Athena reads and requested agenda/cadence only | People, email aliases, companies, company/project and person/role links, agenda; [contracts below](people.md#directory-read-contract) | No inferred role, partial import, guessed person or general contact edit by Athena |
| Chat: `ai` conversation, panel, tools, voice relay | Owner in standalone `/chat`, side panel, widget or voice; server checks turn scope, proposals, approvals and revision before tools | Sessions, messages, turn receipts, traces and usage; active turn process state is not durable history | Detach is not cancellation; reconcile a missing receipt, never rerun a mutation or claim a full read from an excerpt |
| Guidance: `memories`, `prompt-guidance` | Agents settings and supported guidance tools, owner changes only | `athena_memories` keyed by `operationalGuidance.ts`; runtime resolution, preserve custom wording | No overwriting edits with seeds; legacy embedded fallback removal needs a missing-setting decision |
| Think: `notes`, child `tags`, `documents`, links, `images`, `/think/notes/:noteId/popout` | Owner editor, imports, permitted Athena edits and jobs via the same save rules | Note JSON, versions, link tables and blob references; existing people linked on create, unknown entities await Create/Dismiss | Retain draft, text, sections, history, stable mentions and assets on conflict; no automatic unknown entity creation |
| Creative: `designs`, `use-cases`, `canvases`, `sparks`, `spark-clusters`, `podcast-episodes`, `/present` | Think editors, approved specialists and scoped tools; Plan tracks work, not authoring | Linked use case, spec, architecture and diagram; map nodes, versions, Sparks, episode transcript, Script, visuals and demo manifest | No blank overwrite, lost original, unsolicited export or presentation command |
| Library and activity: `documents`, `timeline`, `search`, `sources`, `repo-mappings`, `repo-project-mappings` | Owner selects sources/imports; sync jobs and scoped search readers | Originals in connected systems, selected folders or storage; `content_items`, extracted text and sync cursors are projections | Preserve origin, stale/partial status and last successful checkpoint; no escalation from snippet to original |
| Discovery: `discover` feeds, monitoring, picks, watchlists and `cfps` | Owner configures sources and monitoring; authorised jobs refresh; scoped tools read or change supported state | Source configuration, discovered records, watchlist revisions and findings; preserve workflow state | Failed fetch does not erase prior content or publish, reopen or duplicate an item |
| Knowledge: `graph`, `entity-relationships`, `taxonomy`, `tag-suggestions`, `semantic/decisions`, `health`, `knowledge` | Owner navigation and decisions; indexer, permitted readers and administrative jobs | Explicit links, tags and accepted decisions; derived graph/index, coverage and freshness | Rebuild projections without changing originals, exclusions or superseded decisions |
| Learning: `learning`, `cert-scores` | Owner and configured learning jobs | Programme, progress and score records; report saved results | No completion or replacement of prior score on failure |
| Work: `today`, `tasks`, `task-assistance`, `work-content`, `projects` including cockpit and review packets | Today, Plan, My Work, Projects, scoped tools and approved automations | Task and successor, goals, register, decisions, workstream, brief, email draft and revisions | Preserve dates, dismissal and draft state; no duplicate successor, decision or send |
| Build: `build`, workstream/repository bindings | Owner handoff and configured agent; explicit dispatch and merge policy | Saved handoff plus forge issue, branch, checks and merge receipt | No duplicate dispatch or inferred merge from missing checks |
| Automation: `jobs`, `agent-jobs`, scheduler, sync, specialist and transcript workers | Approved schedule or manual request; worker pool, claim and step authority | Managed run, assignment, lease, source checkpoint and artifacts; expose progress and interruption | No replay of an uncertain effect or local automatic delivery; reconcile existing work before resumption |
| Publishing: `publishing`, `publishing/podcasts`, blog and social adapters | Owner or configured channel policy; only the authorised version, account and slot | Draft versions, permanent passed review, schedule, campaign decision and provider receipts. Create all weekday copy before one podcast approval. Preserve documented copy-fitting exceptions | No repeated editorial gate on assigned work, extra per-post approval, blind resend or duplicate task |
| Sharing: `integrations/mural`, `integrations/share-email`, `/integrations/mural/callback`, GitHub exports, `capture` | Selected destination, authorised account and user action | Provider receipt, file identity or To Do ID; session capture stores Markdown | Do not claim delivery without confirmation, change destination or retry an unknown send |
| Desktop: `main.ts`, `preload.ts`, Daily Insights, file and presentation IPC | Hosted UI and explicit native permissions, chosen folders, approved demo origins and displays | Device configuration, local files, notifications, presenter state and version/capabilities | Denial or missing capability leaves files and displays untouched; no silent trust change |
| Stream Deck: `plugin.ts`, `elgatoProtocol.ts` | Explicitly paired device, supported command and current presentation | Desktop is authoritative for playback, slide and video state | Revoked pair, unavailable device or unsupported command cannot report success |
| Renderer: separate `/health`, `/shot`, `/slide-fit` | Public health only; authenticated renderer clients request captures or bounded measurement | Supplied URL/scenes and transient browser state; return image or fit result | Reject invalid requests, limit work and clean up on cancellation; never overwrite originals |
| Operations: package scripts, `infra`, CI, maintenance and data corrections | Maintainer with separate release, data or infrastructure approval | Reviewed inputs, change manifest, migration ledger, counts and receipts | Dry inspection is not permission to mutate; preserve previous artifacts and reconcile before retry |

### Client assessments

**React Native — recommend freezing changes pending usage evidence.** Retain
the Timeline, Search, AIChat, Tasks and Calendar interfaces. `ApiClientContext`
expects a configured URL and bearer token. `src/services/api.ts` sends proposal
IDs in the body to `/api/ai/actions/confirm` and `/cancel` under the same prefix;
the server uses `/api/ai/actions/:proposalId/{confirm,cancel}`. Task `destination`
does not establish the server's `pushToTodo` or `pushToGithub` decisions.
There is no tracked app lockfile or Android/iOS project tree. Before investing,
confirm maintained builds, active platforms, login renewal, screen-reader labels,
focus and text scaling, then compare action receipts without executing actions.

**Raycast — recommend retaining the capture contract and freezing distribution
pending confirmation.** `src/api.ts` also expects an environment-provided bearer
token. `capture.tsx` offers To Do and GitHub Issues, but `routes/capture.ts`
creates To Do tasks, not a destination switch. Markdown `filename` and `content`
match the session capture route. The manifest names `session-export`, the tracked
entry is `sessionExport.tsx`, and there is no tracked package lock. Verify the
Raycast build on the intended host, command discovery, login, keyboard and
screen-reader feedback, and exact destination receipts before modernising.

Both assessments are static. Installation counts, owners, accessibility outcomes
and build viability are unknown. Ask the product owner for a decision per client;
do not infer disuse from Git history, drop routes or add an authentication bypass.

### Control and evidence register

Use [ASVS 5.0.0](https://asvs.owasp.org/) through Level 2 where applicable.
The rows below start the directory review, not a complete ASVS assessment.
All reference the baseline SHA in the release matrix. **Unverified** means
the proof is required, even if a test is named. For a release, attach candidate
and rollback identities, proof location, result and reviewer to each row.
Allowed results: met, not applicable with rationale, unverified, or exception
approved with approver, owner, corrective action and review trigger. Missing
applicability decisions or evidence block switching the affected operation.

| Operation / owner | Data, caller and permitted action | ASVS 5.0.0 | Proof required | Result |
|---|---|---|---|---|
| API identity / runtime | Shared application data; Entra owner allow-list or legacy JWT bearer; no per-record principal filter in directory handlers | V8.1.1, V8.2.1, V8.2.2 | Verify every supported token issuer and owner mapping; test missing, invalid, wrong-tenant, wrong-scope and disallowed identities against protected routes; prove production auth configuration and each `/admin/` route's own guard | Unverified |
| Directory lookup / identity | Private contact and company data; authenticated API caller, with the intended owner identity dependent on the configured token path; not public health callers | V8.1.1, V8.2.1, V8.2.2 | `runtime.test.ts` identity checks plus authenticated route evidence: missing/denied identity returns no protected fields or writes; the authorised owner reads the selected ID | Unverified |
| Search / directory | Owner supplies query; parameterised literal reads, no mutation | V1.2.4, V2.2.1, V4.1.1 | `people.test.ts`: duplicate names, literal wildcards, boundary lengths, repeated query, JSON envelope and query counts; compare with [read contract](people.md#directory-read-contract) | Unverified |
| Exact record / Athena | Private aliases, topics, notes and roles; permitted `read_people` lookup only | V8.2.1, V8.2.2, V14.1.1 | `people.test.ts`: exact vs limited projections and restrictions before access; confirm content-specific answer and no private content in release evidence | Unverified |
| Agenda / directory | Private reminders and cadence; owner or explicitly requested scoped tool action, not a read-only turn | V2.2.2, V8.2.1, V8.2.2 | `people.test.ts`: one attributed receipt and same ID on HTTP read; check actual editor refresh, pending edits, invalid target and denied action | Unverified |
| Contacts and relationships / directory | Owner form or confirmed import only; report snapshots, employer, project assignments | V2.2.1, V2.2.2, V8.2.2 | `people.test.ts`, `company-relationships.test.ts`: alias conflicts and absent projects roll back; preserve handwritten fields, earlier links and cadence | Unverified |
| Diagnostics / runtime | Maintainer incident metadata, not a second contact store | V16.2.1, V16.5.1 | Correlate rejected and failed operations with actor, operation, time and outcome; inspect redacted owner and anonymous responses, logs and traces without private fields | Unverified |
| Chat recovery / Chat | Owner reads one turn in the original session; no new session, model request or tool execution during recovery | V8.2.1, V8.2.2, V14.1.1 | `chat-session-store.test.ts`, `runtime.test.ts`, `turn-jobs.test.ts`, `athenaReplies.test.ts`, `noteEditDelivery.test.ts`: interrupt after persistence, compare foreground and launcher, reject wrong or duplicate replies, stale dismissals and repeat resends, confirm at most one completion and rollback a failed alternate swap | Unverified |
| Note edits / Think | Owner-authorised changes to saved writing; revision and receipt required | V2.2.2, V8.2.1, V8.2.2 | `note-history.test.ts`, `focused-context.test.ts`, `noteEditApplier.test.ts`, `note-recovery.browser.tsx`: compare the addressed card and unrelated content before edit, during conflict and after reload. Prove rejected replacements never save | Unverified |
| Source retrieval / Knowledge | Owner-scoped source content and derived index; no change to the original | V8.2.1, V8.2.2, V14.1.1 | `knowledge-safety.test.ts`, `knowledge-indexing-switch.test.ts`: compare exclusions and aliases, authorised rebuild, canonical IDs and revisions, provenance and cursor continuity | Unverified |
| Work and delivery / Jobs and Publishing | Authorised run, approved version, destination and provider evidence | V2.2.2, V8.2.2, V16.2.1 | `managed-jobs.test.ts`, `publishing.test.ts`, `podcast-campaigns.test.ts`: compare occurrence, campaign decision, approved slot and receipt across interruption using the reconciliation procedure above | Unverified |
| Presentation / Desktop and renderer | Owner-selected content and paired-device commands; bounded render input and output | V2.2.1, V8.2.1, V14.1.1 | `presentation.test.ts`, `elgato.test.ts`, Stream Deck `runtime.test.mjs`, `slideFit.test.mjs`: supplement fixture results with installed-client, physical-device and Chromium evidence, including cancellation and cleanup | Unverified |

**Isolated evidence, not live acceptance.** The initial 23 Directory and
recovery cases passed after correcting fixture assumptions about pre-seeded
contacts and counting the exact original migration statement. After switching
the default readers, all ten `people.test.ts` cases passed, including the new
selected-company case, without skips. This second count overlaps the first.
The v425 resource reported production mode, no `SKIP_AUTH` override, a JWT
secret reference and Microsoft sign-in configuration names. Its migration
ledger contained 210 entries covering all 209 packaged filenames. Neither
check proves owner sign-in, a browser edit, backup recovery or a new release.

The v429 configuration check at migration 216 confirmed production mode,
`apply` mode, database and JWT secret references, an explicit CORS origin,
the fallback Microsoft client and tenant settings and both owner allow-list
settings. This is configuration evidence only, not a successful login,
issuer decision, recovery of a backup or proof of a new client.

**Authentication and privilege boundary (source and configuration metadata only).**
`app.ts` leaves `/health`, `/ready` and OAuth routes outside `/api` authentication,
then applies `authenticate` before API routers. `authenticate` skips bearer
verification only for the exact admin routes listed in `CRON_SECRET_ROUTES`
(`/api/discover/admin/score-status`, `/api/discover/admin/score-batch` and
`/api/knowledge/admin/indexing`). Each of those handlers enforces
`hasCronSecret`: the `x-cron-secret` header compared in constant time, never a
query parameter, failing closed when `CRON_SECRET` is unset.

When both Entra client and tenant are configured, Entra tokens are checked for
issuer, tenant, audience, API scope and the configured user allow-list; otherwise
verification can fall through to the legacy JWT path. That path verifies an
HMAC-signed (HS256/384/512) JWT and returns its `sub` without an owner allow-list. The People and
Companies routes do not use `req.userId` for row-level authorization, so their
data is shared across authenticated callers. `bypassAuthentication` allows access
only in development mode against a non-production database; there is no
`SKIP_AUTH` override. Production refuses to start without `JWT_SECRET`; the
development fallback is never used there. These are code
facts, not evidence that production currently uses an unsafe setting. Before
any cutover, verify the deployed values by name without copying secret values
into evidence: production mode, a JWT secret reference,
explicit `CORS_ORIGIN`, and the actual token issuers and owner mapping.
When `CORS_ORIGIN` is unset, CORS allows any origin in development and only the
`FRONTEND_BASE_URL` origin elsewhere; CORS is not an authentication control.
The runtime fixture checks anonymous denials, then uses a fixture identity to
check that starting, failed and stopping phases reject Directory reads and
writes before database access. Returning to ready allows a read without
replaying a rejected write. This is not evidence of a live Entra sign-in or
an owner-policy decision; the fixture has not been executed.

**Data handling.** Contact reports flow from preview to confirmed import to
PostgreSQL. Mentions store stable IDs; search, Today, meeting preparation and
permitted tools consume projections. Do not assume person deletion erases
authored notes, indexed copies, conversation history or backups. For each
replacement record retention, deletion, export and recovery separately for:
canonical records and blobs; local drafts, files and browser caches; extracted
text and indexes; voice, transcripts, model inputs, traces and usage; provider
receipts and credentials; backups. Keep originals authoritative. Use synthetic
records only in isolated comparisons; never copy private records to CI artifacts.
Retention windows, purge results and backup coverage require owner evidence.

**Platform evidence.** Chat owns scope, provenance, instruction settings,
revision and receipt checks. Workers own claim recovery and single delivery.
Desktop owns origin, folder, pairing and capability checks; the renderer owns
input limits, network restrictions, cancellation and cleanup. Require explicit
evidence for each applicable boundary; web tests do not prove native behaviour.

**Software lifecycle.** Under [NIST SSDF 1.1](https://csrc.nist.gov/pubs/sp/800/218/final),
the domain owner records requirements and approvals (PO); the release owner
protects source, lockfiles and artifact provenance (PS); maintainers review
design, dependencies, typing and isolated parity (PW); the owning team records
vendor notices, affected versions, remediation and recurrence checks (RV).
Historical dependency reports do not establish current release status.

`npm audit --omit=dev` on 2026-12-18 reported 13 backend advisories (8 high)
and 7 web advisories (1 high). Every available fix is a semver-major upgrade:
BlockNote 0.48 → 0.58 (the Think editor), React Router 6 → 7, nodemailer,
pptxgenjs, `@atproto/api` and fast-xml-parser. Disposition: **exception pending
owner decision**. They are not upgraded blind, because each changes the editor,
routing, mail or export behaviour and needs signed-in acceptance that has not
been authorised. Review trigger: the next release or a new advisory against an
exposed path. `prosemirror-view` is at 1.44.4 and Script headings clamp levels
1–6 and strip pasted `data-pm-slice`.

The static site sends `Content-Security-Policy: object-src 'none'; base-uri 'self'`
from both `staticwebapp.config.json` files. `frame-ancestors` is deliberately
absent until every legitimate framing surface (Desktop, Copilot canvases) is
confirmed; generated mock-ups and visuals keep their own restrictive meta CSP.

**Measurements.** Record fixture version, platform, database, warm-up, sample
size, baseline and candidate p95, errors, conflicts, queries and result counts
for the same inputs. Directory reads require no model invocation or provider
write. Actual timings and production rates are unverified. For later slices add
editor save/recovery, first useful answer, billed tokens and calls, job lag and
delivery receipts. Use [M-1 through M-5](knowledge-test-traceability.md#manual-procedures)
for knowledge thresholds; agree other budgets before switching. Never duplicate
live model calls or side effects for comparison.

## 8. Build trial findings (2026-10)

Trial of the Build feature against a scratch repository. Recorded in full, including the mistakes.

### Mistakes made

- A scratch repo was created in the personal account (`richardichogan/athena-build-trial`) without first checking that the coding agent could be assigned there. It could not: `suggestedActors` listed only the user. The empty repo is still there and needs deleting (the CLI token lacks `delete_repo`).
- The trial was moved to a repository in a GitHub organisation, where both agents are assignable. The check should have come first: `repository.suggestedActors(capabilities:[CAN_BE_ASSIGNED])`.
- Local servers were started on the standard ports (3000 backend, 5173 frontend). Those ports serve a different project (IMAGINE). Run Athena on non-standard ports and confirm what is listening before opening a browser.
- Time was spent asking questions instead of acting once the intent was clear.

### What was verified

- The production `github-access-token` secret is a PAT for the owner's GitHub account. It has push access to the organisation trial repo and both `copilot-swe-agent` and `anthropic-code-agent` are assignable there. There is no `github-agent-token` secret; Build falls back to `GITHUB_ACCESS_TOKEN`. The token was read into an environment variable, never printed, then cleared.
- Issue creation with the agent assigned works (REST `assignees: ["copilot-swe-agent[bot]"]`, shown as `Copilot`). Issue #1 produced draft PR #2 on `copilot/add-hello-world-script` within about 90 seconds. The agent renamed the PR, changed 2 files, and the PR had no status checks. Under Build's rules a PR with no checks waits for manual approval instead of auto-merging.
- Both issue #1 and PR #2 are still open in the trial repo. Nothing was merged.

### What was not verified

- Decompose, Start, the runner's 2-minute poll, Check now, the "awaiting approval" state, and Merge now. These need the signed-in UI. The Microsoft sign-in does not work inside the app's browser canvas panels, and the local app also requires sign-in. The GitHub half of the flow was exercised directly instead, which skips the Build service.

### Hazards found

- The local `knowledge-hub-backend\.env` points `DATABASE_URL` at the production PostgreSQL server. A local backend run would read and write production data (including Build specs and tasks). `BUILD_RUNNER_ENABLED` is unset, so the runner is off locally. Repoint it to a disposable database (see section 6).
- Production `gitlab-access-token` returns 401 Unauthorized: the gitlab commits, MRs, issues and pipelines syncs all fail at every run. Rotate the token.
- Pushing to `main` was accepted with "Bypassed rule violations" although main requires a pull request. The bypass is available to this account; the rule is not enforced here.
- The pre-existing `sslmode` warning in the backend logs says the current `require` behaviour will change in a future `pg` version. Set `sslmode=verify-full` explicitly or `uselibpqcompat=true&sslmode=require`.
- SMTP2GO configuration was not located beyond `knowledge-hub-backend\src\config\env.ts`; the question is parked.

### Shell notes (Windows PowerShell)

- `gh api graphql` with a hyphenated repo name in the inline query fails; pass `-f owner=... -f name=...` variables.
- jq `select(.__typename=="Bot")` failed in this shell; parse with `ConvertFrom-Json`.
- `az containerapp secret list --query "[].name"` lists names without exposing values.

### Updating connection tokens

Open **Integrations** and select the connection. Each token-based connection has an **Add token / key** or **Update token / key** action. Enter the replacement and save. GitLab and GitHub tokens are checked with the provider before replacing the previous credential; other keys are saved without claiming that access has been verified. Provider account verification is not a guarantee of access to every repository.

Saved values are write-only through the API. They are encrypted with AES-256-GCM in the existing `sync_state` credential storage (separate `connection-credential:*` records, excluded from source sync status). Set `CREDENTIAL_ENCRYPTION_KEY` to a stable random secret of at least 32 characters, stored as an Azure Container Apps secret reference. When unset, the existing Graph client secret is used, matching the Graph token-storage approach. Keep the same encryption key on every backend sharing the database; changing it without re-encrypting the stored credentials makes them unreadable. Do not change it during a normal token rotation.

Saved credentials override environment values, survive restarts and are picked up by other running backends within 15 seconds. Existing in-flight requests may still finish using the previous credential. No restart is required for normal token updates. Existing source errors clear after a successful sync; saving a token does not run a full sync. Microsoft connections continue to use their sign-in/reconnect flow rather than manually pasted short-lived access tokens. Account identifiers, OAuth app secrets and storage-account settings remain server configuration, not token fields.

Embeddings may use a separate resource: set both `AZURE_OPENAI_EMBEDDING_ENDPOINT` and `AZURE_OPENAI_EMBEDDING_API_KEY`, with `AZURE_OPENAI_EMBEDDING_DEPLOYMENT` naming the existing deployment. If neither is set, embeddings use the default OpenAI endpoint and key; setting only one fails explicitly. When changing the default model resource, deploy the embedding-aware backend and configure both embedding settings in the same revision, retaining the existing embedding resource and secret reference. Check saved connection credentials before changing model routing. Image generation does not follow the default endpoint: it uses `AZURE_OPENAI_IMAGE_ENDPOINT` and `AZURE_OPENAI_IMAGE_DEPLOYMENT`, because the image model is not offered on the `fdy-imagine-demo` resource.

Since 2026-12-29 production embeddings use `fdy-imagine-demo` (`text-embedding-3-small` version 1, secret `foundry-imagine-api-key`), the same model and version the Alliance resource served. Its vectors were checked as identical (cosine 1.0, 1536 dimensions), so the existing `kh-content-items` index was kept without re-embedding. The Foundry IQ knowledge base `kh-knowledge-base` has its own model connection on the Search service, not an app setting: its `gpt-4o` query planner also points at `fdy-imagine-demo`. Change that connection when moving model resources, preserving the knowledge source and retrieval instructions. `scripts/foundryIqKnowledgeBase.mjs --create` takes the resource from `AZURE_OPENAI_ENDPOINT`/`AZURE_OPENAI_API_KEY`.

**Hosting move (2026-12-29).** All hosting was rebuilt in `rg-imagine-demo-sandbox` (subscription `sub-ibmc-projImagine-sandbox`) under `imagine-demo-sandbox-*` names; see the resource table in `.github/copilot-instructions.md`. The data moved with a `pg_dump`/`pg_restore` of `knowledge_hub` while both backends were stopped (all 187 tables matched), the search index and knowledge base were copied with their stored vectors (26,772 documents), and Athena files were copied and SHA-256 checked with `scripts/migrate-athena-storage.mjs` (source `khprodr6mgdnys`, destination `imaginedemosandboxst`), which also re-signed every stored file URL. `athena.themicrosoftcloudblog.com` still points (Cloudflare CNAME) at `kh-prod-web-v2`, which serves the same frontend build calling the new backend; repointing the CNAME to `victorious-bay-0b32aa303.6.azurestaticapps.net` retires the last Alliance resource. The old backend `kh-prod-api-vnet`, database `kh-prod-pg-r6mgdn`, storage and search are stopped or idle and kept only for rollback (start the old app, redeploy the frontend with the old `VITE_API_URL`; any data written since the move would be lost). Image header generation on `aif-foundryiq` needs **Cognitive Services OpenAI User** granted to the new backend identity `188815aa-a2a3-4331-ab82-94b8be1ad76e`.

The Microsoft Learn, Tavily and GitHub MCP popups show editable endpoints restricted to their official HTTPS hosts; the two Tavily accounts share one endpoint. Endpoint saves check the previously loaded value, so a concurrent change must be reviewed before an edit can replace it. GitHub MCP uses the existing GitHub token and exposes only selected read-only tools. Bluesky public-post search uses the configured account and app password. Microsoft Clarity uses a project Data Export token from **Clarity → Settings → Data Export**; its API returns only the previous 1–3 days, permits 10 requests per project per day and limits responses to 1,000 rows without provider pagination. Configuration does not establish that a site is tagged or that a connection works.

Jobs lists configured schedules alongside selected event-driven and internal routines, including managed-job, watchlist, publishing and podcast-campaign dispatch. Internal execution status is not reported there; the bulk indexing switch is shown separately because it also gates scheduled search backfill and remains protected by the existing admin secret. Written rules are not independently code-enforced; Rules separately lists selected application safeguards.

Agents lists the named agents and links saved scheduled prompts to Jobs and agent instructions to Instructions. Skills are separate, shared database configurations; the Skills page supports creating, editing, pausing and launching them, and chat supports explicit selection or automatic use. Skill edits use memory revisions, edit leases and shared drafts. Discover posting-pick, morning-briefing, podcast-preparation, short-social-drafting, publishing approval-pick, weekly goal-move, weekly goal-scorecard, meeting-preparation, content opportunity assessment and Plan review guidance can also be edited in Instructions, alongside every other registered operational prompt. Their wording is seeded by migration and has no built-in copy in code; if no guidance for a task is active, the task runs on its code-owned output contract without editorial guidance.

New and existing watchlists use an edit lease and shared draft. Each signed-in user has one shared new-watchlist draft; taking over requires confirmation. Unsynchronised browser drafts remain in their originating tab, and different local and shared drafts are retained separately. New-watchlist creation uses an idempotency token and checks the protected shared draft before creating the watchlist. Athena can propose changes to a saved watchlist for confirmation; a protected edit, shared draft or stale revision blocks the save. Athena can also read and propose changes to the synchronised shared draft. Confirmation updates the open editor when it holds the matching lease, or an inactive shared draft; it does not save or create a watchlist. A different editor, takeover, changed draft or stale saved revision blocks the change. The browser snapshot is read separately, and must match the shared draft before Athena can propose an edit to an active editor.

All backend instances must run the shared-draft-aware version for cross-instance edit protection. An older backend does not check the lease; saved revision conflicts still retain the newer draft for review.

### Release state

Backend `kh-prod-api:v182` (migration 069 applied) and the frontend with the Projects redesign were deployed to production on 2026-10-13. Main is at the commit that added this section's predecessor, `20b83de`.
