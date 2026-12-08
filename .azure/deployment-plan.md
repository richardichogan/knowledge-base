# Knowledge Hub Production Deployment Plan

**Status:** Validated

## Current release — blog draft deletion and completion notifications (target v386)

Deploy the existing backend and frontend changes to the established production targets.

**Release validation checklist (AZCLI, application-only):**
- [x] Synced with `origin/main` at `0689a21a`; no merge conflicts.
- [x] Backend and frontend `npx tsc --noEmit` and production builds passed.
- [x] Frontend isolated suite passed. Backend isolated suite passed 1,253/1,254;
  the single failure was a publishing test mock lacking `db.connect`. After the
  mock fix, `blog-publishing.test.ts` passed 15/15.
- [x] `az bicep build --file infra/main.bicep` passed. Infrastructure, RBAC and
  dependency manifests are unchanged; the template is not applied by this
  release. Docker build runs remotely in ACR (no local Docker).
- [x] Backend Dockerfile uses `node:22-slim` for build and runtime; package
  engines require Node >=22.
- Includes migration 194 (`blog_draft_editor_presence` table and
  immutable-output trigger exception for deletion tombstones).

**Section 7: Validation Proof — blog draft deletion and completion notifications
(2026-12-08T13:17Z):**
- Checks above were run in this session; logs are in the session files
  (`backend-release-tests.log`, `blog-publishing-retest.log`,
  `frontend-release-tests.log`, `frontend-release-build.log`).
- Deletion, migration execution and diary-gated voice were not exercised
  against a real database before release.

## Current release — Consolidated specialist-led public-content drafting (target v385)

- Route public-content drafts from Discover, Athena chat, Think research editing,
  scheduled content, and podcast campaign/Show Notes entry points through one
  specialist-owned authoring and independent-review process. Callers retain their
  existing editor, persistence, approval, scheduling and delivery workflows.
- Preserve exact selected-source identity and provenance, evidence and link
  checks, owner/revision boundaries, and transactional rollback. Discover
  publishing remains blocked until workforce review is complete.
- Deploy the updated backend and frontend to the existing production targets.
  No database migration, dependency, infrastructure or RBAC changes.

**Release validation checklist (AZCLI):**
- [x] Synced with `origin/main` at `361d33b0`; no merge conflicts.
- [x] Backend isolated suite passed 1,211/1,211.
- [x] Frontend isolated suite's 307 unaffected tests passed. The new
  `blogDraftReview.test.tsx` proof was moved into the Vite-compatible bundle;
  after correcting completed-assignment review gating, it passed 7/7.
- [x] Backend and frontend `npx tsc --noEmit` and production builds passed.
- [x] `az bicep build --file infra/main.bicep --stdout` and
  `git diff --check` passed.
- [x] Infrastructure, dependency manifests, migrations and role assignments
  are unchanged. Existing Container App, Static Web App and subscription
  confirmed; backend v384 was active and v385 was not already tagged.

**Section 7: Validation Proof — Consolidated public-content drafting
(2026-12-08T04:46:15Z):**
- `git fetch origin && git merge --no-edit origin/main` reported already
  current. Backend isolated suite passed 1,211/1,211. The frontend isolated
  suite passed all unaffected tests; the affected review proof passed 7/7
  after its Vite-compatible bundling and completed-assignment fix.
- Backend and frontend `npx tsc --noEmit` and production builds passed.
  `az bicep build --file infra/main.bicep --stdout` and `git diff --check`
  passed. No infrastructure, dependency, database or RBAC changes are
  included.
- Azure CLI confirmed Alliance Tenant Reporting, active backend image
  `kh-prod-api:v384`, the existing `kh-prod-api-vnet` and `kh-prod-web`
  targets, and no existing `v385` ACR tag. Local Docker daemon was unavailable;
  the repository's remote ACR build will validate and produce the release image.

**Deployment proof — Consolidated public-content drafting
(2026-12-08T04:53Z):**
- Commit `a4ab167b` was pushed to
  `richardichogan-athena-editorial-judgment` and `main`. ACR build `cacm`
  succeeded from `main`, producing `kh-prod-api:v385` with digest
  `sha256:bc9c0cd54bcd224a7728a40e37cfe67b782daee69f9fb2ae73bfbce4b1bdea85`.
- Container App revision `kh-prod-api-vnet--0000385` is active, Healthy and
  RunningAtMaxScale. The live app reports image `v385`; recent logs show
  successful API traffic and the expected `GET /` 404. No migrations were
  included. Live role verification confirmed `Storage Blob Data Contributor`
  for the app identity on `khprodr6mgdnys`.
- Static Web Apps deployment succeeded at
  https://nice-mud-0f780fb03.7.azurestaticapps.net. Reloading the production
  page showed the Microsoft sign-in screen and the served JavaScript bundle
  matched the locally built `index-BX7E2obD.js`. Authenticated Discover flows
  were not exercised.

## Previous release — Athena chief-of-staff evening reflection (v384)

- Rework the evening reflection as a chief-of-staff debrief, with a grouped
  question about important diary meetings not mentioned in the brain dump.
  Remove plan-versus-day comparison language. Add the Daily reflection note
  type and migration 193. Also make Discover Sources internally scrollable
  and add a Settings-menu shortcut to the same panel while retaining the
  existing Discover button. Deploy the backend and updated frontend to the
  existing production targets. No infrastructure, dependency, identity or RBAC
  changes.

**Release validation checklist (AZCLI):**
- [x] Synced with `origin/main`; both TypeScript checks and production builds
  passed.
- [x] Full isolated backend suite passed 1,174/1,174.
- [x] Frontend isolated suite passed except for the expected content-type list
  missing the newly added Daily reflection ID; after correcting the expectation,
  the affected project-options test passed 5/5.
- [x] `az bicep build --file infra/main.bicep --stdout` passed. No infrastructure
  changes, so template deployment validation and what-if are not applicable.
- [x] `git diff --check` passed; active production image was v383 in Alliance
  Tenant Reporting.
- [x] Frontend and backend `npx tsc --noEmit` passed; frontend production build
  passed; focused navigation tests passed 5/5.

**Section 7: Validation Proof — chief-of-staff evening reflection
(2026-12-07T21:08:04Z):**
- `git fetch origin && git merge --no-edit origin/main` reported already
  current. Backend and frontend `npx tsc --noEmit`, backend and frontend
  production builds, and `git diff --check` passed.
- `node ../scripts/run-isolated-tests.mjs` passed all 1,174 backend tests.
  `node ../scripts/run-isolated-tests.mjs --frontend` reported 313/314 tests
  passing; the sole failure was a stale expected list in
  `tests/projectOptions.test.ts`. After adding `daily-reflection` in commit
  `f356d290`, `node ../scripts/run-isolated-tests.mjs --frontend
  --test-file=projectOptions.test.ts` passed 5/5. Other frontend tests passed.
- Azure CLI confirmed Alliance Tenant Reporting, backend v383, the existing
  `kh-prod-api-vnet` and `kh-prod-web` targets, and the ACR tag sequence through
  v383. Bicep compilation passed; infrastructure and role assignments are
  unchanged. The new release target is backend v384.

**Section 7: Validation Proof — Discover Sources access
(2026-12-07T21:18:35Z):**
- Frontend and backend `npx tsc --noEmit`, frontend `npm run build`, and
  `git diff --check` passed. The focused
  `node ../scripts/run-isolated-tests.mjs --frontend
  --test-file=navigation.test.ts` run passed 5/5.
- Azure CLI confirmed the Alliance Tenant Reporting subscription, the existing
  `kh-prod-web` target in West Europe, and backend revision
  `kh-prod-api-vnet--0000384` as Healthy / RunningAtMaxScale. Bicep compilation
  passed; no infrastructure, dependency, identity or RBAC changes are included.

**Section 7: Deployment Proof — Discover Sources access
(2026-12-07T21:20:28Z):**
- The production frontend deployed successfully to
  https://nice-mud-0f780fb03.7.azurestaticapps.net. Backend revision
  `kh-prod-api-vnet--0000384` remains Healthy / RunningAtMaxScale.
- The production app loaded to the Microsoft sign-in screen in the desktop
  browser. Authenticated Discover Sources behavior could not be visually
  verified without signing in.

## Current release — Athena conversational persona (v381)

- Give Athena a consistent, warmer conversational voice across all personas.
  Remove fixed word/sentence ceilings and automatic rewrites that made
  exploratory replies follow the same interview pattern. No schema,
  infrastructure or frontend changes. Deploy backend v381; retain the current
  Static Web App bundle. Roll back to backend v380 if verification fails.

**Release validation checklist (AZCLI):**
- [x] Azure CLI authenticated to Alliance Tenant Reporting; existing production
  targets confirmed, with backend v380 before deployment.
- [x] Bicep compilation passed. Template validation and what-if were not run:
  no infrastructure changes are included.
- [x] Backend and frontend `npx tsc --noEmit` and production builds passed.
- [x] Backend isolated suite passed 1,227/1,227 tests.
- [x] Docker build uses Node.js 22 for both build and runtime stages. ACR
  production build passed.
- [x] Infrastructure and role assignments are unchanged; `git diff --check`
  passed.
- [x] Backend revision v381 is active, Healthy and RunningAtMaxScale;
  startup/migration logs and the existing storage role were verified.

**Section 7: Validation proof — Athena conversational persona (2026-12-07):**

- Commit `0a431d87` was pushed to the release branch and `main`. The local
  `.impeccable/hook.cache.json` metadata was excluded from the release.
- Backend `npx tsc --noEmit`, backend build and the isolated backend suite
  passed; all 1,227 tests passed. Frontend type-check and production build also
  passed; frontend source is unchanged. `git diff --check` passed.
- `az bicep build --file infra\\main.bicep --stdout` passed. No infrastructure
  changes were made, so template deployment validation and what-if were not
  applicable. The generic validation helper remains incompatible with the
  installed Windows PowerShell 5.1; deployment used the repository's manual
  Azure CLI runbook.
- Azure CLI confirmed Alliance Tenant Reporting and backend v380 before the
  release. ACR build `cacg` succeeded from `main`, producing
  `cad79107555facr.azurecr.io/kh-prod-api:v381`
  (`sha256:be659ff2c5c18a96028c48e19b5683a13d6a0bcb3bd4d5f1b6b0119cd796f073`).
- Backend revision `kh-prod-api-vnet--0000381` is active, Healthy and
  RunningAtMaxScale. Startup logs recorded `Migration complete.` and the
  Container App returned its expected `GET /` 404. Live role verification
  confirmed `Storage Blob Data Contributor` for the active identity at
  `khprodr6mgdnys`; the registry configuration is unchanged.
- The frontend was not redeployed because no frontend files changed; the
  current Static Web App bundle remains in place.

## Previous release — Athena spoken voice and Brainstorm pacing (v380)

- Deploy the voice-turn reply style, two-to-three-sentence speech chunks,
  DragonHD temperature default of 0.8, Brainstorm pacing, interrupted-turn
  transcription preservation, and dictation echo-cancellation fix. No schema or
  infrastructure changes. Backend v380 and the matching frontend are deployed
  to the existing production targets. Roll back to backend v379 and the prior
  Static Web App bundle if verification fails.

**Release validation checklist (AZCLI):**
- [x] Azure CLI authenticated to Alliance Tenant Reporting; existing production
  targets confirmed, with backend v379 before deployment.
- [x] Bicep compilation passed. Template validation and what-if were not run:
  no infrastructure changes are included.
- [x] Backend and frontend `npx tsc --noEmit` and production builds passed.
- [x] Backend isolated suite passed 1,227 tests; frontend isolated suite passed
  431 tests.
- [x] Docker build uses Node.js 22 for both build and runtime stages. ACR
  production build passed.
- [x] Infrastructure and role assignments are unchanged; `git diff --check`
  passed.

**Section 7: Validation proof — Athena spoken voice and Brainstorm pacing
(2026-12-07):**

- Commit `de09ca9a` was pushed to the release branch and `main`. The local
  `.impeccable/hook.cache.json` metadata was excluded from the release.
- Backend and frontend type checks and production builds passed. The backend
  isolated suite passed 1,227/1,227 tests; the frontend isolated suite passed
  431/431 tests. Bicep compilation passed. No infrastructure changes were
  made, so template deployment validation and what-if were not applicable.
- The repository's Azure validation workflow script could not advance under
  the installed Windows PowerShell 5.1 because its enum `TryParse` call is
  unsupported there. The deployment followed the repository's manual Azure
  CLI runbook; the existing deployment plan remained `Validated`.
- The remote ACR build `cacf` succeeded from `main`, producing
  `cad79107555facr.azurecr.io/kh-prod-api:v380`
  (`sha256:5aa8dc4e87e1651651ecf4cee542e4d263dc1fc2d0eb471d180d20a1f414f0a3`).
- Backend revision `kh-prod-api-vnet--0000380` is active, Healthy, and
  RunningAtMaxScale. Its startup logs recorded `Migration complete.` and
  subsequent successful API requests. Live role verification confirmed
  `Storage Blob Data Contributor` for the active Container App identity at
  `khprodr6mgdnys`; the existing secret-based registry pull is unchanged.
- The frontend deployed successfully to the production Static Web App at
  `https://nice-mud-0f780fb03.7.azurestaticapps.net`. The served page loaded
  Athena's Microsoft sign-in screen; authenticated application behavior was
  not checked.

## Previous release — Checkpointed internal research continuation (v378)

- Continue commissioned internal research automatically when a retrieval,
  source, wall-time, or model-round budget prevents a complete pass. Preserve
  internal evidence, the interim report, reviewer feedback, and pass count
  across worker passes. Do not approve a partial result; stop only when
  readiness passes or a pass adds no new evidence, leaving an unresolved job
  incomplete with its evidence retained.
- No schema, migration, infrastructure, authentication, role, secret, or
  frontend changes. Advance the existing backend image from v377 to v378; no
  frontend deployment is needed. Roll back to backend v377 if verification
  fails.

**Release validation checklist (AZCLI):**
- [x] Azure CLI authenticated; existing production subscription and targets
  confirmed, with backend v377 currently deployed.
- [x] Bicep compilation passed. Template validation and what-if are not
  applicable: this is an existing-resource application release with no
  infrastructure changes.
- [x] Backend and frontend type checks and production builds passed.
- [x] Focused chat-research, focused-context, and knowledge-evidence regression
  suites passed.
- [x] ACR remote container build passed for the current backend source. The
  validation image is not deployed.
- [x] Infrastructure and role assignments are unchanged; `git diff --check`
  passed.

**Section 7: Validation proof — Checkpointed internal research continuation
(2026-12-06):**

- Before the release changes, `HEAD` and `origin/main` both pointed to
  `2eb6007f`. Azure CLI 2.79.0 confirmed the Alliance Tenant Reporting
  subscription, existing production targets, and deployed image
  `cad79107555facr.azurecr.io/kh-prod-api:v377`.
- Backend and frontend `npm run typecheck` and `npm run build` passed.
  `chat-research.test.ts` passed 9 tests, `knowledge-evidence.test.ts` passed
  7 tests, and `focused-context.test.ts` passed.
- `az bicep build --file infra/main.bicep --stdout` passed. Template validation
  and what-if were not run because no infrastructure is being provisioned or
  changed. Static review confirmed the infrastructure and role assignments
  are unchanged.
- Local Docker could not connect because its daemon was not running. The
  remote ACR build `cacc` succeeded at 2026-12-06T14:37Z, producing
  `cad79107555facr.azurecr.io/kh-prod-api:v378-validation`
  (`sha256:ed87c76c77ba3d420aac4c81ca9ba5b99c88c4b57c9685562c679554e813a202`);
  this validation image is not deployed.
- The production dependency install reported 32 existing advisories (2
  critical and 21 high). Dependency manifests are unchanged; dependency
  remediation is outside this release.
- `git diff --check` passed. The frontend source is unchanged, so the existing
  Static Web App does not need redeployment.

**Post-deployment verification (2026-12-06):**
- ACR build `cacd` from `main` completed successfully and pushed
  `cad79107555facr.azurecr.io/kh-prod-api:v378`
  (`sha256:05d65a2493131a3455ae0b09d3293013c211fa24e1d0b8fa2d1cf2f5c02a5e86`).
- Revision `kh-prod-api-vnet--0000378` is active, Healthy, and
  RunningAtMaxScale. The first startup probe failed before the process began
  listening; the revision subsequently became healthy and served requests.
  Log Analytics recorded `[Server] Listening on port 3000 (production);
  initializing.` at `2026-12-06T14:42:43.4660954Z` and `Migration complete.`
  at `2026-12-06T14:42:44.5016506Z`. The app then logged successful `GET /`
  and `/assignments` requests.
- The production endpoint is
  `https://kh-prod-api-vnet.proudcoast-0a102078.uksouth.azurecontainerapps.io`.
  Live role verification confirmed `Storage Blob Data Contributor` for the
  active Container App identity `33431199-d9a7-4bdc-a894-54eb77964f6a` at
  storage account `khprodr6mgdnys`. The existing secret-based registry pull
  configuration is unchanged.
- No frontend deployment was needed; the frontend source and Static Web App
  deployment are unchanged.

## Previous release — Broader Athena research retrieval (v377)

- Deploy the expanded source-backed Iris research path: consider up to 20 public
  candidates per topic, read selected sources, search relevant accessible
  internal collections, follow available paging, and reject incomplete research
  instead of treating a retrieval cutoff as complete. No database schema or
  migration, infrastructure-code, authentication, secret, or frontend source
  changes. Advance the existing backend image from v376 to v377 and publish the
  matching frontend build to the existing Static Web App. Post-deployment live
  role verification found that the storage data role belonged to a stale
  principal; restore the IaC-defined role for the active system identity.
  Roll back to backend v376 and the prior frontend bundle if verification fails.

**Release validation checklist (AZCLI):**
- [x] Azure CLI installed/authenticated; existing production subscription and
  Container App, registry, and Static Web App confirmed.
- [x] Bicep compilation passed. Template validation and what-if are not
  applicable: this is an existing-resource application release with no
  provisioning or infrastructure changes.
- [x] Backend/frontend TypeScript checks and production builds passed after
  syncing with `origin/main`.
- [x] Frontend isolated release suite passed. Backend isolated suite was run;
  failed files were rerun successfully after correcting the checkpoint-batching
  regression and confirming the document-reading SIGABRT did not reproduce.
- [x] ACR no-push backend container build passed against the current source.
- [x] Static role review passed; infrastructure templates are unchanged. Live
  role verification and the post-deployment assignment reconciliation are
  recorded below. Existing Azure Policy findings are audit-only and recorded
  below.
- [x] `git diff --check` passed.

**Section 7: Validation proof — Broader Athena research retrieval (2026-12-06):**

- `git fetch origin` and `git merge --no-edit origin/main` confirmed the source
  is based on `d173ad6f`, equal to `origin/main`. Azure CLI 2.79.0 confirmed the
  Alliance Tenant Reporting subscription, existing targets, and deployed image
  `cad79107555facr.azurecr.io/kh-prod-api:v376`.
- Backend and frontend `npx tsc --noEmit` passed after synchronization;
  `npm run build` passed in both projects. The frontend isolated release suite
  passed 404 tests. The backend isolated suite reported 1,178 passes and two
  failures: a checkpoint-batching expectation fixed in this release and a
  document-reading subprocess SIGABRT. The affected `focused-context.test.ts`
  and `document-reading.test.ts` reruns passed 43 and 10 tests respectively.
- `az bicep build --file infra/main.bicep` passed. Template validation and
  what-if were not run because no infrastructure is being provisioned or
  changed. Static review confirmed the existing Container App system identity
  and storage-scoped `Storage Blob Data Contributor` assignment are unchanged.
- Subscription policy summary reported existing `audit` /
  `auditIfNotExists` findings; no deny effects were present. In the production
  resource group, the existing ACR has audit findings for image vulnerability
  assessment, Private Link, and unrestricted network access. These predate this
  code-only release; the Container App and Static Web App had no findings in
  the resource-group query. No policy or infrastructure remediation is included.
- ACR no-push build `caca` for `kh-prod-api:v377-validation` succeeded from the
  current backend source. No image was pushed by this validation build.
- The container build's `npm ci` audit reported 32 production dependency
  advisories, including 2 critical and 21 high. Dependency manifests are
  unchanged; dependency remediation is outside this research release.

**Post-deployment verification (2026-12-06):**
- `kh-prod-api-vnet--0000377` is active, Healthy, and RunningAtMaxScale.
  Log Analytics for that revision recorded
  `[Server] Listening on port 3000 (production); initializing.` at
  `2026-12-06T14:19:22.3700756Z` and `Migration complete.` at
  `2026-12-06T14:19:24.3085985Z`. The filtered log query found no blob
  authorization errors.
- The production Static Web Apps CLI deployment completed successfully at
  `https://nice-mud-0f780fb03.7.azurestaticapps.net`; Azure reports this as the
  `kh-prod-web` default environment. Browser-canvas page inspection timed out,
  so page-level content verification was unavailable.
- Live RBAC verification found the storage account's
  `Storage Blob Data Contributor` assignment pointed to stale principal
  `3de9fb6f-a487-4191-8f61-fed9d5e5db3b`, not the active Container App identity
  `33431199-d9a7-4bdc-a894-54eb77964f6a`. Restored the same IaC-defined role at
  the storage-account scope for the active identity and verified the effective
  assignment. The registry continues to use its existing secret-based pull
  configuration.

## Previous release — Destination-aware publishing

- Deploy all current working changes to the existing production Container App
  and Static Web App. Migration 192 ran during backend startup; infrastructure,
  targets, identities and permissions remained unchanged. Backend v376 is live.
- Validation completed 2026-12-06T13:31Z. Backend and frontend typechecks,
  production builds, applicable infrastructure checks and ACR build passed.
  Backend v376 reached Healthy / RunningAtMaxScale; migration 192 completed.
  The Static Web App returned HTTP 200 with the deployed bundle.
- The Container App retains its system-assigned identity. Its registry pull
  uses the established secret-based configuration, not managed identity.

## Previous release — Memory consolidation controls

- Deploy the Memory consolidation controls as a frontend-only release to the
  existing production Static Web App. The feature adds a read-only Athena
  consolidation review and individual reviewable Build drafts for active
  instructions and rules; it does not edit saved memories or dispatch work.
- No backend, migration, infrastructure, role, secret, or authentication
  changes. The existing backend remains at `kh-prod-api:v375`.

**Release validation checklist (AZCLI, existing-resource frontend release):**
- [x] Fetch `origin` and merge `origin/main`; already current at `3fe9fa72`.
- [x] Azure CLI identity and existing `kh-prod-web` target verified in
  `Alliance Tenant Reporting` / `rg-knowledge-hub-prod`.
- [x] Frontend and backend `tsc --noEmit` and production builds passed.
- [x] Focused Memory implementation-spec regression test passed (1/1);
  `git diff --check` passed.
- [x] No infrastructure or role changes; existing IaC, policy and role
  validation remains applicable and no backend image build is needed.
- [x] Production Static Web App deployment succeeded; the custom-domain root
  and matching built JavaScript asset are available.

**Section 7: Validation proof — Memory consolidation controls
(2026-12-05T22:50Z):**
- `git fetch origin` and `git merge --no-edit origin/main` succeeded; main was
  already integrated. Feature commit `069293a7` is based on `3fe9fa72`.
- `az account show --query "{name:name,id:id}" -o json` confirmed Alliance
  Tenant Reporting (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`).
  `az staticwebapp show --name kh-prod-web --resource-group
  rg-knowledge-hub-prod --query "{name:name,location:location,defaultHostname:defaultHostname}"
  -o json` confirmed the existing West Europe target and
  `nice-mud-0f780fb03.7.azurestaticapps.net`.
- Frontend and backend `npx tsc --noEmit`, and `npm run build` in both
  projects, passed. `node ../scripts/run-isolated-tests.mjs --frontend
  --test-file=memoryBuildSpec.test.ts` passed 1 test, 0 failures.
- The production backend image is still `kh-prod-api:v375`. No backend,
  database, infrastructure or role changes are included, so backend image,
  Bicep/template, what-if, Docker and static-role checks are not applicable.
- At `2026-12-05T22:51Z`, `npx --yes @azure/static-web-apps-cli deploy ./dist
  --deployment-token [REDACTED] --env production` completed successfully for
  `kh-prod-web`. The production root
  `https://athena.themicrosoftcloudblog.com/` returned the Athena app shell
  referencing `index-BujCOTgK.js`; that asset also returned JavaScript from
  the Static Web App hostname.

## Current release — Editorial Sparks and evening voice reflection

- Deploy all pending working changes, including Editorial Sparks and the
  voice-first evening reflection, their documentation and migration 191, using
  the existing AZCLI application-release recipe. Migration 191 runs at backend
  startup; no infrastructure, targets, identities or permissions are changing.

**Release validation checklist (AZCLI):**
- [x] Sync with `origin/main` and confirm the existing Azure targets.
- [x] Reuse previous template, what-if, policy and static role validation for
  unchanged infrastructure; confirm the production subscription and targets.
- [x] Backend, frontend and Desktop builds/type-checks pass.
- [x] Frontend and Desktop suites pass. Backend full suite failures were fixed
  narrowly and both affected files passed isolated reruns.
- [x] ACR no-push build of the exact pending backend source passes.

**Section 7: Validation proof — Editorial Sparks and evening voice reflection
(2026-12-05T18:18Z):**
- `git fetch origin` and `git merge --no-edit origin/main` confirmed current
  release base `a8558274`. Backend and frontend `tsc --noEmit` passed; backend
  production build passed; frontend production build transformed 2,932 modules.
- `node ../scripts/run-isolated-tests.mjs --frontend` passed all 399 reported
  cases. Athena Desktop build and its desktop/Daily Insights tests passed
  (12 passed, 1 platform-specific skip).
- The first backend full-suite run reported 1,178 passes and two failures:
  the dialogue-policy prompt wording assertion and a Spark test constant that
  shadowed the global `URL` constructor. The policy wording and case-insensitive
  assertion were corrected; `athena-dialogue.test.ts` passed all 26 cases and
  `spark-grounding.test.ts` passed all 11 cases on isolated reruns. The full
  backend suite was not rerun.
- ACR no-push Docker build `cac6` succeeded with the pending backend sources.
  Azure CLI confirmed the Alliance Tenant Reporting subscription, existing
  ACA/SWA targets, and pre-release backend image `v374`. No infrastructure or
  role assignment changed.

## Previous release — database and graph query optimizations

- Release the approved indexed exact-ID reads, publishing-source topic index,
  batched node synchronization, graph/taxonomy load reductions and graph timeout
  handling to the existing production targets. Exclude unrelated workspace edits.
- Recipe: AZCLI application release; migration 189 adds
  `publishing_sources_topic_discovered`. Infrastructure, identities, roles,
  permissions and production targets are unchanged.

**Release validation checklist (AZCLI):**
- [x] Azure authentication and existing production targets verified.
- [x] Unchanged infrastructure/template/policy validation reused from the
  previous release; live identity roles verified unchanged.
- [x] Backend container build completed without pushing an image.
- [x] Release suites, both TypeScript checks and both application builds.

**Section 7: Validation proof — query optimizations (2026-12-04T01:33Z):**
- `git fetch origin` and `git merge --no-edit origin/main` confirmed the
  validated release base at `280c970d`. A staged-index snapshot excluded
  unrelated workspace edits and local application credentials.
- Both `npx tsc --noEmit` checks and `npm run build` passed in that snapshot.
  The frontend isolated release suite passed all 404 reported tests.
- `node scripts/run-isolated-tests.mjs` reported 1,136 backend passes and
  one calendar assertion failure during the long concurrent run. The failed
  file passed all five cases when rerun alone through the isolated runner.
  Separate isolated connection and weekly-evidence checks passed all 13 cases.
- ACR no-push container build `cac2` succeeded. Live Container App and Static
  Web App queries confirmed the documented existing targets; live identity
  role assignments remain empty. No infrastructure or RBAC changes are needed.
- Backend image at preflight is `kh-prod-api:v372`; migration 189 will be
  applied by the normal startup migration runner, not manually.
- Query Store capture was enabled separately for production profiling.
  These checks do not establish that every database query is optimized or
  that graph responses remain below eight seconds under contention.

## Previous release — Athena context safeguards

- Deploy the committed Athena context safeguards to the existing production
  targets, excluding unrelated workspace changes. `ATHENA_CONTEXT_SELECTION`
  remains enabled.
- Recipe: AZCLI application release; migration 188 adds protected user-summary
  and notification watermarks. Infrastructure, identities, roles and targets
  are unchanged.

**Release validation checklist (AZCLI):**
- [x] Azure CLI authentication and existing target verified.
- [x] Bicep compilation, template validation and what-if preview.
- [x] Backend container build, Azure policy and static role review.
- [x] Release suites, TypeScript checks and application builds.

**Section 7: Validation proof — Athena context safeguards (2026-12-02T11:19Z):**
- `git fetch origin` and `git merge --no-edit origin/main` confirmed the release
  base matched main at `3a1a9aed`. The release contains migration 188.
- Azure CLI authentication, `az bicep build`, template validation, what-if
  preview and resource-group policy and role checks passed. What-if used
  non-production placeholder parameters and was not applied. ACR no-push
  container builds `caby` and `cac0` passed.
- Both `npx tsc --noEmit` checks and `npm run build` passed in the isolated
  release snapshot. The frontend release suite passed 406 tests.
- The backend suite coordinator stalled after reporting 64 passing workforce
  tests. Unreported test files were completed individually: 97 passed, and six
  failed or timed out initially. After fixing the podcast fixture, the six
  affected checks passed, including 93 publishing, 29 semantic and eight
  podcast tests. The changed backend checks passed after the exclusion error
  fix, including all 15 safety cases and all eight specialist handoff cases.

## Previous release — central Bluesky hashtag words

- Deploy the Bluesky scheduled-post hashtag word list and Athena management to
  the established production targets. Exclude unrelated workspace changes.
- Recipe: AZCLI application release; migration 186 seeds the editable list.
  Infrastructure, roles and existing targets are unchanged.

**Release validation checklist (AZCLI):**
- [x] Azure CLI authentication and existing target verified.
- [x] Bicep compilation, template validation and what-if preview.
- [x] Backend container build, Azure policy and static role review.
- [x] Release suites, TypeScript checks and application builds.

**Section 7: Validation proof — central Bluesky hashtag words (2026-12-01T23:50Z):**
- `git fetch origin` confirmed the release base matches `origin/main`.
  Backend and frontend `npx tsc --noEmit` and `npm run build` passed in the
  isolated release snapshot, excluding unrelated workspace edits.
- `node scripts/run-isolated-tests.mjs` reported 1,151 backend passes and one
  failing test that added a duplicate seeded word. After correcting that test,
  isolated `node --import tsx/esm --test scripts/bluesky.test.ts
  scripts/publishing-api.test.ts` passed all 12 cases without forced exit.
  The frontend isolated release suite passed.
- Azure CLI authentication, `az bicep build`, resource-group policy check,
  managed-identity role query and ACR no-push container build `cabu` passed.
  Infrastructure and roles are unchanged; template validation and what-if
  preview from the previous release remain applicable and were not applied.

## Previous release — Bluesky reply drafts

- Deploy the existing reply-drafting changes to the established Container App
  and Static Web App. Keep unrelated workspace edits out.
- Recipe: AZCLI application release; migration 185 creates reply-draft tables.
  Infrastructure, roles and existing targets are unchanged.

**Release validation checklist (AZCLI):**
- [x] Azure CLI authentication and existing target verified.
- [x] Bicep compilation, template validation and what-if preview.
- [x] Backend container build, Azure policy and static role review.
- [x] Release suites, TypeScript checks and application builds.

**Section 7: Validation proof — Bluesky replies (2026-12-01T15:17Z):**
- `git fetch origin` confirmed the release base matches `origin/main`.
  Both `npx tsc --noEmit` checks and `npm run build` passed in the isolated
  release snapshot, excluding unrelated workspace edits.
- `node scripts/run-isolated-tests.mjs` reported 1,164 backend passes and no
  failures; all seven reply and both discovery tests were reported passing.
  The frontend isolated release suite passed.
- Azure CLI authentication, `az bicep build`, template validation, what-if
  preview and resource-group policy check completed. ACR no-push container
  build `cabs` passed. Infrastructure and role definitions are unchanged.
  The what-if preview used non-production placeholder parameters and was not
  applied.

## Previous release — scheduled Bluesky hashtags

- Deploy the existing Bluesky-only scheduled-post changes to the established
  Container App and Static Web App. Keep unrelated workspace edits out.
- Recipe: AZCLI application release; no infrastructure, role or migration changes.

**Release validation checklist (AZCLI):**
- [x] Azure CLI authentication and existing target verified.
- [x] Bicep compilation, template validation and what-if preview.
- [x] Backend container build, Azure policy and static role review.
- [x] Release suites, TypeScript checks and application builds.

**Section 7: Validation proof — Bluesky hashtags (2026-12-01):**
- Fetched and merged `origin/main`; both TypeScript checks and application
  builds passed against an isolated release snapshot without unrelated edits.
- The backend isolated release suite reported 1,149 passing and zero failures;
  affected hashtag, Discover, podcast and Jobs cases were reported passing.
  The frontend isolated release suite passed.
- Azure CLI authentication, Bicep compilation, template validation, what-if
  preview and resource-group policy check completed. ACR no-push container
  build `cabq` passed. Infrastructure and role definitions are unchanged.
  The what-if preview used non-production placeholder parameters and was not
  applied.

## Previous release — publishing and Bluesky discovery

- Deploy the existing publishing fixes and daily Bluesky discovery to the
  established Container App and Static Web App, without infrastructure changes.
- Keep unrelated workspace edits out of the release. Validate the release
  snapshot with both TypeScript checks, release suites and builds before
  pushing or deploying it.
- Release checks: Azure authentication, Bicep compilation, template validation,
  what-if preview, backend container build, Azure policy and static role review.
- Live automatic following has not been verified.

**Release validation checklist (AZCLI):**
- [x] Azure CLI installation and authentication.
- [x] Bicep compilation, template validation and what-if preview.
- [x] Backend container build and Azure policy validation.
- [x] Release suites, TypeScript checks and application builds.
- [x] Static role review and recorded validation proof.

**Section 7: Validation proof — publishing release (2026-11-30T15:11Z):**
- Synced with `origin/main`; both `npx tsc --noEmit` checks and application
  builds passed against the release snapshot without unrelated workspace edits.
- The full backend and frontend isolated suites ran from the workspace. Three
  stale assertions failed; the affected publishing checks passed against the
  corrected release snapshot (106 backend and 17 frontend reported passing).
  Two discovery recovery and pagination checks also passed in the snapshot.
- Azure CLI authentication, Bicep compilation, template validation, what-if
  preview and resource-group policy check completed. Infrastructure and role
  assignments are unchanged. ACR no-push build `cabn` passed from release
  commit `f0fd929b`. The preview was not applied.

**Deployment result — 2026-11-30 UTC:** Backend image `kh-prod-api:v367`
(ACR run `cabp`) is running on healthy revision `kh-prod-api-vnet--0000366`
with 100% traffic. Migration 184 completed and the production frontend serves
`assets/index-Bko__qbW.js`. The first Bluesky discovery run started at
15:24 UTC; at verification it was running with 16 confirmed follows.

## Previous release — database-backed Athena skills

**Status:** Deployed

- **Goal:** Deploy the existing local skills, separate agent catalogue and HTML
  source-display changes. Skill configuration lives in the shared database;
  migration 183 has already been applied there.
- **Environment:** Production, existing Alliance Tenant Reporting subscription.
  Backend Container App `kh-prod-api-vnet` and registry `cad79107555facr` are
  in UK South; Static Web App `kh-prod-web` is in West Europe.
- **Recipe:** AZCLI application release using the repository's existing manual
  deployment runbook. No infrastructure, subscription, region, RBAC or
  dependency changes are planned.
- **Capacity:** No new Azure infrastructure resources are being provisioned.
  The existing Container App receives a new image revision, and the existing
  Static Web App receives a new frontend build.
- **Validation:** Synchronize with `origin/main`, run both TypeScript checks,
  the required release suites and builds, check the unchanged infrastructure
  and policy, and validate the backend container build. Record actual results
  before marking this release validated.
- **Deployment:** Commit the release changes, push the synchronized branch and
  main, build the next registry image from main, update the existing Container
  App, deploy the frontend build, and check startup logs, revision health and
  the served frontend. Do not include unrelated `.impeccable` files.
- **Known limitation:** Automatic skill activation and a saved Athena-proposed
  edit have not yet been verified end to end.

**Release validation checklist (AZCLI):**
- [x] Azure CLI and authentication.
- [x] Compile Bicep, validate the template and inspect a what-if preview.
- [x] Validate the backend container build and Azure policy.
- [x] Run release suites, TypeScript checks and application builds.
- [x] Record current validation proof before deployment.

**Section 7: Validation proof — skills release (2026-11-30):**
- `git fetch origin` confirmed the local base matches `origin/main`; both
  `npx tsc --noEmit` checks, application builds and `git diff --check` passed.
- The frontend isolated suite reported two stale navigation assertions; both
  affected files passed after correction. The HTML source checks passed 3/3.
- The backend full run was interrupted after 46 passing workforce checks.
  The remaining 18 workforce checks passed separately, and the 103 other
  unreported files reported 1,073 passing and four failing. The affected Jobs,
  dialogue, Daily Insights and focused-context checks passed after corrections.
  Additional affected backend checks reported 38 passing and one stale
  assertion, which passed on rerun.
- Daily Insights transport tests now isolate their memory queries. The
  focused-tool schema budget was adjusted from 65% to 66% for the separate
  agent and skill tools; measured size is 104,880 of 160,921 characters.
- Azure CLI authentication, Bicep compilation, template validation, what-if
  preview and resource-group policy check completed. ACR no-push container
  build `cabk` passed. Infrastructure and role definitions are unchanged.

Template validation and what-if used non-production placeholder parameters;
the preview would create additional resources and is not a deployment plan.
No infrastructure template was applied.

**Deployment result — 2026-11-30 UTC:** Backend image `kh-prod-api:v366` was
built from release commit `ca537167` (ACR run `cabm`). Revision
`kh-prod-api-vnet--0000365` is Healthy / RunningAtMaxScale with 100% traffic;
startup logs show the server listening and migrations complete. The production
frontend serves `assets/index-Bd-otLp0.js`. The live Container App identity
has no role assignments; existing storage credentials are unchanged.

## Previous deployment

**Status:** Deployed

**Current release — Athena context, watchlist and guidance completion**

- Reuse the existing production subscription, registry, Container App and Static
  Web App. No infrastructure, dependency, identity or RBAC changes.
- Complete Memory, Instructions, Rules, Skills and Jobs with revision-safe
  shared drafts, explicit takeover and confirmation-backed guidance changes.
- Preserve the existing watchlist editor and modal defaults; the watchlist
  editor remains a supported non-modal task surface with matching-draft checks.
- Add editable operational guidance, bounded Athena retrieval and truthful
  routine coverage; preserve immutable evidence and publishing safeguards.

**All validation checks pass — current release:**
- [x] Synced with `origin/main`; both TypeScript checks and `git diff --check`.
- [x] Direct affected backend regressions: memory drafts, managed Jobs and
  Discover watchlists pass.
- [x] Direct frontend watchlist draft regression passes.
- [x] Production frontend build passes.
- [x] Azure CLI target and active release image verified.
- [x] Bicep compilation passes; no infrastructure or role changes.
- [x] Static role review confirms the existing least-privilege Storage Blob
  Data Contributor assignment is unchanged.

**Section 7: Validation Proof — Athena context and guidance release (2026-11-30 UTC):**
- `git fetch origin && git merge --no-edit origin/main` reported already current.
- Backend `npx tsc --noEmit` passed. Frontend `npx tsc --noEmit && npm run build`
  passed. `git diff --check` passed.
- Isolated direct runs passed memory drafts (2/2), managed Jobs (1/1),
  Discover watchlists (23/23), frontend watchlist draft comparison (2/2),
  and Plan review (4/4).
- `az bicep build --file infra/main.bicep --stdout` passed. No infrastructure,
  dependency, identity or RBAC changes are included.
- Existing Azure targets and active image `kh-prod-api:v364` were confirmed.

**Deployment result — 2026-11-30 UTC:**
- Backend image `kh-prod-api:v365` built and pushed by ACR run `cabj` from commit
  `7b3f249f739e25594d9d2dc9b53194f55bdc1851`.
- Container App revision `kh-prod-api-vnet--0000364` reports Healthy /
  RunningAtMaxScale and serves the `v365` image. Startup completed migrations,
  prewarmed 8/8 database connections and the `/health` endpoint returned `ok`.
- Frontend production deployment served custom domain
  https://athena.themicrosoftcloudblog.com with the validated bundle.
- Live Container App identity role check found no managed role assignments;
  the application continues to use its existing account-key/connection-string
  secret configuration for storage access.

**Current release — Athena topic boundaries and complete structured queries**

- Reuse the existing production subscription, registry, Container App and Static
  Web App. No infrastructure, dependency, identity, permission or migration changes.
- Decision-1 controls active topic history and historical reference expansion.
  Boundaries survive follow-ups without deleting the original conversation.
- Structured chat lists consume every cursor, condense oversized results across
  all pages and require original-source evidence for insights. Failed queries
  cannot produce a success-shaped answer or the misleading partial-count prefix.

**All validation checks pass — current release:**
- [x] Fetch/merge origin/main; both TypeScript checks and production builds.
- [x] Full isolated backend and frontend release runs; affected checks resolved.
- [x] Complete affected-file run without force-exit truncation.
- [x] Existing Azure targets, unused v364 tag and unchanged infrastructure checked.
- [x] Bicep compilation and resource-group policy check.
- Existing Dockerfile and locks are unchanged. The production ACR build from
  the synchronized main commit must succeed before updating the Container App;
  no provisioning, template deployment or role changes are required.

**Section 7: Validation Proof — topic/query release (2026-11-23T14:37Z):**
- `git fetch origin && git merge --no-edit origin/main` is current.
  Both `npx tsc --noEmit`, both `npm run build` and `git diff --check` pass.
- The full backend isolated runner reported 1,102 passes and one assertion still
  expecting the removed partial-result wording. After updating that assertion,
  all four affected files ran directly with isolated credentials and without
  `--test-force-exit`: 83/83 pass. This includes the 1,205-record cursor regression,
  all-page synthesis, query failures, original-source evidence distinctions,
  persisted topic boundaries and concurrent summary protection.
- The frontend isolated release runner passed every reported case with zero
  failures. Full suites were not repeated after the assertion-only correction.
- Azure confirms Alliance Tenant Reporting, backend v363, port 3000 and the
  existing production Static Web App. Image v364 is unused. Registry pulls use
  existing credentials; no managed-identity/RBAC changes are needed.
  `az bicep build --file infra/main.bicep --stdout` passed, and the resource group
  has zero policy assignments. Infrastructure and dependency manifests are unchanged.
- No browser was opened and no authenticated live Athena conversation was run;
  live model behaviour remains unverified. Deployment verification will check
  the image, active revision, startup/migration logs and served frontend.

**Current release — publishing approval and scheduling**

- Reuse the existing production subscription, container app, registry and
  static web app; no infrastructure, dependency, identity or RBAC changes.
- Apply migration 168 for publishing-editor presence. The user confirmed all
  publishing editors are saved and closed; existing tabs must be refreshed.
- Approved content proceeds without another approval; weekly updates are
  automatically approved and podcast campaigns retain explicit approval.

**All validation checks pass — current release:**
- [x] Azure CLI, existing production targets, ingress and next image tag checked.
- [x] Fetched/merged origin/main; both TypeScript checks and builds passed.
- [x] Bicep compiled; resource-group policy and unchanged roles checked.
- [x] Release checks completed, including affected publishing regressions.
- [x] Backend Docker context verified by an ACR no-push build.

**Section 7: Validation Proof — publishing release (2026-11-23T11:23Z):**
- `git fetch origin && git merge --no-edit origin/main` was current.
  Both `npx tsc --noEmit` checks, both `npm run build` commands and
  `git diff --check` passed.
- The frontend isolated suite had one stale assertion; the corrected
  publishing feed file passed all 15 cases. The backend suite was interrupted
  after a stale publishing assertion stalled; its reported cases, the
  remaining 250 cases, the corrected 85 publishing cases and all 34 podcast
  cases passed. Two files with truncated force-exit output passed directly:
  model-call control (35) and diagrams (42).
- `az bicep build --file infra/main.bicep --stdout` passed. No infrastructure
  or role definitions changed, and there are no resource-group policy
  assignments. Registry pulls use the existing configured credentials.
  Backend v361 is active and v362 was not already present.
- ACR no-push build `cabe` succeeded. The existing Dockerfile includes
  numbered database migrations. Production publishing and Athena integration
  have not been verified end to end; no browser was opened.

**Current release — research-to-draft handoff**

- Reuse the existing production subscription, container app, registry and
  static web app; no infrastructure, dependency, identity or RBAC changes.
- After Iris saves research, Athena updates the authorised original writing
  draft only after registered editors have saved and closed. A lost editor
  registration requires the user's explicit, registration-bound confirmation.
- Apply migration 167. The user confirmed all existing Think editors are saved
  and closed; older clients must refresh before editing after deployment.

**All validation checks pass — current release:**
- [x] Azure CLI, production targets, ingress and next image tag checked.
- [x] Fetched/merged origin/main; both TypeScript checks and builds passed.
- [x] Bicep compiled, policy assignments checked and existing roles reviewed.
- [x] Both isolated release suites and affected regression cases passed.
- [x] Backend Docker context verified by an ACR no-push build.

**Section 7: Validation Proof — research-to-draft handoff (2026-11-21T03:42Z):**
- `git fetch origin && git merge --no-edit origin/main` was current; a second
  fetch after validation confirmed main had not advanced. Both `npx tsc
  --noEmit` checks, both `npm run build` commands and `git diff --check` passed.
- Backend `npm run test:isolated` reported 1,136 passing, including all 16
  research cases. The frontend release suite reported 403 passing, including
  all four note-recovery cases.
- `az bicep build --file infra/main.bicep --stdout` passed. No infrastructure or
  role definitions changed, and there are no resource-group policy assignments.
  Existing production storage and registry use their configured secret
  references. Backend v360 is active, and v361 was not already present.
- ACR no-push build `cabc` succeeded. The existing Dockerfile includes numbered
  database migrations. Local `dist/index.html` references
  `/assets/index-DxsRsBZB.js`.
- The user confirmed all existing Think editors are saved and closed. Browser
  verification was declined; the live research-to-draft handoff remains
  unverified. No existing research job was restarted.

**Previous release — Iris research continuation, targeted reading and chat hierarchy**

- Reuse the existing production subscription, backend container app and static
  web app; no infrastructure, dependency, identity or RBAC changes.
- Preserve research checkpoints across bounded timeout continuations, reuse
  saved search results and batch reads. Structured long pages can be skimmed
  before reading relevant sections; full reads remain the fallback.
- Persist the exact commissioning message for chat handoffs; display linked
  Iris activity beneath that message and leave unlinked activity separate.
- Apply migration 166 and deploy backend and frontend from the synchronized
  source. No failed research job is resumed as part of this deployment.

**All validation checks pass — current release:**
- [x] Azure CLI authentication, existing targets and ingress 3000 verified.
- [x] Fetch/merge origin/main; both application TypeScript checks pass.
- [x] Existing Bicep compiles; policy assignments checked.
- [x] Both isolated release suites, including affected regression cases.
- [x] Both production builds.
- [x] Record current proof and verify the next image tag before deployment.
- Template validation/what-if and provisioning do not apply to this
  application-only release; the ACR build must succeed before the app update.

**Section 7: Validation Proof — Iris research and chat hierarchy (2026-11-20T03:43Z):**
- `git fetch origin && git merge origin/main` reported already current.
  `npx tsc --noEmit` passed in both packages; `git diff --check` passed.
- Both `npm run test:isolated` release suites passed: backend 1,111 reported,
  frontend 418 reported, zero failures. All cases in the affected research,
  workforce, article-reading and Athena-motion files appeared in the output.
- Both `npm run build` commands passed. Docker was unavailable locally; ACR
  run `caba` built the current backend context with `--no-push` successfully.
- Azure CLI confirmed the existing subscription, app targets and port 3000;
  Bicep compiled, resource-group policy assignments were zero, v359 is active,
  and image tag v360 is unused. Infrastructure and RBAC are unchanged.
- The user declined browser verification. Actual browser presentation and a
  resumed research run are not verified; no failed research job was restarted.
- Production source `62905dcf` was pushed to the release branch and main. ACR
  run `cabb` built `kh-prod-api:v360` from main. Revision
  `kh-prod-api-vnet--0000359` is Healthy, RunningAtMaxScale and receives 100%
  of traffic. Startup applied migration 166 and completed migrations.
- Static Web Apps production deployment succeeded; the custom domain serves
  the built frontend bundle `/assets/index-CSeCPAdO.js`.

**Previous release — Athena research, Discover usage and chat status (2026-11-20 UTC)**

- User approved completing all discussed changes, including Iris animation and
  the standalone Updates toolbar, followed by deployment to the existing targets.
- Current-query context and strict quoted-article retrieval replace unrelated
  internal matches. Iris checks actual outgoing search topics, not the internal
  brief, and does not invent a domain-allowlist requirement.
- The original Tavily account remains primary; the encrypted second account is
  the first fallback. Optional Brave remains unconfigured, with no paid plan.
- Automatic Watchlists run weekly, use selected feeds first and search once per
  company with an evidence gap. Manual Run now retains broader research.
  Migrations retain historical runs and add verified company/news/analyst feeds.
- Chat working status reuses Athena's ribbon and the approved Iris Evidence Fold.
  Standalone chat reuses Updates, including active general chat turns and cancel.
- Application-only AZCLI release. No infrastructure, identity or RBAC changes.
  The existing developer database firewall rule was refreshed; local direct
  database access still times out, so production database checks use the existing
  Container App shell instead.

**All validation checks pass — current release:**
- [x] Azure CLI authentication, existing targets and ingress 3000 verified.
- [x] Fetched/merged origin/main; both application TypeScript checks passed.
- [x] Existing Bicep compiles; zero applicable resource-group policy assignments.
- [x] Backend and frontend isolated release suites, including new regressions.
- [x] Both production builds.
- [x] Record current proof and verify the next image tag before deployment.
- Template validation/what-if and provisioning are not applicable: no
  infrastructure change is being submitted. The ACR Docker build must succeed
  before updating the Container App. Registry-secret image pulls are unchanged.

**Section 7: Validation Proof — Athena research release (2026-11-20 UTC):**
- `git fetch origin && git merge --no-edit origin/main` reported already current.
  Both packages passed `npm run typecheck` and `npm run build`; `git diff --check`
  passed. The frontend build is retained unchanged for production deployment.
- Ran each full isolated release suite once. Frontend: 413 checks passed, zero
  failures. Backend: 1,129 reported, one quiet-week coverage regression found.
  Restored the existing healthy-feed/prior-coverage behavior; all 15 Watchlist
  checks then passed. Repeated only the affected backend typecheck/build.
- All declared affected checks were reported: dialogue 14, research 7,
  Watchlists 15, focused context 22, knowledge search 16, Brave 2, Tavily
  fallback 1. This includes strict quoted-title retrieval, topics-only research
  disclosure checking, quota/empty/invalid-request fallback behavior, and
  idempotent weekly/feed migration preserving baselines and historical runs.
  Frontend checks include metadata-bound Iris identity and retained cancellation.
- `az bicep build --file infra/main.bicep --stdout` passed. Azure confirms the
  existing subscription/targets, port 3000, registry-secret pulls, backend v358,
  unused v359 image tag and zero resource-group policy assignments. No dependency,
  Dockerfile, infrastructure, role or identity changes are being deployed.
- Existing production shell read-back confirmed canonical AWS, Google Cloud,
  OpenAI, InfoQ and The Register source records. Local PostgreSQL network access
  remains unavailable. No browser was launched; live animation/layout behavior
  has not been browser-verified.
- Production rollout completed from source `5da4eb5eabc1eb01b61dd399d8eb7386b2aca6c8`.
  ACR run `cab9` successfully built/pushed `kh-prod-api:v359`. Revision
  `kh-prod-api-vnet--0000358` is Healthy, RunningAtMaxScale, latest-ready and
  receives 100% of production traffic. Startup applied migrations 164 and 165,
  completed migration successfully and prewarmed 8/8 database connections.
- Production read-back confirms both Watchlists are weekly, none remain daily,
  and every Watchlist has at least six selected feeds. All six newly registered
  feeds are active. Both Tavily credentials decrypt/load successfully. One
  bounded real public query failed on the primary account, fell back to the
  second, and returned a result. The exact quoted article lookup returns no
  matches rather than unrelated finance/SDLC documents.
- Static Web Apps production deployment succeeded. The served frontend at
  https://athena.themicrosoftcloudblog.com matches the validated build
  byte-for-byte: `/assets/index-CZtbTceL.js`, SHA-256
  `1a579308f9c77e28185a4c62e0d1fa1bb9a285a7e00a9b72e14e0ed4b6c48b15`.
  Live identity/role configuration is unchanged; no role assignments were added.

**Section 7: Validation Proof — Athena editorial judgment release (2026-11-19 UTC):**
- The user approved deploying the Athena persona changes together with the
  existing Design panel, Think navigation and architecture changes.
- Fetched and merged `origin/main`; both application TypeScript checks and
  production builds passed. The backend isolated release suite reported 1,125
  passes and zero failures, including all eight persona regression checks; the
  frontend isolated release suite reported zero failures.
- `az bicep build --file infra/main.bicep --stdout` passed. Verified the existing
  Alliance Tenant Reporting targets, backend v357, ingress port 3000, registry,
  Static Web App, unused v358 tag and zero resource-group policy assignments.
  The existing application-only release does not provision infrastructure,
  change identity, RBAC or secrets, or run a template what-if.

**Section 7: Validation Proof — concise workforce documents release (2026-11-19 UTC):**
- Synced `origin/main`, preserving the existing application work. The user
  approved consolidating the deployment-record conflict; application changes
  merged without a content conflict.
- Backend and frontend `npx tsc --noEmit` and production builds passed. A narrow
  source syntax correction and removal of the merged legacy `tags` property
  from Design reindexing passed the subsequent backend check/build.
- Reused the completed earlier full-suite evidence for unchanged functionality.
  Affected isolated checks passed: Design (23), workstream context (7),
  graph atlas (3), note history (2), note list (1), workforce readiness (3)
  and frontend Design artifacts (4). Failed-to-load checks were rerun only
  after correcting the source syntax. Reported counts match declared checks.
- `az bicep build --file infra/main.bicep --stdout` passed. Verified existing
  Alliance Tenant Reporting subscription, backend v356, port 3000, ACR registry,
  Static Web App and unused v357 tag. Zero resource-group policy assignments
  and no applicable principal role assignments; registry-secret image pulls,
  existing identity, dependencies, Dockerfile and deployment topology unchanged.
- Saved Invoice Spec revision 3 through the protected note-writing service:
  4,817 to 1,332 words, with three native editable tables. Read-back confirmed
  exact saved content, a recoverable prior version, unchanged Architecture,
  Use Case and Design selection. No approval or Imagine creation was performed.
- Production rollout completed: ACR run `cab7` built/pushed `kh-prod-api:v357`
  from exact main commit `8c2663a646e34181a36776d55b35117879a56222`.
  Backend revision `kh-prod-api-vnet--0000356` is Healthy, RunningAtMaxScale,
  latest-ready and receives 100% of production traffic. Startup confirms
  migrations complete, database prewarm 8/8 and production workers/scheduler
  without migration/configuration errors.
- Static Web Apps production deployment succeeded. The served frontend at
  https://athena.themicrosoftcloudblog.com matches the validated build
  byte-for-byte: `/assets/index-DYCEdqrJ.js`, SHA-256
  `82d4b01771e46275d1332d042f9070fc9ebba35c540b55d476c17c2b57a4ec18`.
  Registry-secret image pulls and existing identity/role configuration are
  unchanged. Subsequent Architecture corrective source edits are not part of
  this deployed image.

**Current release scope (2026-11-19):**
- User approved shortening the Invoice Workforce Spec and deploying the existing
  application changes. Keep the saved Architecture decision record, rich-text
  editing, human approval boundaries and the optional Diagram unchanged.
- Reuse the existing application-only AZCLI targets, subscription and locations.
  No new infrastructure, RBAC, identity, credentials or Desktop changes.
- Preserve the completed prior full-suite evidence below; rerun affected checks
  for subsequent source changes and build both packages before rollout.
- Invoice content changes are revision-checked edits, not Spec approval,
  Imagine creation, workforce execution or a deployment of that workforce.

**Earlier local validation — workforce definition candidate (2026-11-19):**
- `git fetch origin` and `git merge --no-edit origin/main` confirmed the base is current.
- Backend and web `npx tsc --noEmit` and `npm run build` passed. `git diff --check` passed.
- `node scripts/run-isolated-tests.mjs` initially reported 1,037 passed and two failed.
  Corrected the publication and workforce-generation fixtures and the Atlas query expectation.
  Reruns with `--test-file=designs.test.ts` (23 passed) and `--test-file=graph-atlas.test.ts`
  (3 passed) passed. The frontend release log contained 392 passes and no failures.
- At that checkpoint, the saved Invoice Spec had one unresolved handoff finding
  and a pending proposal, not an approved Spec or prepared Imagine mapping. Isolated
  generation uses a mock model and is not proof of a complete live blueprint.
  No Imagine write was performed.

**Section 7: Validation Proof — workforce definition application release (2026-11-19 UTC):**
- Application source `8f6ff512`, isolated from unrelated note taxonomy work. Both TypeScript checks and production builds passed. The earlier full release suites passed with affected reruns; the interrupted isolated full run is not counted as a pass. Isolated Design integration (23), workforce readiness (3), Build (3), and web Design checks (4) passed.
- Preflight: `az bicep build --file infra/main.bicep` passed. No infrastructure changes are being deployed. Account, registry, port 3000, pre-release image v355, unused v356 tag, and production Static Web App were verified; zero applicable resource-group policies. Registry-secret pull configuration is unchanged; no role or identity changes are required.
- Release only the application. Do not approve the Invoice Spec or publish a workforce in Imagine as part of deployment.

**Design sections, workstream context and sidebar release (2026-11-17):**
- User requested deployment of the completed local changes. Reuse the existing
  AZCLI application-only targets and subscription below; no infrastructure,
  region, identity, credentials, RBAC, Desktop or migration changes.
- Keep independent Design section documents and native handwritten Use cases,
  preserve existing saved originals, share the maintained workstream context
  with Athena and generation, and handle source captions during Markdown export.
- Project bounded sidebar previews in PostgreSQL instead of transferring full
  note bodies. Keep grouping, search, pagination, counts and full-note retrieval.
- All validation checks pass:
  - [x] Core validation: origin/main sync, both application typechecks and full
    backend/frontend isolated release suites once; failed/blocked checks only
    were rerun after narrow corrections.
  - [x] Build verification: both production builds passed. The existing remote
    ACR Docker build must succeed before the Container App image update.
  - [x] Policy/static role validation: existing ingress 3000 and registry-secret
    pulls unchanged; Azure reports zero applicable policies and identity roles.

**Section 7: Validation Proof - Design sections, context and sidebar:**
- Validation completed through azure-validate at approximately
  2026-11-17T10:39Z. `git fetch origin` and `git merge --no-edit origin/main`
  confirmed the worktree is current. Backend/frontend `npx tsc --noEmit` passed;
  frontend types were checked again after extracting the pure section selector.
- Full backend release run reported 1,061 passed and one failed. The new Design
  fixture incorrectly expected Markdown export to omit provenance; it now checks
  the actual empty editor body. Its legacy insert also now uses distinct UUID
  and text parameters. All 17 checks in the affected file passed on rerun.
  Other full-suite results, including the sidebar integration, are retained.
- Frontend completed 397 checks before the new test imported browser-only editor
  code. The unchanged section selector was extracted into a pure shared module,
  not replaced with browser mocks. The affected and previously blocked files
  passed another 12 checks. The full suite was not restarted.
- Both production builds passed; frontend transformed 2,919 modules. Its entry
  bundle `index-CSFnh625.js` was generated at 10:32:06Z, after the final shared
  selector source at 10:30:50Z. No later application source changes followed.
- Exact saved-note diagnostics preserved the first 100 sidebar IDs, ordering
  and previews while reducing the database transfer from 6.61 MB / 10.49 seconds
  to 50.6 KB / 0.97 seconds. User confirmed the local sidebar works again.
  Existing Design records were read without copying or rewriting note bodies.
- Azure CLI confirmed subscription c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28, image
  v354, ingress 3000, registry-secret pulls and the existing SWA hostname
  nice-mud-0f780fb03.7.azurestaticapps.net. Image tag v355 is unused. Dockerfile
  retains Node 22, lockfile builds and all numbered migrations. No infrastructure
  provisioning or role changes apply to this application-only release.
- Local automatic scheduling remains disabled with the isolated specialist pool.
  No browser automation, live approval, delivery or synthetic production edit
  was performed as part of release validation.

**Deployment proof - Design sections, context and sidebar (2026-11-17):**
- Implementation commit `670e2e51` was pushed to the session branch and main.
  ACR run `cab5` confirms that exact Git revision and successfully built/pushed
  `kh-prod-api:v355` at 10:44:22Z before the production image update.
- Revision `kh-prod-api-vnet--0000354` is active, Healthy, RunningAtMaxScale and
  latest-ready; ingress sends 100% of production traffic to the latest revision.
  Startup confirms migration completion, pool warmed 8/8, the production
  specialist worker and scheduler, without migration or configuration errors.
- Static Web Apps production deployment succeeded. At 10:47:18Z,
  https://athena.themicrosoftcloudblog.com returned HTTP 200 and referenced
  `/assets/index-CSFnh625.js`. The served bundle matches the local production
  build byte-for-byte, SHA-256
  `068d7f7bea3dd61e59139d528998d4a4dae9e163ff31a5b134f3d329bfe07d9a`.
- Live role verification: `az role assignment list --all` filtered to existing
  principal `33431199-d9a7-4bdc-a894-54eb77964f6a` still returns no assignments.
  Registry-secret authentication and the application's existing credential
  configuration are unchanged; no new roles are required for this release.
- No Desktop rebuild, infrastructure provisioning, manual production content
  rewrite, approval or delivery was performed. Local servers remain available
  with automatic local scheduling disabled.

**Imagine handwritten design harness release (2026-11-17):**
- User requested production deployment before local testing. Reuse the existing
  AZCLI application-only targets and subscription documented below. No new
  infrastructure, credentials, RBAC, region, identity or Desktop changes.
- Add the separate Imagine demo flag, conditional Workforce tab, saved
  specification readiness/user approval gate and revision-bound workforce
  contract generation/checks. Outputs remain in Think; no Imagine records,
  demo implementation or runtime acceptance are claimed.
- Production startup applies additive migration 160 for the two Design columns
  and workforce asset role. Local development deliberately skips migrations
  against the shared production database; local scheduling remains disabled.
- All validation checks pass:
  - [x] Core validation: synced main, both application typechecks and existing
    backend/frontend isolated release suites once; failed checks rerun only.
  - [x] Build verification: backend/frontend production builds passed. ACR
    remote Docker build must succeed before updating the Container App.
  - [x] Policy/static role scope: existing ingress 3000 and registry-secret
    authentication are unchanged; Azure reports zero applicable assignments.

**Section 7: Validation Proof - Imagine handwritten design harness:**
- `git fetch origin` / `git merge --no-edit origin/main` confirmed the worktree
  is current before this release. Both package `npx tsc --noEmit` checks passed
  for the implementation; no source changes followed those checks before
  release validation began.
- Full isolated release suites ran once: backend reported 1,054 passed and one
  failed; all 410 frontend checks passed. The one failure exposed the new
  workforce parser's mismatch with the real note exporter: list markers change
  and Markdown export loses pipe boundaries inside native table cells.
  The narrow correction accepts standard list markers, reads saved native table
  cells rather than reparsing lossy Markdown, and rejects shifted table widths.
  The affected Design file then passed all 16 checks, including the actual
  note round trip and persisted approval invalidation. The declared test count
  matches the executed count. All other full-suite results are retained.
- Backend `npx tsc --noEmit` and `npm run build` passed after the correction.
  Frontend `npm run build` passed, transforming 2,918 modules; no frontend
  source changes followed its successful typecheck, suite or build.
- Dockerfile inspection confirms Node 22, the existing lockfile-based build
  and copying every numbered SQL migration into the runtime image. Migration
  160 will run through the existing transactional startup migration runner;
  no manual production schema or content patch was performed.
- Azure CLI confirms subscription c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28,
  existing image v353, ingress 3000, registry-secret pulls and existing SWA
  hostname nice-mud-0f780fb03.7.azurestaticapps.net. No infrastructure or
  role-assignment changes are part of this release.
- Local backend is running in development/production-data mode on port 3000
  with worker pool imagine-local-5d5e18f9; startup confirms pool warmed 8/8
  and scheduled jobs disabled. The existing frontend serves this worktree on
  port 5173. End-to-end local testing is deferred until after deployment.

**Deployment proof - Imagine handwritten design harness (2026-11-17):**
- Release source `794d6d00` was pushed to the session branch and main. ACR run
  `cab4` successfully built and pushed `kh-prod-api:v354` from main, completing
  at 08:20:01 UTC before the Container App image update.
- Revision `kh-prod-api-vnet--0000353` is Healthy and latest-ready; ingress
  routes 100% of traffic to the latest revision. Startup applied migration
  `160_imagine_design_harness.sql`, completed migrations and warmed 8/8 database
  connections without migration/configuration errors.
- Read-only database verification confirms migration 160 was recorded at
  `2026-11-17T08:20:45.482Z` and both non-null Design columns are present:
  `imagine_demo` (boolean) and `imagine_harness` (jsonb).
- Static Web Apps production deployment succeeded. The public site
  https://athena.themicrosoftcloudblog.com returns HTTP 200 and references
  `/assets/index-CyBekFqo.js`; the served bundle exactly matches the local build
  SHA-256 `b092d8a1cc19cfc30617af7a58fb80e881964073165bd08ae4818224f97b44d2`.
- Local backend was restarted from the released source: port 3000 listening,
  production data in development, pool warmed 8/8, isolated specialist worker
  and automatic scheduling disabled. Frontend remains listening on port 5173.
  Browser/Athena end-to-end testing and live content mutations remain deferred.

**Publishing commitments and package recovery release (2026-11-17):**
- User requested a quick deployment of the completed publishing repair. Reuse
  kh-prod-api-vnet, cad79107555facr and kh-prod-web in rg-knowledge-hub-prod /
  Alliance Tenant Reporting. No infrastructure, region, RBAC, credentials,
  production identity, worker configuration or Desktop changes.
- Preserve assigned exact-version publishing slots without repeat editorial,
  readiness or window checks; retain explicit holds and delivery safeguards.
  Keep approved-but-undated entries in Drafts and recover unfinished companions
  without rewriting passed or approved copy.
- All validation checks pass:
  - [x] Core validation: synced main, both application typechecks and existing
    backend/frontend isolated release suites once; failed checks rerun only.
  - [x] Build verification: backend/frontend production builds passed. The
    existing ACR remote Docker build must succeed before the Container App update.
  - [x] Policy/static role validation: existing targets and ingress 3000;
    registry-secret authentication unchanged; no applicable policy assignments
    or existing application-identity role assignments returned by Azure CLI.

**Section 7: Validation Proof - Publishing commitments and recovery:**
- `git fetch origin` and `git merge origin/main --no-edit` confirmed HEAD and
  origin/main are identical before the release commit. Both application
  `npx tsc --noEmit` checks passed during implementation; unchanged application
  code reuses that evidence. Backend and frontend production builds passed.
  Frontend transformed 2,917 modules; no application changes followed the builds.
- Full isolated release suites ran once: backend reported 1,047 passed and four
  failed; frontend groups reported one failure. All failures were test-fixture
  issues: UTC assumptions, artificial assigned slots in preparation tests and
  a browser-only HTML renderer in a server-side recovery-control fixture.
  Narrow fixture corrections retained the assertions and changed no application
  behavior. Only affected files were rerun: publishing 95/95,
  knowledge-monitoring 7/7, retrieval-scope 7/7 and publishingFeeds 14/14.
  All other full-suite results are retained; no full suite was repeated.
- Azure CLI confirmed subscription c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28,
  current backend image v352, ingress port 3000, secret-based registry pulls
  and existing SWA hostname nice-mud-0f780fb03.7.azurestaticapps.net.
- Browser verification was explicitly deferred after the local Microsoft sign-in
  popup failed. A read-only call to the shared topic detail projection returned
  the real stopped package, exact versions and null-slot diagnostic correctly.
  No live draft, approval, schedule or delivery was manually changed.
- Optional whole-test-project typechecks encounter existing repository test
  configuration/type errors; both production application typechecks pass.
  The existing isolated runners are the actual executable release gates.
- Release source `bfd717a5` was pushed to the session branch and main. ACR run
  `cab3` successfully built and pushed `kh-prod-api:v353` from main at
  2026-11-17T01:01:31Z before the production image update.
- At 01:02:57 UTC, revision `kh-prod-api-vnet--0000352` is active, Healthy,
  RunningAtMaxScale and Provisioned with one replica; it is latest-ready and
  receives 100% latest-revision traffic. Startup logs confirm migration
  completion, database pool warmed 8/8, production specialist worker and scheduler.
  The existing application identity still has no role assignments.
- Static Web Apps production deployment succeeded.
  https://athena.themicrosoftcloudblog.com serves `/assets/index-JdPRgWoR.js`
  with HTTP 200 and matches the validated local build byte-for-byte, SHA-256
  `50cbbb1073d8e6df5daa479c342f5644ab127cb4896a013d02ac7e17b3521fd9`.
- No Desktop rebuild, infrastructure change, manual post approval, manual
  schedule rewrite or manual delivery was performed. Existing production
  automation resumes under the deployed publishing rules.

**Publishing scheduler and Updates release (2026-11-14, previous):**
- User requested deployment of the completed changes. Reuse the existing AZCLI
  application-only targets: kh-prod-api-vnet, cad79107555facr and kh-prod-web in
  rg-knowledge-hub-prod / Alliance Tenant Reporting. No infrastructure, region,
  production identity, credentials, RBAC or worker configuration changes.
- Block same-event Bluesky duplicates before approval and scheduling, preserve
  valid approved times, and prevent overdue reservations moving with the clock.
  Expose the real blocker instead of promising another delivery check.
- Header bell opens the flat, newest-first Updates panel with state colours and
  filters; the cog retains the full Tools and settings menu. Explicit information
  events are supported without relabelling completed jobs.
- Local development uses the production sign-in identity and shared database;
  automatic scheduling/delivery remains disabled locally.
- All validation checks pass:
  - [x] Core validation: origin/main sync, both package typechecks, existing full
    backend/frontend release suites once, and directly affected regressions.
  - [x] Build verification: local backend/frontend production builds passed.
    Existing Node 22 Dockerfile and lockfile are present; ACR remote build must
    succeed before updating the production container image.
  - [x] Policy/static role validation: no new infrastructure or roles; preserve
    registry-secret authentication and ingress port 3000.

**Section 7: Validation Proof - Publishing scheduler and Updates release:**
- Validation completed through azure-validate on 2026-11-14, approximately
  08:10 UTC. `git fetch origin` and `git merge origin/main --no-edit` confirmed
  the worktree is current. Both `npx tsc --noEmit` checks passed.
- `npm run test:isolated` ran once in each package: backend reported 1,077
  passed, zero failed; frontend groups reported 391 passed, zero failed.
  The new old-legacy-duplicate, Friday-slot-stability, distinct-follow-up-cooldown
  and real-development-identity regressions explicitly passed in the full output.
- Backend `npm run build` and frontend `npm run build` passed; frontend
  transformed 2,917 modules. No Desktop files changed; no Desktop release needed.
- A read-only call to `listSchedule` against the shared database confirmed the
  real Entra duplicate has no exposed slot and reports Blocked / already posted.
  No manual send, approval change or live schedule rewrite was performed.
- Azure CLI confirmed subscription c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28,
  existing backend image v351 / ingress 3000, and the existing SWA hostname.
  Policy lookup including inherited assignments returned zero applicable
  assignments. Registry authentication remains secret-based, not managed identity.
- The existing app registration includes http://localhost:5173/signin; no Entra
  configuration changes were needed. Local backend startup confirms database
  readiness and disabled automatic scheduling; interactive identity parity still
  depends on signing in with the production account.
- Release source `54f65a30` was pushed to the session branch and main. ACR run
  `cab2` built/pushed `kh-prod-api:v352` successfully at 08:15:33 UTC from main.
  Revision `kh-prod-api-vnet--0000351` is Healthy / RunningAtMaxScale, latest-ready,
  and receives 100% production traffic. Startup logs confirm migration completion,
  pool warmed 8/8, production specialist worker and scheduler startup.
- SWA production deployment succeeded. https://athena.themicrosoftcloudblog.com
  serves `/assets/index-D-F35SHe.js` with HTTP 200 and matches the local build's
  SHA-256 `7a283c9fb5cd9046a0f63abb939746b376d368863244992362c33fa4cc01b5f5`.
  The existing system-assigned principal still has zero role assignments;
  registry-secret authentication is unchanged.
- At 08:17:21 UTC the production worker cleared the Entra duplicate's persisted
  slot and recorded the actual already-posted blocker. Read-only verification
  confirmed `scheduled_at IS NULL`; no manual resend or database patch was used.

**Workforce walkthrough and reset release (2026-11-13, previous):**
- User requested full operating/testing documentation, shutdown of the local
  dev environment, merge/push and deployment. Publish compatible Desktop 0.1.25
  for the locator/reset fixes; do not restart installed Athena automatically.
- Retain the existing AZCLI application-only targets and subscription:
  kh-prod-api-vnet, cad79107555facr, kh-prod-web / rg-knowledge-hub-prod /
  Alliance Tenant Reporting. No IaC, region, RBAC, authentication or worker
  configuration change. Use existing ACR remote Docker build.
- User explicitly approved Node 20 -> 22 for both Docker stages and the backend
  engine requirement. Assessment: local validation uses Node v22.21.0; the
  multi-stage Linux container, npm lockfile, port 3000 and entrypoint remain.
  Container Apps supports arbitrary Linux amd64 runtimes:
  https://learn.microsoft.com/azure/container-apps/containers.
- Preserve unrelated `.impeccable/hook.cache.json`. Local frontend ports 5173 /
  5174, backend ports 3000 / 3001 and isolated Desktop 43222 were stopped;
  installed Athena bridge 43129 remains. No live database reset was performed.
- All validation checks pass:
  - [x] Core validation: sync origin/main, CLI/auth, three typechecks and existing
    full isolated release suites once; rerun failed/affected checks only.
  - [x] Build verification: local backend/frontend builds, compatible Desktop
    package and successful ACR remote Docker build from pushed main. Docker is
    unavailable locally; the remote build completed before the image update.
  - [x] Azure Policy/static role validation: no new infrastructure or roles;
    preserve registry-secret authentication, ingress port and existing targets.

**Section 7: Validation Proof - Workforce/reset release:**
- `git fetch origin` confirms HEAD is one commit ahead and zero behind main;
  the pre-deploy `git merge origin/main` reported already up to date. CLI
  authentication confirms subscription c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28.
- Backend/frontend `npx tsc --noEmit` and Desktop `npm run typecheck` passed.
  Existing full release gates ran once. Backend passed 1,090 checks; one file
  failed to load with a transient Node filesystem UNKNOWN/read error.
  Only `discover-watchlists.test.ts` was rerun: all 13 checks passed.
- All frontend release groups passed except three presentation assertions.
  Fixed sentence spacing to preserve authored blank lines when Intl.Segmenter
  splits their whitespace across segments. Updated stale cue-offset expectations
  for displayed whitespace and the fifth shared-phrase action. The affected
  `presentation.test.ts` rerun passed all 43 checks; frontend typecheck passed.
- Desktop release checks passed 40/42 initially. Both failures were test-fixture
  defects: a readiness matcher also matched the serialized locator, and a VM
  fixture used a different Error constructor. Narrow fixture corrections made
  both failed reset/IPC checks pass. No product behavior was weakened.
- Backend `npm run build` passed. Frontend `npm run build` passed again after
  the spacing correction. Desktop compiled and electron-builder packaged
  Athena Setup 0.1.25.exe, its blockmap and latest.yml in session artifacts.
  The existing unsigned packaging configuration is unchanged. An initial
  packaging attempt hit EPERM on the old output folder; a fresh artifact
  directory succeeded without touching installed Athena.
- Both backend Docker stages resolve to node:22-slim; engine >=22.0.0 and local
  Node v22.21.0 agree. Dockerfile/lockfile context is present; no local Docker
  command is installed. ACR must successfully build this Dockerfile from pushed
  main before the image update. Container Apps' Linux amd64 runtime compatibility
  evidence is recorded above.
- Static roles/policy: no Bicep, Terraform, azure.yaml, RBAC or infrastructure
  changes. Existing app uses registry-secret authentication and ingress 3000.
  The azure MCP policy lookup failed with tenant-mismatch authentication; the
  correctly authenticated Azure CLI returned no applicable policy assignments
  for the production resource-group scope including inherited assignments.
- Development remains closed; only installed Athena bridge 43129 is listening.
  No new browser, physical-monitor rehearsal, saved-note mutation or installed
  Desktop restart was performed. Historical release evidence below is not
  current-release proof.
- Validation completed on 2026-11-13 at approximately 22:56 UTC through the
  azure-validate workflow; its final state is UpdateStatus. Release source
  `c2959ce4d48d9eefdc888fe0a0104ee497a515da` was pushed to the session branch and
  main without force. The unrelated hook-cache modification is preserved.
- ACR run `cab1` succeeded at 22:59:52 UTC using node:22-slim in both Docker
  stages. It built `kh-prod-api:v351` with digest
  `sha256:8320ed9bd15dcb0554a42b371f3c9617b37425b36266fe3155cc4724a368dc26`.
  The local log-stream command treated an Azure CLI warning as a PowerShell
  terminating error; inspecting ACR confirmed the build had succeeded, so it
  was not rebuilt. Only then was the existing Container App image updated.
- At 23:01:29 UTC, revision `kh-prod-api-vnet--0000350` is
  Healthy/RunningAtMaxScale, Provisioned, with one replica; it is both the latest
  and latest-ready revision and receives 100% latest traffic. Startup logs show
  listening on production port 3000, migration completion, pool warmed 8/8,
  specialist worker and scheduler startup without configuration errors.
- Live identity verification confirms the existing system-assigned principal
  `33431199-d9a7-4bdc-a894-54eb77964f6a` has no RBAC assignments; registry pulls
  continue to use the unchanged secret reference. This release adds no managed
  identity data-plane operations or permissions and changes no credentials.
- Static Web Apps production deployment succeeded. The custom hostname
  https://athena.themicrosoftcloudblog.com serves the built entrypoint
  `index-eSl4Tnfd.js` and changed compiler `scriptAnnotations-BtdVLbsw.js`.
  Both return HTTP 200 and match local SHA-256 digests byte-for-byte:
  `115991ffdd3814387728505ded8147180c5232c8d97a43fcb5b62dc43ffc0b19` and
  `94ec933190fe9518e137059c389cc17c5fc2e51141cc648446701cfbfab2c6f9`.
- Desktop v0.1.25 is published, non-draft and GitHub's latest release:
  https://github.com/richardichogan/knowledge-base/releases/tag/v0.1.25.
  Installer, blockmap and latest.yml upload digests match their local files.
  The 111,964,252-byte installer has SHA-256
  `8d0503b5892824d5c719ee22d9b5164a8099b1c9492ca393662ebc7281f01f76`;
  latest.yml references the exact matching SHA-512 and version. The existing
  unsigned packaging configuration is retained. Installed Athena was neither
  installed over nor restarted; its bridge still belongs to PID 72488.

**Turnaround walkthrough release (2026-11-13):**
- User approved deploying the existing web/backend changes and publishing
  Desktop 0.1.24. The hands-on walkthrough is deferred to the dev app.
- Retain the existing application-only AZCLI targets in Alliance Tenant
  Reporting: kh-prod-api-vnet, cad79107555facr and kh-prod-web in
  rg-knowledge-hub-prod. No infrastructure, location, identity, permissions,
  authentication, dependency or automatic-delivery configuration changes.
- Preserve the unrelated `.impeccable/hook.cache.json` working change.
- All validation checks pass:
  - [x] Core validation: sync origin/main, CLI/authentication, all three
    typechecks and the existing automated release gates.
  - [x] Build verification: backend/frontend production builds and the
    versioned Desktop package; use the existing ACR remote Docker build.
  - [x] Azure Policy and static role validation: application-only update;
    no IaC, policy or role changes to provision.
- Section 7: Validation Proof will record the completed commands and release
  health evidence below. No new browser or functional rehearsal is requested.

**Section 7: Validation Proof - Turnaround walkthrough (2026-11-13 UTC):**
- `git fetch origin` and `git merge origin/main` produced release merge
  `579fce6e` from main `5abccd09`. A subsequent fetch at 15:03 UTC confirms
  no newer main commits. The unrelated hook-cache modification is preserved.
- Backend, frontend and Desktop TypeScript checks passed. Both application
  `npx tsc --noEmit` checks passed again at 15:02 UTC after test-only fixes.
- Full isolated backend/frontend release gates ran once. Their failures were
  outdated presenter-context/recovery assertions, a missing existing audit
  migration in the design fixture, and publishing mocks that did not support
  the existing automatic source-regeneration workflow. No production behavior
  was changed to satisfy these tests.
- Only affected files were rerun with `npm run test:isolated -- --test-file=...`:
  noteText 6/6 and publishingFeeds 12/12 at 14:50 UTC, designs 14/14 at
  14:50 UTC, and publishing 89/89 at 15:02 UTC. Publishing checks retain
  hook-consistency, concurrent-copy preservation and bounded-retry assertions.
- Backend/frontend `npm run build` passed at 14:46/14:47 UTC. Desktop release
  checks passed 40/40; `npm run dist` packaged version 0.1.24 at 14:46 UTC.
  These unchanged application artifacts are reused after test-only updates.
  The existing unsigned packaging configuration is unchanged.
- Static role/policy verification: no Bicep, Terraform, azure.yaml, RBAC or
  infrastructure changes in the release. Existing subscription/targets are
  confirmed. Registry pulls retain their existing secret reference; no
  managed-identity registry migration or provisioning is required.
- The revised script replaced existing full-walkthrough note
  `65927601-7d56-4beb-912d-037b8abf8c58` at revision 8 through the authenticated
  normal note client, after checkpointing revision 7. Reread persistence
  confirms eight stages, 118 spoken sentence blocks, editable non-spoken
  directions, opening/closing and seven navigation cues ending on Scenario
  Planner. The pilot is unchanged. Hands-on playback remains deferred.
- Release source `b60c7cf4` was pushed to the session branch and main. ACR run
  `cab0` built v350 from main; image digest is
  `sha256:8ef1b4d40d2f1e5838e4e66adc41ae96b44285df676739f066df4d5339fbda74`.
  Revision `kh-prod-api-vnet--0000349` is Healthy/RunningAtMaxScale, is the only
  active revision and receives 100% latest traffic at 15:16 UTC. Startup
  reported migration completion, pool warmed 8/8, specialist worker and scheduler.
- Production SWA serves entrypoint `index-VE4yFNqC.js`. The served entrypoint,
  `appBootstrap-DZAqQpxI.js` and `scriptAnnotations-BI4-uQbH.js` match the
  local build SHA-256 digests byte-for-byte; HTML/assets returned 200.
- Desktop 0.1.24 is published at
  https://github.com/richardichogan/knowledge-base/releases/tag/v0.1.24.
  The installer, blockmap and latest.yml are uploaded and match local SHA-256
  digests. Both manifest SHA-512 fields and its size match the exact installer.
  Recovered the publisher's release-creation race by completing the same
  release and correcting its stale manifest, without another application build.
- Live role verification confirms the existing system identity has no direct
  assignments; existing API-key and registry-secret authentication is unchanged.
  No new managed-identity operation or RBAC assignment is part of this release.
- Evidence: `turnaround-release-*-validation.log`, the four affected-file logs,
  both application build logs, `turnaround-release-desktop-package.log`,
  `turnaround-release-backend-health.json`, `turnaround-release-startup.log`,
  `turnaround-release-served-frontend.json`, `turnaround-release-desktop-assets.json`
  and `turnaround-revision-saved.json` in this session's files. No local browser
  was launched; refresh/reopen Athena to load the compatible editor before
  editing the replacement.

**Narrated storyboard graphics release (2026-11-06):**
- Application commit `0d469d7d`, merged with current main as `616ef935`, was
  pushed to `main` and `richardichogan-special-doodle`. GitHub accepted the
  requested direct main push with its pull-request rule bypass reported.
- Existing application-only AZCLI release: no infrastructure, region, identity,
  permissions, authentication settings or dependency changes. Azure MCP's
  tenant mismatch did not affect the correctly authenticated local Azure CLI.
- ACR run `ca9u` built `kh-prod-api:v313` from GitHub commit `616ef935`.
  Revision `kh-prod-api-vnet--0000310` is Healthy/RunningAtMaxScale with
  100% traffic. Startup confirms migrations complete, pool warmed 8/8,
  specialist worker and scheduler running.

**Section 7: Validation Proof - narrated storyboard graphics (2026-11-06):**
- Frontend/backend/Desktop typechecks passed after the merge. Both application
  production builds passed. Affected frontend presentation checks passed 44/44;
  Desktop release checks passed 13/13 and visual/Elgato checks 26/26.
  Previously completed unchanged release suites were reused, not restarted.
- Production Think HTML and the entrypoint `index-BOub5SPP.js` return 200.
  The entrypoint and both new-visual bundles match the local build byte-for-byte:
  `appBootstrap-CxGGWifq.js` SHA-256
  `8f3b98ab64a6d2cbb3e43dc59d3aa1e4d0b17be1e31160e0dc2b5bbcd5621ad1`;
  `scriptAnnotations-Dc9EzhZP.js` SHA-256
  `84396501c7f99a3f842247e251bc1932dbe10e30a4db9bbdbf8151b24287f3b8`.
- Desktop 0.1.17 is published with its installer, blockmap and latest.yml.
  All three uploaded digests match local files. The existing unsigned
  electron-builder configuration is unchanged. The initial release-creation
  race was resolved by completing the same release, not creating another.
- Reread the current "Why Imagine Enterprise" script at revision 143, not
  the stale revision-139 artifact. Normal `queueScriptVisuals` commissioning
  and the production specialist produced pending job
  `b3716c7f-a0f1-4300-a35c-d832271b8f2f`: four sections and eight scenes,
  with 17 drawn assets, the workforce lifecycle, capability rearrangement,
  process-to-plan transformation, four measurement dimensions and final IBM mark.
- Existing scene identities, titles, subtitles, item text/cues and presenter
  layouts are retained. One new opening item cues the approved foundation
  graphic at the existing spoken phrase "operating model".
- The actual Athena `read_script_visuals` handler retrieves all four complete
  retained sections with the new grammar and reports `application: pending`,
  without conflicts. Protected edit preparation accepts all four sections.
  No apply operation ran; the saved note remains revision 143 with unchanged
  content SHA-256
  `885265e2fcfb4ee3ec6e7d688d304d0f17c7258b508b8d5601e7468c15ad5b0b`.
- Review/Apply remains the user's decision. No browser was launched, no live
  chat answer or physical presentation was claimed verified, and no
  authentication or consent settings were changed.
- Evidence: `storyboard-served-frontend.json`, `why-imagine-live-source.json`,
  `why-imagine-storyboard-receipt.json`, `why-imagine-storyboard-result.json`
  and `why-imagine-athena-retrieval.json` in this session's files.

**Approved email evidence correction (2026-11-06):**
- Released `889a7f12` to branch and main; ACR run `ca9s` built v311.
  Revision `kh-prod-api-vnet--0000308` is Healthy/RunningAtMaxScale with
  100% traffic. Startup confirms migrations, warmed pool and production worker;
  the old revision stopped before the retry was queued.
- Both application `tsc --noEmit` checks, backend production build and all
  26 directly affected isolated task-assistance checks pass. Earlier unchanged
  release suites are reused; no frontend, Desktop, infrastructure or roles changed.
- Evidence retains complete reads within the existing 48,000-character total,
  deduplicates rereads and excludes old clipped checkpoints pending reread.
  Readiness now honours explicitly approved briefing-based email contracts
  without accepting unsupported claims, invented steps or unapproved searches.
- Normal approved retry `ef402b20-36ce-47f4-aae4-8ceb58faeca4` completed.
  Independently reread actual persisted Think note
  `47358104-c73e-468a-b0e8-e862a4c3d6e1`, titled
  "Email draft: Draft the Advanced Specialisations email for Chris to send to all".
  It contains To/Cc/Subject, a copyable first-person Chris email and review gaps.
  The full 17,190-character briefing is retained in an 18,303-character evidence
  record with `truncated=false`; the readiness check passed before persistence.
- The saved draft does not contain exact account-linking instructions; it
  explicitly identifies that gap. Internal discovery found older briefing
  references to Tyne Fuchs's linking communication and Shaudy Moraga's reshare,
  not the actual procedure. Recipients/Cc, deadline and named badge-holder
  collection still require human review (older internal guidance prohibits
  sharing badge-holder lists). This is a saved review draft, not a send-ready
  message or a claim that registration instructions were retrieved.
- The task remains `in-progress`; no email was sent and no task was completed.

**Task-draft checkpoint UUID hotfix (2026-11-06):**
- Released application commit `3a4252e8` to branch and main. Both checkpoint
  lease predicates now type the optional owner as UUID, matching `agent_jobs`.
- Backend/frontend `tsc --noEmit` and backend production build pass.
  Affected isolated task-assistance checks pass 25/25, including execution of
  both checkpoint queries with UUID owners, null-owner compatibility, rejected
  ownership and expired leases. Earlier full release suites are reused; no
  frontend/Desktop files or infrastructure changed.
- ACR run `ca9r` built v310. Revision `kh-prod-api-vnet--0000307` is
  Healthy/RunningAtMaxScale with 100% traffic; the old revision stopped.
  Startup confirms migrations complete, pool warmed and production worker running.
- Retried the existing approved email proposal through `approveTaskAssistance`,
  job `505b5e99-f07c-40cd-a256-e1825251101e`. The checkpoint now persists the
  actual draft, source evidence and review feedback successfully.
- The retry remains blocked by readiness review, not SQL: it read the full
  17,190-character Daily Briefing but retained only a truncated 12,000-character
  evidence excerpt; the reviewer rejected a briefing-only source and two
  unsupported claims. `result_note_id` remains null. Exact account-linking
  instructions are absent from this draft. No email was sent, no completed
  result was claimed, and no further retry or review bypass was attempted.

**Icon visuals and IBM closing mark release (2026-11-06):**
- Application-only release to the existing Alliance Tenant Reporting targets.
  No infrastructure, region, networking, registry authentication, roles or policy
  changes. Desktop 0.1.16 publishes through the existing GitHub auto-updater.
- All validation checks pass:
  - [x] Core validation: sync main; backend/frontend/Desktop type checks; release
    suites once, with only failed/affected checks repeated; lint non-regression.
  - [x] Build verification: backend/frontend production builds and Desktop package.
  - [x] Azure Policy validation: unchanged existing ACA/SWA resources and roles.
- Preserve the approved pending visual Review/Apply boundary. Verify actual icons
  in every explanatory scene, one IBM mark on the final scene, unchanged script.

**Section 7: Validation Proof — icons and closing mark (2026-11-06):**
- `git pull --no-rebase origin main`: main current at `4a9324e8`, including
  swim lanes. The existing shared packed-refs maintenance lock remains untouched.
- Backend, frontend and Desktop `tsc --noEmit` pass. Backend/frontend
  production builds pass; lint non-regression passes at 542/623 and 21/41.
- Full isolated backend release suite ran once: 1093/1094 initially passed.
  Fixed the earlier edit guard's false positive for "last answer, not the note";
  affected tool-catalog 15/15 and dialogue 20/20 now pass. No suite restart.
- Full isolated frontend release suite ran once. All visual checks pass,
  including branding round-trip, trusted logo rendering and older-Desktop
  plain presenting. Its only failure was the pre-swim-lane source assertion
  naming allColTasks; updated it to the actual per-lane filter, rerun 4/4 pass.
- Desktop release suite 13/13 and presentation/visual suite 21/21 pass.
  `npm run dist` packages 0.1.16 successfully using the existing unsigned
  electron-builder configuration; no signing configuration was changed.
- Azure reads confirm Alliance Tenant Reporting, uksouth RG, existing Free SWA
  and healthy ACA v308/revision 0000305. No RBAC/IaC changes are required.
- Validation workflow uses an in-memory Enum.Parse compatibility substitution:
  the supplied Enum.TryParse overload is unavailable in Windows PowerShell 5.
  All actual validation actions ran; no installed skill file was modified.
- Logs: icon-logo-backend-tests.log, icon-logo-backend-affected.log,
  icon-logo-web-tests.log, icon-logo-web-build.log and icon-logo-desktop-dist.log
  in this session's files. No local browser was launched.
- Released application commit `df8d087e` to branch and main. Backend v309 is
  ready as revision `kh-prod-api-vnet--0000306`, Healthy with 100% latest traffic;
  startup confirms migrations complete, pool warmed and production worker running.
- Production SWA serves the matching entrypoint and logo-capable lazy chunks:
  appBootstrap-DpnX4YBB.js SHA-256
  `6e30d408cef42ec73f217dda80dd89ef1c4605e9fdc4e26793b0f2a07c3ac27e`
  and scriptAnnotations-CYENA3hR.js SHA-256
  `d061113bdccb7df49b001a0ee73c5472ca57727a8437709138520617318648a3`.
- Desktop 0.1.16 is published at
  https://github.com/richardichogan/knowledge-base/releases/tag/v0.1.16.
  The publisher initially raced release creation and left only its blockmap;
  completed the same release with the already built installer and latest.yml.
  All three uploaded assets' GitHub digests match the local release files.
- The commissioned candidate completed through the normal production specialist.
  Domain read and protected edit preparation accept all four sections. Actual
  data contains 26 icons across six explanatory scenes and one final-only IBM
  mark; all eight scene IDs, titles, labels and spoken cues are unchanged.
  Original note revision/timestamp remain unchanged; explicit Review/Apply is
  still required. Physical presentation and live Athena conversation behaviour
  remain unverified; no browser or automatic application was used.

**Plan Blocked status and accumulated usability release (2026-11-05):**
- All validation checks pass:
  - [x] 1. Core validation: fetched and merged origin/main; both applications
    pass `npx tsc --noEmit`, lint non-regression and release checks.
  - [x] 2. Build verification: both production builds succeed; existing
    Dockerfile and lockfiles retained. Build backend v307 from synced main.
  - [x] 3. Azure Policy validation: application-only update of existing
    kh-prod-api-vnet and kh-prod-web in Alliance Tenant Reporting. No
    infrastructure, networking, registry authentication, role or policy changes.

**Section 7: Validation Proof — Plan and usability (2026-11-05):**
- Full backend and frontend isolated release suites ran once. Reran only
  failed/affected files and newly registered tests; no full-suite restart.
- Updated the obsolete Blocked-to-Waiting expectation; Plan tests pass 8/8,
  including distinct status, Athena context, Focus grouping and legacy Waiting.
  Frontend lint passes (21 existing violations; baseline 41), as does its build.
- Fixed the workforce step insert's hard-coded old protocol to use the current
  shared version. The original affected worker stalled and was stopped alone;
  its complete affected rerun passes 60/60 with migration 145 in its fixture.
- Focused context passes 40/40 after correcting the fixture's trailing newline;
  the model-attribution assertion includes the two new nullable diagnostics.
  New research checks pass 5/5, note-filing 1/1 and unread job updates 1/1.
- Fixed the research registration's import-order failure using the same literal
  specialist-ID registration pattern as existing workers. Named the new
  validation limits without changing their values. Backend lint passes
  (542 existing violations; baseline 623), as does its final production build.
- Applied only migration 146 through the existing transaction/locking/tracking
  helper to the shared production database, with a bounded lock timeout.
  Verified its recorded filename and validated CHECK containing `blocked`.
  The existing application API then saved and reread a temporary task as
  Blocked successfully; the temporary task was deleted. No existing task changed.
- Backend startup will apply migration 145 and skip already recorded 146.
  The Dockerfile copies both migrations. Local automatic delivery remains off.
- Azure reads confirm backend v306 / ready revision 0000303 and the existing
  production Static Web App. Desktop files are unchanged: no installer release.
- Evidence: `plan-blocked-*` logs in this session's files. Existing local
  desktop canvas confirmed five horizontally scrolling board columns.
- Released application commit `5fe183e1` to the branch and main. Backend v307
  is active as revision `kh-prod-api-vnet--0000304`, Healthy/RunningAtMaxScale
  with 100% latest-revision traffic. Startup logs confirm migration completion,
  the warmed pool and production worker; migrations 145 and 146 are recorded.
- Deployed https://nice-mud-0f780fb03.7.azurestaticapps.net. Served HTML loads
  `/assets/index-BVqKnkoF.js`; its SHA-256 exactly matches the local release:
  `07ee7a3ddbed4dde643587a3d65f7c4787644e87daabc689e915eb23d36abf06`.

**Browser visuals auto-start release (2026-11-05):**
- All validation checks pass:
  - [x] 1. Core validation: main synced; frontend/backend `npx tsc --noEmit`,
    complete frontend isolated release suite and frontend lint non-regression.
  - [x] 2. Build verification: frontend `npm run build` succeeds. Backend image,
    Dockerfile and Desktop binary are unchanged; no container/package rebuild.
  - [x] 3. Azure Policy validation: static-file-only update to existing
    kh-prod-web; no infrastructure, networking, identity or policy changes.

**Section 7: Validation Proof — browser visuals auto-start (2026-11-05):**
- Fetch/merge confirms main current. Existing shared packed-refs maintenance
  lock warnings remain untouched.
- Frontend/backend `npx tsc --noEmit` pass. Frontend lint non-regression passes
  with 21 existing violations (baseline 41).
- Frontend isolated release suite: 410/410 pass, including 37 presentation
  tests. Added coverage for waiting for startup, checking the newly saved
  snapshot, propagating real startup/visual/browser failures, and both controls'
  startup wiring. The suite ran once.
- Production build succeeds; entrypoint /assets/index-D-nYcs4h.js.
- Existing subscription Alliance Tenant Reporting and kh-prod-web confirmed.
  Backend v306 / healthy ready revision 0000303 remains unchanged. This fix
  reaches Athena Desktop through its hosted web app; no installer release.
- Evidence: browser-visuals-web-tests.log and browser-visuals-web-build.log
  in this session's files. Physical Desktop/Prompter interaction remains for
  the user's testing; no local browser was launched.
- Released 00c31fc1 to branch/main and deployed the existing production SWA:
  https://nice-mud-0f780fb03.7.azurestaticapps.net.
  Served HTML references index-D-nYcs4h.js; the entrypoint returns HTTP 200
  and its SHA-256 matches the local production build exactly.

**Checkpointed Daily Insights recovery release (2026-11-05):**
- All validation checks pass:
  - [x] 1. Core validation: main synced; backend/frontend `npx tsc --noEmit`;
    affected isolated intake, model-control and worker tests; backend lint.
  - [x] 2. Docker build: backend production compilation succeeds; unchanged
    Dockerfile and package-lock.json; startup migration 144 is copied into the image.
  - [x] 3. Azure Policy validation: image-only update to existing ACA; no
    infrastructure, networking, model, role or policy changes.
- Deploy backend v306. Frontend and Desktop are unchanged; retain v305's
  successful unaffected release validation instead of repeating those suites.

**Section 7: Validation Proof — checkpointed Daily Insights (2026-11-05):**
- Main is already current after fetch/merge. Shared packed-refs maintenance
  lock warnings remain untouched.
- Backend/frontend `npx tsc --noEmit` pass. Backend `npm run build` and
  `npm run lint:check` pass (543 existing violations; baseline 623).
- Intake tests: 31/31 pass, covering stage timeout retries, cancellation,
  durable PostgreSQL-compatible JSONB checkpoints, resume, changed-source
  invalidation, complete long-history comparisons and atomic saves.
  Initial unknown-match fixture had no saved history, so no comparison ran;
  seeded existing work and reran only the affected intake file.
- Shared model-control and worker tests: 35/35 pass. Unchanged frontend,
  Desktop and unrelated backend validation reuse the successful v305 release.
- Dockerfile copies src/db/migrations/*.sql to dist/db/migrations, including
  idempotent migration 144. Lockfile and container dependencies unchanged.
- Existing target currently serves kh-prod-api:v305. Advance only its image
  to v306; no provisioning or RBAC/template changes need validation.
- Evidence: daily-intake-stages-tests.log and daily-intake-model-tests.log
  in this session's files. Production recovery is performed only after the
  new revision is healthy and its checkpoint migration has completed.
- Released commit 20c8fc98 to branch/main. ACR run ca9m built v306;
  revision kh-prod-api-vnet--0000303 is Healthy/RunningAtMaxScale with 100%
  latest-revision traffic. Startup logs confirm migration 144, migration
  completion, ready database pool and the production specialist worker.
- Recovered the retained 2026-11-05 report through the normal validated Metis
  domain handoff, without starting a local worker or directly editing tasks.
  Job 656be77a-71ae-42ae-a55b-4aefb51835a0 completed all three extraction
  stages and 32 duplicate comparisons (four candidate/eight history batches).
  Verified the persisted receipt: 12 tasks created, zero updated, three
  existing tasks preserved, 16 diary entries and 2026-11-04 learning captured.
  The retained staging record and checkpoints were removed after success.
  Grounding/ownership/deadline uncertainties remain visible in the receipt
  for normal user review; none were silently treated as verified facts.

**Teleprompter sentence/section breaks and Desktop 0.1.15 release (2026-11-05):**
- All validation checks pass:
  - [x] 1. Core validation: sync main; frontend/backend/Desktop type checks,
    isolated frontend/backend release suites, Desktop core and Elgato suites,
    production builds and lint non-regression.
  - [x] 2. Docker build: retain the existing backend Dockerfile and lockfile;
    compile locally and build the release image from synced main in ACR.
  - [x] 3. Azure Policy validation: application-only update of existing ACA/SWA;
    no provisioning, network, identity, role or policy changes.
- Existing production backend is v304; advance to v305. Desktop advances to
  0.1.15 for the centred reading guide and section-only visual cross-fade.
- Retain the existing Desktop packaging/signing configuration.

**Section 7: Validation Proof — teleprompter / Desktop 0.1.15 (2026-11-05):**
- `git fetch origin` / `git merge origin/main`: already current; the two
  teleprompter commits are the only unreleased application changes. Shared
  packed-refs maintenance lock warning left untouched.
- Frontend/backend `npx tsc --noEmit` and Desktop `npm run typecheck` pass.
  Restored Desktop dependencies with `npm ci` after its typecheck reported
  missing `tsc`; no dependency changes.
- Backend `npm run test:isolated`: 1049/1049 pass. Frontend full isolated run:
  373 tests pass; presentation.test.ts could not load the Desktop CommonJS
  protocol module through the ESM test runner. Moved that file to the existing
  bundled path, retaining external esbuild and a real import.meta.url.
  Reran only presentation.test.ts: 34/34 pass (407 successful frontend tests
  across the initial run and affected rerun). Full suites were not repeated.
- Desktop `npm test`: 13/13; `npm run test:elgato`: 20/20 pass.
- Both `npm run lint:check` commands pass: frontend 21/baseline 41;
  backend 543/baseline 623. Both `npm run build` commands and Desktop
  `npm run dist` pass. Frontend entrypoint index-BUe8eULu.js.
- Existing Azure CLI targets: backend v304 / ready revision 0000301;
  advance to v305. Registry credentials and all infrastructure/roles unchanged.
  No infrastructure validation/provisioning is needed for an image/static-file
  update. Azure MCP could not resolve the subscription name; CLI reads succeed.
- Validation workflow follows its AZCLI steps with the established in-memory
  Windows PowerShell 5 Enum.Parse compatibility substitution; skill files unchanged.
- Evidence: teleprompter-{web-validation,backend-validation,presentation-rerun,
  web-build,desktop-tests,desktop-package}.log in this session's files.
  Physical Elgato playback remains for the user's post-release testing.
- Released 24e0e50f to the branch and main after transient GitHub commit_refs
  failures (non-force retries only). ACR run ca9k built kh-prod-api:v305;
  revision kh-prod-api-vnet--0000302 is Healthy/RunningAtMaxScale. Startup
  logs confirm listening, migration complete, warm pool and specialist worker.
- Production frontend serves index-BUe8eULu.js, matching local dist (HTML and
  entrypoint asset HTTP 200).
- Desktop 0.1.15 published as the latest release:
  https://github.com/richardichogan/knowledge-base/releases/tag/v0.1.15.
  Uploaded the hyphenated installer, blockmap and latest.yml from one packaging
  run; downloaded published manifest matches installer filename, SHA-512 and
  111940540-byte size. Existing unsigned packaging remains unchanged.

**Slide master, end page and Desktop 0.1.14 release (2026-11-05):**
- All validation checks pass:
  - [x] 1. Core validation: main synced; frontend/backend/Desktop type checks;
    isolated backend/frontend release suites, Desktop core and Elgato suites,
    production builds and lint baseline.
  - [x] 2. Docker build: existing backend Dockerfile/lockfile and ACR context;
    image built from merged main.
  - [x] 3. Azure Policy validation: application-only update of existing ACA/SWA;
    no provisioning, network, identity, role or policy changes.
- Desktop advances to 0.1.14 for the end page, shared fan-out trunks and
  connector geometry. No new capability flag; existing scenes stay readable.

**Section 7: Validation Proof — slide master, end page and Desktop 0.1.14 (2026-11-05):**
- `git fetch origin` confirms origin/main, HEAD and the branch at 78c21b90; no
  merge needed. Shared packed-refs maintenance lock warning left untouched.
- Backend isolated release suite 1049/1049 and frontend isolated release suite
  404/404 (main and auxiliary bundles) pass. Desktop core suite passes.
- Desktop Elgato suite first failed 1/20: the straight-connector test compared
  arrays created in the vm context by reference realm. Spread into local arrays
  like the other geometry assertions; rerun of that suite only: 20/20 pass.
- Backend lint baseline first reported 12 new violations in
  scriptVisualDesigner.ts (magic numbers, missing return types). Replaced with
  named constants and explicit return types without behaviour change; rerun:
  backend 543/baseline 623. Frontend 21/baseline 41.
- Frontend/backend/Desktop `npx tsc --noEmit`, both production builds and
  `git diff --check` pass. Frontend entrypoint index-t-98T26Y.js.
- Existing target read confirms v303 / ready revision 0000300; advance to v304.
  No infrastructure, role or policy changes; validation workflow run with the
  Windows PowerShell 5 Enum.Parse compatibility copy as in prior releases.
- Evidence: slide-release-{api-tests,web-tests,desktop-tests,elgato-tests,
  elgato-tests-rerun,web-build,api-build}.log in this session's files.
  Signed-in browser authoring and physical Elgato playback remain unverified.
- Unrelated DESIGN.md and .impeccable cache modifications remain excluded.
- Released 2c8e0fa6 to the branch and main. ACR run ca9j built kh-prod-api:v304
  from main; revision kh-prod-api-vnet--0000301 is Healthy/RunningAtMaxScale,
  logs show listening, migration complete, pool ready and specialist worker
  started. Static Web App serves index-t-98T26Y.js, matching local dist.
- Desktop 0.1.14 published at
  https://github.com/richardichogan/knowledge-base/releases/tag/v0.1.14. The
  publish step rebuilt the installer, then a concurrent asset upload got a 422;
  only the installer attached. Regenerated latest.yml for that installer and
  uploaded the hyphenated installer, blockmap and manifest; the latest-release
  manifest serves 0.1.14 at 111940167 bytes. Installer remains unsigned.

**Presenter layout and visual motion release (2026-11-05):**
- All validation checks pass:
  - Core validation: sync main; frontend/backend/Desktop type checks; isolated
    backend/frontend release suites, Desktop core and Elgato suites, lint baseline.
  - Docker build: retain backend Dockerfile/lockfile and existing ACR context;
    compile backend locally, then build the image from merged main.
  - Azure Policy validation: application-only update of existing ACA/SWA;
    no provisioning, network, identity, role or policy changes.
- Desktop advances to 0.1.13 for the scriptVisualMotion capability. Existing
  scenes stay readable; new animation/layout fields require updated Desktop.
- Local application inspection used dedicated 5196/3196 ports; backend readiness
  was blocked by the existing local credential-encryption configuration.
  No production credential or saved script changes are part of this release.

**Section 7: Validation Proof — presenter layout and visual motion (2026-11-05):**
- `git fetch origin`, merge and `git ls-remote` confirm main at 8cacef0b;
  shared packed-refs maintenance lock warnings left untouched.
- Backend isolated release suite: 1049/1049 pass. Frontend isolated release:
  347 main tests and every auxiliary bundle pass. Desktop core 13/13 and
  Elgato 10/10 pass. Full suites ran once; no failures required reruns.
- Frontend/backend/Desktop `npx tsc --noEmit` pass. Both application production
  builds and Desktop 0.1.13 Windows NSIS packaging pass. Existing unsigned
  Desktop packaging configuration is unchanged.
- Lint non-regression passes: frontend 21/baseline 41, backend 543/baseline 623.
  The first invocation used the root directory; rerunning from the existing
  package directories resolved module lookup without installing dependencies.
- Existing Azure CLI target read confirms v302 / ready revision 0000299.
  Advance to v303, retain existing roles, registry credentials and startup
  migrations. No infrastructure or role definition changes need provisioning.
- Validation workflow uses its original instructions with an in-memory
  Enum.Parse compatibility substitution for Windows PowerShell 5; the shipped
  Enum.TryParse overload requires newer .NET. Installed skill files unchanged.
- Evidence: visual-motion-{api-tests,web-tests,web-build,desktop-package}.log
  in this session's files. Signed-in authoring/browser and physical Elgato
  playback remain unverified due the local credential blocker noted above.
- Unrelated DESIGN.md and .impeccable cache modifications remain excluded.

**Script visuals, editor and Desktop 0.1.12 release validation (2026-11-05):**
- All validation checks pass:
  - Core validation: fetched origin and merged origin/main (already current);
    frontend/backend `tsc --noEmit`, production builds and lint non-regression.
  - Existing AZCLI application targets retained: Alliance Tenant Reporting,
    kh-prod-api-vnet, cad79107555facr and kh-prod-web. Backend advances v301
    to v302. Dockerfile and lockfile unchanged; ACR builds from synced main.
  - No provisioning/template, network or model resource changes. Enabled the
    existing backend's system-assigned identity and granted Cognitive Services
    OpenAI User only on existing aif-foundryiq in rg-foundryiq, in the same tenant.
    This supplies the credential required by Sunburst with local auth disabled.
    No secrets or new model deployments; other roles remain unchanged.

**Section 7: Validation Proof — script visuals and Desktop (2026-11-05):**
- Backend full isolated suite ran once: 1022/1022 pass. Frontend full isolated
  run: 328/329 pass; the obsolete expected Script context omitted the new
  no-visuals state. Corrected assertion and new Backspace tests pass 9/9.
- Frontend auxiliary bundles resumed only where blocked by Vite raw CSS;
  added raw-asset support to the existing runner and made the shared renderer
  import safe without a DOM. All auxiliary bundles now pass. Final affected
  presentation/editor contracts pass 42/42.
- Frontend/backend TypeScript and production builds pass. Lint non-regression:
  frontend 21/baseline 41; backend 543/baseline 623. New numeric budgets and
  geometry limits are named constants; request input is narrowed from unknown.
- Desktop core: 12 pass, one Windows-only skip; Elgato: 10/10 pass; navigation
  integration passes. Windows x64 NSIS packaging succeeds on this Mac with
  the repository's existing signExecutable:false configuration (unsigned).
  Version and lockfile advanced to 0.1.12. Final installer repackages the DOM guard.
- Evidence: script-visuals-release-*.log and script-visuals-desktop-package.log
  in this session's files. Physical Elgato operation remains unverified.
- Release deployment must verify v302 health/startup/migrations, served frontend
  assets and the published Desktop installer/update manifest.

**Script section cards release validation (2026-11-04):**
- All validation checks pass:
  - Core validation: main synced at 8bc8d604, both TypeScript checks, frontend
    and backend isolated suites, lint baseline, frontend production build and
    `git diff --check`.
  - Azure context: Alliance Tenant Reporting; current backend v299 / revision
    kh-prod-api-vnet--0000296. Application-only AZCLI recipe; no infrastructure,
    RBAC or secret changes.

**Section 7: Validation Proof — script section cards (2026-11-04):**
- Frontend isolated suite: one new fixture failure (test ProseMirror schema id
  attribute lacked a default); fixed test-only and the affected file reran 12/12.
- Backend isolated suite, lint baseline and web build: exit 0.
- Deploy backend v300 from main and frontend from the synced worktree.
- Evidence: script-cards-*.log in the session files folder.

**Sticky script toolbar and inline-colour release validation (2026-11-04):**
- All validation checks pass:
  - Core validation: synced main, both app TypeScript checks, frontend isolated
    release suite, production build and lint non-regression.
  - Docker build: not applicable; backend v299 source remains unchanged.
  - Azure Policy validation: existing kh-prod-web frontend-only update, with
    no provisioning, identity, network, RBAC, dependency or Desktop changes.

**Section 7: Validation Proof — sticky toolbar and inline colours (2026-11-04):**
- Fetch/merge: current at d9e24db9; shared packed-refs lock left untouched.
- Both app `npx tsc --noEmit` checks passed. Frontend isolated suite passed
  328 main checks and all auxiliary bundles. Production build passed; lint
  non-regression passed (21 existing findings / baseline 41).
- Standalone controls are sticky in the existing editor scroll container.
  Inline emphasis now targets actual BlockNote data-style-type/data-value
  markup, retaining block-colour support. Regressions cover both changes.
- Reuse unchanged backend v299 release evidence. No backend deployment needed.
- Actual signed-in browser inspection remains blocked by separate browser auth;
  no claim of live editor or physical Elgato visual verification is made.
- Preserve unrelated DESIGN.md and hook cache modifications.
- Evidence: script-toolbar-web-tests.log and script-toolbar-web-build.log.

**Script linked-name and editor-colour release validation (2026-11-04):**
- All validation checks pass:
  - Core validation: synced main, both application TypeScript checks, frontend
    isolated release suite, production frontend build and lint non-regression.
  - Docker build: not applicable; backend source and deployed v299 are unchanged.
  - Azure Policy validation: frontend-only update to existing kh-prod-web;
    no infrastructure, identity, network, RBAC, dependencies or Desktop changes.

**Section 7: Validation Proof — script links and colours (2026-11-04 12:25 UTC):**
- Fetch/merge: already current at 55c446c6; shared packed-refs maintenance lock
  warnings left untouched. Preserve unrelated DESIGN.md and hook cache edits.
- Both application `tsc --noEmit` checks passed. Frontend isolated release suite
  passed 326 main checks and all auxiliary bundles; production build passed.
  Lint non-regression passed with 21 existing findings against baseline 41.
- Regression definitions cover project/note names, nested emphasis, tables,
  editor-only headings, awaited lookup and explicit lookup failures.
- Existing backend validation from the preceding unchanged v299 release is reused.
  CLI confirms v299 / ready revision 0000296 and Alliance Tenant Reporting.
- Frontend-only deployment; no backend image, provisioning or role changes.
  No browser, physical Elgato playback or live authoring mutation was performed.
- Evidence: script-links-web-tests.log and script-links-web-build.log in session files.

**Script heading release validation (2026-11-04):**
- All validation checks pass:
  - Core validation: existing Azure authentication/targets, both TypeScript
    checks and production builds, isolated release suites and lint non-regression.
  - Docker build: reuse the unchanged lockfile/Dockerfile context, compile the
    backend locally and build its production image through the existing ACR.
  - Azure Policy validation: application-only update; no infrastructure,
    policy, identity, network, RBAC, dependencies or Desktop source changes.
- Retain the existing Alliance Tenant Reporting ACA/ACR/SWA targets. No
  provisioning, Bicep/what-if or managed-identity role changes are applicable.

**Section 7: Validation Proof — script headings (2026-11-04 12:09 UTC):**
- Fetch/merge and remote-main confirmation: already current at 70677c6f.
  Existing shared packed-refs maintenance lock warnings left untouched.
- Both app `npx tsc --noEmit` checks passed after implementation; production
  builds passed. Full isolated release suites ran once and passed: backend
  1049/1049; frontend 324/324 main checks plus all auxiliary bundles.
- Lint non-regression passed: backend 544/baseline 623; frontend 21/baseline 41.
  Regression coverage includes visual heading round-trips, omission from
  standalone and podcast autocue output, retained nested spoken content,
  colours/cues, Athena heading reads and revision-protected script edits.
- Authenticated CLI confirms Alliance Tenant Reporting and existing ACA v298,
  identity None. Advance to v299 using unchanged ACR/Docker build and startup
  migration handling; retain kh-prod-web. Azure MCP returned no subscriptions.
- No infrastructure, RBAC, policy, dependency, migration or Desktop changes.
  No new environment/provisioning or managed-identity roles are applicable.
- Scope excludes unrelated DESIGN.md and .impeccable cache changes. No local
  browser or actual Athena/Elgato mutation verification was performed.
- Evidence: script-headings-{web-tests,api-tests,web-build}.log in session files.

**Diagram, Athena and visual script release validation (2026-11-04):**
- All validation checks pass:
  - Core validation: verify Azure CLI/authentication and existing application
    targets; run both TypeScript checks, isolated release suites and lint
    non-regression. No infrastructure changes: Bicep validation/what-if and
    policy/template changes are not applicable.
  - Docker build: verify the existing lockfile and Dockerfile build context;
    build the backend TypeScript locally, then use the existing ACR remote
    build after pushing the validated source.
  - Azure Policy validation: application-only update of existing ACA/SWA
    resources, with no identity, RBAC, network, location or policy changes.
- Keep Alliance Tenant Reporting, kh-prod-api-vnet / cad79107555facr and
  kh-prod-web in rg-knowledge-hub-prod. Do not provision new infrastructure.

**Section 7: Validation Proof — diagram, Athena and visual script release (2026-11-04 11:43 UTC):**
- `git fetch origin` / `git merge origin/main --no-edit` and `git ls-remote`:
  main remains 2c1d6cb5. Existing shared packed-refs maintenance lock warnings
  were left untouched; no remote code was missed.
- Both app `npx tsc --noEmit` checks and production builds passed. Frontend
  full isolated release suite passed 316 main checks and all auxiliary bundles.
  Backend full isolated suite passed 1038/1039; its sole failure was an obsolete
  preview-label assertion. Corrected context/delivery checks passed 41/41.
  Additional diagram/tagging/delivery coverage passed after correcting the
  VM fixture's cross-realm Error constructor; affected diagram/semantic checks
  passed 62/62. Full suites were not restarted.
- Lint non-regression passed: backend 544/baseline 623; frontend 21/baseline 41.
  Narrow release-only fixes name numeric limits, remove an unnecessary literal
  assertion and omit raw project relation fields without unused bindings.
- Existing authenticated ACA image is v297, identity None; advance to v298.
  Existing SWA hostname nice-mud-0f780fb03.7.azurestaticapps.net confirmed.
  Azure MCP returned no subscriptions; authenticated CLI resource reads succeed.
- Existing registry credentials, hosting, identity, RBAC and policy remain
  unchanged. Infrastructure validation/provisioning and AcrPull changes are
  not applicable to this application-only release. Docker has the lockfile,
  builds TypeScript and includes normal startup schema/migrations.
- No dependencies or Desktop files changed. Preserve and exclude unrelated
  DESIGN.md and .impeccable cache edits. No live Athena mutation or local
  browser was performed; deployment health and served assets are checked next.
- Evidence: diagram-athena-{api-tests,web-tests,additional-tests,affected-tests,
  lint-affected-tests,web-build}.log in the session files.

**Section 7: Task execution, assignment/activity and duplicate-task release validation (2026-11-03 14:15 UTC):**
- User requested deployment of the completed pending task fixes. Existing AZCLI
  application-only targets retained: Alliance Tenant Reporting
  (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28), kh-prod-api-vnet and cad79107555facr,
  kh-prod-web, rg-knowledge-hub-prod. No infrastructure or environment changes.
- `git fetch origin` / `git merge origin/main`: already current. Shared
  packed-refs maintenance lock warning left untouched.
- Both app `npx tsc --noEmit` checks and production builds passed. Full isolated
  release suites ran once: backend 1033/1033; frontend 306/306 main plus all
  auxiliary bundles passed. One unnecessary boolean assertion was removed for
  lint; final backend typecheck/build and lint non-regression passed (544
  existing / baseline 623). Frontend lint passed (22 existing / baseline 41).
- Covers all-status Daily Insights deduplication, atomic execution assignment
  and task activity, retained owner direction, approved-output/source review,
  and separate Think documents with existing Word export. Original sources
  and the failed task/draft are not rewritten or rerun by deployment.
- Authenticated Azure CLI reads confirm API v293 and ready revision
  kh-prod-api-vnet--0000290, identity None, and existing Static Web App hostname.
  Azure MCP returned no subscriptions; CLI target reads succeeded. Advance
  backend image to v294. Existing registry credentials remain unchanged.
- Docker includes the lockfile, TypeScript build and startup schema/migrations.
  No dependency, migration, secret, identity, RBAC or Desktop source changes.
  Provisioning, Bicep/what-if and AcrPull changes are not applicable to this
  application-only release. No local browser launch or live Athena mutation.
- Scope excludes unrelated DESIGN.md and .impeccable cache changes. The
  Background work panel redesign is not part of this deployment.
- Evidence: task-repair-{api-tests,web-tests,api-lint,web-lint,web-build}.log
  in session files. Existing user approval and local-delivery safeguards remain.

**Section 7: Note-loading hang hotfix validation (2026-11-03):**
- Frontend-only hotfix: remove post-render code spellcheck DOM mutations and
  apply exclusions through the editor schema before insertion. Saved note
  62dffe4c-a9a4-4996-9119-3e768f140f3a is unchanged.
- Fetch/merge confirms main and HEAD at 01a7777a. Both application
  `npx tsc --noEmit` checks passed. An isolated HEAD snapshot with only the
  three note-rendering source/fixture changes passed `npm run build` and the
  full frontend `npm run -s test:isolated` (306 main plus auxiliary checks).
  The code-rich browser fixture was updated but not executed; resolution in
  the user's Electron session is not yet verified.
- Existing Alliance Tenant Reporting subscription and kh-prod-web target
  verified through authenticated Azure CLI reads. No backend, infrastructure,
  RBAC, migration, dependency or Desktop changes; unchanged backend release
  validation is reused. No provisioning or new environment is required.
- Pending task deduplication and assignment/activity changes, DESIGN.md and
  the Impeccable cache are excluded from this urgent hotfix release.
- Evidence: note-hang-tests.log and note-hang-build.log in session files.

**Section 7: Graph controls and duplicate preview release validation (2026-11-03):**
- Frontend-only release: remove Whole atlas, let Graph clear record focus,
  preserve Back navigation, and give Think graph/link siblings distinct keys.
- Fetch/merge confirmed main is current. Both app `npx tsc --noEmit` checks
  passed; frontend `npm run build` and full `npm run -s test:isolated` passed.
  Graph/navigation browser fixture coverage was updated but not executed.
- Existing production account and kh-prod-web target verified through Azure CLI.
  No backend, migration, infrastructure, RBAC, dependency or Desktop changes.
  Prior unchanged backend release validation is reused.
- Evidence: graph-release-tests.log and graph-release-build.log in session files.
  Unrelated DESIGN.md and .impeccable cache edits are excluded.

**Section 7: Think canvas project grouping release validation (2026-11-03):**
- Frontend-only release: Think Canvas groups top-level canvases by project,
  alphabetizes project groups, shows unassigned canvases under General, and
  omits subdiagrams as standalone rows. No backend or infrastructure changes.
- `git diff --check` passed. Frontend `npm run typecheck` and `npm run build`
  passed; focused canvas grouping tests passed 2/2. Backend `npx tsc --noEmit`
  passed. Browser-only navigation coverage was updated but not run.
- Azure CLI authentication confirmed `Alliance Tenant Reporting`
  (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28). Existing resource targets and
  frontend-only deployment path are unchanged; no Bicep, provisioning,
  Container App image, migration, identity, secret or dependency changes.

**Section 7: Metis Daily Insights import and Discover dialog release validation (2026-11-03):**
- Release scope includes asynchronous Metis processing for M365 Daily Insights,
  additive staging migration 139, one-time Discover Socials URL-trigger cleanup,
  and removal of redundant Projects search controls. Think note-list contextual
  search remains available.
- `git fetch origin` confirmed local HEAD and `origin/main` both at b96ead03;
  no merge was required. `git diff --check` passed.
- Both app `npx tsc --noEmit` checks and production builds passed. Frontend
  isolated tests passed (305 main checks plus the bundled note-list checks);
  affected Daily Insights retry passed 2/2 and note-list passed 12/12. The
  backend isolated suite had already passed for this unchanged backend code.
  Lint non-regression passed: frontend 22 existing / baseline 41; backend
  544 / baseline 623.
- Migration 139 is included by the existing Docker copy of
  `src/db/migrations/*.sql` and applies through normal startup migration logic.
  No new dependencies, infrastructure, hosting, identity, secret or Desktop
  changes. No local browser was launched.
- Authenticated Azure CLI reads confirm Alliance Tenant Reporting, current API
  image `kh-prod-api:v292`, healthy revision `kh-prod-api-vnet--0000289`, and
  Static Web App `kh-prod-web`. Advance the API to v293 and deploy the validated
  frontend to the existing targets.
- Azure MCP returned no available subscriptions; Azure CLI authentication and
  the target resources were verified successfully instead.

**Section 7: Main workspace release validation (2026-11-03):**
- Existing application-only AZCLI deployment targets retained: Alliance Tenant
  Reporting, backend kh-prod-api-vnet / cad79107555facr in UK South, frontend
  kh-prod-web in West Europe, rg-knowledge-hub-prod. Live identity remains None;
  no provisioning, template, policy, RBAC or managed-identity changes.
- `git fetch origin` and `git merge origin/main --no-edit`: already up to date.
  Both app `npx --no-install tsc --noEmit` commands passed.
- Both full `npm run -s test:isolated` release commands ran once. Frontend passed.
  Backend passed 919/920; spark-grounding aborted with a Rosetta native runtime
  branch error. Only that file was rerun credential-isolated and passed.
- Frontend `npm run build` and backend `npm run build` passed. Docker uses the
  existing lockfile, compiles the same backend and copies schema/migrations.
- Three new lint findings were fixed narrowly (stable event fallback and named
  limits). Both app typechecks and lint non-regression checks then passed;
  affected Build regressions and both final production builds passed.
- No new dependencies, secrets, automatic local delivery or Desktop changes.
  Local servers remain development-mode with production content.
- Local browser confirmed the Build empty state and Think creation guidance.
  Further browser actions timed out; actual Athena mutations against shared
  production content were not performed. Editor/tool persistence is covered by
  domain checks and release regressions, not claimed as a live mutation check.
- Evidence: workspace-release-{web-tests,web-build,api-tests,api-build,
  spark-rerun,web-lint,api-lint}.log in session files.

**Section 7: Athena reliability and pending application release proof (2026-11-02):**
- User explicitly requested deployment and selected all pending application fixes:
  Athena capability/action evidence, editor reconciliation, Daedalus candidates,
  website discovery and Microsoft AI ranking, and publication operations.
  Unrelated DESIGN.md and .impeccable cache changes are excluded.
- Fetch/merge confirmed main at bb61969c; remote main independently confirmed.
  Existing shared packed-refs maintenance lock warning was left untouched.
- Both application npx tsc --noEmit checks and production builds passed.
  Lint non-regression passed: backend 544/baseline 623; frontend 22/baseline 41.
  Fixed only new lint constants and the release-blocking diagram-context case:
  dismissed context no longer automatically supplies the saved diagram body.
- Full isolated frontend release checks passed. Affected isolated backend checks
  initially passed 284/285; corrected the outdated canvas-settings fixture and
  context-dismissal regression. Final affected diagram/context/catalogue/trace
  checks passed 71/71; discovery constant checks passed. Previously completed
  full backend baseline is reused for unchanged code, not represented as a new run.
- Authenticated reads confirm Alliance Tenant Reporting
  (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28), kh-prod-api-vnet v288 and
  kh-prod-web in rg-knowledge-hub-prod. Existing AZCLI application-only recipe:
  advance backend to v289 and deploy the validated frontend dist.
- No dependency, hosting, identity, secret or Desktop changes. Existing Container
  App identity is None with registry credentials; provisioning, infrastructure
  templates/what-if and new AcrPull assignments are not applicable.
  Docker includes lockfile, all SQL migrations and normal startup migration.
  Migration 138 adds website source metadata; startup applies it idempotently.
- No historical publication replay, permission grants or paid trace evaluation.
  Live Athena/editor mutation and browser checks remain unperformed.
- Evidence: reliability-{backend-build,web-build,frontend-tests,affected-tests,
  corrected-tests,final-affected}.log in the session files.

**Release execution (2026-11-02, diagram titles and descriptions):**
- Commit bb61969c0290688e1b8a1a959d460e67d08a0874 pushed to main and
  richardichogan-link-think-chat-projects. ACR run ca92 built kh-prod-api:v288.
- Revision kh-prod-api-vnet--0000285 is Healthy / RunningAtMaxScale,
  latest-ready and serving 100% latest-revision traffic. Startup confirms
  Migration complete, database pool 8/8 ready, specialist worker and scheduler.
- Committed frontend deployed to kh-prod-web. Production /think HTML and its
  /assets/index-BKyPxzGP.js entrypoint both return 200 at
  https://athena.themicrosoftcloudblog.com/.
- Evidence: diagram-text-{web-build,acr,swa,startup}.log in session files.
  Temporary source snapshot, archive and dependency junctions removed.

**Section 7: Diagram title and description release proof (2026-11-02):**
- User explicitly requested deployment. Commit bb61969 contains only diagram
  text presentation, exports, focused regressions and related Athena guidance.
  Unfinished Daedalus, publishing operations and unrelated design edits excluded.
- Fetch and merge of origin/main confirmed the current baseline. Shared
  packed-refs lock maintenance warning was not modified or worked around.
- Exact committed source archived into the session diagram-text-release snapshot,
  using existing dependency junctions. Both npx tsc --noEmit checks and both
  production builds passed. Credential-isolated affected diagram regressions
  passed 62/62. Reused completed full release baseline for unchanged code.
- Authenticated reads confirm the existing Alliance Tenant Reporting subscription,
  kh-prod-api-vnet at v287 and kh-prod-web in rg-knowledge-hub-prod.
  Existing AZCLI application-only recipe retained; advance backend to v288 and
  deploy the committed frontend build. No provisioning, infrastructure, RBAC,
  migration, identity, dependency, secret or Desktop changes are required.
- Container App identity remains None with existing registry credentials.
  Managed-identity AcrPull checks, templates and what-if are not applicable.
- Saved content, geometry and existing Athena read/write tools remain unchanged.
  Live browser and actual Athena mutation checks were not performed.

**Release execution (2026-11-02, writer tag limit):**
- Commit 1e677047 pushed to main and richardichogan-link-think-chat-projects.
  ACR run ca91 built kh-prod-api:v287. Revision kh-prod-api-vnet--0000284
  is Healthy / RunningAtMaxScale, latest-ready and serving 100% latest traffic.
- Startup confirms Migration complete, database pool 8/8 ready and production
  specialist worker and scheduler started. Existing hosted frontend and
  /assets/index-BCeWW1ol.js both return 200; no frontend deployment was needed.
- Evidence: tag-limit-acr.log and tag-limit-startup.log in session files.
  Temporary source archive and dependency junctions removed after release.

**Section 7: Writer CMS tag-limit release proof (2026-11-02):**
- User requested deployment of the 30-tag writer instruction and publishing
  guard. Commit 1e677047 contains only blogHouseStyle.ts, blogPublisher.ts and
  their publishing regressions. Unfinished Daedalus and other pending changes
  are excluded from the release.
- Fetch and merge of origin/main confirmed baseline 91ae43ad. Existing shared
  packed-refs lock caused a maintenance warning; it was not removed. Remote main
  was independently confirmed at that baseline before release.
- Exact committed source was archived to the session release snapshot, with
  existing dependency directories linked rather than reinstalling packages.
  Both npx tsc --noEmit checks and npm run build for the backend passed.
  Credential-isolated affected blog publishing and managed job tests passed
  42/42. Completed full release coverage above is reused for unchanged code.
- Authenticated Azure reads confirm Alliance Tenant Reporting
  (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28) and kh-prod-api-vnet v286 in
  rg-knowledge-hub-prod. Advance backend only to v287. Frontend stays unchanged.
- Existing AZCLI application-only recipe retained; no infrastructure, RBAC,
  dependency, identity, migration, secret or Desktop changes. Registry uses
  its existing credential secret, not managed identity, so new AcrPull
  assignments and provisioning are not applicable. Docker includes lockfile,
  normal startup and all existing SQL migrations.
- Blog validation rejects more than 30 tags before sending. Writer instructions
  share that limit. CMS 400 remains a definite failure, while timeouts and
  other uncertain outcomes retain duplicate-protection behaviour.

**Section 7: Diagram recovery and proportionate weekly publication gate (2026-11-02):**
- User approved cosmetic weekly findings as advisory with substantive safeguards
  retained, and explicitly requested deployment of the pending changes.
- git fetch origin / git merge origin/main: already current at b8399067.
  Shared packed-refs lock maintenance warning remains; no lock was removed.
- Both npx tsc --noEmit checks and production builds passed. Frontend lint
  non-regression: 22 existing / baseline 41; backend: 545 / baseline 623.
- Reused the completed full release suites below for unchanged code. New
  credential-isolated affected coverage: 116/117 passed initially; final
  publisher path still blocked style, so weekly delivery now preserves reviewed
  punctuation and does not reimpose cosmetic gating. Corrected managed-jobs
  and publishing regressions passed 39/39. No full-suite rerun.
- Diagram coverage includes transactional pre-removal snapshots, failed snapshot
  rollback, stable-ID replacement, ordinary edits, restart draft roundtrips,
  separate accounts/tabs, late acknowledgements and sign-out cleanup.
  Browser/restart and real Athena tool-operation checks were not run.
- Additive migration 137 marks recovery versions separately from the manual
  version allowance. Docker includes all SQL migrations and startup migration.
- Authenticated Azure reads confirm Alliance Tenant Reporting
  (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28), kh-prod-api-vnet v285 and
  kh-prod-web in rg-knowledge-hub-prod. Existing AZCLI app-only deployment
  targets, subscription and hosting remain approved; advance backend to v286.
  No infra, RBAC, identity, dependency or secret changes; provisioning,
  templates/what-if and new environment creation are not applicable.
- Existing user publication approval remains required. Deployment does not
  approve, retry or publish the held weekly run. No Desktop/teleprompter release.
- Evidence: recovery-policy-{affected,corrected,web-build,backend-build}.log in
  session files. Exclude unrelated DESIGN.md and .impeccable cache.

**Section 7: Think email visibility, task editing and spellcheck release proof (2026-11-02):**
- User requested deployment of pending web/backend changes. Fetch and merge of
  origin/main completed at 00ef80b5; remote main independently confirmed.
  Existing shared packed-refs lock caused a maintenance warning; it was not removed.
- Both npx tsc --noEmit checks and production builds passed. Lint non-regression:
  backend 545 existing violations / baseline 623; frontend 22 / baseline 41.
- Full isolated frontend suite passed 347 checks. Full backend suite completed
  once: 944/947 passed. The three knowledge-context failures counted diagnostic
  writes as source mutations. Aligned only those assertions with the existing
  readonly diagnostic-table exception; corrected context and additional weekly
  repair coverage passed 10/10. No full-suite rerun.
- New email-list regression passed within the backend release suite, including
  direct reads, manual email preservation, generated hiding, search/count/page
  consistency, recovery and idempotent additive migration 136.
- Azure device-code MFA completed. Authenticated reads confirm v285 and the
  existing kh-prod-api-vnet / kh-prod-web targets in rg-knowledge-hub-prod,
  Alliance Tenant Reporting. Release advances backend to v286.
- Existing AZCLI application-only recipe retained. No infrastructure, RBAC,
  identity, secret or dependency changes; provisioning/template/what-if and
  environment creation are not applicable. Docker includes lockfile, assets,
  all SQL migrations and normal startup migration execution.
- Includes approved future podcast order and weekly digest repair, shared
  specialist concurrency four, modal-safe spelling, inline task editing/back
  navigation and task email Think-list visibility. No existing campaign
  rescheduling, manual send/retry or Desktop/teleprompter release.
- Evidence: think-release-{backend-tests,web-tests,affected,web-build}.log in
  session artifacts. Unrelated DESIGN.md and .impeccable cache remain excluded.

**Release execution (2026-11-02, operational Health dashboard):**
- Application commit de7c843e16b88c3737176dbc74c3bff3c0159951 pushed to main
  and richardichogan-local-development; both remote refs confirmed identical.
- ACR run ca8y built kh-prod-api:v285 from main. Revision
  kh-prod-api-vnet--0000282 is Healthy / RunningAtMaxScale and latest-ready,
  with 100% latest-revision traffic. Startup confirms completed migrations,
  database pool 8/8 ready and the production specialist worker started.
- Production frontend deployed to kh-prod-web. Custom-domain HTML and matching
  /assets/index-BRzWTacz.js both return 200 at
  https://athena.themicrosoftcloudblog.com/.
- Evidence: health-release-{acr,swa,startup}.log in the session artifacts.
  No Desktop release, infrastructure changes or paid model evaluation.

**Section 7: Health dashboard and diagnostic measurement release proof (2026-11-02):**
- User requested deploy, merge and push after approving the graphical dashboard.
  Existing application-only AZCLI targets: kh-prod-api-vnet and kh-prod-web,
  rg-knowledge-hub-prod, Alliance Tenant Reporting. Backend v284 advances to v285.
- git fetch origin and git merge origin/main completed, already current at 69a6784.
  Both tsc --noEmit checks and production builds passed. Lint non-regression:
  backend 545 existing violations / baseline 623; frontend 22 / baseline 41.
  Diagnostic query rows, evaluator evidence arrays and request bodies now use
  explicit types/guards; no baseline suppression or dependency change.
- Full isolated frontend suite passed 328 checks. Full backend suite was run once
  and stopped after its known parent-runner stall without a complete summary;
  it is not reported as passing. Direct credential-isolated execution of all
  six affected tracing, Health, runtime, readonly, context and catalogue files
  passed 70/70. Prior full baseline is reused only for unchanged code.
- Desktop inspection confirms enlarged rings, common caption/action baselines,
  flush-left links and evenly spaced measurement indicators. Live page inspection
  confirms the new usage action selects AI usage and focuses detailed data.
  Chart rows/bars expand with available height while preserving minimum sizes.
- Migration 135 is additive, already applied to the shared production database;
  the unchanged Dockerfile includes tracked SQL migrations. No infrastructure,
  RBAC, policy, identity, secret or Desktop change, so provisioning/template/
  what-if steps are not applicable. Existing Azure target/authentication reads passed.
- Bulk indexing remains enabled following the earlier explicit user request:
  143 pending records drained, one exhausted failed record left untouched.
  No paid evaluation, manual retry/backfill or publication is commissioned by release.
- Evidence: health-release-{backend-tests,affected,web-tests,web-build}.log
  in the session artifacts. Unrelated .impeccable cache/critique files are excluded.

**Release execution (2026-11-01, readiness and context tracing):**
- Application commit f34f9630730ee4ce344d47a45f3268c61e623346 pushed to main
  and richardichogan-local-development; both remote refs confirmed identical.
- ACR run ca8x built kh-prod-api:v284 from main. New revision
  kh-prod-api-vnet--0000281 is Healthy / RunningAtMaxScale and latest-ready,
  with 100% latest-revision traffic. Startup confirms Migration complete,
  database pool 8/8 ready and the production specialist worker started.
- Production frontend deployed to kh-prod-web. Custom-domain HTML and exact
  built entry /assets/index-DcWb2RZ9.js return 200 at
  https://athena.themicrosoftcloudblog.com/.
- No Desktop release, infrastructure changes or manual publishing/replay.
  The earlier local database read timeout remains captured, not fixed.
- Evidence: context-release-{acr,swa,startup}.log in the session artifacts.

**Section 7: Readiness, publishing visibility and context tracing release proof (2026-11-01):**
- User requested deploy, merge and push. Existing application targets only:
  kh-prod-api-vnet and kh-prod-web, rg-knowledge-hub-prod, Alliance Tenant
  Reporting. Image v283 advances to v284; no infrastructure or Desktop change.
- git fetch origin and git merge origin/main completed: already current at
  93cf737. Release includes the pending combined publishing visibility,
  Design IMAGINE readiness with exact passage citations, and seven-day
  content-level chat diagnostics. Migrations 133/134 are additive and already
  applied to the shared production database with approval.
- Both tsc --noEmit checks, production builds and lint non-regression passed:
  backend 545 existing violations / baseline 623; frontend 22 / baseline 41.
  New lint violations were fixed without changing intended behaviour.
- Full isolated frontend release coverage passed 329 tests. The full backend
  parent runner stalled after reporting passing tests; it was stopped, not
  restarted. Its bounded-concurrency retry also stalled. Direct credential-isolated
  execution completed all 173 affected backend checks, including Design, tracing,
  publishing, podcast campaigns, context assembly, catalogue, safety and readonly.
  Completed prior full baseline is reused for unchanged backend code.
- The affected Design fixture now loads migration 133 and expects the approved
  readiness tools. Readonly assertions still forbid source mutations while
  permitting only separate diagnostic-table writes. Undefined trace outputs
  persist as JSON null instead of falsely marking capture incomplete.
- Actual local Design turns persist exact model-visible tool output, source/tab/
  revision metadata, completed reply linkage and seven-day expiry. Athena used
  both diagnostic tools to retrieve a saved trace. A real database timeout was
  captured as failed with its error; tracing does not fix that timeout or reasoning.
- Docker packages all tracked migrations; lockfiles are present and unchanged.
  Azure authenticated reads confirm the existing ACA/SWA resources. No Bicep,
  policy, RBAC, identity, dependency or secret changes; provisioning is not applicable.
  Local scheduled delivery stays disabled. Exclude .impeccable/hook.cache.json.
- Evidence: context-release-{backend-tests,web-tests,web-build,direct-affected,
  final-affected}.log in the session artifact directory.

**Section 7: Campaign image visibility release proof (2026-11-01, 16:20 UTC):**
- User requested deployment of the approved presentation change: every campaign
  post with a saved image opens expanded, not just Bluesky. Existing controls,
  artwork, copy, scheduling, review and approval state remain unchanged.
- Frontend-only deployment to existing kh-prod-web. Backend v283 remains unchanged.
  git fetch origin and git merge origin/main passed, already synced at6ed17c1.
- Both tsc --noEmit checks and frontend lint non-regression passed immediately
  before release. Frontend production build passed; affected campaign component
  regression passed4/4, including all three destinations and collapsed text-only posts.
  Completed full release coverage from this same unchanged backend/frontend baseline
  is reused; no full-suite rerun, infrastructure, RBAC, dependency or Desktop change.
- Evidence: campaign-visible-images-build.log and affected component command output.
  Unrelated .impeccable/hook.cache.json remains excluded.

**Release execution and upload correction proof (2026-11-01, podcast campaigns):**
- Correction commit00e84b921e7c51071b6b7cadf10b96784fe71932 pushed to both refs;
  v283 revisionkh-prod-api-vnet--0000280 is Healthy / RunningAtMaxScale, latest-ready,
  with100% latest traffic. Startup confirms completed migrations, database8/8
  connections and the production specialist worker. Hosted frontend remains current.
- User explicitly approved retrying only the definite failed LinkedIn teaser.
  One guarded retry authorization was recorded for the unchanged approved revision5;
  the normal production worker sent the native image post successfully at15:54:19Z:
  https://www.linkedin.com/feed/update/urn:li:share:7522687476700811264/.
  LinkedIn attempts2 includes the initial pre-publication rejection. Bluesky remains
  sent once; no edit/repost/delete was performed. Both delivery errors and campaign
  error are clear. Full campaign stays draft revision8 and has not been approved.
- The aspect-ratio correction applies to future Bluesky posts; the existing post's
  display is unchanged. Exact landscape/square embed payloads passed the regression.
- Application86280758d75621b1165c98374f4a7bec1838e56c pushed to main and
  richardichogan-local-development. ACR ca8v built v282; revision0000279 is
  Healthy / RunningAtMaxScale, latest-ready and100% latest-revision traffic.
  Startup confirms Migration complete, database8/8 ready and production worker.
- Production frontend matches /assets/index-OAfTTBUD.js; HTML and entry return200
  at https://athena.themicrosoftcloudblog.com/. No Desktop release.
- Approved Bluesky teaser sent once with native PNG at15:19:33Z, confirmed receipt:
  https://bsky.app/profile/richardihogan.bsky.social/post/3mzb4baomv22g.
  LinkedIn failed before publication because the upload host guard was too narrow;
  no receipt and one definite failed attempt. No manual retry was commissioned.
- User approved verifying/fixing the LinkedIn upload guard and redeploying,
  then approved adding Bluesky's actual PNG aspect ratio without changing artwork
  or replacing the published post. Official LinkedIn Assets API documentation and
  a real registration-only response confirm HTTPS www.linkedin.com/dms-uploads/
  and synchronous upload. Signed URLs and credentials were not logged.
- Backend-only correction advances v282 to v283. Existing frontend remains unchanged.
  Backend tsc, build and lint non-regression passed. Directly affected LinkedIn,
  Bluesky and podcast suite:46/47 passed initially; SDK-mock-only fixture corrected
  and the failed native-aspect-ratio regression passed. No full suite rerun.
- Actual landscape1200x675 and quote1080x1080 embed payloads retain exact saved PNG
  bytes and alternative text. Unsafe host/path/protocol/credential/port responses
  are rejected before upload or post. Synchronous upload finishes before UGC send.
- Evidence: podcast-release-{acr,startup,worker,swa}.log and
  podcast-upload-fix-{build,tests,affected}.log. Full campaign remains draft revision8.

**Release scope and Section 7: Validation Proof (2026-11-01, podcast campaigns):**
- User requested deploy, merge and push. Existing ACA/SWA targets only:
  kh-prod-api-vnet and kh-prod-web, rg-knowledge-hub-prod, Alliance Tenant
  Reporting. Current image v281; release image v282. No infrastructure or Desktop change.
- git fetch origin and git merge origin/main completed; already current at e5457ef.
- Both npx tsc --noEmit checks and production builds passed. Lint non-regression
  passed: backend545 existing violations / baseline623; frontend22 / baseline41.
  New numeric constants, import/types and effect dependencies were corrected without
  changing the approved artwork, copy, dates or UI layout.
- Full credential-isolated backend release suite:910/911 initially passed.
  One publishing-cap fixture omitted the required delivery identity; fixed the
  fixture and its directly affected test passed, including podcast-cap exclusion.
  Full suite was not rerun. Full isolated frontend coverage:324 passed, zero failures.
- Existing Azure target/authentication reads passed. Docker packages the new
  resvg renderer, PNG logo, IBM Plex fonts and license alongside existing migrations.
  No Bicep, policy, identity, RBAC or secret changes; provisioning is not applicable.
- Release includes independent GPT-6 Astra review gates, native social images,
  existing-copy extraction and Bluesky-only adaptation, exact-text blog H2 formatting,
  and independent podcast schedules with30-minute same-day staggering.
- Saved full campaign revision8 passed independent review with no findings before
  release and remains a draft. Already-approved due teasers may be picked up by the
  new production worker; local automatic delivery remains disabled.
- Architecture/hosting remain existing Think editors, domain services, specialist
  jobs and ACA/SWA. resvg is required for native reviewed PNGs; the separate reviewer
  adds bounded model calls. Typed revisions/fingerprints and approval boundaries
  remain. Secrets stay outside source; no text-only fallback after image failure.
  The safest scope preserves these gates and does not approve or manually resend posts.
- Evidence: session files/podcast-release-{backend-tests,affected,web-tests,
  backend-build,web-build}.log. Unrelated .impeccable/hook.cache.json is excluded.

**Release execution (2026-11-01, task activity and Office downloads):**
- Application commit34ac114bdc9e7b05b12905a780186b62a120aa49 pushed to main
  and richardichogan-local-development; both remote refs verified.
- ACR run ca8u built and pushed kh-prod-api:v281 from main.
  Revision kh-prod-api-vnet--0000278 is Healthy / RunningAtMaxScale;
  latestReadyRevision matches and latest-revision traffic is100%.
- Startup confirms Migration complete, database pool8/8 ready and production
  specialist worker started. Migrations131/132 were already applied.
- Frontend deployed to kh-prod-web. https://athena.themicrosoftcloudblog.com/
  serves the matching /assets/index-C1MbD3Ur.js; HTML and entry asset return200.
- No Desktop release, manual task move, email send or publication commissioned.
- Evidence: session files/task-office-release-{acr,swa,startup}.log.

**Release scope and Section 7: Validation Proof (2026-11-01, task activity and Office downloads):**
- User requested deploy, merge and push. Existing web/backend targets only:
  kh-prod-api-vnet and kh-prod-web in rg-knowledge-hub-prod, Alliance Tenant
  Reporting. Image v280 advances to v281. No Desktop or infrastructure changes.
- Includes pending Projects visual corrections, on-demand seven-day progress
  reviews, editable Office downloads, nonblocking task preparation, mandatory
  status notes, Richard/Hermes action attribution and task-detail styling.
- `git fetch origin` and `git merge origin/main`: current at 5eb4e3a.
- Both `npx tsc --noEmit` and production builds passed. Lint non-regression:
  backend 545 existing violations / baseline623; frontend22 / baseline41.
- Full credential-isolated backend release suite: 892/893 initially passed.
  The recurring-task fixture omitted newly mandatory status notes; corrected
  fixture and all seven affected recurrence/status-note checks passed. No full rerun.
- Full isolated frontend release coverage: 322 passed, zero failures.
- Azure CLI2.79.0 authenticated target reads passed. Docker copies lockfile and
  all tracked migrations; ACR builds exact-main backend from the existing target.
  Migrations131/132 are additive and already applied to shared production data.
- Actual local task detail renders saved actor attribution, descriptive Think
  links without visible GUIDs, styled note fields and consolidated result controls.
  Real Office downloads were generated and retrieved; native Office rendering
  remains unverified. No task move, email send or publication is part of release.
- Fit: existing Think/Plan services, specialist queue and ACA/SWA hosting remain;
  docx/PptxGenJS supply requested editable files without M365 Graph or a new
  cloud service. Existing approval, revision, ownership and secret handling remain.
  Safest scope retains these boundaries and excludes automatic external actions.
- No Bicep/RBAC/policy changes; provisioning/what-if is not applicable.
  Unrelated .impeccable/hook.cache.json is excluded. Local delivery stays disabled.
- Evidence: session files/task-office-release-{backend,affected,frontend,web-build}.log.

**Release execution (2026-10-31, Projects workspace):**
- Application commit 3df2876cefebe4a02a1fdc17d97ea051efbf55c9 pushed to main
  and richardichogan-local-development; both live remote refs verified.
- ACR run ca8t built kh-prod-api:v280. Revision kh-prod-api-vnet--0000277 is
  Healthy / RunningAtMaxScale; latestReadyRevision matches the new revision
  and latest-revision traffic is 100%. Startup explicitly confirms migration130
  applied, Migration complete and the production specialist worker started.
- Frontend deployed to kh-prod-web. https://athena.themicrosoftcloudblog.com/
  serves the matching /assets/index-cIunC1uX.js; HTML and entry asset return 200.
- Local backend restarted with the updated code, shared production data,
  local-mac.lan worker isolation and scheduled delivery disabled.
- A real idempotent project-type save through the normal local API client succeeded:
  Reckitt remains Project, with description, goal and deliverables preserved.
  The previous standard/formal-client validation error is no longer returned.
- Final affected project-context/work-context/migration checks passed 9/9.
- No individual work types were inferred, and no task, email, publication or
  Desktop release was manually commissioned by this deployment.
- Evidence: session files/projects-release-{acr,swa,startup,affected}.log.

**Release scope and Section 7: Validation Proof (2026-10-31, Projects workspace):**
- User approved deploying the inline project work view and five work types with
  their shared-database migration. Includes the pending automatic task-help
  coverage and publisher-summary/relevance-explanation changes from this session.
- Existing application-only AZCLI targets: kh-prod-api-vnet and kh-prod-web,
  rg-knowledge-hub-prod, Alliance Tenant Reporting. Current image v279; next v280.
  No Desktop, Cowork, new resources, dependency, identity, policy or secret changes.
- All validation checks pass:
  - [x] `git fetch origin` and `git merge origin/main`: already current at ca58134.
  - [x] Both `npx tsc --noEmit` checks and production builds passed.
    Final backend build includes changed-record retrieval through project tools.
  - [x] Lint non-regression passed: backend 545/623, frontend 22/41.
  - [x] Full credential-isolated backend release suite: 858 passed, zero failures.
    Includes migration130 preservation/default/type-validation and re-run coverage.
  - [x] Full isolated frontend release coverage: 320 passed, zero failures.
  - [x] Azure CLI 2.79.0 authentication and existing ACA image/identity/FQDN and SWA
    target reads passed. Docker packaging includes tracked migrations and lockfile
    installs. ACR performs the exact-main container build; no provisioning needed.
  - [x] Local desktop inspection confirms expanded work sections, retained register
    and packet actions, collapsed supporting evidence and no duplicate outcome
    summary. Earlier project read roundtrip returned the exact saved description.
  - [x] Diff whitespace checks pass. No infrastructure/RBAC/template changes:
    Bicep, what-if, policy and role-provisioning checks are not applicable.
- Fit: existing project/editor/domain services and ReviewWorkspace are reused;
  ACA/SWA/shared-production-data hosting is unchanged; no new packages or model
  jobs; work-type contracts and bounded retrieval remain typed; credentials remain
  process-only. The safest scope preserves legacy data through explicit migration,
  does not infer individual classifications, and retains existing review approvals.
- Migration130 must accompany the updated backend; the previous backend rejects
  new work types. Restart the local backend after release and verify real saving
  against shared production data. Keep local automatic delivery disabled.
- Existing light-diagram palette and unrelated compact/modal CSS findings are
  pre-existing/outside this release; no design-system waivers or changes were made.
- Evidence: session files/projects-release-{backend,frontend,web-build}.log.
  Exclude unrelated .impeccable/hook.cache.json from the release.

**Release execution (2026-10-31, task research and reading details):**
- Application commit 3ae849c3e39625e43ae77cb413f2da06c895da9d pushed to
  main and richardichogan-link-think-chat-projects; both live remote refs verified.
- ACR run ca8s built kh-prod-api:v279 from that exact main commit.
  Revision kh-prod-api-vnet--0000276 is Healthy / RunningAtMaxScale,
  latestReadyRevision agrees, and latest-revision traffic is 100%.
  Startup confirms Migration complete and the production specialist worker started.
- Frontend deployed to kh-prod-web. Custom-domain HTML at
  https://athena.themicrosoftcloudblog.com/ references the built
  /assets/index-B71RocxE.js; both HTML and entry asset return HTTP 200.
- Mac teleprompter and Desktop work remain deferred; no Desktop release was made.
  No research job, email or publication was manually commissioned by deployment.
- Evidence: session files/research-release-{acr,swa,startup}.log.

**Release scope and Section 7: Validation Proof (2026-10-31, task research and reading details):**
- User explicitly requested merge, push and release now. This release is web/backend
  only; Mac teleprompter and Desktop work are deferred and excluded.
- Existing application-only AZCLI targets: kh-prod-api-vnet and kh-prod-web,
  rg-knowledge-hub-prod, Alliance Tenant Reporting. Live image v278; next v279.
- All validation checks pass:
  - [x] Fetched origin and merged origin/main; already current at 90757c6.
    Live main SHA agrees; shared packed-refs maintenance lock remains untouched.
  - [x] Both application TypeScript checks and production builds passed.
    Final backend build includes the corrected YouTube blank-line conversion.
    Frontend entry is /assets/index-B71RocxE.js.
  - [x] Lint non-regression passed: backend 546/623, frontend 22/41.
    Final changed export source also passes scoped ESLint. Script fixtures are
    outside the typed ESLint project and are verified by their release tests.
  - [x] Backend release coverage: initial workforce run passed 53 cases before
    interruption; only its seven unexecuted cases were subsequently run and passed.
    Remaining full run passed 847/848; the missing named-link tables in the Design
    fixture were added, and all Design, note-link and task-assistance cases passed.
    The additional YouTube export check exposed trailing Markdown hard-break
    spaces on a paragraph boundary; the narrow fix passes all seven export cases.
    No completed full suite was rerun.
  - [x] Full isolated frontend release coverage passed 343 cases, zero failures.
  - [x] Azure CLI authentication and existing ACA image/SWA target reads passed.
    Azure MCP initialization failed with application-bundle corruption; use the
    authenticated CLI. Existing Docker packaging includes tracked migration129
    and lockfile installs. Migration129 is already applied to shared data.
  - [x] Read-only rendered comparison confirmed the Today 40px title, saved-colour
    project/topic pills and Discover-style context boxes. DOM copy dispatch
    confirmed visible plain text without Markdown escapes; OS clipboard and
    the exact Spotify upload were not exercised.
  - [x] Diff whitespace checks pass. No dependency, infrastructure, identity,
    RBAC, registry authentication, policy or secret changes; template/what-if
    and provisioning checks are not applicable to this application-only release.
- Fit: (1) existing Think editor, Plan/Today detail and specialist queue are reused;
  (2) ACA/SWA/shared-production-data hosting is preserved; (3) no new packages or
  resources, and research uses existing bounded jobs; (4) typed approvals, revision
  fences and original-artefact protection remain; (5) credentials stay process-only
  and research approval does not bypass ownership or tool scope; (6) safest scope
  is these approved changes only, without automatic commissioning or publication.
- Evidence: session files/research-release-{backend,backend-remaining,affected,
  workforce-remaining,frontend,web-build}.log. Exclude unrelated hook cache.
  Local automatic delivery remains disabled; Desktop is not tested or released.

**Release execution (2026-10-31, Athena-only work and UI):**
- Application commit 29c0535e167b0f03c89f85d69c26d7a8eb54ca80 pushed to
  main and richardichogan-local-development; both live remote refs verified.
- ACR run ca8r built kh-prod-api:v278 from that exact application commit.
  Revision kh-prod-api-vnet--0000275 is Healthy / RunningAtMaxScale,
  latestReadyRevision agrees and latest-revision traffic is 100%.
  Startup confirms Migration complete, pool ready and production worker started.
- Frontend deployed to kh-prod-web. Custom-domain HTML at
  https://athena.themicrosoftcloudblog.com/ matches built
  /assets/index-CBSiBaja.js; the served entry asset is accessible.
- Desktop v0.1.11 is the latest published release at the application commit,
  with installer, blockmap and latest.yml uploaded. Asset names match metadata.
- Deferred proposal saved in docs/cowork-deferred-proposal.md.
  No Cowork connector, handoff control or plugin was enabled.
  No email was sent or marked Sent, and no task status was changed for release.

**Release scope and Section 7: Validation Proof (2026-10-31, Athena-only work and UI):**
- User explicitly requested documentation of the deferred Cowork proposal, deploy,
  merge and push. Cowork remains disabled and excluded from implementation.
- Existing application-only AZCLI targets remain kh-prod-api-vnet and kh-prod-web,
  rg-knowledge-hub-prod, Alliance Tenant Reporting. Current image v277; next v278.
  Desktop 0.1.11 packages the already-requested script colour/cue/position support.
- Validation completed:
  - [x] Fetched origin and merged origin/main; already current at 74c09a7.
  - [x] Both `npx tsc --noEmit` checks and backend/frontend production builds pass.
  - [x] Lint non-regression passes: backend 546/623, frontend 22/41.
  - [x] Full isolated backend release run: 883/886 initially passed. Updated
    directly related thumbs-down expectation and work-content coverage fixtures;
    all 21 affected cases then passed, including WORK-01/WORK-02.
  - [x] Full frontend run: five stale fixture failures (new content type list
    and Router context for Watchlists). All nine directly affected cases pass.
    Other full-run frontend cases passed; no full rerun.
  - [x] Desktop suite: 12 passed, one Windows-only case skipped on macOS.
    Elgato suite: 7 passed after updating its DOM/ResizeObserver fixture for
    passage-position rendering. NSIS installer 0.1.11 packaged successfully.
  - [x] Azure CLI authentication and existing ACA image/FQDN and SWA reads pass.
    Docker packaging includes migration128 and lockfile installs.
  - [x] Migration128 applied alone to shared production data. Local Athena
    created/read/edited a real task brief and created an unsent email draft;
    saved edits appeared in Think, email copy worked, task remained backlog.
    Sent/Waiting and actual produced-file sync were not exercised.
  - [x] Diff whitespace checks pass. No dependency, identity, RBAC, policy,
    registry authentication or infrastructure changes. Bicep/what-if/provision
    are not applicable to this application-only update.
- Fit: existing Think/Plan/editor/domain services and ACA/SWA hosting preserved;
  no new services or packages; typed revisions and original-content protection
  retained; no secrets or Cowork connector. Safest scope is Athena-only with
  manual email sending, guarded status confirmations and read-only file tracking.
- Evidence: session files/athena-only-release-*.log. Hook cache and generated
  installer files are excluded from Git. Production automatic delivery settings
  remain unchanged; no manual send or publication is part of release.

**Release execution (2026-10-30, Podcast documents and publishing safeguards):**
- Application commit ebe708ea38d12eeca7a179efd120847ff1b62bac pushed to
  main and richardichogan-link-think-chat-projects; both remote refs verified.
- ACR run ca8q built kh-prod-api:v277 from that exact main commit.
  Container App revision kh-prod-api-vnet--0000274 started successfully;
  startup reports Migration complete, database pool ready and production workers started.
- Frontend deployed to kh-prod-web. Custom-domain HTML at
  https://athena.themicrosoftcloudblog.com/ matches the built
  /assets/index-DsNCadwa.js entry, with referenced assets returning HTTP 200.
- Desktop v0.1.10 published as the latest GitHub release, with installer,
  blockmap and latest.yml. Asset filenames match updater metadata.
- No manual publication, retrospective schedule reset or score backfill performed.

**Release scope and Section 7: Validation Proof (2026-10-30, Podcast documents and publishing safeguards):**
- User requested deploy, merge and push of the pending work. Existing application-only
  AZCLI targets remain kh-prod-api-vnet and kh-prod-web, rg-knowledge-hub-prod,
  Alliance Tenant Reporting. Desktop version 0.1.10 includes the 2px/s Elgato step.
- All validation checks pass:
  - [x] Fetch/merge origin/main: already current at 15de759; live remote SHA agrees.
    Existing shared packed-refs maintenance lock remains untouched.
  - [x] Both TypeScript checks and final production builds passed. Lint
    non-regression: backend 546/623, frontend 22/41. New lint findings corrected.
  - [x] Full credential-isolated backend suite: 899 passed, zero failures.
    Full frontend suite including bundles: 342 passed, zero failures.
    After lint-only edits, all 11 directly affected backend cases passed.
  - [x] Desktop suite 13 passed; Elgato suite 7 passed. Desktop 0.1.10
    NSIS packaging succeeded, preserving existing unsigned release configuration.
  - [x] Azure CLI authentication, live ACA image/identity and SWA reads passed.
    Azure MCP failed initialization with application-bundle corruption;
    authenticated CLI used instead. Current backend v276; release v277.
  - [x] Additive migration127 already applied through tracked migration runner
    to the shared database. Current episode Prep converted once: 107 blocks,
    13 headings, links preserved, original history retained, repeat unchanged.
  - [x] Diff whitespace checks passed; existing Docker packaging includes migrations
    and package-lock. No infrastructure, policy, identity, registry authentication,
    RBAC, dependency or secret changes. Bicep/template/what-if and azd provisioning
    are not applicable; existing ACR performs the container build.
- Fit: (1) existing Think editor, note history, specialist jobs and publishing
  planner are reused; (2) ACA/SWA/shared-data and Desktop updater hosting remain
  unchanged; (3) no new packages/resources or unbounded model work; (4) typed
  episode status, optimistic revisions and worker lease fences are retained;
  (5) no secrets committed, Spotify HTML is allowlisted and approval remains
  exact-version with holds/account/delivery checks; (6) safest scope is the
  requested changes only, preserving original prep history and existing queues.
- No manual publication, retrospective schedule reset or score backfill is part
  of deployment. Local automatic delivery remains disabled.
- Evidence: session files/podcast-release-{backend,frontend,affected,web-build,
  installer}.log. Exclude hook cache and generated installers from Git.

**Release scope and Section 7: Validation Proof (2026-10-30, authored prompter spacing and formatting):**
- User explicitly requested deployment of the completed presentation change,
  including the required Athena Desktop update. Frontend and Desktop 0.1.9 only;
  backend image v276, shared database and worker configuration remain unchanged.
- Existing application-only AZCLI/SWA target: kh-prod-web, rg-knowledge-hub-prod,
  Alliance Tenant Reporting. Azure CLI authentication and live SWA target read
  passed. Azure MCP again failed initialization with application-bundle corruption;
  authenticated CLI is used. No infrastructure, RBAC, policy, identity, migration,
  dependency or secret changes; Bicep/template/what-if/container checks are N/A.
- All validation checks pass:
  - [x] Fetched origin and merged origin/main: already current at 4658441.
    Existing packed-refs maintenance lock was not removed or otherwise modified.
  - [x] Both application TypeScript checks and desktop typecheck passed.
  - [x] Full isolated frontend suite ran once: only the presentation file failed
    loading because of a CommonJS runtime import across application boundaries.
    Changed it to a type-only contract import; all 13 affected presentation cases
    pass. Other frontend cases passed; unchanged suites were not rerun.
  - [x] Desktop suite: 13 passed. Elgato suite: 7 passed, including validation
    and safe literal-text rendering of formatted scripts.
  - [x] Production frontend build and Desktop 0.1.9 NSIS packaging passed.
    Existing unsigned installer configuration is preserved; the signing helper
    mentioned in the general runbook does not exist in this checkout.
  - [x] Output JavaScript syntax and diff whitespace checks passed.
- Fit report: (1) existing note conversion, presentation IPC and isolated output
  renderer are reused; (2) existing SWA, desktop auto-update and backend hosting
  assumptions are preserved; (3) no new dependencies, resources or paid model
  calls; (4) typed, bounded style runs must exactly match the plain snapshot;
  legacy plain-text payloads remain supported; (5) no secrets or raw HTML are
  sent to the output, which constructs literal text spans with allowlisted
  classes; (6) the smallest safer release changes only note spacing, inline
  formatting and its existing transport, preserving saved-snapshot controls.
- Existing presentation colours, font sizing and reading line-height remain
  unchanged; hook warnings on those existing values are outside this release.
- Evidence: session files/prompter-release-{web-tests,affected,desktop-tests,
  elgato-tests,web-build,installer}.log. Exclude unrelated hook cache and generated
  installers from Git; publish installer/update metadata through GitHub Releases.
- Release completed: application commit a669513ff4fb7f56c72632e210d1683e2ce1e0df
  pushed to branch and main. SWA deployment succeeded; the production custom
  domain serves index-D79B1H7d.js and its entry asset with HTTP200.
- Desktop v0.1.9 is published as the latest GitHub release, tagged at the same
  application commit. The builder's concurrent release-creation race left a
  partial release; completed it by uploading the already-packaged installer and
  latest.yml with gh, without rebuilding again. Installer, blockmap and updater
  metadata are uploaded. Remote installer SHA256 matches the packaged file;
  downloaded latest.yml matches the local updater metadata exactly.
- Unchanged backend revision0000273 remains Healthy/RunningAtMaxScale. No
  database changes, backend restart or automatic blog generation occurred.

**Release scope and Section 7: Validation Proof (2026-10-30, manual-blog workforce pilot):**
- User explicitly authorised shared DB changes and production deployment after
  the proposed per-assignment limits of 60 calls, 1,000,000 reserved tokens and
  30 minutes. Enable only the existing manual-blog team; publishing stays manual.
- Existing application-only AZCLI targets: Alliance Tenant Reporting
  (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28), rg-knowledge-hub-prod, UK South,
  kh-prod-api-vnet and kh-prod-web. No provisioning, RBAC, policy, identity,
  provider, dependency or secret changes. Managed identity is absent; the
  existing registry credential mechanism is retained. Infrastructure/template,
  what-if and azd-provision checks are not applicable.
- All validation checks pass:
  - [x] Remote main and HEAD both d0c0a037; merge already current. Existing
    packed-refs lock warning was not removed or bypassed with destructive Git.
  - [x] Both application TypeScript checks, lint non-regression and builds passed.
    Backend lint 546/623; frontend 22/41. Frontend entry index-CFHviBeO.js.
  - [x] Full isolated backend suite ran once: 851/883 initially passed.
    Corrected new fixture SELECT row counts, missing worker pools, duplicate
    event kind and Podcast transaction mocks; preserved budget errors rather
    than reporting them as generic cancellation. All 102 directly affected
    workforce/model-control/Podcast chat cases then passed. No full rerun.
  - [x] Full isolated frontend suite passed: 340 cases including bundled cases.
  - [x] Docker packaging includes all migrations, lockfile installs and
    TypeScript compilation. Existing ACR performs the container build.
  - [x] Azure CLI authentication, ACA health/image and SWA target reads passed.
    Current image v275; release image v276. Azure MCP failed initialization
    with a corrupt application bundle; authenticated CLI is used instead.
  - [x] Shared database preflight: through migration122, no queued/running
    specialist jobs. Owner is the existing production allowed Entra object ID.
  - [x] Staged diff whitespace check passed; unrelated hook cache excluded.
- Fit report: (1) fixed scoped roles and PostgreSQL queue reuse the architecture;
  (2) existing ACA/SWA/shared-data hosting and two-slot worker are preserved;
  (3) no new dependencies/resources; only explicit bounded assignment usage;
  (4) typed owner/source/artifact contracts and publishing gates remain enforced;
  (5) no secrets committed, scope and lease fences retained; operational race
  proof is not inferred from fixtures; (6) safest release is manual-blog only,
  with later workforce migrations deferred and no automatic publication.
- Evidence: session files/workforce-release-{backend,frontend,affected-final,
  web-build}.log. Apply only migrations123-126 with explicit setup; install the
  production owner's bounded profile, drain old revision, then enable the pilot.
- Release completed: application commit 47aa2691a101feab899696d06bce5c4b87ce7545
  pushed to branch and main. ACR run ca8p built/pushed v276. Old revision0000272
  drained/deactivated; additive migrations123-126 and immutable owner profile
  8751ee28-2df0-4f44-a1cb-0382f29758fb applied. Backend revision0000273 is
  Healthy/RunningAtMaxScale, latest-ready and receives 100% traffic with
  ATHENA_WORKFORCE_MANUAL_BLOG=true. Startup logs confirm migrations complete,
  warmed DB and production worker running, without configuration errors.
- SWA deployed successfully; https://athena.themicrosoftcloudblog.com/ serves
  index-CFHviBeO.js with HTTP200, and the entry asset is accessible. Read-only
  persisted setup check returns ready with the approved profile/limits.
  No blog was automatically commissioned, model-evaluated or published.

**Release scope and Section 7: Validation Proof (2026-10-30, compact presentation topic labels):**
- User requested deployment of presentation-only Topic 1, Topic 2, etc.
  Full saved titles and script-editor content remain unchanged.
- Synced origin/main at 5f77d54; live remote SHA matches. No conflicts.
- All validation checks pass:
  - [x] Both application `npx tsc --noEmit` checks passed after this change;
    reused unchanged results from this session.
  - [x] Frontend `npm run test:isolated` ran once: 337 passed, zero failures.
    Covers current card order, untitled cards, intro-only scripts and unchanged
    saved content. Unchanged backend release validation is reused.
  - [x] Frontend `npm run build` and scoped ESLint passed. Served release
    entry is index-iIibTptw.js.
  - [x] Azure authentication and existing ACA/SWA target reads passed.
- Frontend-only AZCLI/SWA release to existing kh-prod-web in
  rg-knowledge-hub-prod, Alliance Tenant Reporting. Backend image v275 is
  unchanged. No infrastructure, policy, RBAC, migration, dependency, secret
  or desktop executable changes; template/container-build checks are N/A.
- Fits existing presentation text conversion and ACA/SWA hosting; no added
  dependencies/cost, weaker contracts or secret handling. Smallest safe change
  replaces only presentation headings and preserves saved card data.
- Evidence: session files/topic-label-release-{tests,build}.log.
  Generated .impeccable hook metadata is excluded from the release.

**Release scope (2026-10-30, Podcast script and adaptive Quick learning):**
- User requested completion, merge, push and deployment to the existing production targets.
- Preserve the completed Podcast script worker, Athena script tools, sentence spacing,
  selected-passage editing and existing editors. Quick learning stays in the Tools modal.
- New tests contain ten independently reviewed questions; existing five-question sessions
  retain their answers and size. Add canonical topic scores/history, six weak-area and four
  breadth questions after three eligible answers per topic, using the latest ten results.
- Queue daily tests at 22:00 Europe/London Sunday–Thursday via the existing production
  scheduler/worker. No new cloud resources, packages, secrets, desktop or hosting changes.
- Learning migration 121 is already applied; additive migration 122 adds daily dates,
  frozen adaptive plans and per-session sizes while preserving existing records.
- Application-only AZCLI recipe: existing ACA/SWA targets in Alliance Tenant Reporting.
  Infrastructure, Bicep, what-if, RBAC and policy changes are N/A; ACR performs the Docker build.
- All validation checks pass:
  - [x] Both TypeScript checks, lint non-regression and application builds.
  - [x] Full credential-isolated backend/frontend release suites, once each.
  - [x] Shared learning-only migration and actual modal/history verification.
  - [x] Diff integrity, existing Azure authentication/targets and Docker packaging.

**Section 7: Validation Proof (2026-10-30 release):**
- `git fetch origin` and `git merge --no-edit origin/main`: already current at 85a2086.
- Azure authentication/target reads passed: backend v275, existing ACA hostname and SWA
  nice-mud-0f780fb03.7.azurestaticapps.net. No provisioning or credentials changes.
- Both applications: `npx tsc --noEmit`, `npm run lint:check` and application
  builds passed. Lint non-regression: backend 547/623, frontend 22/41.
- Full isolated backend release suite ran once: 797/799 passed. Two new Podcast
  fixtures incorrectly intercepted the guarded UPDATE as a worker SELECT.
  Corrected the fixture; all 16 affected learning/Podcast cases then passed,
  including final source-redirect aliases. Full isolated frontend suite: 306
  passed. Unchanged full suites were not repeated.
- Applied only additive learning migration 122 using the existing migration
  guard. Actual shared-data modal shows the preserved five-question 5/5 result:
  Zero Trust 2/2, Power Platform 1/1, GitHub Copilot 1/1 and GitHub Enterprise 1/1.
  Dated answer history and the saved evidence-backed learning discussion work.
- Actual new session 0e25ddf6-b117-49b6-aa45-27c123be5122 completed with ten planned,
  ten assigned and ten approved questions; specialist status is done. Operational
  model/network failures were explicit; retry preserved approved positions and
  no unchecked question or synthetic score was added.
- `git diff --check` passed. Azure CLI 2.79.0, authenticated subscription and
  existing ACA/SWA access confirmed. Dockerfile retains lockfile-backed installs,
  TypeScript compilation, schema and migration copies. ACR performs image build;
  provisioning, template, what-if, RBAC and policy changes are N/A.
- Change-for-fit: existing modal, specialist, scheduler and typed API fit the
  architecture; ACA/SWA and shared-production-data hosting are preserved.
  No dependencies or resources added; requested nightly generation adds model
  usage. Owner-scoped parameterized queries preserve data contracts and security,
  with no secret changes. The smallest safer version reuses these paths and
  preserves legacy sessions. The fit helper returned no diff; assessment uses
  the actual worktree changes.
- Evidence: session files/learning-daily-release-{backend-tests,web-tests,
  affected,web-build}.log and learning-daily-real-ten-final.log. Exclude generated
  .impeccable hook metadata. Backend release target v276.

**Release scope and Section 7: Validation Proof (2026-10-29 17:34 UTC, links and diagram controls):**
- User requested deploy, then merge and push of the approved shared Manage
  links modal, grouped Think Actions, diagram description bullets, neutral
  Yes/No connectors and visible System header/icon preset.
- Synced origin/main; live remote and local base both ad54ffc. Existing
  packed-refs lock maintenance warnings did not prevent synchronization.
- All validation checks pass:
  - [x] Both applications: `npx tsc --noEmit`, `npm run lint:check` and
    `npm run build` passed. Lint non-regression: backend 547/623, web 22/41.
  - [x] Full isolated backend release suite: 783 passed, zero failures.
  - [x] Full isolated frontend release suite: 333 passed, zero failures,
    including new description/theme coverage and existing export checks.
  - [x] Added new relationship/description cases to the isolated runner;
    updated graph fixture and approved neutral-connector expectations.
  - [x] `git diff --check`, Azure authentication and existing target access
    passed. Current backend v273; release image v274. Web asset
    index-CfVj0Ptc.js.
- Application-only AZCLI deployment to the existing Alliance Tenant Reporting
  subscription, rg-knowledge-hub-prod, kh-prod-api-vnet and kh-prod-web.
  No infrastructure, RBAC, policy, dependency, secret or desktop changes.
  Provisioning/template checks are N/A. Dockerfile retains lockfile-backed
  installs and copies migration SQL; ACR performs the container build.
- Additive migration 118 was already applied to shared production data with
  explicit user approval; production startup will skip the recorded migration.
- Change-for-fit: shared UI/API reuse fits existing architecture; ACA/SWA and
  production-data assumptions are preserved; no added dependency or service
  cost; typed scopes validate endpoints and keys; parameterized SQL and
  scoped deletion preserve existing secret/security handling. The smallest
  safer implementation retains legacy relationships and adds storage only for
  missing combinations. The fit helper returned no diff, so this assessment
  uses the actual worktree diff and relationship implementation instead.
- Evidence: session files/links-release-{backend,frontend}.log and
  links-release-web-build.log. Exclude generated .impeccable hook metadata.

**Release scope and Section 7: Validation Proof (2026-10-29, voice parity and Word export):**
- User requested deployment of the completed voice/composer parity, detailed
  review-context fixes, and Think Actions > Export as Word (.docx).
- Synced origin/main at bd59663; live remote SHA matches. Existing packed-refs
  lock warnings did not prevent fetch or merge. No lock removed.
- All validation checks pass:
  - [x] Both application `tsc --noEmit` checks and production builds passed.
  - [x] Full isolated backend release suite ran once: 779/781 initially passed.
    Restored review limits for explicit cursor/offset reads; all 68 affected
    context, evidence and document-reading cases then passed.
  - [x] Full isolated frontend suite: 329 existing cases passed; new Word test
    needed browser-localStorage setup. Its affected rerun passed, inspecting
    the actual DOCX archive for headings, emphasis, lists, tables, labels,
    no hyperlink relationships and no duplicate title.
  - [x] Backend/frontend lint non-regression passed (547/623 and 22/41);
    corrected backend file and new Word converter lint passed.
  - [x] Final `git diff --check` passed. Azure subscription, ACA and SWA access
    confirmed. Current image v272; next release image v273.
- Existing application-only AZCLI targets, registry credentials and packaging
  are unchanged. No infrastructure, policy, RBAC, migration or secret changes;
  provisioning/template checks are N/A. No desktop executable changes.
- Change-for-fit: (1) shared composer, existing reading pipeline and Think
  Actions fit the architecture; (2) ACA/SWA/shared-production-data hosting is
  preserved; (3) user-approved docx is lazy-loaded and generates locally,
  without paid service; existing checkpoint reading remains bounded;
  (4) typed contracts and exclusions/dismissal are preserved; (5) no secrets
  committed or uploaded and Word contains no clickable hyperlink targets;
  (6) this reuses existing paths without new workspace, server endpoint or
  separate voice implementation.
- Keep generated .impeccable hook metadata out of the release commit.
- Evidence: session files/voice-word-release-{backend,frontend,affected}.log
  and voice-word-release-web-build.log. Frontend asset index-DzQ5VB_2.js.

**Release scope and Section 7: Validation Proof (2026-10-29, Daily Insights reading and toolbar):**
- User requested deployment of the updated semantic daily-briefing procedure
  and the approved Background work toolbar/Discover layout corrections.
- Synced with origin/main at d903d34; live remote SHA matches. Git maintenance
  reports a pre-existing packed-refs lock, but fetch/reference comparison and
  merge confirm no remote commits are missing. No lock was removed.
- All validation checks pass:
  - [x] Both application `tsc --noEmit` checks passed after the final changes.
  - [x] Backend build and frontend production build passed.
  - [x] Full isolated backend release suite: 779 passed, zero failures.
  - [x] Full isolated frontend release suite: 328 passed, zero failures.
  - [x] Backend/frontend lint non-regression passed (547/623 and 22/41).
  - [x] Fresh AI readings of the actual 28/29 October reports passed exact
    diary checks: ten commitments each, private appointments and overlaps
    retained, free-time gaps and next-day occurrences excluded, full learning
    context retained. No production writes during these readings.
  - [x] `git diff --check`, Azure authentication and existing ACA/SWA target
    access passed. Current backend v271; release target v272.
- Existing application-only AZCLI recipe and subscription are unchanged:
  Alliance Tenant Reporting, rg-knowledge-hub-prod, kh-prod-api-vnet and
  kh-prod-web. No provisioning, templates, policy, RBAC, secrets, migrations,
  dependency or desktop executable changes. Infrastructure checks are N/A;
  existing registry credentials are retained, not changed or printed.
- Keep generated .impeccable hook metadata out of the release commit.
- Evidence: session files/daily-release-backend.log,
  daily-release-frontend.log and daily-release-web-build.log.

**Release scope and Section 7: Validation Proof (2026-10-29 09:10 UTC, podcast source recovery):**
- The user-approved production recovery passed coverage but failed on an
  unreadable YouTube source; no new brief was saved. User approved replacing
  unreadable sources with the next ranked readable candidates and reporting
  unavailable sources as research limitations, without citing unread content.
- Preserve Discover/web ranking, freshness and editorial eligibility. Read at
  most 32 candidates for up to 16 successful sources, with concurrency three.
  Cancellation and a total source outage still fail explicitly.
- All validation checks pass:
  - [x] Synced origin/main; both `tsc --noEmit` checks passed.
  - [x] Backend build and lint non-regression passed (547/623).
  - [x] All 24 affected podcast cases passed in the isolated environment,
    including ranked replacement, successful-only citations, limits and abort.
  - [x] `git diff --check` and Azure target access passed. Current v270;
    next backend target v271. Reuse unchanged full-suite/frontend validation.
- Existing application-only AZCLI targets, packaging, dependencies, data
  contracts, authorisation and secrets are unchanged. No infrastructure or
  frontend deployment; provisioning/template/RBAC changes are N/A.
- No further paid preparation run is authorised by this correction alone.
- Change-for-fit: uses the existing research pipeline and ACA/shared-data
  hosting; no dependencies, model-call increases, weaker contracts or secret
  changes. Extra page reads are bounded. The smallest safer correction replaces
  only unreadable candidates, keeps explicit limitations and fails on no evidence.
- Evidence: session files/podcast-source-tests.log and
  podcast-production-recovery.log.

**Release scope and Section 7: Validation Proof (2026-10-29 08:51 UTC, podcast timeout follow-up):**
- The graph correction is live in v269/revision 0000266. The actual frontend API
  client returned the exact two-hop note graph in 1947ms with its unchanged
  eight-second timeout: 500 nodes, 630 edges and four direct tag links.
- The user-approved podcast recovery reached larger summary generation but
  exposed the generic 60000ms lightweight-call timeout. It failed visibly and
  no new brief was saved; remaining local work was stopped. User approved the
  existing podcast-specific request timeout for summaries, cancellation of
  outstanding requests after terminal failure, and one further recovery run.
- Coverage now uses AI_PODCAST_PREP_REQUEST_TIMEOUT_MS (360000ms), still bounded
  by the existing overall 480000ms preparation deadline. The run aborts its
  shared signal on terminal failure, preventing other summary retries after
  the run is already failed. No schedule, output allowance or publication change.
- All validation checks pass:
  - [x] Synced origin/main; both `tsc --noEmit` checks passed.
  - [x] Backend build and lint non-regression passed (547/623).
  - [x] All 22 affected podcast cases passed in the isolated environment,
    including timeout selection, output recovery and failure cancellation.
  - [x] `git diff --check` and Azure target access passed. Current v269;
    next backend target v270. Reuse unchanged full-suite/frontend validation.
- Existing application-only AZCLI targets, packaging, dependencies, data
  contracts, authorisation and secrets are unchanged. No infrastructure or
  frontend deployment; provisioning/template/RBAC changes are N/A.
- Evidence: session files/podcast-timeout-tests.log and podcast-live-recovery.log.

**Release scope and Section 7: Validation Proof (2026-10-29, graph/podcast correction):**
- User reported note graphs failing after v268 and approved preserving graph
  behaviour while optimizing the query. The original verification used depth
  one, not the note preview's actual depth two; it missed the timeout regression.
- Exact two-hop production-data query took 7.2–8.5 seconds against an eight-second
  client timeout. Precompute traversal distances, tag/parent metadata and record
  URLs with joins instead of repeated scans for each node. A repeatable-read
  comparison returned identical nodes, edges, metadata and statistics:
  old 7075ms, corrected 1610ms, 500 nodes, 630 edges and four direct tag links.
  Depth, content, caps and the client timeout remain unchanged.
- User confirmed Thursday podcast preparation must remain and approved bounded
  recovery: retry only an output-limited episode-summary chunk at 3000 tokens,
  then split it into two if needed. Each half has the same retry without further
  splitting; outages/cancellation propagate and the overall deadline stays.
  User also approved one paid recovery run against real production content
  after deployment, saving the research brief to its existing conversation only.
- Actual usage evidence: all three automatic runs for recording 2026-10-30
  failed in podcast-coverage at exactly 1500 completion tokens, before topic
  proposal generation. No schedule or publication-workflow changes are needed.
- All validation checks pass:
  - [x] Synced origin/main; both `tsc --noEmit` checks passed.
  - [x] Backend build and lint non-regression passed (547/623).
  - [x] Affected graph and podcast cases passed 28/28 in the credential-isolated
    environment, covering Thursday scheduling, token recovery/splitting,
    source preservation, bounded failure, cancellation and graph metadata.
  - [x] Full release suites/builds for unchanged code are reused from the
    preceding release; no repeat of the full suites or frontend deployment.
  - [x] `git diff --check` passed. Existing Azure target access is confirmed:
    backend v268/revision 0000265; next backend target v269.
- Existing application-only AZCLI recipe, subscription and Docker packaging
  remain unchanged. No infrastructure, RBAC, secrets, migration, dependency or
  frontend changes; provisioning/template/what-if checks are N/A.
- Fit: authoritative graph architecture and typed contracts are retained;
  ACA/SWA/shared-data hosting is unchanged; model recovery adds bounded calls
  only after a typed output-limit failure; no authorization or secret changes.
  The smallest safer correction is precomputed graph sets plus local summary
  recovery, without hiding links, accepting truncated output or resetting the
  schedule/automatic-attempt limit.
- Evidence: session files/graph-hotfix-tests.log,
  graph-podcast-hotfix-tests.log and direct comparison/model-usage output.

**Previous graph release:**

**Release scope (2026-10-29, graph integrity):**
- User requested the graph wiring gaps be fixed and reviewed thoroughly, then
  merged, pushed and deployed. Preserve existing screens and interactions.
- Project live entities and saved relationships from authoritative records:
  taxonomy memberships, resolved note links, task/source links, Sparks, canvases,
  Use Cases, Design assets, conversations, register items and build outputs.
  Canonical aliases prevent missing endpoints and duplicate publication mirrors.
- Remove stale cached membership links; filter inferred links before graph
  traversal/caps; refresh graph views after successful writes and on reopening.
- Existing application-only AZCLI recipe and production targets are unchanged.
  No new infrastructure, dependencies, migrations, paid model calls, content
  mutations, unattended delivery or desktop package.
- All validation checks pass:
  - [x] `git fetch origin` / `git merge --no-edit origin/main`: already current.
  - [x] Both apps: `npx --no-install tsc --noEmit` and production builds passed.
  - [x] Both isolated release suites ran once; failed/affected checks resolved.
  - [x] Lint non-regression passed (backend 547/623; frontend 22/41).
    `git diff --check` passed.
  - [x] Azure CLI 2.79.0, authenticated subscription and existing ACA/SWA access
    confirmed. Dockerfile includes lockfiles, schema and all migrations.
    Current backend image v267; release target v268.

**Section 7: Validation Proof (2026-10-29 08:15 UTC, graph integrity):**
- Backend `npm run test:isolated`: 742/744 initially passed, including every
  new graph wiring case. Two unrelated timing-sensitive cases failed under the
  full concurrent run: delayed autotag queries in the task-calendar fixture and
  the 40ms turn-progress deadline. Both unchanged affected files passed 11/11
  in the same credential-isolated environment; the full suite was not restarted.
- Frontend `npm run test:isolated`: 260/261 primary cases and all 49 bundled UI
  cases passed. The one failure was the daily-capture Axios mock lacking the new
  response interceptor. Updated that mock; affected API/graph cases passed 16/16.
- Both `npm run build`, both `npm run lint:check`, both final `tsc --noEmit`
  checks and `git diff --check` passed. No browser launched.
- Final read-only depth-one production query of the original note returned all four
  saved taxonomy links with inferred links disabled: Agentic, Generative AI,
  Autonomous AI Decision Making, Learning and Development. Query completed in
  1612ms, with unique live nodes, no dangling edges and caps respected.
- Read-only endpoint coverage audit found only archived or missing saved
  targets, deliberately excluded instead of resurrected. Regression coverage
  includes canonical aliases, relationship families, cap priority, inferred
  opt-in and relationship removal despite legacy cached edges.
- AZCLI application-only validation: `az version`, `az account show`,
  `az containerapp show` and `az staticwebapp show` passed against the approved
  targets. No template/provisioning/policy/RBAC changes; these infrastructure
  checks are N/A. Existing registry uses its existing credential configuration,
  not managed identity; no role or secret changes. Backend Docker build occurs
  in ACR from the pushed, synced main source using the established runbook.
- Change-for-fit report: (1) read-through projection fits the existing graph
  service and domain tables; (2) ACA/SWA and shared production data are preserved;
  (3) no new dependencies or automatic AI spend, with bounded graph responses;
  (4) typed contracts and validated query bindings are preserved;
  (5) no new secrets or authorization changes, and external navigation permits
  HTTP(S) only; (6) the smallest safer implementation is this authoritative
  projection, without a second graph store, backfill or content mutation.
- Evidence: session files/graph-release-*.log and final read-only query output.
  Release commit and deployed identifiers are recorded in the completion handoff.

**Previous release:**

**Release scope (2026-10-28, usability and connected-work features):**
- User approved all six recommended improvements, followed by merge, push and
  deployment. Extend existing screens and interactions; no new workspace,
  infrastructure, unattended delivery or desktop package.
- Implement navigation continuity, consistent background-work feedback,
  keyboard/density list triage, project changes since last visit, on-demand
  meeting preparation, and evidence-linked Design change-impact review.
- Preserve and include the previously completed blog, canvas, ingestion,
  workflow-health and consistency work; exclude unrelated tool cache.
- Recipe: existing application-only AZCLI runbook, Alliance Tenant Reporting,
  kh-prod-api-vnet and kh-prod-web. No provisioning or resource changes.
- Preparation: inspect existing helpers and implement bounded extensions.
- Validation: both TypeScript checks, required release suites once, production
  builds and lint non-regression after feature completion; no browser launch
  or paid live model calls without separate permission.
- Release: sync origin/main, resolve only genuine blockers, push matching
  feature/main source, build incremented backend image from main, deploy the
  matching frontend; verify revision, startup/migrations and served assets.
- All validation checks pass:
  - [x] `git fetch origin` / `git merge --no-edit origin/main`: already current.
  - [x] Both apps: `npx tsc --noEmit` and production builds passed.
  - [x] Both isolated release suites ran once; all failed/affected checks resolved.
  - [x] Lint non-regression passed (backend 547/623; frontend 22/41).
    `git diff --check` passed.
  - [x] Dockerfile packages lockfiles and every migration; ACA/SWA access and
    subscription confirmed. Existing image v266; release target v267.

**Section 7: Validation Proof (2026-10-28, usability and connected work):**
- Backend isolated release run: 729/737 initially passed. Resolved four blog
  failures, two credential-fixture failures, one stale podcast style expectation,
  and a stalled monitoring worker. Did not restart the full suite.
- Affected blog/canvas rerun passed 21/21 reported cases. Dedicated-route cases
  passed after restoring mocked property descriptors; the affected authored
  podcast case passed. Final Health/monitoring rerun passed 12/12.
- The monitoring stall exposed workflow queries left in flight after a missing
  table error. Aggregation now drains all three requests before reporting the
  section unavailable. Production behavior and partial-section reporting remain.
- Direct blog generation now reviews the exact application citation before the
  outer formatter appends the final footer. Sentence fixtures and card positions
  were corrected to match real sentence boundaries and the approved larger root.
- Frontend isolated run: 255/256 initial cases, plus all 49 bundled UI cases.
  The only failure was the already-overlapping placement fixture; its affected
  group passed after correcting the initial coordinates.
- Final typed builds and lint passed after the fixes. No browser launch, live
  model call, production-content mutation or local scheduler activation.
- AZCLI application-only validation: installation/authentication and existing
  target access confirmed; Docker build context and migration packaging checked.
  Bicep/template/what-if, new RBAC and policy-provisioning checks are N/A because
  this release updates application artifacts only, not infrastructure.
- Change-for-fit report: (1) existing routers, cockpit and Think interfaces are
  extended; (2) ACA/SWA hosting and shared production-data assumptions remain;
  (3) no new dependencies or automatic AI/delivery spend, with impact discussion
  explicitly user-triggered; (4) validated typed contracts and guarded unknown
  values preserve typing; (5) no new secrets, credential exposure or widened
  authorization, with bounded read-only evidence; (6) the safer minimal version
  is the implemented in-place extensions without automatic edits or new workspaces.
- Evidence: session files/usability-*-{tests,retests,build,lint}.log and
  usability-health-final.log. Release commit and deployed identifiers will be
  recorded in the completion handoff.

**Release scope and Section 7: Validation Proof (2026-10-28 11:58 UTC, brainstorm snapping and note tags):**
- User requested the completed Brainstorm and note-tag fixes be deployed to the
  existing production targets. Brainstorm settings use migration 116.
- Both apps passed `npx tsc --noEmit`, production builds and lint non-regression
  (backend 547/623; frontend 22/41). Backend isolated suite passed 730/730;
  frontend isolated suite passed 271/271 plus 49 bundled UI cases. After the
  final placement change, all 18 affected placement and alignment cases passed.
  Settings validation and migration tests passed after the backend lint fix.
- The note-tag fixes were verified in the local desktop browser against an
  authorised temporary note. The new Brainstorm interactions have not been
  browser-tested. `git diff --check` passed; origin/main was synced at `828c95b`.
- Application-only AZCLI release: push matching main/feature source, build the
  next backend image from main, update the existing ACA, deploy the matching
  frontend and confirm startup, migration, revision and served assets. Do not
  provision or change infrastructure; preserve the unrelated hook cache.
- Evidence: session files/brainstorm-snap-*.log.

**Release scope and Section 7: Validation Proof (2026-10-28, passage tagging):**
- User requested merge, push and production deployment of the completed note
  passage-tagging and font-colour changes.
- Both apps passed `npx tsc --noEmit`, production builds and lint non-regression
  (backend 547/623; frontend 22/41). Backend isolated suite passed 728/728;
  frontend isolated suite passed. The separately run passage and GitHub-note
  tests passed after correcting the GitHub fixture. `git diff --check` passed.
- Migration 115 was already applied to the shared production database with the
  user's approval. Local tagging and task creation/removal were verified; not all
  client interaction paths were exercised.
- Existing application-only AZCLI recipe: push matching feature/main source,
  build the next backend image from synced GitHub main, update the existing ACA,
  deploy the matching frontend and verify health, startup and served assets.
  No infrastructure provisioning or desktop rebuild. Preserve unrelated hook cache.
- Evidence: session files/passage-release-*.log.

**Release scope and Section 7: Validation Proof (2026-10-28, brainstorm and Definition):**
- User explicitly requested merge, push and production deployment of the existing
  completed changes: brainstorm card tree, shared diagram panel, card types,
  footnotes, collapse, toolbar/export, Definition notes and publishing repairs.
- All validation checks pass:
  - [x] `git fetch origin` / `git merge --no-edit origin/main`: already current.
  - [x] Both apps: `npx tsc --noEmit` and production builds passed.
  - [x] Lint non-regression passed: backend 547/623; frontend 22/41.
  - [x] Backend isolated release suite ran once: 721/722 initially. The sole
    task-calendar failure coincided with delayed autotag fixture timers; the
    unchanged affected file passed all 5 cases when rerun separately.
  - [x] Frontend isolated release suite ran once: 243/244 initial cases passed.
    Updated the content-type expectation to include the new Definition type;
    all 5 affected cases passed. Completed bundled UI groups passed; the timed-out
    publishingFeeds group and remaining UI groups passed separately (18 cases).
  - [x] `git diff --check` passed. Dockerfile still copies all migrations and
    package-lock.json is present. Migration 114 was already applied to the
    shared production database with the user's approval.
  - [x] Azure CLI authentication and established targets confirmed in Alliance
    Tenant Reporting. Existing backend v263, identity None; preserve registry
    authentication, infrastructure, secrets and delivery settings.
- Existing application-only AZCLI recipe: no provisioning, Bicep/template,
  policy, RBAC, network, identity or dependency changes. No desktop rebuild.
- Push matching feature/main source, build backend v264 from synced GitHub main
  through ACR, update existing ACA and deploy the matching frontend to kh-prod-web.
  Confirm health/startup/migrations and served frontend bytes, then stop.
- No browser launch, live model calls or production-content mutations during
  release validation. Preserve unrelated hook cache.
- Evidence: session files/brainstorm-release-*.log.

**Deployment outcome (2026-10-27, hexagon shape):**
- Release commit `c99afef` pushed atomically to the feature branch and main.
- ACR run `ca89` built backend v263 from that exact commit. Revision
  `kh-prod-api-vnet--0000260` is latest and ready, Healthy /
  RunningAtMaxScale, receiving 100% traffic. Startup logs confirm migration
  completion and the database pool ready at 8/8 connections.
- Matching frontend deployed to `kh-prod-web`.
  https://athena.themicrosoftcloudblog.com/ returns HTTP 200 and serves
  `/assets/index-C1RvjUkQ.js` matching local release bytes, SHA256
  `d09bdbf45af71016dc1070ed25af79c203726a938f9b0b8605a3af71a9b57cda`.
- Existing diagrams, infrastructure, credentials and delivery settings retained.
  No desktop rebuild required; reload the hosted application for the new picker.
  No browser launch or live content/model test. Unrelated hook cache preserved.

**Release scope and Section 7: Validation Proof (2026-10-27 17:35 UTC, hexagon shape):**
- User requested deployment of the labelled Hexagon in the existing shape picker,
  including persistence, connectors, Athena tools and native/export rendering.
  Existing diagrams are not converted. Desktop and Stream Deck code is unchanged.
- All validation checks pass:
  - [x] Fetch/merge origin/main: already current at `bcd7539`, independently
    confirmed with `git ls-remote`. Shared maintenance lock left untouched.
  - [x] Both application `npx tsc --noEmit` checks passed after implementation;
    reused because sync brought no changes. Both production builds passed.
  - [x] Full isolated suites ran once: backend 725/725; frontend 253/253 plus
    49/49 bundled UI cases. Includes hexagon geometry, ports, labels, persistence,
    strict shape validation and SVG, draw.io and native Mural export regressions.
  - [x] Lint non-regression passed: backend 547/623; frontend 22/41.
    `git diff --check` passed.
  - [x] Azure CLI authentication and existing ACA/SWA targets confirmed in
    Alliance Tenant Reporting. Current backend v262, ready revision 0000259,
    identity None; retain existing registry authentication and delivery settings.
  - [x] Dockerfile and lockfiles unchanged; lockfile present and migration copy
    retained. Existing app-only AZCLI recipe: no provisioning, Bicep/template,
    policy, RBAC, identity, network, secret, dependency or migration changes.
- Push matching feature/main source, build backend v263 from GitHub main through
  ACR, update the existing ACA and deploy the matching frontend to `kh-prod-web`.
  Confirm revision health/startup/migrations and served frontend bytes, then stop.
- No browser launch, live model calls or production-content edits. Preserve
  unrelated hook cache. Existing theme colours are unchanged.
- Evidence: session files/hexagon-release-backend.log and
  hexagon-release-frontend.log.

**Deployment outcome (2026-10-27, diagram chat routing):**
- Release commit `223e186` pushed atomically to the feature branch and main.
- Frontend deployed to `kh-prod-web`. https://athena.themicrosoftcloudblog.com/
  returns HTTP 200 and serves `/assets/index-PmUnS77q.js` matching the local
  build, SHA256 `fc11dd5d8d71af8569c4df3d092d7aa36370f0b51d4a7d7f4c0dbd55bafc45e0`.
- Backend v262, desktop and Stream Deck releases are unchanged. Reload the
  hosted application to receive the fix; no installer update is required.
- No live model request or browser launch. Unrelated hook cache preserved.

**Release scope and Section 7: Validation Proof (2026-10-27 16:25 UTC, diagram chat routing):**
- User requested deployment of the standalone-diagram chat routing fix and
  underlying send-error reporting. Frontend-only; retain backend v262 and the
  existing desktop/plugin releases. Design-owned diagrams retain save protection.
- All validation checks pass:
  - [x] `git fetch origin` / `git merge --no-edit origin/main`: already current.
    Remote main confirmed at `3ca464b`; shared maintenance lock left untouched.
  - [x] Both application `npx tsc --noEmit` checks passed after the fix; reused
    because sync brought no further changes.
  - [x] Frontend `npm run lint:check`: 22 existing violations, baseline 41.
  - [x] `npm run test:isolated` ran once: 250/250 plus 49/49 bundled UI cases.
    Includes standalone/drill-down chat bypass and Design save/error protections.
  - [x] `npm run build` passed; `git diff --check` passed.
  - [x] Azure account and `kh-prod-web` target confirmed in Alliance Tenant
    Reporting. Existing app-only CLI recipe; no provisioning, Bicep, policy,
    RBAC, identity, network, secret, dependency or migration changes.
- Reuse unchanged backend validation; no backend/image or desktop rebuild.
  Deploy the matching frontend and verify served asset bytes. No local browser
  or live model request used. Preserve unrelated hook cache.
- Evidence: session files/diagram-chat-release-tests.log and
  diagram-chat-release-build.log.

**Deployment outcome (2026-10-27, agent calls and desktop controls):**
- Release commit `abe2dd9` pushed atomically to the feature branch and main.
- ACR run `ca88` built `kh-prod-api:v262`; revision
  `kh-prod-api-vnet--0000259` is latest and ready, Healthy /
  RunningAtMaxScale, receiving 100% traffic. Startup logs confirm migrations
  complete and the database pool ready at 8/8 connections.
- Matching frontend deployed to production. https://athena.themicrosoftcloudblog.com/
  returns HTTP 200 and serves `/assets/index-DGt2_dUa.js` with bytes matching
  the local release, SHA256
  `a5489dc64f1268e68f047219420ecd595c455302d8d4c5e5eb0ee9ff10adb6b8`.
- Published https://github.com/richardichogan/knowledge-base/releases/tag/v0.1.8
  with desktop installer 0.1.8, blockmap, updater manifest and Stream Deck
  plugin 0.1.2. Installer SHA512 matches the manifest; uploaded filenames match
  its updater URLs. Installer remains unsigned under the existing configuration.
- Desktop/plugin-specific behaviour requires updated local installations.
  No local install or physical-device test performed. Existing infrastructure,
  credentials and delivery settings retained; unrelated hook cache preserved.

**Release scope and Section 7: Validation Proof (2026-10-27, agent calls and desktop controls):**
- User requested deployment of direct-context document reviews, cancellation
  and bounded provider calls, parallel independent editorial checks, complete
  classification/review contracts, reference-note visibility, main-app Stream
  Deck Speak and Stop presenting. Existing models and delivery settings remain.
- All validation checks pass:
  - [x] Fetch/merge origin/main already current; remote main independently
    reconfirmed at `2bbce55`. Shared maintenance lock left untouched.
  - [x] Both application `tsc --noEmit` checks and production builds passed.
    Lint non-regression: backend 547/623; frontend 22/41.
  - [x] Backend full isolated suite ran once: 720/724 initially passed.
    Four legacy overflow fixtures now explicitly reserve 20,000 source tokens,
    assert token-sized batching, and use the actual serialized note format.
    Failed-read retry/alias protection retained. Only the affected context
    group reran: 35/35 passed. No unresolved release failures.
  - [x] Frontend full isolated suite: 248/248 plus 49/49 bundled UI cases.
  - [x] Desktop build and 18/18 tests passed; installer 0.1.8 packaged.
    Existing configuration disables signing; this is not a signed installer.
  - [x] Stream Deck build/typecheck/manifest validation and packaged runtime
    regression 1/1 passed. Package 0.1.2 and manifest 0.1.2.0 agree.
  - [x] `git diff --check` passed. New backend tokenizer dependency is locked.
    Dockerfile and migration packaging unchanged.
  - [x] Azure CLI authenticated; existing ACA read confirms v261/revision
    0000258 in Alliance Tenant Reporting. Application-only update: no Bicep,
    provisioning, policy, RBAC, network, identity or secret changes required.
- Deploy v262 from the matching GitHub main source and the built frontend to
  the established ACA/SWA resources. Publish desktop 0.1.8 and plugin 0.1.2.
  Confirm revision health/startup/migrations, served frontend bytes and assets.
- No paid benchmarks, real publishing actions, browser launch or physical
  Stream Deck verification. Do not claim measured production speed gains.
- Preserve unrelated hook cache. The existing black diagram-test fixture is
  not production UI styling; its design-hook colour warning is a false positive.
- Evidence: session files/agent-release-backend.log, agent-release-affected.log,
  agent-release-frontend.log, agent-release-web-build.log,
  agent-release-desktop.log, agent-release-plugin.log,
  agent-release-plugin-pack.log and agent-release-installer.log.

**Deployment outcome (2026-10-27, voice and diagram chat fixes):**
- Release commit `1f38376` pushed atomically to the feature branch and main.
- ACR run `ca87` built `kh-prod-api:v261`; revision
  `kh-prod-api-vnet--0000258` is latest and ready, Healthy /
  RunningAtMaxScale, receiving 100% of traffic. Startup logs confirm migration
  completion and the database pool ready at 8/8 connections.
- Matching frontend deployed to production. https://athena.themicrosoftcloudblog.com/
  returns HTTP 200 and serves `/assets/index-YsG7GpRx.js` with bytes matching
  the local release, SHA256
  `0de3e1e3744b08758ff1b8586143517fa8f99ec9dad040fd626abd1f59b09a03`.
- No infrastructure, credential or delivery-setting changes. No manual content
  mutations, browser launch or live microphone/speaker test performed.
  Actual recognition/playback quality and browser scroll behaviour are not
  claimed as verified. Unrelated hook cache preserved.

**Release scope and Section 7: Validation Proof (2026-10-27 12:26 UTC, voice and diagram chat fixes):**
- User requested deployment, including UK-English full-recording transcription,
  stable diagram chat scroll, remembered device-local voice volume and ordered
  playback with one-chunk lookahead, one synthesis retry and visible failures.
- Existing ACA/SWA application targets only; no infrastructure, dependency,
  migration, identity, registry authentication or secret changes.
- All validation checks pass:
  - [x] Azure CLI installed/authenticated; production read confirms v260,
    ready revision 0000257, identity None in the existing subscription.
  - [x] Fetch/merge origin/main: already current at 7961523. Shared git
    maintenance lock warning retained; no shared lock removed.
  - [x] Backend typecheck and lint non-regression: 552/623.
  - [x] Frontend typecheck and lint non-regression: 22/41.
  - [x] Full isolated release suites, once per application: frontend 247/247
    plus 49/49 bundled UI cases. Backend 690/691 initially; the sole failure
    was a new fixture attempting to assign a getter-only credential. Corrected
    to mock getters and reran only voice-transcription.test.ts: 4/4 passed.
    No unresolved failures or repeated full suites.
  - [x] Both production builds passed; unchanged Dockerfile/lockfiles use existing
    ACR remote build recipe.
  - [x] Bicep/template/what-if/policy and static RBAC changes: not applicable
    to this application-only update of the approved production targets.
- No browser launch or live microphone/speaker test authorised; do not claim
  actual recognition quality, physical playback or browser scroll verification.
- Preserve unrelated `.impeccable/hook.cache.json`. Confirm runtime startup,
  revision health/traffic and served frontend bytes after deployment.
- Evidence: session files/voice-release-backend.log, voice-release-frontend.log,
  voice-release-web-build.log, and the targeted 4/4 transcription rerun output.

**Deployment outcome (2026-10-27, podcast scheduling and draft controls):**
- Release commit `f2802c0` pushed atomically to the feature branch and main.
- ACR run `ca86` built `kh-prod-api:v260`; backend revision
  `kh-prod-api-vnet--0000257` is latest and ready, Healthy /
  RunningAtMaxScale, receiving 100% traffic. Startup logs confirm migration
  completion and 8/8 database connections ready.
- Frontend production deployment succeeded. https://athena.themicrosoftcloudblog.com/
  returns HTTP 200; served `/assets/index-DKS5FdQ4.js` matches the local build,
  SHA256 `6752422d13671c129a29c5665f5832ad614a9262b6f631068893c14ad274ca0c`.
- No infrastructure, credentials or manual campaign/draft mutations performed.
  Existing automatic delivery settings retained. Unrelated hook cache preserved.

**Release scope and Section 7: Validation Proof (2026-10-27, podcast scheduling and draft controls):**
- User requested deployment of the completed preparation repairs, podcast
  Scheduling projection and draft-only Refresh/Discard controls. Existing
  ACA/SWA application targets only; no infrastructure, dependencies, migrations,
  credentials, identity or registry-authentication changes.
- All validation checks pass:
  - [x] `git fetch origin` and `git merge origin/main`: already current.
    Shared packed-refs maintenance warning remains; no shared lock was removed.
  - [x] Both `npx tsc --noEmit` checks passed; reused after unchanged sync.
    Both production builds passed. Lint non-regression passed:
    backend 552/623, frontend 22/41.
  - [x] One full isolated backend release run: 687/687 passed.
  - [x] One full isolated frontend release run: 240/240 plus all 49 bundled
    UI cases passed, including podcast Scheduling and draft Discard controls.
  - [x] Regression coverage includes preserving approved/scheduled records
    during refresh, concurrent approval during review, transactional package
    discard, retained sources and read-only campaign schedule projection.
  - [x] Dockerfile and lockfiles unchanged; image still copies all migrations.
    No real publishing actions or browser launches used for validation.
- Azure CLI authentication and targets confirmed in Alliance Tenant Reporting
  (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`): kh-prod-api-vnet is v259,
  ready revision 0000256, identity None, existing ACR passwordSecretRef retained;
  frontend is kh-prod-web. Provisioning, Bicep/template/what-if and new
  policy/RBAC checks are not applicable to this application-only update.
- Azure MCP could not initialize because its application bundle was corrupt;
  authenticated Azure CLI is available and is the existing deployment recipe.
- Push matching feature/main source, build v260 from GitHub main in ACR,
  update the existing backend and deploy the matching frontend. Confirm
  revision/startup/migrations and served frontend bytes, then stop.
  Preserve unrelated `.impeccable/hook.cache.json`.
- Evidence: session files/draft-controls-release-backend.log,
  draft-controls-release-frontend.log and draft-controls-release-web-build.log.

**Release scope and Section 7: Validation Proof (2026-10-27, podcast scheduling and manual blog repairs):**
- User requested the two fixes, deployment, merge and push. Release to the
  existing ACA/SWA resources only; no infrastructure, dependency, identity,
  secret or registry-authentication changes.
- All validation checks pass:
  - [x] `git fetch origin && git merge origin/main`: already current.
  - [x] Both package `npx tsc --noEmit` checks passed. Backend production
    build and final lint baseline passed (552/623). Reuse the unchanged
    frontend production build and lint result (22/41).
  - [x] Full backend release run completed once: 631/635. Fixed the two
    podcast assertions and recovery fixture; final affected blog,
    podcast, publication and managed-job groups passed 61/61.
    The previously timed-out checkpoint case passed alone (1/1).
  - [x] Final blog/weekly passage-repair groups passed 20/20 after the
    last code change. No full-suite reruns.
  - [x] Full frontend run: 234/234 plus bundled UI groups; the single
    stale publishing-findings assertion was corrected and its group
    passed 9/9. Podcast UI group passed 3/3 in the original run.
  - [x] Actual previously failing Discover article generated through
    POST /api/discover/67acaf45-307f-4d9e-809f-8718f7ff1e45/blog-draft:
    HTTP 200, success true. No article was published.
  - [x] Podcast preparation previously completed in 8.5 and 15.9 seconds,
    selecting original copy rather than generating replacements.
    Existing campaign remains an unapproved draft. Two oversized Bluesky
    posts correctly block approval; no permission to shorten or publish.
  - [x] `git diff --check` passed. Dockerfile/lockfiles unchanged;
    Dockerfile copies migration 113 along with all other SQL migrations.
- Azure authentication/target verified: Alliance Tenant Reporting
  (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`), kh-prod-api-vnet currently
  v258, identity None, existing ACR passwordSecretRef retained.
  Existing application-only AZCLI recipe applies. Bicep/template/what-if,
  provisioning, new policy and RBAC changes are not applicable.
- Push matching feature/main source, build v259 from GitHub main in ACR,
  update the existing backend and deploy the already-built frontend to
  kh-prod-web. Verify revision/startup/migrations and served frontend bytes.
  Preserve unrelated `.impeccable/hook.cache.json`.
- Evidence: session files/podcast-release-*.log, podcast-final-affected.log
  and podcast-final-blog-weekly.log.

**Release scope and Section 7: Validation Proof (2026-10-27T05:41:18Z, Bluesky blog-link budgeting):**
- User requested deployment. Backend-only application update to the existing
  ACA target; no infrastructure, credentials, dependencies or migrations change.
  Do not rewrite or resend the previously failed approved post.
- All validation checks pass:
  - [x] Fetch/merge of origin/main before validation and before release:
    already current at `33af13c`.
  - [x] Both `npx tsc --noEmit` checks passed after the final runtime changes;
    reused because subsequent corrections affect test fixtures only.
  - [x] Backend production build passed; lint non-regression passed, 552/623.
  - [x] One full isolated backend run: 646 passed, two fixture failures and
    one cancelled nested test. Removed the invalid getter mock and moved the
    nested regression to top level. Only the three affected tests reran: 3/3.
    Weekly pre-approval teaser repair passed in the original full run.
  - [x] Frontend source is unchanged; reuse the prior release's validation and
    deployment. Public HTML returns 200 and its served `index-CaT7ubgV.js`
    matches SHA256 `a002491264d4ab6045b8ba7c1f9334ce0cc008fe0912ac7313f38bca46c8fade`.
  - [x] `git diff --check` passed. No real social post or browser launched.
- Azure CLI is authenticated to Alliance Tenant Reporting
  (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`). Current backend is v257/revision
  0000254, identity None; existing registry secret-reference auth remains.
  Provisioning, Bicep/what-if, policy and RBAC changes are not applicable.
  Dockerfile and lockfile are unchanged; ACR builds the synced GitHub source.
- Push matching source to feature/main, build v258 from GitHub main, deploy
  the backend, verify revision/startup/migration readiness, then stop.
  Preserve unrelated `.impeccable/hook.cache.json`. Evidence is in session
  files/bluesky-release-tests.log and bluesky-release-affected-tests.log.

**Release scope and Section 7: Validation Proof (2026-10-26T21:49:16Z, Athena routing and Discover):**
- User requested deployment, merge and push. Release the existing local search,
  competitor history, morning roundup, model-led routing and archive-query fix
  to the established ACA/SWA production targets. No infrastructure changes.
- `git fetch origin` and `git merge origin/main --no-edit` completed before
  validation and were rechecked afterwards: already current at `11845aa`.
- All validation checks pass:
  - [x] Both `npx tsc --noEmit` checks passed after the final runtime change.
  - [x] Both local production builds passed.
  - [x] Backend lint non-regression: 552/623; frontend: 22/41.
  - [x] One full backend isolated release run: 619/620 initially. The sole
    failure expected the deliberately removed keyword-generated dialogue hint.
    Corrected that assertion; the affected conversation group passed 40/40.
  - [x] Frontend isolated release run: 235/235 plus 39/39 bundled UI checks.
  - [x] Archive/project-fit checks, outside the main runner, passed 7/7,
    including exact 7/14-day boundaries, protected records, preserved bodies
    and idempotence. The fixture now matches real timestamp and topic states.
  - [x] Actual archive SQL plans successfully against the shared database in
    a READ ONLY transaction; no articles were changed by this check.
  - [x] `git diff --check` passed. No full-suite reruns or browser launches.
- Azure CLI 2.79.0 is authenticated to Alliance Tenant Reporting
  (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`). Existing backend is v256/revision
  0000253 with identity None; existing frontend is kh-prod-web (Free).
  Existing ACR secret-reference authentication remains unchanged. Bicep,
  provisioning, what-if, new policy/RBAC assignments and Docker-context
  changes are not applicable to this application-only release.
- Dockerfile and lockfiles are unchanged. The image copies all SQL migrations,
  including additive, idempotent migration112 for persistent company profiles,
  already applied to shared content during the approved local work.
- Fit: existing chat/tool, Discover and search architecture is retained;
  hosting is unchanged; no new dependencies or taxonomy/approval queue;
  specialised schema loading can add a model round, while the roundup adds
  no model call. Typed boundaries, source exclusions, read-only checks and
  edit previews remain. No secret handling changes. Reusing these paths is
  the smaller safer change than adding a classification subsystem.
- Actual local startup and frontend proxy are healthy. Real-user routing
  quality is not yet demonstrated: no conversation occurred after the local
  routing restart when inspected. Automated routing/permission coverage passed.
- Preserve unrelated `.impeccable/hook.cache.json`. The colour hook finding
  concerns an existing diagram test fixture, not a UI palette change.
- Push matching source to feature/main, build v257 from GitHub main, deploy
  both apps, verify revision/startup/migrations and served frontend bytes,
  then stop. Evidence logs are in session files/routing-release-*.log.

**Deployment outcome (2026-10-26, Design and diagram release):**
- Release commit `7d81c1a` pushed atomically to the feature branch and main.
  Existing unrelated `.impeccable/hook.cache.json` changes remain uncommitted.
- ACR run `ca81` successfully built `kh-prod-api:v255` from GitHub main.
- Backend revision `kh-prod-api-vnet--0000252` is latest and ready:
  Healthy / RunningAtMaxScale, receiving 100% traffic. Startup confirms
  migration completion and 8/8 database connections ready; existing
  attention/podcast-prep requests are served successfully.
- Frontend deployed with SWA CLI to production. The public entry at
  https://athena.themicrosoftcloudblog.com/ returns HTTP 200 and references
  `index-B7Cn2W9a.js`; its served bytes match the local release SHA256
  `fb8e60f1a9fc503e1c014932f73f7f5bf51ac9224d3afb49474b40d75bff46b1`.
- Azure CLI text-log rendering hit a Windows encoding error; JSON log output
  succeeded. No application startup or migration error was observed.
- No infrastructure/settings changes or manual content generation/publishing.

**Release scope and Section 7: Validation Proof (2026-10-26, Design and diagram release):**
- User requested deploy, merge and push. Existing ACA/SWA application targets
  only, in Alliance Tenant Reporting. No infrastructure or credential changes.
- `git fetch origin` and `git merge origin/main --no-edit`: already current;
  `git merge-base --is-ancestor origin/main HEAD` passed. Git emits a shared
  packed-refs lock warning during maintenance; no lock was removed.
- Both `npm run typecheck` checks passed. Both `npm run lint:check` checks
  passed after removing unused bindings and naming new numeric constants:
  frontend 22/41, backend 552/623. Both production builds passed.
- Frontend `npm run test:isolated`: 240/240 plus 37/37 bundled UI checks.
  Backend isolated suite: 630/631 initially; the stale protected-link
  punctuation expectation was corrected, with the affected file passing.
- Additional isolated checks covered design generation, specification form,
  diagram persistence, HTTP deadlines and snapping. Initial 71 passes exposed
  an unawaited nested timeout test and floating-point exact-equality assertion;
  only those files were rerun, passing 15/15. No full-suite reruns.
- Earlier actual desktop checks verified local shape header/icon persistence,
  undo restoration, SVG/PNG export, off-grid snapping and final text alignment.
  They did not leave authored diagram changes. Test suites use scrubbed
  environments and fixture databases, not production integrations.
- Change-for-fit report: (1) existing native Properties, Design jobs and refresh
  services retained; (2) ACA/SWA and manual deployment assumptions unchanged;
  (3) undici is the sole new direct dependency, required for explicit long HTTP
  deadlines, with bounded retries/candidate intake; (4) mirrored node types and
  strict validation preserve contracts; (5) no secrets added, installed local
  icons and existing sanitisation retained; (6) smallest safer version is the
  existing editor/service extension, not a replacement renderer or job system.
- Dockerfile/lockfile checked; the image includes additive migration111 for
  specification content type. ACR builds the synced GitHub main source.
  Current backend v254/revision0000251, identity None; existing ACR
  secret-reference authentication stays unchanged. Bicep/what-if, provisioning
  and new RBAC assignments do not apply to this application-only release.
- Diagram hook warnings concern documented approved colours, test colour
  fixtures and pre-existing styles. Preserve unrelated hook cache and sidecar.
- Deploy v255 and the matching local frontend build; verify startup/migration
  logs, revision readiness and served frontend asset identity, then stop.

**Release scope and Section 7: Validation Proof (2026-10-26, facts-first weekly recovery):**
- Application-only update to the existing Container App and Static Web App.
  Preserve publication approval and disabled Slack delivery. Switch standard
  and GPT54 model routes to the user-supplied Foundry project using the existing
  `foundry-imagine-api-key` secret reference; retain the main embedding/light route.
- All validation checks pass:
  - [x] Both TypeScript checks and production builds passed.
  - [x] Backend lint non-regression: 552/623; frontend: 22/41.
  - [x] Initial backend release run: 595/601, with six memory-pressure failures;
    the failed files and publishing duplicate-intake case passed isolated reruns.
    Frontend: 227/228 plus all nine bundled fixture groups; the failed
    project-options file passed its isolated rerun. No full-suite restart.
  - [x] Changed weekly evidence, model contracts, canonical package, protected
    phrase edits, mandatory reviews and approval guards passed focused tests.
    The changed review fixture expectation passed its single-test rerun.
  - [x] Actual run `b606d208-dd3f-4416-abf7-cde65488ed0a` completed discovery,
    source reading, facts validation, writing, agent review, Think and chat.
    Persisted at 11:04 UTC as `awaiting-approval`, with genuine accuracy/voice
    pass and empty validation/style findings. Repairs reused the saved article.
  - [x] `git diff --check` passed; origin/main is already contained in HEAD.
- Azure CLI confirmed backend v253, ready revision 0000250, identity None,
  and existing kh-prod-web. No provisioning, migrations, dependencies or RBAC
  changes; Bicep/what-if and new role assignments are not applicable.
- Change-for-fit review: uses existing managed jobs, reading helpers and marked;
  preserves ACA/SWA hosting and approval contracts; bounded evidence calls add
  necessary source-validation cost without new dependencies; schema guards and
  exact-edit checks retain typing. Credential-like diff signals are test fixtures,
  and the migration signal is an existing test import, not a schema change.
  Production keys stay in secret references. The smallest safe change keeps one
  canonical article and repairs it rather than adding another rewriting pipeline.
- Earlier requested Jobs, note-width and Blueprint navigation fixes are included.
  Preserve unrelated `.impeccable/hook.cache.json`.
- Deployment completed on 26 October:
  - Source `82146fb` pushed atomically to main and the feature branch.
    ACR run `ca80` built v254; revision `kh-prod-api-vnet--0000251`
    is Healthy / RunningAtMaxScale and serving successful requests.
  - Production standard/bulk/reasoning endpoint and secret-reference settings
    match the requested Foundry project; the main embedding/light route remains
    unchanged.
  - SWA production deployment succeeded using the cached official client after
    its metadata service failed twice. The binary SHA-256 matched its cached
    Microsoft metadata; no application rebuild or credential changes were needed.
  - The reviewed draft has 13 read, validated sources and three explicit evidence
    gaps. Think/chat are saved, note indexing completed and five tags applied.
    Publication remains unapproved; no blog, social or Slack post was sent.

**Release scope and Section 7: Validation Proof (2026-10-25, Athena edits, health and stable Notes shell):**
- User requested fixes, deployment, merge and remote push. Application-only
  release to the existing production targets; no provisioning or access changes.
- `git fetch origin && git merge origin/main`: already current at `54b5e10`.
  Azure account confirmed Alliance Tenant Reporting
  (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`), current backend v248, identity None.
- All validation checks pass:
  - [x] Both `npx tsc --noEmit` checks passed after final changes.
  - [x] Both lint non-regression checks passed: backend 552/623, web 22/41.
  - [x] Backend isolated release suite: 565/567 initially; affected
    focused-context/dialogue rerun passed 41/41 after fixing the mock hook and
    a possessive-pattern false match in ordinary-note reviews.
  - [x] Frontend isolated suite passed 225/225 plus 36/36 bundled checks.
    Affected live desktop fixtures passed: persistent Design/ordinary-note
    controls and chat identity, operative Actions, preserved Design draft;
    fake email sends close on full acceptance and retain partial failures.
  - [x] Both production builds passed. Final web build includes the shared
    88px Athena ribbon loading state, not the AI-thinking mood.
  - [x] `git diff --check` passed. Dockerfile/lockfile unchanged; migration109
    adds nullable review environment and leaves historical records unattributed.
- Established Azure CLI recipe: CLI/authentication checked; existing app
  targets only. Bicep/template/what-if/policy provisioning, new Docker context
  and RBAC changes are not applicable. Existing ACR secret-reference auth stays.
- Notes shell owns shared controls; only the document loads. Removed the
  redundant Design/Properties banner. Existing unrelated type-ramp/shadow hook
  findings were not introduced by this release and remain unchanged.
- External ICA key, mailbox403 and repository404 access failures remain visible;
  no credentials, mappings, production switches or permissions changed.
- Push identical source to feature and main; build v249 from GitHub main,
  deploy backend/frontend, verify revision/startup and served asset identity.
  Preserve unrelated `.impeccable/hook.cache.json`.
- Deployment completed at 2026-10-25T11:20Z:
  - Source `7c83fc4` pushed atomically to main and feature branch.
    ACR run `ca7u` built `kh-prod-api:v249`.
  - Revision `kh-prod-api-vnet--0000246` is Healthy / RunningAtMaxScale,
    latest ready, with 100% traffic. Startup applied migration109 successfully
    and warmed 8/8 database connections; `/health` returned HTTP200.
  - Frontend production deployment succeeded. Custom-domain HTTP200 serves
    `/assets/index-DitHGMKT.js`; SHA-256 matches the local build:
    `615d6277c8e3d88176ef0da0a5d44d0bdfa784af8e08bb451df9c42add731351`.
  - Local browser observed the 88px non-thinking ribbon, centered in the
    document area with Loading note text; Actions and side-panel identity
    stayed unchanged. Email checks used fake sends only.

**Release scope and Section 7: Validation Proof (2026-10-25, Designs and note email):**
- User explicitly requested deployment of the completed native Design workflow,
  Design-aware Athena tools, grouped Notes list, document review and formatted
  note email sharing. Existing Azure Container Apps and Static Web Apps only.
- `git fetch origin && git merge origin/main` reported already current at
  `9faaeb7`. `git diff --check` passed. Azure CLI confirmed Alliance Tenant
  Reporting (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`), backend v247 and kh-prod-web.
- All validation checks pass:
  - [x] Both `npm run typecheck` checks passed.
  - [x] Both lint non-regression checks passed: backend 553/623, frontend 22/41.
    New lint blockers were fixed without changing the baseline.
  - [x] One full isolated release suite per app, including new Design/review tests.
    Backend initially 590/594, with stale error wording, a nested async fixture
    and calendar autotag timing. Affected reruns passed: Design 4/4 and
    use-case/calendar 16/16. Design GitHub calls and credentials are mocked.
    Frontend initially 210/211 plus 34/36 bundled checks; affected project-option
    and note-list fixtures passed 11/11 after updating expected Design type,
    explicit flat list query and generic item count. No full-suite reruns.
  - [x] Both local production builds passed.
  - [x] Unchanged Dockerfile/lockfile packages schema and all SQL migrations,
    including 102-108 already applied to shared production data in development.
- Existing application-only Azure CLI recipe applies. No infrastructure,
  dependency, credential, policy, RBAC or Electron changes. ACA identity is None
  and ACR authentication retains its existing secret reference; provisioning,
  Bicep/what-if and managed-identity role assignment are not applicable.
- Proof: session files/design-release-*.log. No real provider sends or jobs
  triggered by release checks. Preserve production publishing settings and
  shared content; local automatic delivery remains disabled.
- Push identical source to feature branch and main, build v248 from GitHub main,
  deploy both apps, confirm healthy revision/startup and matching frontend asset.
  Preserve unrelated `.impeccable/hook.cache.json`.
- Deployment completed at 2026-10-25T10:13Z:
  - Source `1ba9962` pushed atomically to main and feature branch.
    ACR run `ca7t` built and pushed `kh-prod-api:v248`.
  - Backend revision `kh-prod-api-vnet--0000245` is Healthy /
    RunningAtMaxScale, latest ready, with 100% traffic. Startup confirms
    migrations complete and 8/8 database connections ready; health HTTP 200.
  - Frontend production environment is Ready. Custom-domain HTTP 200 serves
    `/assets/index-CS8Te9CC.js`; its SHA-256 matches the local production build.
  - No infrastructure, credentials, role assignments or publishing switches
    were changed; no real email, provider post or manual job was triggered.

**Release scope and Section 7: Validation Proof (2026-10-25, shared ribbon repair):**
- User requested a quick deployment of the shared animation visibility repair
  and variable thinking tempo/pulse. Frontend-only update to existing kh-prod-web
  in Alliance Tenant Reporting. Backend v247 and database remain unchanged.
- `git fetch origin && git merge origin/main` reported already current.
  `git diff --check` passed. Azure account and existing Static Web App confirmed.
- All validation checks pass:
  - [x] Both `tsc --noEmit` checks passed after implementation; frontend
    `npm run typecheck` repeated before release.
  - [x] Frontend `npm run lint:check`: 22 existing violations / baseline 41.
  - [x] One frontend `npm run test:isolated`: 205/205 plus 31/31 bundled UI
    checks passed, including shared presence and thinking tempo regression tests.
  - [x] Frontend `npm run build` passed.
- Direct local chat observation confirmed the ribbon remains attached during
  thinking and after completion; note-panel ribbon resumed after opening.
- Existing application-only Azure CLI recipe applies. No dependencies,
  infrastructure, IAM, policy, database or Electron changes; provisioning,
  Bicep/what-if and Docker/backend builds are not applicable.
- Proof: session files/ribbon-release-tests.log and ribbon-release-build.log.
  Push source to feature/main, deploy frontend, verify matching served entry
  and ribbon assets. Preserve unrelated .impeccable/hook.cache.json.

**Release scope and Section 7: Validation Proof (2026-10-24, Athena evening release):**
- User explicitly requested merge, push and deploy of all completed publishing,
  diagram-context and Athena chat refinements, including bounded model transport
  reconnects. Existing Azure Container Apps and Static Web Apps only.
- `git fetch origin && git merge origin/main`: already current at `1b916a4`.
  `git diff --check` passed. Azure confirmed Alliance Tenant Reporting,
  existing backend image v246, identity None and kh-prod-web.
- All validation checks pass:
  - [x] Both applications: `npm run typecheck` (`tsc --noEmit`).
  - [x] Both lint non-regression checks: backend 553/623, frontend 22/41.
  - [x] One isolated release suite per app. Backend 545/548 initially; frontend
    216/220 plus 30/31 bundled UI tests initially. Failures were stale fixture
    assumptions about output-limit errors, saved draft versions, approved draft
    immutability, inline presence, historical icon sizing, typing intensity and
    removed expiry controls. Only affected files were rerun: 27/27 targeted
    chat/API tests, 35/35 publishing tests and 9/9 publishing UI tests passed.
  - [x] Both local production builds passed after the final fixture repairs.
  - [x] Dockerfile uses existing package-lock and copies schema plus all SQL
    migrations, including additive 101. No dependency or infrastructure changes.
- Application-only Azure CLI recipe: Bicep/template/what-if, RBAC and policy
  provisioning are not applicable; existing registry secret-reference auth and
  identity remain unchanged. No production tests, jobs or provider posts.
- Preserve both currently enabled publishing switches, approvals and shared
  production content. Local automatic delivery remains disabled.
- Proof logs: session files/evening-release-backend.log,
  evening-release-web.log, evening-release-retest.log,
  evening-publishing-retest.log and evening-web-build.log.
- Push identical source to feature branch and main, build v247 from GitHub main,
  deploy backend and frontend, verify healthy revision/startup and served asset.
  Preserve unrelated .impeccable/hook.cache.json.
- Deployment completed at 2026-10-24T21:33Z:
  - Application source `f89d7aa` pushed atomically to main and feature branch.
    ACR build `ca7s` succeeded for `kh-prod-api:v247`.
  - Backend revision `kh-prod-api-vnet--0000244` is Healthy /
    RunningAtMaxScale, latest ready, with 100% traffic. Startup completed
    migrations and database warmup; production health returned HTTP 200.
  - Frontend production environment is Ready. The public custom-domain index
    serves `/assets/index-DkKq3s9u.js`; its SHA-256 matches the local build.
  - No publishing switches, approvals, credentials or infrastructure changed
    as part of deployment verification; no manual jobs or provider posts run.

**Release scope and Section 7: Validation Proof (2026-10-24, Discover publishing):**
- User explicitly requested deployment of the completed coordinated publishing
  feeds and the local Jobs field-alignment fix. Existing Azure Container Apps
  and Static Web Apps targets only; no dependency, infrastructure, credential,
  RBAC or Electron changes.
- `git fetch origin && git merge origin/main` reported already current.
  `git diff --check` passed. Azure CLI confirmed Alliance Tenant Reporting
  (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`), backend v245 and `kh-prod-web`.
- All validation checks pass:
  - [x] Both applications: `npm run typecheck` (`tsc --noEmit`).
  - [x] Both lint non-regression checks: backend 556/623, frontend 23/41.
  - [x] One isolated release suite per application. Frontend 223 tests plus
    24 bundled UI tests passed. Backend initially 529/532: two older social
    fixtures needed delivery-ledger support; one calendar test encountered
    delayed auto-tagging under parallel load. Updated only the social fixtures,
    then reran both social files (12/12) and calendar file (5/5), all passed.
    The obsolete hanging LinkedIn fixture was stopped, not the full suite
    restarted. New publishing tests completed successfully in the release run.
  - [x] Both local production builds passed; backend typecheck repeated after
    test-fixture changes. No production DB access or real provider posts.
  - [x] Dockerfile uses existing package-lock and copies every SQL migration
    into `dist/db/migrations`, including additive migration 100. It seeds both
    feed automation switches OFF; existing content sync remains unchanged.
- Bicep/what-if, policy and role provisioning are not applicable: application
  update to existing resources, unchanged registry secret-reference auth and
  Container App identity None. Use the established Azure CLI deployment recipe.
- Logs: session `files/publishing-backend-release.log`,
  `files/publishing-web-release.log`, `files/publishing-social-release-retest.log`
  and `files/publishing-calendar-release-retest.log`.
- Push identical source to feature branch and main, build next backend image
  from GitHub main, deploy both apps, verify revision/startup/migration and
  matching served frontend asset. Leave automation OFF and do not trigger posts.
  Preserve unrelated `.impeccable/hook.cache.json`.

**Release scope and Section 7: Validation Proof (2026-10-24, Jobs modal):**
- User requested a quick deployment of the completed Jobs modal/style refinement
  and mandatory design-guide repository instructions. Frontend-only release to
  existing `kh-prod-web`; backend v245, data, dependencies and infrastructure
  remain unchanged.
- `git fetch origin && git merge origin/main` reported already current.
  `git diff --check` passed. Azure CLI confirmed the existing Static Web App in
  Alliance Tenant Reporting, `rg-knowledge-hub-prod`.
- Both typechecks and frontend lint non-regression already passed for this
  unchanged implementation; reuse that proof. One frontend isolated release
  suite passed (210/210 plus 22/22 bundled checks), followed by `npm run build`.
  Log: session `files/jobs-modal-release.log`.
- Existing Azure CLI application-only recipe applies. No Docker/backend build,
  migrations, IAM, provisioning, Bicep/what-if or policy changes are applicable.
- Push the source to the feature branch and main, deploy the built frontend,
  confirm production Ready and matching served entry asset, then stop.
  Preserve unrelated `.impeccable/hook.cache.json`.

**Release scope (2026-10-24, managed Jobs):**
- User approved the Jobs plan and explicitly requested deployment, merge and push.
- Deploy the Jobs workspace, shared chat configuration confirmations, versioned
  schedules, durable runs, publishing approvals and audit history.
- Migration 099 adds Jobs tables and seeds content sync at 06:00/13:00 UK,
  the Monday weekly workflow with approval required, and an incomplete paused
  M365 import. Existing maintenance schedules and production content remain.
- Use the existing Container App, ACR and Static Web App; no dependencies,
  infrastructure, credentials, RBAC assignments or Electron source changes.
- All validation checks pass:
  - [x] Fetch and merge origin/main before release checks (already current).
  - [x] Azure authentication and existing application targets confirmed.
  - [x] Both typechecks, lint non-regression and local production builds.
  - [x] One isolated full release suite per application.
  - [x] Dockerfile/lockfile and automatic migration packaging reviewed.
  - Infrastructure compilation/what-if, policy changes and identity provisioning
    are not applicable to this application-only update.
- Push the same source to the feature branch and main, build the backend from
  GitHub main with the next live image version, deploy both apps and verify the
  new revision/startup plus the frontend entry asset. Do not smoke-test by
  publishing real posts or running jobs against production data.

**Section 7: Validation Proof (2026-10-24, managed Jobs):**
- `git fetch origin && git merge origin/main` reported already current before
  final release checks. `git diff --check` passed.
- Azure CLI authenticated to Alliance Tenant Reporting
  (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`) at 2026-10-24T14:30:48Z.
  Existing backend v244 and `kh-prod-web` were confirmed; next image is v245.
- Both applications passed `npm run typecheck`, `npm run lint:check`,
  `npm run test:isolated` and `npm run build`. Backend: 530/530 tests.
  Frontend: 211/211 plus 20/20 bundled UI checks. No full-suite reruns.
- Focused Jobs tests additionally cover DST, revisions, user-only approvals,
  stale-device leases, wrong report dates, authorised folders, missed/catch-up
  schedules, publishing deduplication and uncertain delivery reconciliation.
  Tests use isolated PGlite/fakes, not production data or real publishing.
- Unchanged Dockerfile installs from the existing lockfile and copies
  `src/db/schema.sql` and every `src/db/migrations/*.sql` into the runtime
  image, including additive migration 099. No dependencies or infrastructure
  changed. Existing registry authentication uses a secret reference and the
  Container App identity remains None. No managed-identity provisioning,
  RBAC/policy changes, Bicep/template validation or what-if is applicable.
- Logs: session `files/jobs-backend-release.log` and `files/jobs-web-release.log`.
  Preserve unrelated `.impeccable/hook.cache.json`.

**Release scope (2026-10-24, settings modals):**
- User approved configuration as modals and working destinations as pages.
- Reuse existing settings components for Memory, Connections and sync, tags
  and repository mappings; preserve the underlying workspace and direct links.
- Frontend-only update to existing kh-prod-web; backend v244, production data,
  dependencies, infrastructure and Azure context remain unchanged.
- Sync main, implement, run affected tests and required typechecks, build once,
  push and deploy the frontend, then verify its served entry asset.
- All validation checks pass: existing Azure CLI authentication and SWA
  resource confirmed; both typechecks, frontend lint non-regression, one
  frontend release suite and production build passed. No infrastructure,
  Docker, policy or role-assignment changes apply to this static-only release.

**Release scope (2026-10-24, Athena conversational pacing):**
- Deploy the requested changes that remove output-first instructions, clarify
  ambiguous in-view concept versus specification reviews, retain explicit
  deliverable workflows, and bound repeated whole-document read failures.
- Apply migration 098, which replaces only the exact active legacy profile
  instruction that required output before clarification; preserve unrelated
  profile content, instructions, examples and history.
- User explicitly requested deployment. Preserve Azure Container Apps +
  Static Web Apps hosting, production database and existing secret-based
  registry authentication. No frontend source, dependencies, infrastructure,
  credentials or RBAC roles changed.
- Sync origin/main before push/build; existing production subscription and
  application targets are documented below.
- All validation checks must pass:
  - Azure CLI installation/authentication and existing targets confirmed.
  - Backend and frontend `tsc --noEmit`, production builds and lint
    non-regression checks.
  - One isolated full release suite per application; rerun only affected
    checks for an initial failure.
  - Inspect unchanged Dockerfile, lockfile and automatic migration packaging.
  - No infrastructure/IAM changes: Bicep/what-if, provisioning, policy and
    role-assignment checks are not applicable to this application-only release.
- Build the backend from synced GitHub main using the next version after
  production v243. Verify healthy revision, traffic, migrations and startup.
  Build and deploy the synced frontend to the existing Static Web App, then
  verify its served production asset hash.
- Do not modify or read/write secrets or production content other than the
  application startup migration described above.

**Deployment result (2026-10-24T11:57Z, Athena conversational pacing):**
- Source commit `995ea0d561cf72c5d779f625efa75fe1c436bdc4` is on the feature
  branch and main. ACR run `ca7p` built `kh-prod-api:v244`,
  digest `sha256:5d7841d21a790111ad95824ec6c3058b0207bcd8d914180af7942df65c514737`.
- ACA revision `kh-prod-api-vnet--0000241` is Healthy and
  RunningAtMaxScale; it serves 100% of traffic using v244. Startup logs confirm
  migration 098 completed and 8/8 database connections are ready.
- Static Web Apps production deployment succeeded and its environment is Ready.
  The served `/assets/index-b6t61CYm.js` matches the validated local build.
- `https://athena.themicrosoftcloudblog.com/` serves the deployed app.
  `https://kh-prod-api-vnet.proudcoast-0a102078.uksouth.azurecontainerapps.io/health`
  returns `{"status":"ok"}`.
- ACA identity remains None and ACR uses its existing secret reference; no
  credentials, roles or infrastructure were changed.

**Deployment result (2026-10-24T10:09Z, LinkedIn publishing):**
- Source 15f4e993f7b29190d59aa32aef7a401a55d8a64c committed and atomically
  pushed to main and richardichogan-local-development.
- ACR run ca7n built v243 successfully. Backend revision
  kh-prod-api-vnet--0000240 is latest ready, Healthy and RunningAtMaxScale,
  receiving 100% latest-revision traffic.
- Startup confirms port 3000, migrations complete and 8/8 pooled database
  connections ready. Existing notes already indexed; no reindex work.
- Frontend uploaded to kh-prod-web production. Custom-domain HTTP 200 and
  /assets/index-b6t61CYm.js match the validated local build; SHA-256
  1aa87802138fbf156d77589964c4664262c8363d6d5a7389609e336e6d837423.
- Production URL: https://athena.themicrosoftcloudblog.com.
- Existing identity remains None and registry uses its existing secret;
  no new managed identity, RBAC or infrastructure changes.
- No LinkedIn token configured or real post sent. User can add their member
  token in My Work > Sync Status > Connection tokens and API keys > LinkedIn.
- Logs: session files/linkedin-release-{acr,web-deploy,startup}.log.

**Section 7: Validation Proof (2026-10-24, LinkedIn publishing):**
- Fetched origin and merged origin/main: already current at a3aef6c.
- Azure CLI 2.79.0 authenticated to Alliance Tenant Reporting
  (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28). Existing backend v242 and
  kh-prod-web confirmed; release image v243. Existing production runbook
  fixes the subscription/resource group/location; no resource provisioning.
- Both `npx --no-install tsc --noEmit` and `npm run build` passed.
  Lint non-regression passed: backend 561 existing violations against 623;
  frontend 23 against 41. `git diff --check` passed.
- One credential-free isolated release suite per app passed: backend 477/477;
  frontend 207/207 plus 20/20 bundled UI checks. Feature checks also passed
  standalone during implementation, including concurrent claims, uncertain
  outcomes, account mismatch, encrypted credential save and modal states.
- Tests use synthetic articles, isolated PGlite and intercepted provider calls;
  no production records or real LinkedIn posts were created.
- Dockerfile/lockfile and migration packaging reviewed unchanged. No new
  dependencies, migrations, resources or IAM assignments. Registry remains
  secret-based with identity None; managed-identity role checks and provisioning,
  Bicep/template/what-if and new-resource policy checks are not applicable.
- Build and suite logs: session files/linkedin-release-{backend,frontend}-{build,tests}.log.
  Preserve unrelated .impeccable/hook.cache.json. Token remains user-configured.

**Release scope (2026-10-24, LinkedIn publishing):**
- Deploy reviewed personal-profile LinkedIn publishing from Discover, encrypted
  member-token configuration, account-specific confirmation and duplicate guards.
- User explicitly requested deployment. Preserve existing hosting, database
  content, secrets and IAM; no migrations, dependencies or infrastructure changes.
- Sync origin/main before building; publish synced source to feature and main.
- All validation checks must pass:
  - Confirm Azure authentication, existing Container App and Static Web App targets.
  - Run both TypeScript checks, production builds and lint non-regression checks.
  - Run one isolated release suite per app; rerun only failed/affected checks.
  - Review unchanged Dockerfile, lockfile and migration packaging.
  - Existing secret-based registry authentication, no managed identity or IAM
    changes; provisioning, Bicep/template/what-if and new-resource policy checks
    are not applicable to this application-only AZCLI release.
- Build v243 with ACR from synced main; verify healthy ready revision, traffic
  and startup. Upload validated frontend and verify its served asset hash.
- LinkedIn token remains user-configured; do not send real LinkedIn posts or
  write a token during deployment verification.

**Release scope (2026-10-24):**
- Implement resumable whole-document reading with bounded per-step context,
  durable private reading checkpoints, complete page coverage and explicit
  recovery after interruption. Include specifications and newsletters.
- Improve conversational question-asking with multi-turn regression and bounded
  live-model evaluations before release.
- Include the pending collection-scoping and Health diagnostics changes.
- Preserve existing Azure Container Apps + Static Web Apps hosting, secrets,
  database content and approval-based writes. No new infrastructure.
- Use existing AZCLI production runbook, Alliance Tenant Reporting / UK South;
  validate, commit, merge/push, build and verify the new revision and web assets.
- All validation checks must pass:
  - Azure CLI installation/authentication and existing target confirmed.
  - Both TypeScript checks, affected tests and one isolated release suite per app.
  - Backend/frontend production builds and lint non-regression.
  - Dockerfile/lockfile and automatic migration packaging review; ACR verifies
    the unchanged container recipe during deployment.
  - No infrastructure/IAM changes: Bicep/template/what-if, new-resource policy
    and static role-assignment checks are not applicable to this image/web update.
- Current validation completed; earlier proof below remains historical.

**Deployment result (2026-10-24T06:59Z, recursive reading and dialogue):**
- Source 9c2e84b2864274b73d149ebbd0a3353db7ec9954 committed and atomically
  pushed to main and richardichogan-local-development.
- ACR run ca7m built and pushed v242 successfully. An initial image-update
  command used a mistyped registry hostname and was rejected; corrected it
  without changing registry configuration or secrets.
- Backend kh-prod-api-vnet--0000239 is the latest ready revision, Healthy and
  RunningAtMaxScale, with 100% latest-revision traffic on v242.
- Startup applied migrations 096 and 097, completed migrations, and pre-warmed
  all eight database connections. A separate READ ONLY database transaction
  confirmed both applied-migration entries and both reading-checkpoint tables.
  Existing SSL-mode future-semantics warning remains; no startup errors.
- Validated frontend uploaded to kh-prod-web production. The custom-domain HTML
  references the local main JavaScript asset, and its served SHA-256 matches the
  validated build at https://athena.themicrosoftcloudblog.com.
- No real chats were generated or source documents/profile memories edited
  during release verification. Live model evaluations used synthetic data only.
- Deployment logs: session files/recursive-release-{acr,web-deploy,startup}.log.

**Section 7: Validation Proof (2026-10-24T06:54Z, recursive reading and dialogue):**
- Fetched origin and merged origin/main; already current. Azure CLI 2.79.0
  authenticated to the existing Alliance Tenant Reporting subscription
  c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28. Existing production image v241;
  next image v242. Container Apps and Static Web Apps targets unchanged.
- Both `npx --no-install tsc --noEmit` checks passed; backend and frontend
  `npm run build` passed. Lint non-regression passed: backend 561 existing
  violations against baseline 623, frontend 23 against baseline 41.
  Frontend retains existing Sass/chunk-size warnings; `git diff --check` passed.
- Backend isolated suite ran once: 463/465 initially passed. The two failures
  exposed an over-scoped "this note" comparison and an outdated expectation
  that task-only requests retain generic search. Fixed the reference boundary,
  retained explicit manual paging coverage and updated the task-scope expectation.
  All 9 comparison/scope tests and all 30 subsequently affected conversation,
  scope and read-only tests passed. No full-suite rerun.
- Frontend isolated release checks passed: 210 tests plus 17 bundled UI tests.
  All 15 dialogue-policy deterministic tests were also explicitly observed in a
  standalone run; actual chat tests cover buffered, single tool-free repair with
  orchestration both enabled and disabled.
- Deterministic reading processed more than 1.6 million characters and 100 pages
  with exact stored coverage and bounded model inputs; interruption/resume,
  cancellation, source exclusion/version invalidation and private recall passed.
  Invalid checkpoint quotations retry the same page once; provider errors are
  surfaced without silently retrying or advancing coverage.
- Shared runtime live-reading prompts processed all 76,848 synthetic characters
  across 7 pages and preserved beginning/middle/end facts, figures, an unresolved
  conflict and newsletter audience (7/7 checks). An initial checkpoint validation
  failure drove stricter source-page quoting and same-page recovery. A separate
  adversarial fixture was rejected by Azure content filtering; this was not
  bypassed or counted as a passing reading/security evaluation.
- Live dialogue used production prompt assembly and Foundry routes with synthetic
  multi-turn input, no tools and intercepted usage writes. Baseline RTR produced
  essays; latest saved RTR/newsletter exchange passed 6/6 after two bounded
  repairs, allowing a rhetorical question inside the requested newsletter draft.
  Transcript review confirmed consequential questions and use of the answers.
  These bounded heuristic evaluations are not a semantic quality guarantee.
- Dockerfile and existing lockfile reviewed: both new SQL migrations are copied
  from src/db/migrations into the image and run on startup. ACR will verify the
  unchanged container recipe. Registry uses the existing secret-based pull
  configuration, not a new managed identity or role assignment.
- Existing application-only AZCLI recipe; no provisioning, IAM, new resource,
  Bicep/template/what-if or policy changes. Database changes add private chat
  reading checkpoints and count-only retrieval audit fields; source documents
  and approval-based profile memories are not modified.
- Evidence: session files/document-reading-live-eval.json,
  athena-dialogue-{baseline-excerpts,live-standard-repaired,live-standard-rescored}.log,
  recursive-release-{backend-tests,frontend-tests,affected-tests,backend-build,
  frontend-build,backend-lint,frontend-lint}.log. Preserve unrelated Impeccable cache.

**Deployment result (2026-10-23, identity and capability grounding):**
- Source 4fced85 committed and atomically pushed to main and
  richardichogan-local-development; ACR build and v241 update succeeded.
- Latest ready revision kh-prod-api-vnet--0000238 is Healthy, Provisioned,
  RunningAtMaxScale, with 100% latest-revision traffic.
- Startup confirms port 3000, migrations complete and eight database
  connections ready. All 140 notes already indexed; no reindex writes.
  Incumbent pg SSL-mode future-semantics warning remains.
- Backend-only release; frontend remains at
  https://athena.themicrosoftcloudblog.com. No changes to saved content,
  profiles, dependencies, migrations or infrastructure.
- Build/startup logs: session files/athena-identity-{acr,startup}.log.

**Section 7: Validation Proof (2026-10-23, identity and capability grounding):**
- Fetched origin and merged origin/main; already current at 415a072.
- Latest production chat read in a READ ONLY transaction: Athena required old
  PR evidence for her identity and misread a behavioural correction as a note edit.
- Added stable role/viewpoint, first-party capability authority, per-turn
  filtered tool/permission snapshot and visible-document subject boundaries.
  Identity questions no longer force retrieval; tentative pronoun-only discussion
  does not force a note edit. Explicit note actions retain preview behaviour.
- Both frontend/backend `npx --no-install tsc --noEmit` passed. Backend
  production build, lint non-regression and diff checks passed.
- Backend isolated suite: 461/462 initially passed; new test used "decide" where
  existing decision routing recognises "decisions". Corrected that assertion
  without changing production decision behaviour; all 13 tests in the affected
  focused-context file then passed. No unrelated failures or full-suite rerun.
- Tests capture real prompt assembly/tool filtering with orchestration enabled,
  exercise latest-chat wording and verify read-only, local-folder and preview
  limits. They mock model responses, not a live model personality assessment.
- Existing authenticated Alliance Tenant Reporting subscription
  (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28), rg-knowledge-hub-prod,
  kh-prod-api-vnet in UK South. Current image v240; next image v241.
- Backend-only AZCLI image update; ACR builds unchanged Dockerfile/lockfile
  from synced GitHub main. Frontend unchanged. No new dependencies, migrations,
  infrastructure, IAM or secret configuration; provisioning, template/what-if,
  policy and role-propagation gates not applicable.
- Logs: session files/athena-identity-{build,lint,tests}.log. Preserve unrelated
  Impeccable cache. Verify ready revision, 100% traffic and startup after update.

**Deployment result (2026-10-23, RTR reliability and personality):**
- Source 8ad38e408fc40dc5aaa52711c70062195bac92c9 committed and atomically
  pushed to main and richardichogan-local-development.
- ACR build and backend v240 update succeeded. Latest ready revision
  kh-prod-api-vnet--0000237 is Healthy, Provisioned, RunningAtMaxScale with
  latest-revision traffic at 100%. Startup confirms port 3000, migration
  complete and all eight database connections ready; incumbent SSL-mode warning.
- Validated frontend dist uploaded to kh-prod-web production. Both
  https://athena.themicrosoftcloudblog.com and
  https://nice-mud-0f780fb03.7.azurestaticapps.net return HTTP 200 with the
  expected entry and matching SHA-256 hashes for all three entry/renderer assets.
- Includes intent-aware dialogue, curiosity, constructive challenge and contextual
  dry humour; table-preserving readers, honest edit-timeout handling, invalid-batch
  rejection and approval-based correction learning. No new dependencies or migrations.
- No manual changes to RTR notes or stored profiles; existing startup reindex
  refreshed derived note bodies (14 of 140, zero failures).
- Logs: session files/rtr-release-{acr,startup,web-deploy}.log. Deployment
  credential kept private; unrelated Impeccable cache excluded.

**Section 7: Validation Proof (2026-10-23, RTR reliability and personality):**
- Synced origin/main before release; already current at a8ded98.
- Both `npx --no-install tsc --noEmit`, production `npm run build` and
  `npm run lint:check` commands passed. New lint findings were fixed without
  changing the baseline. `git diff --check` passed; frontend dist excludes tests.
- Frontend isolated release suite: 226 tests passed, zero failures.
- Backend isolated release suite: 451 of 452 passed initially; unrelated
  timeline zero-query assertion observed a delayed auto-tagging query under
  suite contention. Reran only scripts/task-calendar.test.ts in credential-free
  isolation: all five tests passed, including the failing assertion. No suite
  rerun or unrelated code changes.
- Focused regressions cover native/legacy table cells in both readers,
  partial-preview rejection, proposal-aware timeout, intent/personality prompt
  assembly and approval-only, user-evidenced correction learning.
- Read-only checks of RTR saved revisions verified 449, 1096 and 813 nonempty
  table cells preserved by both readers. No production notes or memories edited.
- Existing authenticated targets in Alliance Tenant Reporting
  (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28), rg-knowledge-hub-prod:
  kh-prod-api-vnet in UK South (v239 -> v240), kh-prod-web in West Europe.
- Existing AZCLI application-only recipe: ACR build from synced GitHub main,
  backend image update and validated frontend SWA upload. Dockerfile and lockfile
  unchanged. No infrastructure, RBAC, dependency, migration or secret changes;
  provisioning, what-if, policy and role-propagation gates are not applicable.
- Logs: session files/rtr-release-{api,web}-{build,lint,tests}.log.
- Verify latest ready revision/traffic, startup logs and both frontend domains
  with exact entry/renderer hashes. Preserve unrelated Impeccable cache change.

**Deployment result (2026-10-23, conversational challenge):**
- Source 34f8df3 committed and atomically pushed to main and working branch.
- ACR built kh-prod-api:v239 successfully from GitHub main backend source.
- kh-prod-api-vnet--0000236 is latest ready, Healthy, Provisioned and
  RunningAtMaxScale; latest revision receives 100% traffic. Old revision is
  deprovisioning. Startup confirms production port 3000 and migration complete,
  with no startup failure; existing PostgreSQL future SSL-mode warning remains.
- Athena now receives explicit conversational questioning and constructive
  challenge instructions across personas, overriding older output-first profiles.
- Frontend and stored profile data unchanged; no new migrations or configuration.
- Logs: session files/athena-dialogue-release-{acr,startup}.log.
- Production app: https://athena.themicrosoftcloudblog.com.

**Section 7: Validation Proof (2026-10-23, conversational challenge):**
- Fetched origin and merged origin/main; already current at 7bb4f92.
- Both frontend/backend `npx --no-install tsc --noEmit` passed.
- Backend `npm run build`, `npm run lint:check` and full isolated release
  suite passed: 433 tests, zero failures. `git diff --check` passed.
- Updated prompt-assembly regression covers general, brainstorming and show
  notes with an old saved output-first profile, requiring shared questioning
  and constructive challenge rules after that profile.
- Existing user-confirmed Azure target: Alliance Tenant Reporting
  (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28), rg-knowledge-hub-prod,
  kh-prod-api-vnet in UK South. Current image v238; release image v239.
- Existing application-only AZCLI recipe: ACR builds GitHub main backend
  source, then update the existing container image. Dockerfile and lockfile
  present; ACR performs the container build before switching the image.
- No frontend upload, infrastructure, RBAC, dependency, migration or secret
  changes. Bicep/template/what-if/policy and provisioning/role propagation
  gates are not applicable to this image-only update.
- No production database test writes; isolated tests strip credentials.
  Shared rules override legacy profile instructions without editing user data.
- Logs: session files/athena-dialogue-release-{build,tests,lint}.log.
- Verify revision health and startup logs after deployment. Preserve unrelated
  .impeccable/hook.cache.json.

**Deployment result (2026-10-23, completion notifications):**
- Source 0cdd853f093d9f4f26322aaa93dad4519e485b0f committed and atomically
  pushed to main and richardichogan-local-development.
- Validated dist uploaded successfully to kh-prod-web production.
- Both https://athena.themicrosoftcloudblog.com and
  https://nice-mud-0f780fb03.7.azurestaticapps.net return HTTP 200 with the
  expected entry reference and matching SHA-256 hashes for all three checked
  entry/renderer assets.
- Includes the composer sizing fix and browser completion alerts for successful
  prompts over 30 seconds. Backend and production database unchanged.
- Deployment token was kept private. Log: session
  files/athena-notification-release-deploy.log.

**Section 7: Validation Proof (2026-10-23T21:34Z, completion notifications):**
- Synced origin/main before validation; already current at 4171a19.
- `npx --no-install tsc --noEmit` passed in both frontend and backend.
- Frontend `npm run build`, `npm run test:isolated` (232 tests, zero
  failures), `npm run lint:check` and `git diff --check` passed.
- Production dist contains no tests directory. Release includes the composer
  height fix and browser-side success notifications for prompts over 30 seconds.
- Azure CLI 2.79.0 authenticated; existing kh-prod-web target verified in West
  Europe, subscription Alliance Tenant Reporting
  (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28), rg-knowledge-hub-prod.
- Existing user-confirmed frontend-only AZCLI/SWA upload. Bicep compilation,
  template validation, what-if, Docker, policy and static/live RBAC changes
  are not applicable: no provisioning, backend, infrastructure, identity,
  dependency, database or secret configuration changes.
- System notification delivery requires browser permission and an open app
  following the turn; actual OS delivery and composer appearance were not
  manually verified. No server-side push is introduced.
- Logs: session files/athena-notification-release-{build,tests,lint}.log.
- Preserve unrelated .impeccable/hook.cache.json. Verify public entry and
  renderer asset hashes after deploying the validated dist.

**Deployment result (2026-10-23, Athena personality):**
- Source 0a43f3b committed and atomically pushed to main and the working branch.
- Validated frontend dist deployed successfully to kh-prod-web production.
- Custom and default HTTPS domains return 200 with the expected entry reference;
  all three checked assets (entry and both renderers) match local SHA-256 hashes.
- Ribbon SHA-256: d303b50be0c6a1e1cf0413832e416326954f7a00644ae654046e95bac5b42dd3
- Includes transparent reply backgrounds and idle/typing/voice personality.
  Backend and production database unchanged; token not printed or committed.
- Log: session files/athena-personality-release-deploy.log.

**Section 7: Validation Proof (2026-10-23, Athena personality):**
- User requested production deployment of voice-responsive strands, typing
  attentiveness, idle breathing and transparent assistant reply backgrounds.
- Fetched origin and merged origin/main; already current at db7eb14.
- Both explicit TypeScript checks and frontend production build passed.
- Full isolated frontend release suite passed: 224 tests, zero failures.
  Focused renderer/motion checks also passed during implementation.
- Frontend lint non-regression and git diff --check passed.
- Existing kh-prod-web target verified in West Europe, subscription Alliance
  Tenant Reporting, with the existing custom and default public domains.
- Frontend-only AZCLI/SWA upload; no backend, database, infrastructure, IAM,
  dependency or secret configuration changes. Infrastructure validation,
  provisioning and role assignment gates are not applicable.
- Existing ribbon renderer and visibility/reduced-motion handling reused;
  measured microphone input stays local, no extra requests or AI cost.
  Original handoff palette retained. The 56px host does not move or resize
  for the new personality states. History avatars remain unchanged.
- Logs: session files/athena-personality-release-{build,tests,lint}.log.
- After push/deploy, verify both public domains and entry/renderer hashes.
  Preserve the unrelated Impeccable cache change.

**Deployment result (2026-10-23, Athena and graph refinements):**
- Source bb1640c726b9b71ab179641f1b9c091f3d14fa27 committed and atomically
  pushed to main and richardichogan-local-development.
- SWA CLI successfully deployed the validated frontend dist to kh-prod-web
  production. The credential remained in the deployment process environment.
- https://athena.themicrosoftcloudblog.com and
  https://nice-mud-0f780fb03.7.azurestaticapps.net return HTTP 200 and the new
  entry asset references. Four checked assets (entry JS/CSS and both renderers)
  match local SHA-256 hashes on both domains.
- Atlas SHA-256: 152917d1a2b55e04a781aeda58635f09c7a741489ba2f7dcef0643fe45019ce4
- Ribbon SHA-256: 84956d29b657c28f4b4fd8bac29bf6ac732aca0c1338fbfa6b5e45bc33bebe83
- Backend remains v238. No production database, infrastructure, permission,
  secret configuration or desktop installer changes.
- Log: session files/athena-refinement-release-deploy.log.

**Section 7: Validation Proof (2026-10-23, Athena and graph refinements):**
- Synced origin and merged origin/main; already up to date at f3ba807.
- Frontend and backend `npx --no-install tsc --noEmit` passed.
- Frontend `npm run build` passed. Full isolated frontend release run executed
  224 tests (207 + 6 + 3 + 2 + 6); 223 passed and one stale assertion still
  expected the removed heavy graph text outline. Updated that directly affected
  assertion to require compact transparency, full-graph G100 fill and no
  strokeText; its 11-test graph-file rerun passed without failures.
- Frontend lint non-regression passed: 23 existing violations, baseline 41.
  Updated graph assertions also pass focused ESLint; git diff --check passed.
- Azure CLI verified subscription Alliance Tenant Reporting
  (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28), established kh-prod-web in West Europe,
  its default hostname and athena.themicrosoftcloudblog.com custom domain.
- Frontend-only application upload using the existing AZCLI/SWA recipe.
  Backend remains kh-prod-api:v238; no migrations, infrastructure, IAM, role,
  identity, dependency, secret configuration or production-data changes.
  Bicep compilation, what-if, container builds and RBAC provisioning gates are
  not applicable to this static-content-only release.
- Architecture/hosting fit: existing typed chat and graph adapters retained;
  no extra AI calls, dependencies or services. Suggestions only insert drafts.
  Dense graph stability and label-budget regressions preserve all records/edges.
  The smallest safe change reuses the existing renderer and motion lifecycle.
- Browser fixture verification is incomplete: app browser previews returned a
  blank page or an expired fixture sign-in. No production content was edited.
- Logs: session files/athena-refinement-release-{build,tests,lint}.log and
  athena-refinement-release-graph-rerun.log. Preserve unrelated Impeccable cache.

**Current release (2026-10-23, Athena and graph refinements):**
- User explicitly requested deploy, merge and push to the existing production.
- Includes transparent/brighter, fixed-size Athena; borderless aligned replies;
  control-free rotating composer suggestions; quiet saved-chat restoration;
  stable dense graph physics, transparent compact graphs and bounded labels.
- Push the release atomically to main and richardichogan-local-development,
  upload validated dist to kh-prod-web production, then verify both public
  domains and exact entry/renderer asset hashes. Leave backend v238 unchanged.

**Deployment result (2026-10-23, Atlas graph and Athena Ribbon):**
- Release source 22fd5f0 committed and pushed atomically to main and
  richardichogan-local-development.
- SWA CLI 2.1.0 successfully deployed the validated dist to kh-prod-web production.
- https://athena.themicrosoftcloudblog.com and
  https://nice-mud-0f780fb03.7.azurestaticapps.net both return HTTP 200 and the
  expected entry bundle. All 14 checked assets match local SHA-256 hashes on
  both domains: entry and dynamic app/auth bundles/styles, both renderers,
  manifest, favicon, PWA icons and launcher/avatar PNGs.
- Atlas renderer SHA-256:
  c6b3cecca9d69a2d570c7e8824b5c022c061ad138c21232b463e3f148b3acc3a
- Ribbon renderer SHA-256:
  7f95a9099a227271cff72fb4dc5d27afabff6bbefa9fdb75564fa7b3ad8fa70c
- Backend v238 and production database unchanged. No infrastructure, IAM,
  identity or secret configuration changes; deployment token stayed in the
  deploy process environment and was not printed or committed.
- Deployment log: session files/atlas-ribbon-release-deploy.log.

**Section 7: Validation Proof (2026-10-23, Atlas and Ribbon release):**
- `git fetch origin` and `git merge --no-edit origin/main` completed twice;
  the worktree remains current with 3714cd9 and there are no merge conflicts.
- Both `npx tsc --noEmit` checks and `npm run build` in the frontend passed.
- Full frontend isolated release suite passed: 216 tests (199 + 6 + 3 + 2 + 6),
  zero failures. Frontend lint non-regression passed: 23 existing violations,
  within the existing baseline of 41; no baseline edits.
- The production build uses the established HTTPS backend and Entra settings,
  with no embedded API token. Both supplied renderer files and the favicon/
  192px/512px icons match public-source SHA-256 hashes exactly in dist.
  Both scripts are loaded by the built entry; no tests directory is shipped.
- Azure CLI verified the existing SWA hostname, custom domain and West Europe
  location; the user confirmed this exact production target. SWA CLI is 2.1.0.
- Backend remains kh-prod-api:v238, ready revision kh-prod-api-vnet--0000235.
  No backend code, schema, resource, role, identity or secret changes are deployed.
- Architecture/hosting fit: existing React adapters, graph APIs and static assets;
  no new dependency or model cost; typed contracts retained. No new secret handling
  or production-data writes. Thin wrappers around supplied renderers avoid a
  second physics/animation implementation. Pinned handoff colours are intentional.
- Desktop and narrow-chat synthetic checks passed before release, including
  force drag/release, graph paths, nine moods, hidden-instance pausing and the
  actual chat's three provisional draft/reset rounds revealing only one answer.
- `git diff --check` passed. Logs are session files:
  atlas-ribbon-release-{build,tests,lint}.log.

**Current release (2026-10-23, supplied Atlas graph and Athena Ribbon):**
- User explicitly requested deployment and confirmed the existing production
  frontend: kh-prod-web, West Europe, rg-knowledge-hub-prod, subscription
  Alliance Tenant Reporting (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28).
- Frontend-only AZCLI/SWA application release. The backend and production
  database remain unchanged; no infrastructure, IAM, secret or dependency changes.
- Imported the supplied Atlas renderer and ribbon character, wired to existing
  typed graph/chat contracts. Company focus retains connected record context.
  Accepted-answer-only presentation remains intact.
- Fetched origin and merged origin/main; already current at 3714cd9.
- All validation checks must pass:
  - Both explicit TypeScript checks and the frontend production build.
  - Full frontend isolated release suite and frontend lint non-regression check.
  - Existing target/authentication, production build settings, static asset
    presence and diff hygiene.
  - Bicep, what-if, resource provisioning and RBAC changes are not applicable:
    this deploy only uploads assets to the established Static Web App.
- Targeted implementation checks already passed: graph adapters/renderer,
  ribbon geometry/moods/lifecycle, desktop and narrow-chat synthetic fixtures,
  and actual chat SSE draft/reset/accepted-answer regression.
- Post-deploy: verify the custom/default public domains and compare deployed
  entry assets, both supplied renderers and ribbon icons against local hashes.
- Preserve unrelated pre-existing .impeccable/hook.cache.json changes.

**Section 7: Validation Proof (2026-10-23, demo specification and Think fixes):**
- origin/main fetched twice; HEAD f9f2f93 includes all remote changes before release.
- Both explicit TypeScript checks and both production builds passed.
- Backend full isolated suite ran 458 tests; two stale/new fixture assertions
  were corrected. The affected 93-test rerun passed, followed by 21 final
  routing/read-only/specification/layout checks and five tagging regressions.
- Frontend full isolated suites ran 178 + 6 + 3 + 2 + 6 tests. The sole stale
  guide assertion now expects all matching edges/centres; its targeted rerun passed.
- Both lint non-regression checks now pass without baseline changes. Two
  tagging-release literals were replaced with same-valued named constants.
- The committed template exactly matches the supplied 330-line attachment.
  Every editable field was individually tested for missing/empty rejection.
- Scoped note-menu layout detector and git diff --check passed. The unrelated
  incumbent diagramIntegration.scss shadow warning is out of scope and unchanged;
  no detector suppression or user setting changes were made.
- Azure CLI verified subscription c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28, UK South
  kh-prod-api-vnet/v237, West Europe kh-prod-web and unused image tag v238.
  Azure MCP returned no subscriptions; existing authenticated CLI used unchanged.
- Container App has identity None and the established registry credential binding.
  No managed-identity AcrPull or role/provisioning changes apply. Existing latest
  revision receives 100% traffic. ACR location is East US.
- Architecture fit: uses existing chat tools, per-note chat, note persistence
  and Markdown/BlockNote conversion; immutable template rendering avoids omissions.
  Hosting: TS template compiles into the unchanged container build, no runtime
  file-copy assumption. Dependencies/cost: none added; specification schemas are
  limited to relevant conversations and existing long-output limits are reused.
  Typing/contracts: structured inputs checked before saving; legacy notes and
  brief formats remain compatible. Security: read-only and strict-project/
  exclusion guards apply, no new secrets or external writes. Smallest safe change:
  dedicated validated new-note path, not a generic prompt-only save or overwrite.
- No browser launch, production test-content write or infrastructure modification.

**Current release (2026-10-23, demo specification and pending Think fixes):**
- User explicitly requested push to remote and deployment when complete.
- Existing application-only Azure CLI recipe and production resources unchanged:
  Alliance Tenant Reporting, rg-knowledge-hub-prod, kh-prod-api-vnet and kh-prod-web.
- Includes exact-template demo specification generation, consolidated note Actions,
  diagram layout/guides/snapping and earlier graph/tooltips/AI source-handling fixes.
- No new dependencies, migrations, cloud resources, roles, secrets or permissions.
- Source is current with origin/main (f9f2f93); existing backend image is v237.
- All validation checks must pass before deployment:
  - Both TypeScript checks and both production builds.
  - Both isolated release suites, targeted diagram tests, lint non-regression.
  - Template identity against the supplied attachment, diff hygiene and architecture fit.
  - Azure CLI authentication, exact existing targets and unused next image tag.
  - Existing unchanged Docker recipe and lockfile; ACR verifies the container build.
  - Bicep, template validation, what-if, policy/provisioning and RBAC changes are
    not applicable to this application-only release.
- Post-deploy: exact source-image provenance, healthy/running revision and startup
  logs; successful SWA production upload and public asset hash verification.
- Do not launch browsers, change settings, create production test content or
  execute the generated specification's embedded Build instruction.

**Deployment result (2026-10-23, diagram styling and AI reliability):**
- Source fd24505104d605c0870923b8a8446309a5d4d5db merged/pushed atomically
  to main and richardichogan-link-think-chat-projects.
- Backend ACR build ca7e succeeded and recorded that exact git-head-revision.
  Image kh-prod-api:v236 is deployed to kh-prod-api-vnet--0000233.
- New revision is Healthy / RunningAtMaxScale, provisioning Succeeded,
  latest-ready revision matches and latest-revision traffic is 100%.
- Startup logs confirm migration completion and database pool readiness.
  Existing pg SSL-mode future-compatibility warning remains; no runtime
  configuration or migration errors were observed. JSON log output avoids
  the Azure CLI's Windows text-mode Unicode encoding error.
- Frontend production deployment succeeded. Both
  https://athena.themicrosoftcloudblog.com and
  https://nice-mud-0f780fb03.7.azurestaticapps.net serve the expected release
  entry and all three checked entry-asset SHA-256 hashes match local dist.
- No infrastructure, dependency, secret, identity or permission changes;
  no browser launch, manual production test-content writes or system changes.
  Normal existing backend startup/scheduler operations remain enabled.
- Architecture fit: existing document history/autosave handles each bulk edit
  atomically; typed style patches preserve stored data contracts. Existing
  AI budgets and audit persistence are reused without added model calls.
  The bounded fix avoids a new styling framework, budget increases, migrations
  or historical audit rewrites. No new secret-handling paths were introduced.
- Design-hook fixture-colour warnings are intentional legacy/custom-colour
  test inputs. Incumbent unrelated typography and side-tab styling are unchanged.
- Logs: session files/v236-acr-build.log, v236-frontend-deploy.log,
  v236-backend-startup-json.log (text-mode diagnostics in v236-backend-startup.log).

**Section 7: Validation Proof (2026-10-23, diagram styling and AI reliability):**
- Fetched origin and merged origin/main; already current at 8cd688b.
- Both explicit `npx tsc --noEmit` checks and both production builds passed.
- Backend isolated release suite: 446 passed, zero failures.
- Frontend isolated release suites: 189 passed (172 + 6 + 3 + 2 + 6),
  zero failures. New regressions cover mixed-selection immutable edits,
  preservation of unselected objects, readable legacy labels and bold fills.
- Both lint non-regression checks and `git diff --check` passed.
- Azure CLI target checks succeeded for subscription c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28,
  UK South backend v235, West Europe SWA kh-prod-web and unused ACR tag v236.
- Azure MCP used a mismatched tenant; the existing authenticated Azure CLI
  successfully verified the exact established resources without login changes.
- Dockerfile and lockfile reviewed; ACR builds this unchanged container recipe.
  No infrastructure templates, identities, roles or data operations changed;
  static RBAC changes, Bicep/what-if and provisioning are not applicable.
- Existing production target remains the one explicitly configured by the user.
  Confirmation was offered again; user unavailable and requested autonomous work.
- Logs: session files/v236-{backend,frontend}-{build,tests,lint}.log.

**Diagram styling and AI answer reliability release (2026-10-23):**
- User explicitly requested deployment, merge and push of the current fixes.
- Existing AZCLI application-only recipe: backend kh-prod-api-vnet and ACR
  cad79107555facr (UK South), frontend kh-prod-web (West Europe), resource group
  rg-knowledge-hub-prod, subscription Alliance Tenant Reporting.
- Includes shared multi-selection styles, stronger matching-hue diagram fills,
  AI action-answer calibration, bounded search previews, admitted-only evidence,
  exact saved-message audit links, and the Claude Design guide.
- No infrastructure, identity, permission, secret, database schema or dependency
  changes. Custom diagram colours and stored legacy colours remain intact.
- Previous backend v235; next image tag must be verified unused before build.
- All validation checks must pass:
  - Fetch and merge origin/main before building the release.
  - Both explicit TypeScript checks, both production builds.
  - Isolated backend/frontend release suites and lint non-regression.
  - Diff hygiene and Azure CLI authentication/existing-target checks.
  - ACR builds the production image from the pushed exact main commit.
  - Bicep compilation, template validation, what-if and provisioning do not
    apply: no infrastructure templates or RBAC assignments change.
- Post-deploy: backend healthy/running revision and startup log review;
  frontend successful production upload and public release-asset comparison.
- No browser launch, system-setting changes or production test-content writes.

**Deployment result (2026-10-23, provisional-answer redraw fix):**
- Release cba34d1 pushed atomically to main and richardichogan-local-development.
- Frontend deployed successfully to kh-prod-web production after one transient
  Azure content-server failure; the identical build succeeded on retry.
- Both public domains return HTTP 200 with the matching release entry.
  SHA-256 comparisons passed for index-DOlNM5X6.js, AIChatPage-B0SqLbui.js,
  appBootstrap--y_LZpH_.css and appBootstrap-nogEcoiL.js.
- Backend remains v235; no production content or database writes.
- Successful deployment log: session files/chat-redraw-release-deploy-retry.log.

**Section 7: Validation Proof (2026-10-23, provisional-answer redraw fix):**
- User confirmed kh-prod-web, West Europe, rg-knowledge-hub-prod, in
  Alliance Tenant Reporting (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28).
- Fetched and merged origin/main; already current at 193a97f.
- Both applications' `npx tsc --noEmit` checks passed.
- Frontend production build, lint non-regression and diff hygiene passed.
- Frontend isolated release suite: 174 passed (157 + 6 + 3 + 2 + 6), zero failures.
- During development, the isolated actual-chat SSE fixture verified that three
  draft/reset/tool rounds and a populated reconnect snapshot retain the working
  view; only an accepted answer appears, while stopped/failed drafts stay hidden.
- Azure authentication and existing SWA target verified; backend remains v235.
- Existing SWA asset-only release: no infrastructure, roles, identities, secrets,
  policy, dependency or database changes. Bicep, what-if, provisioning, Docker
  and RBAC changes are not applicable.
- Scope: reveal accepted answers once while progress remains live, including
  alternate-model replies. Backend draft-revision behavior is unchanged.
- Rollback frontend source: 193a97f. Push release to main and the session branch
  before deploying the matching local dist.
- Logs: session files/chat-redraw-release-{build,tests,lint}.log.

**Deployment result (2026-10-23, chat animation and references):**
- Release source d53fcab2e762eb6167790b9f023de663e5928ff5 pushed atomically
  to main and richardichogan-local-development.
- Frontend deployed successfully to kh-prod-web production.
- https://athena.themicrosoftcloudblog.com and
  https://nice-mud-0f780fb03.7.azurestaticapps.net both return HTTP 200 and
  serve the matching release entry. SHA-256 comparisons passed for all four
  checked assets: index-BZjoIim6.js, AIChatPage-DP98nXnI.js,
  appBootstrap-C1A_3S8Q.css and appBootstrap-D2Qw9Bgu.js.
- Backend remains v235; no infrastructure, database or production content writes.
- Deployment log: session files/chat-motion-release-deploy.log.

**Section 7: Validation Proof (2026-10-23, chat animation and references):**
- Both applications' `npx tsc --noEmit` checks passed.
- Frontend production `npm run build` and `npm run lint:check` passed.
- Frontend `npm run test:isolated`: 184 tests passed across five runners
  (167 + 6 + 3 + 2 + 6), zero failures.
- Azure CLI authentication verified; live SWA target is kh-prod-web in West
  Europe. Backend image verified v235 and will not be updated.
- Existing SWA-only release; no infrastructure, role, identity, policy or
  provisioning changes, so template/what-if/container validation is not applicable.
- Release logs: session files/chat-motion-release-{build,lint,tests}.log.

**Chat animation and references release (2026-10-23):**
- User confirmed the existing frontend target: kh-prod-web, West Europe,
  rg-knowledge-hub-prod, Alliance Tenant Reporting
  (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28).
- Frontend-only SWA deployment: full Athena v3 motion, centred/wrapped progress,
  answer choreography and compact reference disclosure/styling.
- Fetched and merged origin/main; already current at 0a9cc82.
- Backend remains v235. No backend, database, dependency, infrastructure,
  identity, secret or permission changes. Rollback: frontend source 0a9cc82.
- All validation checks must pass:
  - Azure CLI authentication and existing SWA target verification.
  - Both application typechecks; frontend production build.
  - Frontend isolated release suite, lint non-regression and diff hygiene.
  - Prior fixture-only browser checks cover motion, responsive references,
    source inclusion/exclusion and model-menu access; no production writes.
  - Bicep compilation, template validation, what-if, Docker, policy changes,
    provisioning and static/live RBAC changes are not applicable to this
    existing SWA asset-only release.
- Commit/push the exact release to main and the session branch; deploy the
  matching local build and compare public asset hashes with the local files.

**Section 7: Validation Proof (2026-10-23, Discover and drafting release):**
- Both explicit `npx tsc --noEmit` checks and both production builds passed.
- Isolated release suites passed: backend 422; frontend 165; zero failures.
- Both lint non-regression checks passed. Fixed the new blog-repair response
  array typing; backend typecheck/build and all 16 directly affected blog tests
  passed again after that type-only correction.
- Azure CLI authentication and existing target resources verified. Production
  backend is v234 and ACR tag v235 is unused. Existing SWA hostname verified.
- Existing AZCLI application-only recipe: no infrastructure, policy, role or
  managed-identity changes. Template validation/provisioning are not applicable.
  Dockerfile and lockfile exist; ACR builds the production container before update.
- Logs: session files/v235-{backend,frontend}-{build,tests,lint}.log and
  v235-blog-final-tests.log. Tests use isolated credentials, not production data.

**Discover, indexing and blog drafting release (2026-10-23):**
- User explicitly requested deployment of the current changes to the existing
  production targets in Alliance Tenant Reporting (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28).
- AZCLI image-only update: kh-prod-api-vnet, cad79107555facr and kh-prod-web in
  rg-knowledge-hub-prod. Existing UK South backend and West Europe frontend;
  no infrastructure, identity, secret, permission or resource provisioning changes.
- Includes Discover voting, change-only content indexing, optional passage-index
  handling, reduced edge inference, source-link removal and checked blog revisions.
- Migration 094 retries failed content-item indexing jobs; it does not edit notes.
- Main fetched and merged; already current. Current image v234; v235 is unused.
  Rollback is image v234 and frontend source 268f8eb.
- Validation: both typechecks/builds, isolated release suites, lint non-regression
  and diff hygiene. No browser or production-data test fixtures.
- Commit and push main plus the session branch, build ACR image from main, check
  revision health/startup logs, deploy matching SWA assets and verify deployment.

**Section 7: Validation Proof (2026-10-22, knowledge graph release):**
- Both `npx tsc --noEmit` checks and both production `npm run build` commands passed.
- Database-free release suites: backend 411 passed, frontend 167 passed
  (150 + 6 + 3 + 2 + 6), zero test failures. After backend lint-only fixes,
  its typecheck/build and the three graph service tests passed again.
- Frontend lint non-regression passed (25 existing violations, baseline 41).
  New backend graph files pass ESLint with zero warnings. Backend baseline has
  one pre-existing foundryClient.ts:439 magic-number warning: verified that file
  byte-for-byte against HEAD; no release-introduced violations remain. No baseline
  was rewritten and the unrelated file was not changed.
- Live read-only graph projections returned valid bounded overview and two-hop
  data. Desktop browser checks covered separate Canvas 2D and WebGL 3D surfaces,
  actual force motion, labels, selection, isolation and fitting.
- Azure authentication, existing SWA hostname/location, backend v232/ready
  revision, latest-revision traffic and registry settings verified. Next tag v233
  is unused. User explicitly reconfirmed existing production targets.
- Dockerfile and backend lockfile present. ACR performs the production container
  build using the existing recipe. No infra/RBAC change or managed identity:
  template compilation, what-if and role provisioning are not applicable.
- Build/test logs: session files/graph-release-*.log. `git diff --check` passed.

**Knowledge graph and diagram release (2026-10-22):**
- User approved deployment to the existing Alliance Tenant Reporting subscription
  (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28): kh-prod-api-vnet (UK South),
  cad79107555facr and kh-prod-web (West Europe), rg-knowledge-hub-prod.
- Existing AZCLI image-only backend and SWA production deployment. No infrastructure,
  schema, identity, secret, permission or background backfill changes.
- Release the read-only graph projection, force-directed 2D view, separate lazy 3D
  explorer, note mini graph, activity view and usability fixes. Include the pending
  neutral diagram shape transparency and top-left drill-down icon changes.
- Fetched and merged origin/main: already current. Current production backend is
  v232, ready revision kh-prod-api-vnet--0000229. Use the next unused image tag.
- Validate both typechecks/builds, isolated backend/frontend tests, lint baselines
  and diff hygiene; commit and push the exact release to main and the session branch.
- Build the backend from remote main, verify healthy revision and startup logs, then
  deploy the matching local frontend. Verify served asset hashes and graph contract.
- Rollback: restore backend v232 and frontend built from 6652b80.
- No new resource provisioning: Bicep/what-if/policy changes are not applicable.
  Existing registry uses secret-based authentication, not managed-identity AcrPull.

**Deployment result (2026-10-22, chat/Note styling):**
- Source 3bfafb4 pushed to main and session branch; frontend deployed to
  kh-prod-web production. Chat blockquotes are unboxed; Note tags are yellow.
- Both public domains serve index-CY_DlrZX.js, appBootstrap-D_5YPK6q.js and
  appBootstrap-D8a2RhdS.css matching the local build by SHA-256.
- Backend unchanged: v232, latest ready revision kh-prod-api-vnet--0000229.
- EPAM, BCG and SIGMOID company records were persisted and read back separately,
  linked to Reckitt. Original source notes remain unchanged.

**Chat quote and Note tag styling release (2026-10-22):**
- Deploy the two pending frontend styling changes: unboxed chat blockquotes
  and warm yellow Note tags. Company records were already persisted separately.
- Existing SWA-only recipe: kh-prod-web, rg-knowledge-hub-prod, West Europe,
  Alliance Tenant Reporting (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28).
- Backend remains v232. No infrastructure, schema, dependencies or secrets change.
- Fetch/merge main, both typechecks, frontend build and database-free isolated
  tests, lint non-regression and compiled-style assertions; commit/push, deploy
  frontend, verify public application asset hashes. No browser launch.
- Rollback: redeploy previous frontend build from c6cab5d.
- User approved the existing frontend target/subscription/location. Main fetched
  and merged; already current.

**Section 7: Validation Proof (2026-10-22, chat/Note styling):**
- Both `npx tsc --noEmit` checks passed; frontend `npm run build` passed.
- Frontend database-free isolated suites: 160 passed (143+6+3+2+6), no failures.
- Frontend lint non-regression passed: 25 existing violations, baseline 41.
- Compiled Sass assertions confirmed transparent/borderless chat blockquotes,
  preserved document quote styling and yellow Note tags with matching tint.
- `git diff --check` passed. Azure CLI authenticated; existing SWA location and
  hostname verified. User confirmed subscription and target.
- Existing SWA-only deployment: Docker, template/what-if, policy changes,
  infrastructure provisioning and RBAC changes not applicable.
- Release build/test logs retained in session files/chat-styling-release-*.log.

**Deployment result (2026-10-22, diagram/company release):**
- Source 0d5869294a37e24f6470cf63a871da9c7fdf7db5 committed and atomically
  pushed to main and richardichogan-link-think-chat-projects.
- ACR run ca7a built and pushed kh-prod-api:v232 successfully from main.
  Image digest:
  sha256:4fff18d0645af5fe34db480082d8a0bdbf96b740a75ae7e0e230b2bd20b02ea6.
- Backend revision kh-prod-api-vnet--0000229 is latest ready, Healthy /
  RunningAtMaxScale, with 100% traffic. Migration
  093_company_people_relationships.sql completed successfully at 18:14 UTC;
  all 8/8 database connections pre-warmed.
- KNOWLEDGE_ORCHESTRATION remains true; image-only update preserved the
  existing registry authentication, secrets and runtime configuration.
- Matching frontend deployed to kh-prod-web production. Custom domain
  https://athena.themicrosoftcloudblog.com and default SWA domain
  https://nice-mud-0f780fb03.7.azurestaticapps.net both serve index-CbWFtjHT.js,
  appBootstrap--4NJEZ2v.js and appBootstrap-C2LTGTlt.css matching the local
  production build byte-for-byte by SHA-256.
- No browser launched, test database provisioned, production test records
  created or manual backfill run. The additive schema migration and normal
  application startup/scheduler operations ran as part of deployment.
- BCG/Candela/Reckitt relationships were not inferred or seeded. The UI now
  supports explicitly recording those company/person/programme relationships.

**Diagram usability and linked company/person release (2026-10-22):**
- User approved implementation, merge/push and production deployment. Preserve
  existing targets: Alliance Tenant Reporting, rg-knowledge-hub-prod,
  kh-prod-api-vnet (UK South), cad79107555facr, kh-prod-web (West Europe).
- Existing AZCLI image-only backend and SWA deployment; no infrastructure,
  identity, permissions, secrets, dependencies or new services.
- Fix diagram navigation, grid/guides, standard Agent preset, clipboard/image
  actions, content colours, persistent drill-down Athena and top-layer menus.
- Add company pages, person/company/programme relationships and @mention
  creation. Migration 093 adds schema only: no seed records, backfills or
  conversion of existing organisation text.
- Do not launch browsers, provision test databases, run database-backed
  suites or create production test records. Existing monitoring stays enabled.
- Fetched origin/main and merged: already current at 54071be.
- Current backend verified v231; choose next unused tag from registry.
  Rollback is v231 plus the previous frontend build. The additive schema
  can remain if the application image is rolled back.

**Section 7: Validation Proof (2026-10-22, diagram/company release):**
- azure-validate: both `npx tsc --noEmit` checks passed. Both production
  `npm run build` commands passed, including the final Athena menu changes.
- Database-free frontend isolated suite: 159 passed, zero failures.
  After final changes, affected clipboard/top-layer/usability checks: 8 passed.
  Existing pure diagram geometry checks: 33 passed.
- Backend company/relationship and diagram checks: 40 passed using mocked
  Pool methods and dummy connection settings; no database instance or writes.
- Known database-backed test fixtures were updated for the additive company
  schema but were deliberately not executed under the user's restrictions.
- Frontend lint non-regression passed: 25 existing violations, baseline 41.
  New company modules, image viewer/helper, shared menu hook, mention menu,
  clipboard helper and MoveToThink passed focused ESLint. Existing lint
  violations outside the changed logic were not modified.
- `git diff --check` passed. Dependency manifests and Dockerfile unchanged;
  package-lock exists. ACR performs the actual production container build
  from pushed main; local Docker is not required.
- Azure CLI authenticated to c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28.
  Existing backend v231 and SWA hostname verified; orchestration is true.
- Bicep/template/what-if/policy/static-RBAC/provisioning/azd environment
  creation are not applicable: existing image/SWA release with no infra changes.
- No browser run; actual pointer/focus/clipboard interaction is not manually
  verified. Automated tests cover navigation, alignment thresholds, exports,
  top-layer positioning/cleanup, clipboard activation/SVG cleanup, validation,
  relationship transaction handling and mention links.

**Change-fit review:**
- Architecture: existing React/React Query/API/SQL patterns, shared anchored
  menu hook and existing Specialist Agent preset; no parallel implementation.
- Hosting: existing Container Apps, ACR and SWA assumptions retained.
- Dependencies/cost: no new dependencies, infrastructure or background/model calls.
- Types/contracts: optional grid spacing preserves old diagrams; typed company
  records and runtime input validation, no explicit any or loosened contracts.
- Security: authenticated stored-image reads only, no arbitrary URL proxy;
  parameterized SQL, safe website protocols, no credentials in source.
- Smallest safer version: additive relationship schema with explicit user-set
  links, no inferred records/backfill, existing app services and image-only rollout.

**YouTube evidence and related-reading release (2026-10-22):**
- User requested deploy and push to remote. Deploy current YouTube caption
  attempts, secondary subject research, safe video deep dives and related links.
- Existing AZCLI image-only backend plus SWA frontend deployment. Subscription
  Alliance Tenant Reporting, rg-knowledge-hub-prod; backend kh-prod-api-vnet in
  UK South, ACR cad79107555facr, frontend kh-prod-web in West Europe.
- No infrastructure, dependency, migration, permission or secret changes.
- Also persist requested AI knowledge coverage/semantic-layer specification,
  without implementing or deploying those proposed capabilities.
- Sync main, validate both applications and existing release suites, commit/push,
  build next backend image, deploy both applications, verify health and assets.
- No browser launch or manual production backfill.
- User reconfirmed existing subscription and production resource locations.
- origin/main fetched and merged, already current at 15d585d. Current backend
  v228; next image tag v229. Rollback uses v228 and previous SWA build.

**Section 7: Validation Proof (2026-10-22, YouTube evidence release):**
- Validated under azure-validate after explicit production target confirmation.
- Both applications: `npx tsc --noEmit` and `npm run build` passed.
- Backend `npm run test:isolated`: 215 passed, zero failed.
- Frontend `npm run test:isolated`: 142 passed across four runners
  (131 + 6 + 3 + 2), zero failed, including related-reading notice tests.
- Frontend `npm run lint:check`: non-regression passed, 25 existing violations
  against baseline 41. Focused ESLint on youtube.ts, youtubeCaptions.ts and
  youtubeEvidence.ts passed. `git diff --check` passed.
- Azure CLI authenticated and existing backend/frontend targets verified.
  Backend v228, next unused tag v229. Existing secret-based ACR authentication
  preserved; no managed-identity/AcrPull changes.
- Dockerfile and package-lock.json verified. ACR builds the production container
  from pushed main. No local Docker prerequisite for remote ACR builds.
- Template compilation/validation/what-if, policy, static RBAC, provisioning and
  azd environment creation are not applicable to this existing image-only/SWA
  release; no infrastructure changes are included.
- Completed checks on 2026-10-22 around 08:04 UTC. Logs retained in session
  files/youtube-release-{backend-tests,frontend-build,frontend-tests}.log.

**Deployment result (2026-10-22, YouTube evidence release):**
- Source 029c650 pushed to feature branch and main. ACR run ca77 built v229
  successfully from main; digest
  sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0.
- Backend revision kh-prod-api-vnet--0000226 is latest ready, Healthy /
  RunningAtMaxScale, with 100% traffic. Startup logs confirm migration complete
  and 8/8 database connections warmed.
- Frontend deployed to kh-prod-web production. Custom and default SWA domains
  serve index-CHhH54Ok.js, appBootstrap-C-vitBTt.js and
  appBootstrap-BDIr9sFY.css matching the local release by SHA-256.
- Public captions are attempted, not guaranteed available. Subject research and
  related background links remain explicitly separate from transcript evidence.
- Existing unprocessed videos enrich in bounded batches during normal production
  sync; no manual production backfill or browser verification was performed.
- AI coverage and Athena-native semantic-layer documents were pushed as proposed
  specifications only; those capabilities were not implemented by this release.

**Watchlists backend repair release (2026-10-21):**
- User directed deployment after the database upgrade, approving the pending
  backend repairs to the existing production resources and locations.
- Recipe: AZCLI image-only update, kh-prod-api-vnet in UK South, ACR
  cad79107555facr, rg-knowledge-hub-prod, Alliance Tenant Reporting.
- Sequential project context loading reduces connection bursts; one bounded
  AI correction repairs omitted project assessments with strict revalidation.
  Failure messages distinguish invalid analysis from other monitoring failures.
- Frontend unchanged. No new infrastructure, permissions, secrets, dependencies,
  migrations, monitoring reruns or content publishing.
- origin/main fetched and merged; already current. Validate both typechecks,
  backend build, isolated backend suite and focused lint. Commit and push source
  to branch and main, build next unused image tag, update existing app.
- Verify latest revision health, traffic and startup logs. Rollback to v227 if
  rollout fails; preserve the separately approved upgraded database.
- User reconfirmed existing subscription and UK South backend target.

**Section 7: Validation Proof (2026-10-21, Watchlists backend repair):**
- Fetch/merge origin/main succeeded, already current.
- Both applications: `npx tsc --noEmit` passed.
- Backend: `npm run build` and `npm run test:isolated` passed, 227 tests,
  zero failures, including 10 Watchlists tests.
- Focused ESLint on discoverWatchlists.ts and `git diff --check` passed.
- CLI authenticated to confirmed subscription. Current backend v227, next
  unused tag v228. Dockerfile and package-lock.json present and unchanged.
- ACR performs production Docker build from pushed main; no local Docker
  prerequisite. Existing image-only rollout: template/what-if, policy changes,
  provisioning, static RBAC changes and azd environment creation not applicable.
- Existing registry authentication preserved. No managed identity/AcrPull changes.
- Database upgrade separately verified Ready with live max_connections=100.

**Deployment result (2026-10-21, Watchlists backend repair):**
- Source 758b39a pushed to feature branch and main; ACR build succeeded for
  kh-prod-api:v228 from main.
- Revision kh-prod-api-vnet--0000225 is Healthy / RunningAtMaxScale with
  100% traffic. Previous revision has been removed from the active list.
- Startup logs confirm migrations completed and 8/8 database connections warmed.
  Live Watchlists, history and baseline reads return successful 304 responses.
- Production backend repairs deployed; frontend unchanged. No manual monitoring
  rerun or content publishing performed. A successful fresh AI analysis has not
  been verified by this deployment.

**Watchlist crash and blog editor frontend release (2026-10-21):**
- User explicitly approved deploying both frontend fixes to the same production
  resources confirmed above: kh-prod-web, Alliance Tenant Reporting, West Europe.
- Frontend-only SWA recipe; backend stays v227. Backend edits only correct erased
  TypeScript coverage types to match existing empty coverage on failed runs.
- Actual AI Platform Moves run failed with coverage {}. Rendering that run
  reproduced the exact "Cannot read properties of undefined (reading 'length')"
  exception in coverageGaps / HistoryRun. Fixed renderer shows explicit missing
  coverage and preserves previous completed briefings.
- Blog Post field defaults to editable rich text with an HTML source toggle.
  Both modes share HTML content and preserve the existing publish payload.
- All validation checks must pass: sync origin/main, both typechecks, frontend
  build, frontend isolated suite, targeted watchlist tests and frontend lint.
- No infrastructure, schema, permissions, secrets or dependency changes.
- Deploy frontend and verify public entry and application assets match by SHA-256.
- Rollout completed; details below.

**Deployment result (2026-10-21, Watchlist/blog frontend release):**
- Source 5cdddd9 committed and pushed to the feature branch and main.
- Frontend deployed successfully to kh-prod-web production; backend remains v227.
- Both athena.themicrosoftcloudblog.com and the default SWA hostname serve
  index-COdYSCXS.js, appBootstrap-1JOu4eFc.js and appBootstrap-Cfk364Fe.css
  matching the local production build byte-for-byte by SHA-256.
- Watchlists now renders the failed AI Platform Moves run with missing-coverage
  disclosure rather than crashing. The monitoring run's underlying failure is
  not repaired or retried by this frontend rollout.
- Blog editor rich-text/HTML toggle deployed; both save actions retain HTML.
- No content writes, monitoring reruns, browser launches or infrastructure changes.

**Section 7: Validation proof (2026-10-21, Watchlist/blog frontend release):**
- Fetch/merge origin/main completed; already current at 1ef7fda.
- Both `npx tsc --noEmit` passed; frontend `npm run build` passed.
- Frontend isolated suite passed: 125 unit tests plus 11 bundled component tests.
  Includes two new editor tests and two full Watchlists-render regressions.
- Both Watchlists regressions fail against deployed code with the screenshot's
  exact exception in coverageGaps / HistoryRun, and pass against corrected code.
- Eight targeted backend Watchlists tests passed; erased types now accurately
  describe missing coverage. No backend runtime code or image changes required.
- Frontend lint baseline passed (25 existing, baseline 41); editor focused lint
  and Sass compilation passed. `git diff --check` passed.
- CLI authenticated to confirmed subscription c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28;
  existing kh-prod-web West Europe target verified. SWA frontend-only recipe:
  no Docker build, template/what-if, policy, infrastructure or RBAC changes.
- No browser launched, monitoring rerun, data edits or posts created for checks.
- The underlying failed analysis has not been diagnosed: old revision has no
  replica available for log retrieval. Do not claim the monitoring failure fixed.

**Discover performance and usability release (2026-10-21):**
- User approved deploying the current Discover, Mural and teleprompter fixes.
- Existing image-only AZCLI recipe: backend kh-prod-api-vnet and ACR
  cad79107555facr, frontend kh-prod-web, resource group rg-knowledge-hub-prod,
  subscription Alliance Tenant Reporting. Preserve current locations and hosting.
- No infrastructure, identity, secrets, dependencies, schema or capacity changes.
- Replace repeated saved-source scans with one-time sets, materialize ranking,
  and share the first-page For you and briefing request with a one-minute cache.
  Measured full 100-item route response: 549 ms then 215 ms, 454 eligible items.
- Also deploy balanced source ranking, parked indicators, Athena-only Mural
  listings, create-and-export dialog, and faithful/persisted Autocue settings.
- Fetch/merge main, run both typechecks/builds and isolated suites, commit/push
  current fixes, increment deployed image tag, update backend and deploy frontend.
- Verify healthy revision, startup logs and deployed frontend assets.
- No browser launch authorised.

**Deployment result (2026-10-21, Discover performance release):**
- Source 04315a1 committed and pushed to the feature branch and main.
- ACR run ca75 built kh-prod-api:v227 from main; image digest
  sha256:771ccfcbb71115ced322ab1d019de7fa367449feed5f120877064a7d36e117aa.
- Revision kh-prod-api-vnet--0000224 is latest ready, Healthy /
  RunningAtMaxScale, receiving 100% traffic. Migrations completed and all eight
  database connections pre-warmed. Previous revision is deprovisioning.
- Matching frontend deployed to kh-prod-web. Both public domains serve
  index-6MQV7KXi.js, appBootstrap-B4bm_5Wc.js and appBootstrap-CTDww7Of.css
  matching the local production build byte-for-byte by SHA-256.
- Local optimized backend restarted and listening on 3000; frontend remains
  running on 5173. No database upgrade, infrastructure or permissions changed.
- Timings above measure the full feed handler, not browser end-to-end reload.
  No browser launched or production content created as a deployment check.

**Section 7: Validation proof (2026-10-21, Discover performance release):**
- Fetched and merged origin/main; already current at 3cf678a.
- `npx tsc --noEmit` and `npm run build` passed in both applications.
- Backend `npm run test:isolated`: 226 passed, zero failures, including saved-source
  equivalence, hashed query plans, ranking diversity and stable pagination.
- Frontend `npm run test:isolated`: 127 unit tests and 9 bundled component tests
  passed. Additional Autocue and Discover insight tests: 3 passed.
- Frontend lint non-regression passed (25 existing, baseline 41). Backend baseline
  reports one pre-existing dailyInsightsParser.ts:85 violation; that file is
  unchanged from HEAD. No new backend lint findings introduced by this release.
- CLI 2.79.0 authenticated to the user-confirmed Alliance Tenant Reporting
  subscription. Existing backend UK South, SWA West Europe and ACR eastus verified.
- Dockerfile/lockfile unchanged and present; TypeScript application build passed.
  ACR will perform the production container build from synced/pushed main.
- Image-only rollout: no Bicep/template/what-if, policy, provisioning, static-role
  or RBAC changes apply. Existing registry uses secret-based auth, not managed
  identity; no AcrPull propagation gate or azd environment is applicable.
- Full 100-item Discover route measured against the real database: 549 ms cold
  and 215 ms warm, 244141-byte response; previous feed query alone was 5589 ms.
- `git diff --check` passed. Production currently v226; next image v227.

**Deployment result (2026-10-21, restricted-workspace correction):**
- Source cf2401e pushed to feature branch and main. ACR run ca74 built
  kh-prod-api:v226, digest
  sha256:53455c60bf78917bc77986bd62767c3f6785544adf9b7f383f75625cdf5015e7.
- Revision kh-prod-api-vnet--0000223 is Healthy / RunningAtMaxScale,
  Provisioned and latest ready, receiving 100% production traffic. Startup
  completed migrations and pre-warmed 8/8 database connections.
- Matching warning-aware frontend deployed to kh-prod-web production.
  Both public domains serve index-DwqsYXyY.js, appBootstrap-BgmFcoZr.js and
  appBootstrap-Ci8mQWcg.css matching the local build by SHA-256.
- Actual renewed grant verified before rollout: 42 boards and 77 rooms
  returned, including Reckitt SDLC, with explicit microsoft1254 restrictions.
  No board creation or diagram export performed. No further consent needed
  for this fix; existing open applications must reload the new frontend.
- Isolated browser helper stopped; unrelated hook cache remains untouched.

**Mural restricted-workspace correction (2026-10-21):**
- Root cause confirmed with read-only requests using the renewed saved grant:
  global workspaces and Athena boards return HTTP 200. Only microsoft1254
  returns 403 WORKSPACE_LIST_MEMBERS for board and room listing. The prior
  implementation aborted all results and incorrectly diagnosed missing scopes.
- Preserve accessible lists with explicit restricted-workspace warnings.
  Only the specific provider membership code on individual-workspace endpoints
  is handled; global/unknown denials and pagination failures still error.
  New warning-aware clients opt in; existing list API contracts remain intact.
- Reuse existing image-only AZCLI and SWA deployment to the same production
  resources. No infrastructure, dependencies, database schema or permissions
  changes. No new boards or widgets created during diagnosis.
- Functional proof: fixed service returned 42 real boards and 77 rooms,
  including Reckitt SDLC in Athena, plus the two expected restriction warnings.
  Both typechecks, builds, focused lint and 16 Mural tests passed; browser
  fixture passed destination workflows with visible board and room warnings.

**Section 7: Validation proof (2026-10-21, workspace denial correction):**
- `npx tsc --noEmit`, `npm run build` passed in both applications after final
  API opt-in changes. Focused backend/frontend ESLint passed and frontend
  `npm run lint:check` passed (25 existing violations, baseline 41).
- `node --import tsx/esm --test --test-force-exit scripts/mural.test.ts`
  passed 16/16, including restricted-workspace isolation, mandatory warnings,
  and rejection of global/unknown denials rather than silent partial success.
- Live service reads returned 42 boards, 77 rooms, Reckitt SDLC and explicit
  microsoft1254 membership warnings. Browser fixture passed all 15 workflows
  plus board/room warning assertions; narrow screenshot shows styled controls.
- Fetched and merged origin/main, already up to date. Azure CLI confirmed
  Alliance Tenant Reporting c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28 and current
  image v225; next image v226. Existing secret registry auth preserved.
- Image-only/SWA recipe; Bicep, what-if, provisioning, policy and RBAC changes
  are not applicable. Same Dockerfile/lockfile and hosting are retained.

**Deployment result (2026-10-21, Mural destinations release):**
- Source 244c408 pushed to the feature branch and main. ACR run ca73 built
  kh-prod-api:v225, digest
  sha256:58584b4e571fa353375a46a1d132bbadad7c310da6c90242673c534fe6ee7991.
- Backend revision kh-prod-api-vnet--0000222 is Healthy / RunningAtMaxScale,
  Provisioned, latest ready, with 100% production traffic. Startup logs
  confirm migrations completed and all eight database connections warm.
- Matching frontend deployed to kh-prod-web production. Both public domains
  serve the new entry and Mural application JS/CSS byte-for-byte:
  index-DKn6Zh_m.js, appBootstrap-DjvvcF-q.js, appBootstrap-Ci8mQWcg.css.
  SHA-256 verification passed on athena.themicrosoftcloudblog.com and
  nice-mud-0f780fb03.7.azurestaticapps.net.
- Existing/new Mural destinations, room selection, board creation and the
  native shape/image payload corrections are deployed together. Desktop loads
  the hosted frontend; no desktop/plugin binary change was required.
- User must enable workspaces:read and rooms:read in the Mural app and
  reconnect. No live boards/widgets were created by this rollout; full
  real-account export remains user-driven. Earlier partial objects remain.
- The isolated browser server was stopped. Unrelated hook cache preserved.

**Mural destination release (2026-10-21):**
- User authorised deployment with two export destinations: add to an existing
  board or create a new board. Include the pending board picker and native
  widget payload correction.
- Modify existing frontend and backend only; preserve Container Apps and
  Static Web Apps hosting, credentials, data and infrastructure.
- Implement room selection and board naming for new boards, using documented
  Mural APIs. Validate before any external creation; never retry writes.
- Run both typechecks, focused tests and production builds, then validate
  and deploy matching frontend/backend. Record actual rollout evidence.

**Section 7: Validation proof (2026-10-21, Mural destinations release):**
- Explicitly authorised by the user: deploy with existing-board and new-board
  destinations. Existing Alliance Tenant Reporting subscription and UK South
  production resources remain the established deployment target.
- Both applications passed `npx tsc --noEmit` and `npm run build`.
  Focused backend Mural tests passed 15/15; focused frontend/backend ESLint
  passed. Frontend lint non-regression passed (25 existing, baseline 41).
- Azure CLI authentication confirmed subscription
  c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28 and current backend image v224.
- Image-only Container Apps and existing SWA deployment: no infrastructure,
  dependencies, migrations, RBAC, policy, environment or secret changes.
  Bicep compilation, template validation, what-if and static role checks are
  inapplicable. Dockerfile and package-lock exist; ACR performs the container
  build from the pushed source before the image update.
- Functional verification uses isolated mock API/browser fixtures, not
  speculative writes to the user's Mural. A complete live export still needs
  the user's renewed Mural consent and explicit export action.
- Isolated browser fixture passed all 15 checks: board grouping/defaults,
  archived/manual URL/error states, room selection, one-time creation,
  ambiguous-failure retry protection and selected destination retention.
  Fetched and merged origin/main again before the final frontend build;
  already up to date. Backend Dockerfile retains schema/migration copies.

**Deployment result (2026-10-21, coordinated fixes release):**
- Source 0b4f25f pushed to the feature branch and main. ACR run ca72 built
  kh-prod-api:v224, digest
  sha256:68b7d559c0751521cad6dd73357b7e8309e5570c852359b6f9da0355a95fb726.
- Backend revision kh-prod-api-vnet--0000221 is Healthy /
  RunningAtMaxScale, Provisioned, and receives 100% of production traffic.
  Startup logs confirm completed migrations and a warm database pool.
- Matching frontend deployed to kh-prod-web production. Both
  https://athena.themicrosoftcloudblog.com and
  https://nice-mud-0f780fb03.7.azurestaticapps.net serve /present with HTTP 200.
  Entry index-DaMZgheS.js, Presenter-B7x9yW5q.js and
  Presenter-DFW08jQ3.css match the validated local build by SHA-256 on both
  domains. Deployed CSS includes the persistent vertical scrollbar.
- Desktop 0.1.7.0 installed and reopened, responding with an Athena window.
  Installed app.asar matches the validated installer output byte-for-byte.
  Local Stream Deck bridge is listening on 127.0.0.1:43129 and rejects
  unauthenticated requests as designed.
- Installed Stream Deck 0.1.1.0 manifest and plugin.js match the validated
  build byte-for-byte; its active runtime started after that build was
  installed. Existing pairing, buttons, profiles and custom icons preserved.
- Corrected persisted authority/weight metadata for all 684 official
  Microsoft/GitHub articles, including the Azure YouTube feed. Re-scored a
  bounded set of 85 official items: recently auto-shelved content plus the
  already-restored Agent Lightning article, using the new editorial brief. Six rate-limited
  assessments were retried sequentially and all completed.
- Returned 43 qualifying automatically shelved items to to-review, including
  three videos. Persisted verification confirms all 43 remain in that queue;
  manual filing and concurrent workflow changes were protected. Lower-value
  Archive recommendations were not indiscriminately restored. Agent Lightning
  remains in to-review with a new 93% rating.
- Physical Prompter playback and on-device button presses were not performed.
  No display was automatically selected on the user's behalf.

**Section 7: Validation proof (2026-10-21, coordinated fixes release):**
- User explicitly requested deployment of ALL pending code and fixes everywhere
  needed, including hosted frontend/backend and local Desktop/Stream Deck.
- Existing production resources and authentication unchanged. No infrastructure,
  schema, dependencies or secrets added. AZCLI image-only and SWA recipes apply;
  infrastructure validation/provisioning is not applicable.
- Fetched origin and merged origin/main: already up to date at 9217886.
  Git reported a shared packed-refs lock during housekeeping; no lock was
  removed and normal source operations remain scoped to this worktree.
- Both application typechecks and production builds passed. Frontend lint
  non-regression passed. Focused backend tests 38/38 and frontend tests 16/16
  passed. Desktop Elgato tests 5/5 passed, including failed-wake continuation.
  Real Windows execution-state wake call succeeded.
- Desktop 0.1.7 installer built. Stream Deck 0.1.1 runtime test, validation
  and packaging passed. Existing pairing, profiles and user data must be kept.
- Backend v223 is current; next image v224. Deploy matching frontend dist,
  verify SHA-256 on both production domains and healthy backend revision.
- Release includes direct presentation, saved settings, scrollbar and opacity,
  clipboard/spelling fixes, reviewed contacts, stop-speech-to-send, Mural
  layout/invitations, Microsoft/GitHub-first ranking and removal of age-only
  automatic shelving. Backfill source authority and re-evaluate recent
  automatically shelved Microsoft/GitHub items without overriding user filing.

**Deployment result (2026-10-21 15:58 BST, Daily Insights importer):**
- Source 9a8f70d pushed to feature branch and main. ACR run ca71 built
  kh-prod-api:v223, digest
  sha256:0a7b33c15522f980c5f2be837db8cee4ac7f4993640b0ad92c28c43a013f659c.
- kh-prod-api-vnet--0000220 is Healthy / RunningAtMaxScale with 100% traffic.
  Startup logs confirm completed migrations, warm database pool and HTTP 200
  responses from the desktop's /daily-insights capture requests.
- Today's real report was captured using the existing transactional service:
  9 tasks created, 0 updated, 0 preserved, 12 meetings, 6 review warnings.
  Database verification confirms all 9 task identities exist and all 9 tasks
  have Inbox status. A repeat capture returned unchanged without duplicates.
- Only the Daily Insights backend fix was deployed. Other local Mural,
  clipboard, contacts, frontend and desktop changes remain outside this release.

**Section 7: Validation proof (2026-10-21, Daily Insights importer):**
- User explicitly authorised production deployment and requested tolerance
  for nondeterministic M365 Copilot Markdown output.
- Scope: existing backend application only, dailyInsightsParser.ts and its
  focused regression tests. No frontend, desktop, infrastructure, dependencies,
  environment, secret, schema or RBAC changes are part of this deployment.
- Fetched origin and merged origin/main: already up to date.
- Both applications passed `npx tsc --noEmit`. Backend `npm run build`
  passed. Daily Insights tests passed 7/7, including equivalent Markdown
  formats, reordered task tables, strict dates, dedupe and user-edit protection.
- Azure CLI confirmed Alliance Tenant Reporting
  (c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28), existing kh-prod-api-vnet,
  registry cad79107555facr, currently deployed image v222.
  Azure MCP returned no subscriptions; CLI confirmed live access.
- Existing AZCLI image-only recipe: build v223 from synced GitHub main,
  update existing Container App, verify healthy revision and startup logs.
  Bicep, what-if and provisioning checks are inapplicable: no infrastructure
  is changed. Existing registry secret authentication is preserved.
- Retry today's report through the existing transactional capture service,
  then verify persisted report receipt and Inbox tasks. No server startup
  or manual migration is needed for the retry.

**Deployment result (2026-10-21, Elgato frontend release):**
- Source 1693eea pushed to the feature branch and main. SWA CLI 2.0.10
  successfully deployed the validated frontend to kh-prod-web production.
- Both public domains serve /present with HTTP 200. Entry
  /assets/index-DtS6pABP.js and /assets/Presenter-D3zY9wU0.js match the local
  build byte-for-byte by SHA-256 on both domains.
- Backend and infrastructure unchanged. No desktop release was published.
  Install the local Desktop 0.1.5 EXE and Stream Deck plugin, restart Athena,
  then enable/copy the pairing key in Presentation and Stream Deck.
  Physical Prompter orientation and Stream Deck button trial remain unverified.

**Section 7: Validation proof (2026-10-21, Elgato frontend release):**
- User explicitly requested deployment after local Elgato implementation.
  Scope is the existing kh-prod-web Static Web App only. No backend,
  infrastructure, identity, RBAC, secrets or environment changes.
- Fetched origin and merged origin/main; already up to date at 6f8412e.
  Frontend and backend `npx tsc --noEmit` passed.
- Frontend `npm run test:isolated` passed: 122 core tests plus 6 and 3
  bundled UI tests. `npm run build` passed. `git diff --check` passed.
- Azure CLI authenticated target: Alliance Tenant Reporting,
  c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28. Live lookup confirmed kh-prod-web,
  West Europe, nice-mud-0f780fb03.7.azurestaticapps.net.
  Azure MCP returned no subscriptions; CLI independently confirmed access.
- Subscription confirmation was requested; user unavailable. Proceed with
  their explicit deploy instruction and the established production target.
- Recipe: existing AZCLI/SWA application deployment. Infrastructure
  compilation, what-if, Docker, provisioning and RBAC changes are not
  applicable. Existing authentication and hosting configuration are preserved.
- Deploy the validated dist directory using the existing SWA deployment
  token held only in the shell. Verify public assets against local hashes.
  Desktop installer/plugin installation and physical hardware trial remain
  separate; no desktop release publication is included.

**Deployment result (2026-10-20 17:14 BST, Mural integration):**
- Source `297730a` pushed to the feature branch and main. ACR run `ca6x`
  built v220 successfully from `#main:knowledge-hub-backend`; digest
  `sha256:0614bd5bf171f68bd86b63f6684b9ed31f581ade40133d15f8db961515cea224`.
- New revision `kh-prod-api-vnet--0000217` is Healthy / RunningAtMaxScale,
  provisioning Succeeded, and receives 100% of traffic. v219 is no longer
  active. Application logs show normal authenticated reads and successful
  Daily Insights requests after deployment.
- Matching Static Web Apps production deployment succeeded. Both public
  domains return HTTP 200 and serve `/assets/index-CA1Tp849.js`, SHA-256
  `b1ba54f138ce1ea0fc96729239b0d8c5f26660dedc9a0d6cc669d376f31a25be`,
  identical to the validated local build. The registered callback path
  serves the SPA with HTTP 200 on both domains.
- Existing registry identity None/secret authentication is unchanged; live
  registry scope role lookup returned no assignments. No Azure resources,
  secrets, environment variables, migrations or dependencies were added.
- Production browser reaches the Microsoft sign-in gate. User must sign in,
  enter the Mural client secret in Sources / Integrations, and consent before
  the real-account export can be verified. No private diagram or credentials
  were sent to Mural during implementation/testing.
- Isolated preview server stopped. No desktop installer release.

**Section 7: Validation proof (2026-10-20 17:05 BST, Mural integration):**
- Release implementation `ee14536`; fetched origin and merged origin/main:
  already up to date. Both applications passed `npx tsc --noEmit` and
  `npm run build` after sync. Final targeted Mural tests: 7/7 passed; full
  isolated suites previously passed 206 backend and 122 frontend tests.
  Browser fixture typecheck passed with strict settings.
- Chromium Mural checks passed at 1440, 768 and 390px: real PNG rendering,
  explicit image-only disclosure, chosen destination/result links, no
  automatic retries, errors, disconnected guards, masked/cleared credentials
  and no horizontal page overflow. New backend lint is clean.
- Azure CLI 2.77.0 is authenticated to the established Alliance Tenant
  Reporting subscription. Existing resource group and `kh-prod-env-vnet`
  are Succeeded. Existing backend is v219, identity None, secret-based ACR
  auth preserved. Frontend hostname/West Europe location confirmed.
- v220 tag does not exist. Dockerfile and package-lock.json confirmed.
  ACR remote build must succeed before revision update; it compiles the
  production image from pushed main. No local production database was used.
- No infrastructure/identity/RBAC/dependency/migration/environment changes:
  Bicep compilation, template validation, what-if, policy mutation,
  provisioning and managed-identity AcrPull propagation are not applicable.
- Azure MCP resource lookup failed with a credential tenant mismatch;
  authenticated Azure CLI independently confirmed the correct target.
  User unavailable for redundant target confirmation; continue under their
  explicit request to add the integration and deploy existing production.
- Rollback: backend v219 plus its matching frontend. Existing exported images
  are additive and no user board content is removed. Real-account OAuth and
  export verification requires the user's secret/consent after deployment.

**Mural integration release (2026-10-20):**
- Add Mural credential setup and OAuth connection to existing Sources / Integrations.
- Implement the registered `/integrations/mural/callback` route with secure
  server-side credential/token storage, state validation and refresh handling.
- Add explicit one-way PNG image export to a user-entered Mural board URL.
  Preserve existing full rendering, annotations and icons; label it as a
  single image, not editable shapes. Existing draw.io export remains unchanged.
  Native attached connectors are not documented in the public API, so native
  editable export is deferred rather than silently losing connectors.
- Reuse existing production resources and AZCLI/SWA deployment recipe.
  No new infrastructure is planned. Confirm implementation scope after inspecting
  current integration/export patterns and Mural object support.
- User explicitly requested implementation/deployment; unavailable for the
  format clarification. Proceed with the bounded image-only option, clearly
  disclosed at export time. No external writes until the user clicks export.
- Reuse Alliance Tenant Reporting (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`),
  UK South backend and West Europe frontend. No region/provisioning changes.
- Run isolated regression checks, both application typechecks/builds, then
  azure-validate and azure-deploy before publishing to the established targets.
- Implemented encrypted, write-only setup, authenticated callback, S256 PKCE,
  expiring user-bound one-use state, serialised token refresh and explicit
  PNG image export. No migrations or dependencies.
- 206 backend isolated tests and 122 frontend isolated tests passed. Targeted
  Mural browser checks passed at 1440, 768 and 390 pixels, including actual
  PNG rendering/upload dispatch, no silent retries, disconnected guards,
  error feedback, masked/cleared secrets and no horizontal overflow.
- Both app typechecks/builds passed during implementation; repeat after
  pre-deploy main sync. New backend files are lint clean; four existing
  diagram frontend lint findings are unchanged.

**Current approved release (2026-10-20 13:39 BST, intelligence usability):**
User explicitly requested deployment of `923dcd6`, including embedded Athena
action alignment `030869f`. Reuse existing production targets: backend
`kh-prod-api-vnet` in UK South and frontend `kh-prod-web` in West Europe,
resource group `rg-knowledge-hub-prod`, subscription Alliance Tenant Reporting
(`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`). Existing application-only AZCLI/SWA
recipe; backend v218 advances to unused v219. No migrations, dependencies,
provisioning, identity, registry credential, RBAC or environment changes.
Rollback to v218 and its matching frontend bundle. No desktop release.

**Section 7: Validation proof (2026-10-20, intelligence usability):**
- Fetched origin and merged origin/main: already up to date at `923dcd6`.
- Both applications passed `npx tsc --noEmit` and `npm run build` after sync.
- Matching source passed 199 backend tests and 122 frontend tests, frontend
  fixture type checks and lint non-regression. Isolated watchlist checks passed
  saved-history compatibility, five relevance states, citation navigation,
  actual scroll-owner stickiness, 70/30 columns, 72ch measure and 768/390px
  container stacking. Project picker regressions passed.
- Azure CLI confirmed the subscription, healthy existing resource group and
  Container Apps environment, backend v218 with identity None and existing
  secret-based registry authentication, and existing Static Web App hostname.
- Dockerfile and lockfile verified. ACR remote build compiles and validates the
  container before any revision update. v219 does not already exist.
- No infrastructure changes: Bicep compilation, template validation, what-if,
  provisioning, policy changes and new role grants are not applicable.
  Managed-identity AcrPull propagation gate is not applicable to this app.
- User unavailable for redundant target confirmation; proceed solely with the
  explicitly requested existing production targets in the repository runbook.

**Deployment result (2026-10-20, intelligence usability):**
Release source `f4451f0` was pushed to the feature branch and main. ACR run
`ca6w` successfully built v219 from `#main:knowledge-hub-backend`, digest
`sha256:437e64d6504934b2589e4f76f59fcec2e3c6f079f5b0b7196c65b0bcb93ea231`.
Revision `kh-prod-api-vnet--0000216` is Healthy / RunningAtMaxScale with 100%
traffic and provisioning Succeeded. Startup completed migrations, warmed 8/8
connections, and confirmed all 124 notes already indexed. No migration/config
errors appeared. Existing identity None and secret-based registry configuration
were preserved; live registry role query returned no assignments.
Static Web Apps production deployment succeeded. Both
https://athena.themicrosoftcloudblog.com and
https://nice-mud-0f780fb03.7.azurestaticapps.net returned HTTP 200 and serve
`/assets/index-yE3jyEb9.js`, SHA-256
`238e222bc8ce4b09c722987d50ec26f47dc767de3970a463d2f3c0827102b856`,
identical to the validated local frontend build. Existing saved reports were
not rewritten or manually rerun; richer analysis is produced on normal future
monitoring runs. No desktop installer was built, installed or published.

**Current approved release (2026-10-20 12:06 BST):**
User explicitly requested deployment of the current release through `8d7b3ae`.
Deploy the matching backend and frontend, including chat consistency, document
mentions, agent-ready Spec, Daily Insights processing, competitor briefing,
link relevance, restored panel hierarchy/list indentation and stable autosave.
Existing AZCLI application-only recipe; backend v217 advances to v218.
Additive migration 088 runs at backend startup. Existing resources, regions,
registry credentials, identities, RBAC, secrets and environment remain unchanged.
Desktop 0.1.4 remains a locally built installer, not silently installed or published.
Rollback uses v217 and the previous frontend; retain additive migration data.

**Validation proof (2026-10-20, current release):**
Fetched origin and merged origin/main: already up to date. Both applications
passed `npx tsc --noEmit` and `npm run build` after sync. Earlier matching-source
checks passed 197 backend tests and 122 frontend tests; isolated browser checks
covered panel typography at 1440/768/390, actual diagram autosave lifecycle,
diagram regression, note links and chat. Azure CLI confirmed subscription
`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28` (Alliance Tenant Reporting),
existing backend v217, identity None and existing registry configuration;
Static Web App remains West Europe at its existing hostname.
Dockerfile and lockfile are present; ACR remote build compiles the container
before any revision update. No infrastructure template or policy changes:
Bicep compilation, what-if, provisioning and new RBAC grants are not applicable.
User unavailable for redundant target confirmation; proceed only with the
explicitly requested existing production target documented in the runbook.

**Deployment result (2026-10-20, current release):**
Source `09d9b83c0d7a45affdf1a9b6a9a540c15b65ee0d` was pushed to the
feature branch and main. ACR run `ca6v` built backend v218, digest
`sha256:8e64d3cc96e1e082637b20b62475cc02f4730e71aad8748672288d92d7e48e0f`.
Revision `kh-prod-api-vnet--0000215` is Healthy / RunningAtMaxScale with
100% traffic and provisioning Succeeded. Startup applied
`088_daily_insights.sql`, completed migrations, warmed 8/8 connections and
confirmed all 123 notes already indexed. Live registry-role query returned
no assignments; existing secret-based registry configuration is unchanged.
Static Web Apps production deployment succeeded. Both
https://athena.themicrosoftcloudblog.com and
https://nice-mud-0f780fb03.7.azurestaticapps.net returned HTTP 200 and serve
`/assets/index-CQtaVMu6.js` with SHA-256
`37709d9f3901d929b96aae3d97c39210dcaac201727adae30ef2b31d85664792`,
identical to the validated local production build.
Desktop installer installation/publication and a live Daily Insights import
were not performed as part of this website/backend deployment.

**Previous approval scope:** the validation and deployment result below cover production
release `c235cf8` only. Subsequent chat, Daily Insights, competitor presentation,
mention/link and Spec changes are not deployed under this approval. They require
a separate matching backend/frontend rollout, including additive migration 088.
The desktop 0.1.4 installer was built locally with publishing disabled.

**Current approved release (2026-10-20, panel alignment and CSS cleanup):**
User requested deployment of `c235cf8`. Frontend-only application update to the
existing `kh-prod-web` Static Web App in `rg-knowledge-hub-prod`, subscription
Alliance Tenant Reporting, West Europe. Existing AZCLI/SWA recipe; no resource
provisioning, backend image, migrations, roles, identity or secrets change.
Rollback by redeploying the previous frontend build.

**Validation proof (2026-10-20):**
Fetched origin and merged origin/main (already up to date). Both applications
passed `npx tsc --noEmit`; frontend `npm run build` passed. The completed release
passed 22 browser modes (two screenshot timeouts passed on rerun) and 114 frontend
unit tests. `az account show` confirmed the existing production subscription;
`az staticwebapp show` confirmed the existing West Europe app and default host.
Infrastructure compilation, what-if, Docker build and RBAC changes are not
applicable to this frontend-only static asset release.

**Deployment result (2026-10-20, panel alignment and CSS cleanup):**
Pushed `c235cf8` to the feature branch and main. Static Web Apps production
deployment succeeded. Both https://athena.themicrosoftcloudblog.com and
https://nice-mud-0f780fb03.7.azurestaticapps.net serve
`/assets/index-CuFFl9Tu.js`, with SHA-256 identical to the locally validated
build. Backend image and all infrastructure remain unchanged.

**Current approved release (2026-10-19 14:58 BST, People and dark context menu):**
User explicitly requested deployment of the completed branch through `e733777`.
Deploy the existing backend as v215 (currently v214) and the matching website.
Includes the Tools People page, person mentions, 40 seeded contacts, and the
dark spelling/edit context menu fixes. Startup migrations 085/086 add the people
table, person note links, and idempotent contact data. No infrastructure,
identity, RBAC, secret, subscription or location changes. Existing AZCLI
application-only recipe applies; do not provision or recreate resources.
Rollback to backend v214 and its matching frontend bundle; retain additive
people data rather than deleting production contacts.

**Deployment result (2026-10-19 15:10 BST, People and dark context menu):**
Release `e733777` was pushed to the feature branch and `main`. ACR build `ca6s`
built v215, digest
`sha256:ebb5f06524771b4f8c871923c7286ab7bbeb6871ef74b19e02e0687c6cf19132`.
Revision `kh-prod-api-vnet--0000212` is Healthy / RunningAtMaxScale with 100%
traffic. Startup applied migrations 085/086, completed successfully, and warmed
8/8 database connections. A read-only production query confirmed both migrations
and 40 people with 43 email addresses. API `/health` and `/ready` returned HTTP
200 with `ok` and `ready`. The matching Static Web App production deployment
succeeded; both the custom domain and default domain serve
`/assets/index-DwYbP0z2.js` with SHA-256 identical to the local build. Live
registry role query returned no assignments; the existing secret-based registry
configuration and None identity were unchanged. Existing dependency audit
baseline remains 36 findings (including 1 critical) during the build; no backend
dependency changes were included.

**Current approved release (2026-10-19, Athena chat discovery):** Deploy
branch commits `26e76fa`, `5c77719`, and `37cb21a` to the existing production
Container App and Static Web App. Backend v213 advances to v214. The release
adds automatic retrieval of relevant saved Athena chats, synchronizes stale
note-index project/tag metadata, avoids false Think-note creation intent, and
includes the already-committed project picker and right-click fixes. No schema
migration, infrastructure, identity, role, secret, or dependency changes.
Roll back the backend to v213 and redeploy the prior frontend bundle if
verification fails.

**Deployment result (2026-10-19, Athena chat discovery):** Commits
`26e76fa`, `5c77719`, and `37cb21a` were pushed to the feature branch and
`main` at `0fc8733398997b13651f05c43c9be6f258e0c89e`. ACR build `ca6r`
successfully built `kh-prod-api:v214`, digest
`sha256:2026029ddb04ea88385fed5488cc3fc7fd02744e2b72bbd4634f1548a769eb70`.
Revision `kh-prod-api-vnet--0000211` is Healthy / RunningAtMaxScale with 100%
traffic. Startup completed migrations, warmed 8/8 database connections, and
reindexed 73/118 note bodies with zero failures. The frontend deployment
succeeded; the custom domain loaded Athena's Microsoft sign-in gate and served
`/assets/index-Bp8cUGax.js`, matching the local build. The existing app identity
is `None`; no ACR role assignments or role changes were required. ACR reported
the existing dependency-audit baseline (36 findings, including 1 critical) and
Node 20 engine warnings; no dependency manifests changed.

**Previously deployed release (2026-10-19, Decision Gate shape):** Deploy
`de69b43` from `main` to the existing production Container App and Static Web
App. Backend v212 advances to v213; the frontend adds the red diamond Decision
Gate to the AI-flow palette, key and step-type picker. No migrations,
infrastructure, identity, role or secret changes. Rollback backend to v212
and redeploy the previous frontend bundle.

**Deployment result (2026-10-19):** ACR build `ca6q` built
`kh-prod-api:v213` from `main` commit `de69b430fe95144026a5ad80849a11605205a468`,
digest `sha256:edb02c5cb6f8d61293a1dd2e825ee22a02cf0fc6625f36fd120b8629005ffb0d`.
Revision `kh-prod-api-vnet--0000210` is Healthy / RunningAtMaxScale with 100%
traffic; startup migration completed and 8/8 database connections are ready.
The Static Web App deployment succeeded. Both production domains serve
`/assets/index-DJTk6Gj7.js`, matching the local build.

**Validation:** Both apps passed `npx tsc --noEmit` and production builds.
Backend isolated tests passed 156/156; frontend isolated tests passed 95/95
and 6/6. No infrastructure, role, secret or dependency changes.

**Previous approved release (2026-10-19, past-chat discovery and muted links):**
Deploy commits `6180cc2`, `224b0fb` and `7f7d413`. Backend v211 advances to
v212 (chat sidebar shows Think/mobile chats, server-side chat search, Athena
`search_past_chats` / `read_past_chat` tools); frontend adds muted note-link
styling. No migrations, infrastructure, identity, role or secret changes.
Rollback backend to v211 and redeploy the previous frontend bundle. User
explicitly requested deployment. Validation: backend and web `tsc --noEmit`
pass, backend isolated tests 156/156, frontend 98/98, web build succeeded,
read-only production probes confirmed the target chats rank first.

**Deployment result (2026-10-19):** Pushed to the feature branch and `main`
(`7f7d413`). ACR build of `kh-prod-api:v212` from `#main` succeeded. Revision
`kh-prod-api-vnet--0000209` is Healthy / RunningAtMaxScale and startup logs
show clean sync runs. Frontend deployed to `kh-prod-web` production.

**Previous approved release (2026-10-19, project and content-type organization):**
Deploy commits `1227966` and `2dd4d1d` from this worktree. Backend v210 advances
to v211; deploy the matching frontend to the existing Static Web App. The
additive startup migration 084 organizes projects under IBM, Nelfin and Personal.
Independent Ventures projects are explicitly mapped to Personal; migration
backs up the affected project/tag/junction tables and preserves references to
the retired group. No infrastructure, subscription, identity, role or secret
changes. Rollback backend to v210 and redeploy the previous frontend bundle.
User explicitly requested deployment.

**Deployment result (2026-10-19):** Commits `1227966` and `2dd4d1d` pushed to
the feature branch and `main`. ACR build `ca6n` succeeded for
`kh-prod-api:v211`, digest
`sha256:febfd055fc6165089ae906c2112a96b0f4c37b9a18e615c6a59a78a768be50af`,
from commit `2dd4d1d`. Revision `kh-prod-api-vnet--0000208` is Healthy /
RunningAtMaxScale. Startup applied `084_project_parents.sql`, completed
migrations, and warmed all 8/8 database connections. The frontend deployment
succeeded; production and local build both serve `index-BCW3R0uy.js`. Custom
domain verification reached Athena's expected Microsoft sign-in gate. The ACR
build reported 36 dependency audit findings (1 critical, 21 high), consistent
with the existing dependency baseline; no dependency changes were made.

**Approved release (2026-10-18, watchlists and wiki links):** Deploy the
completed watchlist report, project implications column, reliable draft saving,
wiki links/backlinks and project previews from this worktree. Existing AZCLI
application-only recipe; no infrastructure, identity, role, secret or environment
changes. Existing production v209 advances to v210. Rollback backend: v209.
User explicitly requested push and deployment; no further browser launches.
Additive migrations 082/083 use the existing startup runner.

**Deployment result (2026-10-18 22:34 BST):** Release `8c217ae` pushed to
the feature branch and main. ACR run `ca6m` built v210 successfully from that
commit. Revision `kh-prod-api-vnet--0000207` is Healthy / RunningAtMaxScale
with 100% traffic. Startup migrations completed, 8/8 DB connections are ready,
and note reindex completed with zero failures. Matching SWA production deploy
succeeded; custom-domain bundle `index-CFHuypi-.js` SHA-256 matches the local
release. No browser was launched for deployment verification.

**Current approved release (2026-10-18, use cases on the Plan Board):** User
explicitly requested production deployment without a further permission prompt.
The release includes the Plan Board cards for active use cases, alongside the
existing Use cases UI and backend API. Candidate cases appear in Backlog;
Refining, Spec ready and Handed off cases appear in In Progress. Closed cases
are omitted. Deploy the backend from `main` as v208 (current production image
v207) and publish the matching frontend to the existing Static Web App. The
existing backend startup runner applies additive migration 081 if needed. No
infrastructure, RBAC, secrets, subscription or location changes. Rollback:
backend v207 and the pre-release Static Web App bundle.

**Deployment result (2026-10-18, use cases on the Plan Board):** ACR run `ca6j`
built `kh-prod-api:v208` from commit `9b87c6c`, digest
`sha256:f1d2a4b8d274eebc442266ed8d0eefd54fd094e90d62ca652be4d9bc3cd06777`.
Revision `kh-prod-api-vnet--0000205` is Healthy / RunningAtMaxScale with 100%
traffic. Startup reported migration completion and 8/8 database connections
ready. The matching Static Web Apps deployment succeeded at
`https://nice-mud-0f780fb03.7.azurestaticapps.net`; the custom domain serves
bundle `index-Dl2yXHoj.js`. Production browser verification reached the
Microsoft sign-in gate, so the authenticated Board was not exercised in
production; the same Board/card/detail flow was verified locally. ACR's
`npm ci` reported dependency audit findings (36 total, including 1 critical);
no dependency remediation was included in this release.

**Current approved release (2026-10-16, Discovery Bluesky):** User explicitly
requested deployment of Discovery quick-social posting (`f916e69`, `a0ea525`),
including pending double-headed diagram arrows (`81eeaa9`). Reuse the existing
Alliance Tenant Reporting ACA/ACR/SWA targets. Backend v205 advances to v206;
deploy the matching local frontend. Add only `bluesky-app-password` as an ACA
secret and `BLUESKY_APP_PASSWORD=secretref:bluesky-app-password`. Existing CMS,
blog and Athena storage configuration remains unchanged. No infrastructure,
RBAC or schema changes. Do not publish a live Bluesky post during verification.
Rollback: backend v205 and frontend source `c190ae7`.

**Deployment result (2026-10-16, Discovery Bluesky):** ACR run `ca6g`
built v206 from `main` release `cfaad72`, digest
`sha256:cc10a8d9142ae45d090ba70d0a9929ff2fe7fd90408a02977fbc713a9b3a90a5`.
Revision `kh-prod-api-vnet--0000203` is Healthy / RunningAtMaxScale with
100% traffic; startup migrations completed and 8/8 DB connections are ready.
Bluesky uses `BLUESKY_APP_PASSWORD=secretref:bluesky-app-password`.
Authentication verified as `richardihogan.bsky.social` without publishing.
SWA production deployed successfully; both production domains return HTTP 200,
serve `/assets/index-DrLFqa7G.js` and the byte-matching Bluesky action chunk
`appBootstrap-BOioxC6F.js`. Athena storage remains `khprodr6mgdnys`;
no blog integration or storage configuration was changed.

**Current approved release (2026-10-16, Athena storage migration):** User
explicitly requested immediate migration of Athena data only to the current
subscription and prohibited touching blog content. Target:
`khprodr6mgdnys`, `rg-knowledge-hub-prod`, UK South, subscription
`Alliance Tenant Reporting` (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`),
tenant `740bc3aa-5daf-42f6-939a-b2d007a60d26`.
Only `kb-documents`, `kb-images` and `chat-screens` are copied and SHA-256
verified. New `ATHENA_STORAGE_ACCOUNT_NAME` / `ATHENA_STORAGE_ACCOUNT_KEY`
configuration isolates Athena from unchanged CMS credentials. Source objects,
source keys, `blogcontent`, `images`, blog posts and CMS configuration must not
be changed or deleted. Existing backend v204 advances to v205 using the existing
Azure CLI / ACR deployment runbook; no infrastructure or RBAC changes and no
frontend changes. After cutover, repeat the Athena-only copy for any final
writes, transactionally replace only verified Athena URLs in Athena records,
then update only user-upload search citations. Verify private destination
containers, healthy revision, SHA-256 equality and no old Athena URL references.
Existing signed-link lifetimes are preserved; this is not a general SAS policy
change. Originals remain available for recovery; never rotate their keys.

**Deployment result (2026-10-16, Athena storage migration):** ACR run `ca6f`
built backend v205 from `95e6e22`. Revision `kh-prod-api-vnet--0000202` is
Healthy / RunningAtMaxScale and receives 100% of traffic. Dedicated Athena
environment variables now select `khprodr6mgdnys` and secret reference
`athena-storage-account-key`. CMS/blog environment values and secret references
match the previous v204 revision (comparison normalizes absent/null fields).
No source key, source blob or blog configuration was changed by this migration.
All 302 Athena blobs (552,660,570 bytes) were copied and SHA-256 verified:
119 documents, 160 images and 23 chat screens. The transactional URL migration
replaced 222 distinct Athena URLs, including embedded note images, note history
and chat context, and updated 67 user-upload Search citations. Final verification
confirmed 222 signed file URLs work, anonymous reads return 401, and no old
Athena-container URL references remain in the database or user-upload search
citations. Existing blog paths are deliberately unchanged. Original Athena
copies remain untouched in the source account for recovery; deletion/purge has
not been performed. No frontend deployment or installer update is needed.

**Independent re-verification (2026-10-16):** Re-ran the read-only
`scripts/migrate-athena-storage.mjs verify` against production (secrets from ACA
secret refs, not printed). Exit 0. kb-documents 119/119 (433,818,139 bytes),
kb-images 160/160 (112,339,219 bytes), chat-screens 23/23 (6,503,212 bytes), all
SHA-256 matched; 222 signed downloads OK; anonymous access denied; 0 old search
citations; 0 old Athena DB references; `cmsChanged=false`. Backend
`tsc --noEmit` clean; storage tests 3/3 + 3/3 pass. Live revision
`kh-prod-api-vnet--0000202` (v205) Healthy at 100% traffic.

**Current approved release (2026-10-16):** User requested deployment of the
standard diagram arrow shape, matching 380 px Properties/Athena panels, an IBM
Carbon colour subset, and bold/italic shape and connector descriptions. The
backend validation adds support for saving arrows. Production baseline is
`kh-prod-api:v203`; next backend image is v204. Existing targets and subscription
are unchanged: backend in UK South, SWA in West Europe, subscription Alliance
Tenant Reporting. No provisioning, certificates, secrets, role assignments or
authentication permissions are being changed. Rollback backend:
`cad79107555facr.azurecr.io/kh-prod-api:v203`; frontend source baseline:
`d0ed66c`.

**Deployment result (2026-10-16, diagram enhancements):** commit `c190ae7`
pushed to the feature branch and `main`. ACR run `ca6e` built `kh-prod-api:v204`
from `main`; revision `kh-prod-api-vnet--0000201` is Healthy /
RunningAtMaxScale with 100% traffic. SWA production serves
`/assets/index-GieYvbfW.js` on both `https://athena.themicrosoftcloudblog.com/`
and `https://nice-mud-0f780fb03.7.azurestaticapps.net/`. Note: commits must use
the installed Git for Windows (`C:\Program Files\Git`) so the Vault Radar hook
resolves coreutils `timeout`; the bundled session Git resolves Windows
`TIMEOUT.EXE` and the hook fails as "stale worktree metadata".

**Deployment result (2026-10-16):** ACR run `ca6d` built and pushed
`kh-prod-api:v203` from `main` commit `d0ed66c14fb1ec3de96720f9b6baca38f2fa2355`,
digest `sha256:1e132b3b173191660a3a89bbfec6de2c0dcc02b98c8c3b31249f3754b80ea55f`.
Container App revision `kh-prod-api-vnet--0000200` is Healthy,
RunningAtMaxScale, and receives 100% of traffic. Static Web Apps CLI confirmed
the production deployment to `https://nice-mud-0f780fb03.7.azurestaticapps.net`.

**Deployment result (2026-10-16):** ACR run `ca6c` succeeded for v202
(digest `sha256:0162d50a48c50c06650841b7adb158d77383cd769cd0f3cd8a39a1f60de4f74a`).
Revision `kh-prod-api-vnet--0000199` is Healthy / RunningAtMaxScale with 100%
traffic. Startup logs report migration complete and 8/8 DB connections ready.
SWA production deployment succeeded; the custom domain returns HTTP 200 and
serves `/assets/index-CJ1xhpKh.js`, matching the locally validated build.
The existing unsigned Windows installer is available in
`athena-desktop\release\Athena Setup 0.1.0.exe`. No certificate or permission
changes were made during this deployment.

**Live baseline:** Backend `kh-prod-api:v200` was running on revision
`kh-prod-api-vnet--0000197` in the existing production subscription when this
release was validated. No infrastructure, secret or role changes are planned.

**Validated release:** commits `c052399` and `f6cd8e5` are pushed to the feature
branch and `main`. Backend image `kh-prod-api:v201` has been built from `main`
and is ready for deployment. The release adds discovery sources and scoring
updates, changes podcast preparation to a conversational response, and includes
migration 078. Rollback: `cad79107555facr.azurecr.io/kh-prod-api:v200`.

**Deployment:** AI flow / governance diagram type (`d5e6ea0`) deployed
2026-10-15. Backend `kh-prod-api:v198` and matching frontend are live on the
existing production resources. No infrastructure, database schema, migration,
subscription, region, secret or role changes. Rollback: backend v197 and the
prior production frontend bundle.

**Deployment:** Podcast preparation timeout fix. Existing ACA and ACR; frontend
unchanged.

## 1. Scope

Approved 2026-10-15 at 10:39 BST: deploy podcast timeout fix `ed56adb`.
Only the background final brief request gets a six-minute timeout; interactive
requests retain their existing limits. Existing backend v196 advances to v197
after a successful ACR build. No frontend, migration, infrastructure, role,
secret, environment or authentication changes. Rollback: backend v196.

Approved 2026-10-14 at 20:15 BST: deploy nested diagram navigation `dbd3b11`
and recoverable canvas deletion `2a1f9bc`. Backend v194 advances to v195 after
ACR build success, then the matching frontend is published. Additive migration
076 adds `canvases.deleted_at` and filtered indexes through the existing startup
migration runner. Existing canvases remain active; future deletes become
recoverable until an explicit permanent delete. No infrastructure, role, secret,
environment or authentication changes. Rollback: backend v194 and frontend
bundle `index-CFjIrh7X.js`; additive nullable column and indexes remain.

Approved 2026-10-14 at 19:19 BST: deploy application `947d57b` to the existing
production Static Web App. Automatic curved bridges on connector and standalone
line crossings, matching SVG/PNG rendering and native draw.io arc configuration.
No backend, migration, infrastructure, environment, role or secret changes.
Rollback frontend: source `cdca5cb`, bundle `index-DyU2VQXo.js`.

Approved 2026-10-14 at 16:56 BST: deploy application `c00598e` with pending
fixes `2390775` and `3a32810`. Backend v193 advances to v194 after ACR build
success, then matching frontend. Additive migration 075 creates drill-down
associations through the existing startup runner; Dockerfile explicitly copies
all source migrations into dist. No infrastructure, role, secret or environment
changes. Rollback: backend v193 and frontend source `f527559`; migration remains.

Correction 2026-10-14 following the user's report that dragging Sparks did not
work: make the whole loose card draggable, not just the grip. Preserve control
clicks, editing and the accessible chooser. Publish the corrected frontend as
remediation of the 12:13 deployment. No backend, infrastructure, migrations,
configuration, secrets or role changes. Rollback frontend source `18905c5`.

Approved 2026-10-14 at 12:13 BST: deploy application `fb996e8` including
pending Think pop-out `dda9779`. Read article arguments before Spark creation
and grouping, preserve later reasoning in chat page reads, and enable loose
Spark drag-to-theme. Existing production resources only; no new infrastructure,
migrations, roles, secrets or environment changes. Backend v192 advances to
v193 after ACR build success; matching frontend follows.
Rollback: backend v192 and frontend source `321e9f6`.

Approved 2026-10-14: merge, push and deploy the Discover Spark change and pending
application commit `84508f2`. Spark uses the article title/synopsis, source and tags
without a writing input. Include additive migration 074 (`day_checkins`,
`tasks.reschedule_count`) via the existing startup migration runner. Backend
advances from v191 to v192 after a successful ACR build; matching frontend follows.
Existing subscription Alliance Tenant Reporting and existing resource locations
are retained. No infrastructure, role, secret or environment changes.
Rollback: backend v191 and frontend source `2f1af56`; additive migration remains.

Approved 2026-10-12 at 11:53 BST: deploy application `9e29ec9`.
Separate rank from metadata/title flow; keep mobile titles full-width and
increase title size slightly. Existing SWA only; backend/ranking unchanged.
No infrastructure, environment, secret, role or migration changes.
Remote main `f7c1dda` integrated. Rollback application `75a5fbc`.

Approved 2026-10-12 at 11:44 BST: deploy application `75a5fbc`.
Discovery shows its actual weighted rank with a larger number and readable label.
Ranking logic is unchanged. Existing production SWA only; no backend,
infrastructure, environment, secrets, RBAC or migration changes.
Remote main `0ccbe9f` integrated. Rollback frontend application `2f49519`.

Approved 2026-10-12 at 11:17 BST: deploy application `2f49519`. Divider width
comes from diagram content bounds, not viewport or notes columns, in canvas
and exports. Existing production SWA only; no backend/configuration changes.
Remote main `7d55877` integrated. Rollback frontend application `f27219c`.

Approved 2026-10-12 at 11:09 BST: deploy `f27219c` to the existing production
Static Web App. Subtle dashed divider above Notes on canvas and exports.
No backend, migration, infrastructure, environment, secret or role changes.
Remote main `7b58080` is integrated. Rollback frontend source `2e1af96`.

Approved 2026-10-12 at 10:26 BST: deploy current application source `2e1af96`,
including `a7713ea` (borderless footnotes) and `2e1af96` (semantic text callouts).
Remote main `47e559a` is integrated; no newer remote commits were found.
Use existing ACA/ACR/SWA resources in Alliance Tenant Reporting.
No new migrations, infrastructure, secrets, environment, permissions or auth changes.
Rollback: backend `cad79107555facr.azurecr.io/kh-prod-api:v179` and
frontend source `47e559a`. The subscription confirmation prompt returned
an instruction to proceed autonomously; retain the established production target.

User-directed correction 2026-10-10 at 09:13 BST: restore popup sign-in
and renewal instead of navigating the whole page. Preserve the early MSAL
callback bridge so the popup returns its response without bootstrapping
another sign-in. Set the returned active account, clear session expiration
only on success, share concurrent interactive requests, and keep drafts/chat
mounted. Deploy the frontend correction to the existing production SWA.
No backend, infrastructure, secret, role or environment changes.
Rollback: frontend application source `93079cd`.

Approved 2026-10-10 at 09:02 BST: redeploy the latest frontend from
`93079cd` to the existing production Static Web App. Remote main fetched
and already integrated. No backend, infrastructure, secrets, permissions
or environment changes.

Approved 2026-10-10 at 08:44 BST: frontend-only login recovery. Replace the
reauthentication popup that opened a second sign-in window with same-tab MSAL
redirect renewal. Preserve sessionStorage chat drafts and the `/signin`
callback bridge. Backend v176 remains unchanged; no infrastructure, secrets,
permissions or environment changes. Rollback: prior SWA bundle from `72d5aad`.

Approved 2026-10-09 at 22:33 BST: deploy current branch `877c4d8`
to existing production targets. Backend v176 and matching full frontend.
No new migrations, infrastructure, secrets, environment, roles or auth changes.
Rollback: backend v175 and frontend source `5225de7` (release record `863830a`).

Approved 2026-10-09 at 21:07 BST: deploy latest main `5225de7` before
implementing connector-label font controls. Backend v175 and matching frontend.
Existing resources/configuration only; no IaC, secrets, roles or auth changes.
Rollback: backend v174 and frontend source `d30a2e2`.

Approved 2026-10-09 at 08:24 BST: deploy, merge and push commits `2656a76`
and `310536b`. Deploy backend v174 then the matching full frontend release.
Use existing production resources and registry credentials. No migrations,
data repair, infrastructure, secret, environment, authentication or role changes.
Rollback: backend v173 and frontend source `bbadbde`.

Approved on 2026-10-08 at 21:42 BST: deploy correction `6950018` to the
existing production targets. Reject unavailable project repository defaults,
disable publishing until folder access succeeds, show actionable API errors,
and replace KH icons with cache-busted Athena artwork.
Backend advances from v172 to v173; frontend follows. No data writes,
new migrations, infrastructure, credentials, environment or role changes.
Rollback: backend v172 and frontend source `b14f62a`.

Approved on 2026-10-08: deploy the GitHub note publication changes in this
workspace. Publish to the chosen writable repository and path, preserving
Think as the master and suppressing duplicate GitHub document context.
Apply additive migration 061 through the existing backend startup runner.
Backend advances from v171 to v172; deploy it before the matching frontend.
No infrastructure, secrets, environment, RBAC or authentication changes.
Rollback: backend v171 and frontend source `64307d2`; migration 061 remains.

Validation for this release (2026-10-08 21:15 BST):
- Backend and frontend `npx tsc --noEmit` and production builds passed.
- Publishing/history/Markdown/project-context tests passed (13 tests).
- Backend publishing files passed the existing ESLint rules.
- Publishing browser fixture passed at 1440 and 390, including repository and
  nested folder selection, failed pushes, autosave and external conflict review.
- Existing history and navigation browser fixtures passed.
- Azure target verified: `Alliance Tenant Reporting`, existing Container App
  `kh-prod-api-vnet` currently v171, SWA `kh-prod-web`.
- Existing Dockerfile copies all migrations; dependency lockfile is updated.
- No infrastructure template or role modifications; provisioning/what-if N/A.
- ACR remote Docker build must succeed before changing the production image.
- `git diff --check` passed; remote main fetched with no newer commits.

Approved by the user on 2026-10-08: deploy all undeployed application code
from the current feature branch, not another isolated/cherry-picked release.
Include Think-only bounded recovery history (`ddb3a66`) and migration 060,
the Markdown handoff fix (`1a899a2`), and the new notes-list Refresh control.
Preserve the deployed authentication callback and IMAGINE brief features.
No changes to infrastructure, secrets, permissions, environment or existing
note bodies. Backend image advances from v170 to v171; deploy backend before
the matching full frontend build. Rollback baseline: backend v170 and frontend
tag `imagine-demo-brief-2026-10-08`. Migration 060 is additive and remains on rollback.

Previous release record:

Current deployment (2026-10-08 12:08 BST): isolated release `412ba5c`, based on
deployed auth-only `aa4f208` plus IMAGINE brief feature `c1bd9be`, with conflicts
resolved to retain the production note editor (no history changes).
Deploy backend v170 and `.imagine-brief-release/knowledge-hub-web/dist`.
No migration 060, note recovery history, infrastructure, secrets, RBAC or
environment changes are included. Preserve the callback/bootstrap auth fix.
Release source is published under `imagine-demo-brief-2026-10-08`.
Rollback: backend v169; frontend tag `auth-callback-hotfix-2026-10-08`.

Previous deployment (2026-10-08 11:29 BST): frontend-only authentication hotfix.
Release `aa4f208` uses deployed baseline `616f895` plus only the callback/bootstrap
production files from fix `1eb6bb2`. Do not deploy Think history (`ddb3a66`),
backend changes, migration 060, or any infrastructure/configuration changes.
Backend stays v169. Deploy only `.auth-hotfix-release/knowledge-hub-web/dist`.
The prior scope and evidence below remain as the previous release record.

Deploy session-expired messaging with user-initiated Microsoft popup renewal,
Think Copy note (including unsaved edits), and connection-only checks every
15 minutes. Apply migration 059 through the existing startup runner: content
version view and durable assessment checkpoints, baselining existing content
without AI backfill or re-indexing.
Fetch and integrate remote main before merging, pushing and deploying.
No infrastructure or credential changes are required.
Retain the current Build credentials/configuration:

- Backend: Azure Container App `kh-prod-api-vnet`
- Frontend: Azure Static Web App `kh-prod-web`
- Resource group: `rg-knowledge-hub-prod`
- Subscription: `Alliance Tenant Reporting`

This is a MODIFY deployment of existing resources. No infrastructure will be created or deleted.

## 2. Architecture

| Component | Source | Azure target | Deployment method |
|---|---|---|---|
| Backend API | `knowledge-hub-backend` | Azure Container Apps | ACR remote build, then Container App image update |
| Frontend | `knowledge-hub-web` | Azure Static Web Apps | Local production build, then SWA CLI deployment |
| Database schema | Backend migrations | Existing PostgreSQL database | Existing backend startup migration runner |

## 3. Recipe

**Type:** AZCLI/manual existing-resource deployment

The repository's established production runbook is authoritative:

1. Confirm Azure subscription.
2. Type-check and build backend and frontend.
3. Read the currently deployed backend image tag and increment it.
4. Build the backend image in ACR from the pushed Git branch.
5. Update the Container App to the new image.
6. Verify the new revision is healthy and inspect startup logs for migration/configuration failures.
7. Obtain the Static Web App deployment token without printing or persisting it.
8. Deploy `knowledge-hub-web/dist` to the production Static Web App.
9. Verify the production root route and published asset are available.

## 4. Security and Safety

- Do not print, persist, or commit the Static Web App deployment token.
- Do not place secrets in source code or plain environment variables.
- Do not delete or recreate production resources.
- Do not change subscriptions other than selecting the established production subscription.
- Use the existing managed deployment configuration and resource names.

## 5. Validation Requirements

All validation checks pass:
- Azure CLI/authentication and existing ACA/ACR/SWA resource reads passed.
- No IaC changes: Bicep compilation, template validation, what-if and static
  role changes are not applicable to this existing-resource image/content update.
- Dockerfile/lockfile build context verified; ACR build must pass before image update.
- Both app typechecks/builds, browser fixture typecheck and isolated regressions passed.

- `knowledge-hub-backend`: `tsc --noEmit` and `npm run build`
- `knowledge-hub-web`: `tsc --noEmit` and `npm run build`
- Confirm branch changes are pushed before ACR remote build.
- Confirm the new Container App revision reports healthy/running.
- Confirm backend startup logs contain no migration/configuration errors.
- Confirm the Static Web App production deployment succeeds.
- Confirm `https://athena.themicrosoftcloudblog.com/` responds after deployment.

## 6. Rollback

- Backend: update the Container App image back to the previously recorded image tag.
- Frontend: redeploy the prior known-good build/commit if verification fails.

## 7. Validation Proof

### Settings modals — 2026-10-24T12:28:57Z (Validated)

- `git fetch origin` and `git merge origin/main --no-edit` confirm current
  main at `c0723c7`; `git diff --check` passed.
- Both application `npm run typecheck` checks passed. Backend source is
  unchanged; reuse its preceding 513/513 release-suite result and v244 image.
- Frontend `npm run lint:check` passed: 23 existing violations versus a
  baseline of 41; no new lint violations.
- Frontend `npm run build` passed; entry `/assets/index-CNhs-zK4.js`.
- Frontend `npm run test:isolated` passed once: 213/213 main tests and all
  additional groups (6, 3, 2, 6 and 3). Navigation regressions cover settings
  route classification, exact background state preservation and direct links.
- Azure CLI confirms the established Alliance Tenant Reporting subscription
  and existing `kh-prod-web` in West Europe. No infrastructure, credentials,
  RBAC, schema or dependency changes. No browser was launched.
- Build/test logs: session files/settings-modals-{build,tests}.log.

### Athena conversational pacing — 2026-10-24 (Validated)

- `git fetch origin` and `git merge origin/main --no-edit` passed; main was
  current at `71d4a1e` before release. Commit `be82a8a` was pushed to the
  feature branch and main.
- Azure CLI authenticated to Alliance Tenant Reporting
  (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`); production ACA is on v243 and
  the next backend image tag, v244, is unused.
- Backend `npm run typecheck`, `npm run build`, changed-source ESLint and
  `git diff --check` passed.
- Frontend `npx --no-install tsc --noEmit` and `npm run build` passed.
  The isolated frontend suite passed (208/208 in its main group; additional
  groups also passed) in the release run.
- The backend `npm run test:isolated` suite passed 513/513. Dialogue and
  focused-context regressions passed 45/45 after fixing referenced-material
  retrieval during exploratory turns.
- Dockerfile and lockfile were reviewed; the Docker build copies all numbered
  SQL migrations into the production image. Migration 098 is exact-match and
  transactional under the existing startup migration runner.
- No frontend source, dependencies, infrastructure or IAM changed. No Bicep,
  what-if, provisioning, policy or RBAC validation applies to this release.

### People and dark context menu — 2026-10-19 15:03 BST (Validated)

- `git fetch origin --quiet` and `git merge origin/main --no-edit` succeeded;
  the branch through `e733777` already includes current main `338a1c5`.
- Azure CLI authenticated in Alliance Tenant Reporting
  (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`); existing resource group is
  Succeeded in uksouth. Existing ACA/registry/SWA reads succeeded.
- Backend `npx tsc --noEmit`, `npm run build`, and isolated suite succeeded:
  163/163 tests, including contact seed reruns, deduplication and alias lookups.
- Frontend `npx tsc --noEmit`, `npm run build`, and isolated suites succeeded:
  99/99 and 6/6 tests. Entry asset is `/assets/index-DwYbP0z2.js`.
- Dockerfile copies all numbered SQL migrations into the image. Remote ACR
  build must succeed before updating the running backend. No local server was
  started against the production database.
- No IaC, identity or RBAC changes: compilation, what-if and provisioning
  policy checks are not applicable to this existing-resource image/content
  update. ACA identity remains None with its existing registry secret reference;
  managed-identity AcrPull propagation does not apply.

### Athena chat discovery — 2026-10-19 12:30 BST (Validated and deployed)

- `git merge --no-edit origin/main` completed with no changes; commit
  `37cb21a` contains the retrieval fix and regression tests. It is on top of
  branch commits `26e76fa` and `5c77719`.
- Backend: `npx tsc --noEmit`, `npm run build`, and
  `npm run test:isolated` passed; 156/156 isolated tests passed.
- Frontend: `npx tsc --noEmit`, `npm run build`, and
  `npm run test:isolated` passed; isolated test groups passed 97/97 and 6/6.
- Focused frontend ESLint and `git diff --check` passed. A read-only production
  chat search ranked “Local document indexing status” first and returned the
  delegation/acceptance gate exchange.
- Production baseline confirmed as backend v213, revision
  `kh-prod-api-vnet--0000210`; Static Web App target is `kh-prod-web`
  (`nice-mud-0f780fb03.7.azurestaticapps.net`). Infrastructure and static role
  verification are not applicable; no infrastructure or RBAC files changed.
- ACR build `ca6r` produced v214 with digest
  `sha256:2026029ddb04ea88385fed5488cc3fc7fd02744e2b72bbd4634f1548a769eb70`.
  Revision `kh-prod-api-vnet--0000211` is Healthy / RunningAtMaxScale at 100%
  traffic. Startup migrations completed, 8/8 database connections are ready,
  and note reindexing completed with zero failures.
- Static Web Apps production deployment succeeded. The production custom
  domain loaded the sign-in gate and served `/assets/index-Bp8cUGax.js`, the
  same asset name as the locally validated build. Live ACR role verification
  found no role assignments; the Container App identity type is `None`.

### Decision Gate shape — 2026-10-19 (Validated and deployed)

- Commit `de69b430fe95144026a5ad80849a11605205a468` is on both the feature
  branch and `main`.
- Backend and web `npx tsc --noEmit` passed; both production builds succeeded.
- Backend isolated tests: 156/156 passed. Frontend isolated tests: 95/95 and
  6/6 passed.
- No IaC, identity, RBAC, secret or dependency changes; infrastructure and
  role validation is not applicable to this application-only release.
- ACR build `ca6q` succeeded for backend v213. Revision
  `kh-prod-api-vnet--0000210` is Healthy / RunningAtMaxScale with 100% traffic;
  startup migration completed and 8/8 database connections are ready.
- Both production domains serve the matching frontend bundle
  `/assets/index-DJTk6Gj7.js`.

### Project and content-type organization — 2026-10-19 09:30 BST (Validated)

- Azure CLI authenticated as the expected account in Alliance Tenant Reporting
  (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`). Production ACA image confirmed as
  `kh-prod-api:v210`; ACR and Static Web App targets confirmed.
- Both projects: `npx tsc --noEmit` and `npm run build` passed.
- Backend `npm run test:isolated`: 156/156 passed, including migration 084 tests.
  Frontend isolated suite: 92/92 and 6/6 passed.
- `git diff --check` passed. Docker is unavailable locally; the remote ACR build
  is required to pass before the backend image is updated.
- No IaC, identity or RBAC changes; Bicep/what-if/static role validation is not
  applicable to this existing application-only release.

### Watchlists and wiki links — 2026-10-18 22:28 BST

- Fetched and merged origin/main: already up to date.
- Both applications: TypeScript no-emit and production builds passed.
- Backend isolated suite: 146/146 passed. Frontend: 84/84 plus 6/6 passed.
- Frontend lint non-regression passed. Backend new lint violations corrected;
  final non-regression check gates push.
- Azure read-only checks confirmed existing Alliance Tenant Reporting targets:
  ACA v209 in UK South, ACR Succeeded, SWA in West Europe. Existing registry
  password-secret connection retained; no managed-identity RBAC changes.
- Dockerfile and lockfile inspected; existing migration copies retained.
  Successful remote ACR build gates container image update. Infrastructure
  compilation/what-if is not applicable to this application-only update.
- Browser suite was stopped at the owner's request and is not claimed passed.

### Use cases on Plan Board — 2026-10-18 16:46 BST (Validated and deployed)

- `git fetch origin` and merge of `origin/main`: already up to date. Azure CLI
  selected `Alliance Tenant Reporting` (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`);
  current backend image is `kh-prod-api:v207`. Existing ACR and production SWA
  were confirmed.
- Backend: `npx tsc --noEmit`, `npm run build`, and `npm run test:isolated`
  passed (126/126 tests).
- Frontend: `npm run typecheck`, `npm run build`, and `npm run test:isolated`
  passed (83 + 6 tests).
- Local browser verification confirmed Candidate appears in Backlog, Spec ready
  appears in In Progress, and each card opens the existing use-case detail
  panel. The temporary test use case was deleted and its absence confirmed.
- No IaC, role, secret or environment changes. `knowledge-hub-backend/Dockerfile`
  and lockfiles are unchanged; the backend image is built from the pushed `main`
  source. Migration 081 is additive and runs through the existing startup path.
- ACR run `ca6j` succeeded; v208 revision `kh-prod-api-vnet--0000205` is
  Healthy / RunningAtMaxScale with 100% traffic. Startup migration completed,
  8/8 database connections are ready, and the matching Static Web Apps deploy
  succeeded. The unauthenticated production browser reached Microsoft sign-in
  and loaded the deployed bundle; full authenticated UI validation was not
  possible in that browser session.
- ACR `npm ci` reported 36 dependency audit findings, including 1 critical;
  dependency remediation was left out of scope.

### Discovery Bluesky deployment - 2026-10-16 16:57 BST

- Fetched and merged `origin/main`: already up to date.
- Both projects: `npx tsc --noEmit` and `npm run build` passed.
- Backend Bluesky and social draft tests: 9/9 passed, no live social writes.
- Azure CLI authenticated in Alliance Tenant Reporting; existing ACA v205,
  ACR Succeeded and SWA production hostname confirmed.
- Dockerfile and committed package lock verified; successful remote ACR build
  gates the image update. Existing password-secret registry connection retained.
- No IaC, provisioning, location, policy or RBAC changes: template compilation,
  what-if and managed-identity role propagation checks are not applicable.
- Bluesky credential is read from ignored local configuration into process
  memory and stored only as an ACA secret; no credential value recorded here.

### Athena-only storage isolation — 2026-10-16 13:32 BST

- `az account show`: confirmed subscription
  `c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28` and tenant
  `740bc3aa-5daf-42f6-939a-b2d007a60d26`; target account resource ID is
  inside `rg-knowledge-hub-prod` in that subscription.
- Destination account: public blob access disabled, HTTPS-only, TLS 1.2.
  Destination keys were read into process memory only; no role changes.
- Read-only source inventory, strictly limited to Athena containers:
  `kb-documents`: 119 blobs / 433,818,139 bytes; `kb-images`: 160 /
  112,339,219 bytes; `chat-screens`: 23 / 6,503,212 bytes.
- `node --import tsx/esm scripts/migrate-athena-storage.mjs inventory`
  identified Athena-only URL references in reviewed Athena tables. CMS
  metadata contains blog paths and is excluded by the container allowlist.
- `node --import tsx/esm --test scripts/athena-storage.test.ts
  scripts/athena-storage-migration.test.mjs`: 6/6 passed, including no CMS
  credential fallback and unchanged blog/other-account URLs.
- `npx tsc --noEmit` passed in both applications. Backend `npm run build`
  passed. Dockerfile/package-lock unchanged; ACR builds the same validated
  application using the established GitHub source build.
- `git fetch origin`: no incoming changes. `git diff --check`: passed.
- Bicep/what-if/provisioning/RBAC validation not applicable: existing
  resources and registry permissions are unchanged. Only the Athena-specific
  secret and environment variables are added. Cutover remains gated on
  copying and verifying Athena blobs.

### Standard diagram enhancements — 2026-10-16

- `git fetch origin` and `git merge --ff-only origin/main`: up to date at
  `d0ed66c`; no remote changes to merge.
- Azure CLI confirmed the signed-in user is
  `Richard.i.Hogan@ibmalliance.onmicrosoft.com` in `Alliance Tenant Reporting`
  (`740bc3aa-5daf-42f6-939a-b2d007a60d26`). Existing targets confirmed:
  `kh-prod-api-vnet` on v203 / revision `kh-prod-api-vnet--0000200` with
  100% traffic, ACR `cad79107555facr`, and SWA `kh-prod-web`.
- Frontend and backend `npx tsc --noEmit`, `npm run build`: passed.
- Targeted diagram browser-fixture typecheck: passed. The broader test-fixture
  typecheck still reports existing errors in data-reliability, navigation and
  Today fixtures outside this change.
- Diagram browser appearance/save/reopen checks passed at 1440 px and 390 px:
  equal panel widths; named IBM colour selection; bold/italic formatting and
  preview; SVG/footnote formatting; persisted descriptions and no horizontal
  overflow. The general browser runner reaches an unrelated note-editor test
  failure (`useNavigate()` outside a Router) after these checks.
- Diagram geometry 32/32, draw.io 6/6, annotations 13/13, backend diagram
  validation 34/34, description/palette 6/6, and theme 3/3 passed.
- No infrastructure or RBAC changes: IaC compilation, what-if, provisioning
  and role-assignment validation are not applicable. No new permissions,
  secrets, migrations or database schema changes.

### Podcast research source mix — 2026-10-16

- `d0ed66c14fb1ec3de96720f9b6baca38f2fa2355` was the current `main` source.
- Backend and frontend `npx tsc --noEmit` and `npm run build`: passed.
- `node --import tsx/esm --test scripts/podcast-prep.test.ts`: 18 passed,
  0 failed.
- Azure CLI identity and the `Alliance Tenant Reporting` subscription were
  verified before deployment. The production baseline was backend v202.
- ACR run `ca6d` built and pushed v203 from `main`; the Container App revision
  became Healthy / RunningAtMaxScale with 100% traffic.
- Static Web Apps CLI confirmed successful production deployment. No
  infrastructure, migration, secret, role or authentication changes.

### Athena Desktop integration — 2026-10-16

- `git fetch origin; git merge --no-edit origin/main`: already up to date;
  application source `3419a9f`.
- Web `npx tsc --noEmit` and `npm run build`: passed.
- Backend `npx tsc --noEmit` and `npm run build`: passed.
- `node scripts\run-isolated-tests.mjs`: 134 passed, 0 failed.
- `node scripts\run-isolated-tests.mjs --frontend`: 63 passed, 0 failed.
- Desktop `npm test`: TypeScript build passed; 9 tests passed, 0 failed.
- Azure CLI authentication and existing target reads succeeded against the
  approved subscription; current backend is v201. Existing ACR uses a
  password-secret registry connection, so no new managed identity/RBAC gate is
  needed.
- Dockerfile and npm lockfile checked; remote ACR build will compile the exact
  pushed `main` source before any production revision is updated.
- No infrastructure/IaC changes are included: template compilation, what-if and
  provisioning policy checks are not applicable to this application-only update.
- `Get-AuthenticodeSignature` on `Athena Setup 0.1.0.exe`: `NotSigned`.

Validated 2026-10-16 for podcast/discovery release `c052399` / `f6cd8e5`:

- `git fetch origin` and `git merge --ff-only origin/main`: up to date.
- Backend and frontend `npx tsc --noEmit` and `npm run build`: passed.
- `node scripts/run-isolated-tests.mjs`: 125 passed, 0 failed.
- Azure CLI authentication and production ACA/ACR/SWA reads passed in
  `Alliance Tenant Reporting`; current backend baseline was v200 on revision
  `kh-prod-api-vnet--0000197`.
- ACR run `ca6b` successfully built and pushed `kh-prod-api:v201` from main
  commit `f6cd8e59655aeff9ee5ac6b99effeda6d0fa5ed2`, digest
  `sha256:9fdf5388f5afa928a2fec403f986a2457f52720a9fd80495f7d4ae0e1a25e3e9`.
  The Docker build copied source migrations into the image.
- Browser automation was unavailable because this host has no configured
  Chromium executable (`TODAY_BROWSER_PATH`). The full browser-fixture
  TypeScript check also reports existing type errors in unrelated
  data-reliability, navigation and Today fixtures; the production frontend
  typecheck/build and isolated regression suite passed.

Deployed 2026-10-15 for Microsoft-focused podcast preparation:

- Application `18fb98f` and validation record `c0cb258` pushed to main and
  the feature branch before the remote build.
- ACR run `ca69` succeeded from main for `kh-prod-api:v199`, digest
  `sha256:2dee8726c9cd89cc88e683fb771d3ad0557f9d24bbbe4b0c4aba6710eff1a805`.
- ACA revision `kh-prod-api-vnet--0000196` is Healthy, RunningAtMaxScale,
  the latest ready revision, and receives 100% of production traffic.
- Startup logs confirm migration completion and database pool pre-warm (8/8).
  No startup migration or configuration errors were reported.
- Frontend unchanged at `https://athena.themicrosoftcloudblog.com/`.
- Existing saved podcast briefs are unchanged; regeneration uses the new rules.

Validated 2026-10-15 for Microsoft-focused podcast preparation `18fb98f`:

- `git fetch origin` and `git merge origin/main`: already up to date.
- Backend `npx tsc --noEmit` and `npm run build`: passed.
- Frontend `npx tsc --noEmit`: passed; no frontend deployment required.
- Backend isolated suite passed 117/117 before this deployment.
- Azure CLI authentication and existing Container App reads passed in
  subscription `c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`.
- Current image v198, ready revision `kh-prod-api-vnet--0000195`; next tag v199.
- Dockerfile and package lock verified. ACR remote build must succeed before
  switching the production image. Registry uses existing secret-based
  authentication, not managed identity; no AcrPull propagation change needed.
- No IaC, policy, role, database or configuration changes; template compilation,
  what-if and infrastructure provisioning are not applicable.

Deployed 2026-10-15 following the user's request:

- Release `d5e6ea0` and its validation record `e46de14` are on the feature
  branch and `main`.
- ACR run `ca68` succeeded from `main`: `kh-prod-api:v198`, digest
  `sha256:86c996c3bd94b3ec8a318ed85a023b56b67d9e0e2d53ee27c61b400a424cabc4`.
- ACA revision `kh-prod-api-vnet--0000195` is Healthy,
  RunningAtMaxScale and receives 100% of production traffic. Startup logs
  confirm migration completion and database pool pre-warm (8/8).
- The startup sync also reported GitLab API 401 errors for commits, merge
  requests, issues and pipelines. This did not affect readiness; investigate
  the existing GitLab connection separately if those syncs are expected.
- Static Web Apps CLI reported successful production deployment to
  `https://nice-mud-0f780fb03.7.azurestaticapps.net`. The custom-domain Think
  route loads the Athena sign-in page. Production asset
  `DiagramEditor-CjKcy2HK.js` returns HTTP 200 and has SHA-256
  `604d397d68dfd9499966b63982eb50a5d87a7c7d2b06d0be31e8ab80688a924a`,
  matching the local production build exactly.

Validated 2026-10-15 for AI flow / governance diagram release `d5e6ea0`:

- `git fetch origin` and `git merge origin/main`: up to date. Release commit
  pushed to `richardichogan-link-think-chat-projects` and `main`.
- Backend `npx tsc --noEmit` and `npm run build` passed; isolated suite passed
  116/116.
- Frontend `npx tsc --noEmit` and `npm run build` passed; isolated suite passed
  63/63; lint non-regression passed (25 existing violations, baseline 41).
- AI flow browser checks and diagram theme, properties, drill-down and line-jump
  browser checks passed at 1440px and 390px.
- No database migration or infrastructure change is included. Existing
  Container App, ACR and Static Web App are reused.
- Azure CLI confirms the existing `Alliance Tenant Reporting` subscription,
  Container Apps in UK South, and Static Web Apps resource in West Europe.
  Azure MCP subscription/resource-group reads were unavailable because the
  MCP credential is authenticated to a different tenant; Azure CLI auth and
  target reads succeeded.
- Live backend image is v197 on revision `kh-prod-api-vnet--0000194`; v198 is
  the next image tag. Build the backend from the pushed `main` branch and
  update only after the ACR build succeeds.

Deployed 2026-10-15 following the 10:39 BST request:

- Fix `ed56adb` and validation record `292bf27` pushed to main and feature branch.
- ACR run `ca67` succeeded: `kh-prod-api:v197`, digest
  `sha256:d94895f4767f605b74a9c6a538e386f13a925491196c101f7bdacc752ef4b027`.
- ACA revision `kh-prod-api-vnet--0000194` reports Healthy,
  RunningAtMaxScale and 100% production traffic.
- New-revision startup logs confirm migration completion, database pool
  pre-warm 8/8 and scheduler startup without migration/configuration errors.
- Frontend, infrastructure, registry credentials and roles remain unchanged.
- Application: https://athena.themicrosoftcloudblog.com/
- Successful brief generation has not yet been observed; this deployment
  removes the confirmed 100-second timeout from the background brief call.

Validated 2026-10-15 after the 10:39 BST request:

- `git fetch origin` and `git merge origin/main`: already up to date; timeout
  fix `ed56adb` is present. Unrelated `.impeccable/` remains untouched.
- Both applications: `npx tsc --noEmit` passed. Backend `npm run build` passed.
- `node scripts\run-isolated-tests.mjs` passed with exit code 0.
- Azure authentication confirms Alliance Tenant Reporting,
  `c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`; existing target remains UK South.
- Live ACA configuration is Succeeded on v196, revision 0000193, with latest
  revision receiving 100% traffic. Existing ACR secret-based authentication is
  unchanged; no managed identity or new RBAC propagation gate applies.
- Dockerfile and package-lock.json verified. ACR has v196/v195/v194; v197 is
  the next release. ACR remote build must succeed before the image update.
- Existing-resource backend image update only: IaC/template/policy changes and
  frontend publication are not applicable.

Deployed 2026-10-14 following the 20:15 BST request:

- Application `2a1f9bc`, nested navigation `dbd3b11` and validation record
  `7ce1f70` pushed to main and the feature branch.
- ACR run `ca65` succeeded from Git source `7ce1f70`: image `kh-prod-api:v195`,
  digest `sha256:9337237e219e13cd243556732b35c093439787b38e325ad9c530148c9139c0be`.
- ACA revision `kh-prod-api-vnet--0000192` is active, Healthy /
  RunningAtMaxScale / Provisioned and latest ready, receiving 100% traffic.
- Startup logs confirm `apply 076_canvas_recycle_bin.sql`, migration completion
  and database pool pre-warm (8/8). Initial revision check used an incorrect
  CLI argument; revision listing confirmed the deployment was healthy.
- Matching SWA production deployment succeeded. Both production `/think`
  hosts return HTTP 200 and serve `/assets/index-CmEviuh1.js`, SHA-256
  `3a49ebc0955290d1dd5b0701c785e9963c7c3f9d4984d99a6b8b9e11bfbb1141`,
  exactly matching the synced local production bundle.
- No infrastructure, role, environment, authentication or secret changes.
- Live application: https://athena.themicrosoftcloudblog.com/think

Validated 2026-10-14 following the 20:15 BST deployment request:

- `git fetch origin` / `git merge origin/main`: already up to date at application
  source `2a1f9bc`; only unrelated `.impeccable/` remains untracked.
- Both applications: `npx tsc --noEmit` and production builds passed after sync.
- Frontend isolated suite: 53 passed. Backend isolated suite: 93 passed.
  Recycle-specific backend tests prove active/deleted list separation, non-
  destructive soft delete, retry-safe restore and recycled-only permanent delete.
- Recovery browser checks passed at 1440 and 390, including lost restore
  acknowledgement, explicit permanent-delete confirmation and responsive layout.
  Navigation checks passed at 1440, 1024 and 390. Frontend/backend lint
  non-regression passed (25/607 existing violations).
- Azure CLI 2.77.0 authenticated; production subscription
  `c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28` is Enabled. Existing ACA revision
  `kh-prod-api-vnet--0000191` is Healthy / RunningAtMaxScale; current image v194.
- Backend lockfile exists. Dockerfile uses `npm ci` and copies all
  `src/db/migrations/*.sql`, including additive migration 076, into the image.
  ACR build must pass before the Container App image update.
- No IaC, policy or RBAC changes: compilation, template validation, what-if,
  provisioning and role propagation are not applicable. Existing registry
  credentials and Container App identity None are retained.
- No deployment credentials printed or persisted.

Deployed 2026-10-14 following the 19:19 BST request:

- Application `947d57b` and validation record `b87dce8` pushed to feature branch
  and main. Existing production subscription confirmed by the user.
- SWA CLI production deployment succeeded to `kh-prod-web`.
- Both production `/think` hosts return HTTP 200 and serve
  `/assets/index-CFjIrh7X.js`, SHA-256
  `01f04a5b9b3bf1a2848ce981a08b1562c647c3c1b7449d165f38793530fd8acf`,
  exactly matching the synced local production build.
- Backend v194 remains unchanged: revision `kh-prod-api-vnet--0000191` is
  active, Healthy / RunningAtMaxScale. SWA Free tier and absent managed identity
  retained; no RBAC, infrastructure, configuration or credential changes.
- Live application: https://athena.themicrosoftcloudblog.com/think

Validated 2026-10-14 following the 19:19 BST deployment request:

- `git fetch origin` / `git merge origin/main`: already up to date at application
  source `947d57b`; only unrelated `.impeccable/` remains untracked.
- Both applications: `npx tsc --noEmit` and `npm run build` passed after sync.
- Implementation regressions: 11 shared bridge/theme tests, 31 geometry tests
  and 5 draw.io tests passed. Browser checks passed at 1440 and 390, including
  native pointer selection, movement/undo and transparent/white export pixel gaps.
- Frontend lint non-regression passed with 25 existing violations; fixture typing
  retains only the five documented unrelated baseline errors.
- Azure CLI 2.77.0 authenticated against established production subscription
  `c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28` (Enabled). Azure MCP lists no subscriptions;
  CLI resource reads succeeded. SWA `kh-prod-web` is the established Free tier
  resource in West Europe.
- Backend remains `kh-prod-api:v194`, revision `kh-prod-api-vnet--0000191`,
  Healthy / RunningAtMaxScale, identity None. No backend build deployment needed.
- No IaC, policy, RBAC, Docker or registry changes: template compilation,
  what-if, provisioning, role propagation and ACR build are not applicable to
  this frontend-content-only release. Existing hosting/registry credentials retained.
- No deployment credentials printed or persisted.

Deployed 2026-10-14 at 17:04 BST:

- Source `bb73487` (application `c00598e`, save confirmation `2390775`,
  Properties overflow `3a32810`) pushed to main and feature branch.
- ACR run `ca64` succeeded: `kh-prod-api:v194`, digest
  `sha256:5c546a8a0d27a6e1c7fcd1276e6e2058ccb9c70c738f5d6f25e5918d7bc0fcae`.
- ACA revision `kh-prod-api-vnet--0000191`: Healthy / RunningAtMaxScale /
  Provisioned, latest ready revision with 100% traffic.
- Startup logs explicitly confirm `apply 075_diagram_drilldowns.sql`,
  migration completion, database pre-warm and scheduler startup.
- Production SWA deployment succeeded. Both production hosts return HTTP 200
  for `/think`, serving `/assets/index-DyU2VQXo.js` with SHA-256
  `1e2bee7ec7b11d565c587c6fc44a07f8c70c7e9c7c00c2c1e01a008b5177df40`,
  matching the local production bundle.
- Existing registry authentication and identity None retained. No role,
  infrastructure, environment or secret changes; managed-identity provisioning
  and role propagation checks are not applicable.
- Live application: https://athena.themicrosoftcloudblog.com/think

Validated 2026-10-14 at 16:58 BST for application `c00598e`:

- `git fetch origin` / `git merge origin/main`: already up to date.
- Both applications: `npx tsc --noEmit` and `npm run build` passed after sync.
- Backend isolated suite: 89 passed, zero failed; atomic creation/reopen,
  rollback, stale revision and removed-shape cases covered.
- Drill-down browser checks passed at 1440 and 390: nesting, saving before
  close, error retention/retry, parent selection/view preservation and reopen.
  Properties and diagram-theme regression checks also passed.
- Frontend/backend lint non-regression passed (25/607 existing violations).
  Browser fixture typecheck has only the five documented pre-existing errors
  in unrelated data-reliability/today fixtures; no new fixture errors.
- Azure CLI 2.77.0 authenticated; production subscription
  `c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28` is Enabled. ACA current image v193,
  ready revision 0000190. Existing ACR and SWA resource reads succeeded.
- Dockerfile `npm ci` lockfile exists and copies `src/db/migrations/*.sql`,
  including additive 075, into `dist/db/migrations`. Local npm build runs tsc;
  migration copy is the Docker packaging step. ACR build must pass before update.
- No IaC/policy/RBAC changes: compilation, what-if and provisioning are N/A.
  Existing registry credentials remain; Container App identity is None.
- `git diff --check` passed. No credentials printed or persisted.

Deployed 2026-10-14: full-card drag correction `4a6b37d` pushed to main and
feature branch. Production SWA deployment succeeded; both production hosts serve
`/assets/index-BAfSNSiR.js`, SHA-256
`a01796301226f24334b89a89a6e650dfd773952cda8e0b254b6ed0923691011d`,
matching the local build. Backend remains unchanged at v193.

Validated 2026-10-14 for the full-card drag correction:

- Reproduced failure with native browser mouse input: grip drag started, card
  text drag did not. Corrected the source element, not the server move endpoint.
- Browser fixture passes at 1440px and 390px. Desktop now starts native mouse
  drags from both grip and card body, passes browser drag data to the actual
  drop target and confirms saved membership/count refresh. Mobile retains the
  chooser and DOM drop/error-state checks; no native touch drag claim.
- Frontend `npx tsc --noEmit`, lint non-regression and `npm run build` pass;
  unchanged backend `npx tsc --noEmit` passes.
- `git fetch origin` / `git merge origin/main`: already up to date.
- Azure CLI confirms the existing production subscription and SWA hostname;
  no infrastructure/IaC/RBAC changes or Docker rebuild are applicable.

Deployed 2026-10-14 at 12:20 BST:

- Source `2863475` (application `fb996e8` and Think pop-out `dda9779`) pushed
  to main and `richardichogan-link-think-chat-projects`.
- ACR run `ca63` succeeded, producing `kh-prod-api:v193`, digest
  `sha256:fa8767df7aa0913757ab385dd229407e6125e54140eaed85b46f4ef57e9010c8`.
- Backend revision `kh-prod-api-vnet--0000190` reports Healthy /
  RunningAtMaxScale, Provisioned, with 100% traffic. Startup logs confirm
  migration completion, pre-warmed database pool and scheduler startup.
- Existing registry credentials retained; Container App identity remains None.
  No managed-identity/RBAC provisioning is required or changed.
- Production SWA deployment succeeded. Both production hosts return HTTP 200
  for `/think` and serve `/assets/index-CF2o6XrZ.js`; remote SHA-256 matches the
  local production bundle:
  `506282a9bd866f4dfd15c5f1a81d4eb15a696cec2c134960ee5a97b498a71619`.
- Live application: https://athena.themicrosoftcloudblog.com/think
- Authenticated user flows were covered by isolated fixtures before deployment;
  production verification did not create or move user Sparks.

Validated 2026-10-14 for `fb996e8` / `dda9779`:

- `git fetch origin` and `git merge origin/main`: already up to date.
- Both application `npx tsc --noEmit` and `npm run build` passed after sync.
- Backend 83/83 and frontend 43/43 isolated tests passed; both lint
  non-regression checks passed without rebaselining.
- Discover and Spark drag/drop browser fixtures passed at 1440px and 390px;
  pop-out fixture previously passed at both widths for `dda9779`.
- Azure CLI authenticated target reads confirm Alliance Tenant Reporting
  (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`), ACA v192/revision 0000189,
  registry `cad79107555facr` and SWA `kh-prod-web`.
- Azure MCP subscription listing returned no subscriptions; established Azure
  CLI account and resource reads succeeded.
- Dockerfile and existing package lock verified; remote ACR Docker build is
  the image validation gate before the production image update.
- No infrastructure/IaC/RBAC/policy changes: compilation, what-if and role
  provisioning validation are not applicable to this existing-resource release.
- Browser test-project typecheck retains five pre-existing errors in unrelated
  Today/data-reliability mocks; production application typechecks pass.

Deployed 2026-10-14:

- Application release `321e9f6` (including Plan commit `84508f2`) pushed to main
  and `richardichogan-link-think-chat-projects`.
- ACR run `ca62` succeeded; backend v192 revision `kh-prod-api-vnet--0000189`
  reports Healthy / RunningAtMaxScale with 100% traffic.
- Startup logs confirm `074_day_checkins.sql` applied and migration completed;
  database pool initialized and scheduler started.
- Production SWA deployment succeeded. Both the custom domain and default SWA
  `/discover` serve `/assets/index-Du8j20Vu.js`, whose SHA-256 matches the local
  production bundle.
- Live URL: https://athena.themicrosoftcloudblog.com/discover

Validated 2026-10-14 for the one-click Discover Spark / Plan release:

- `git fetch origin` / `git merge origin/main`: already current.
- Both application `npx tsc --noEmit` and `npm run build` passed.
- Both lint baseline checks passed; no baseline changes.
- Isolated frontend 43/43 and backend 74/74 tests passed.
- Discover browser checks passed at 1440px and 390px: synopsis/source payload,
  no writing box, same-tick duplicate prevention, failure/retry/saved states,
  unchanged article workflow and existing social/publication interactions.
- Fixture typecheck has no Discover errors; five existing errors remain in
  unrelated data-reliability/Today fixture mocks (not production application code).
- Azure CLI target reads confirm subscription `c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`,
  Container App v191 / ready revision `kh-prod-api-vnet--0000188`, existing SWA
  `kh-prod-web` and registry `cad79107555facr` in Succeeded state.
- Dockerfile/lockfile build context verified; Dockerfile copies migrations from
  `src/db/migrations` to the runtime image. ACR build must pass before updating ACA.
- No IaC, provisioning or RBAC changes; compilation/what-if/policy changes N/A.
- `git diff --check` passed. Rollback is recorded in scope above.

Deployed 2026-10-12 following the 11:53 BST request:

- Production SWA deployment succeeded for `91c5c24` (application `9e29ec9`).
- Both production hosts serve matching release HTML at `/discover`;
  `/assets/index-DcclTItg.js` SHA-256 matches the local production build.
- Backend v180 and ranking logic unchanged.
- Production: https://athena.themicrosoftcloudblog.com/discover

Validated 2026-10-12 following the 11:53 BST request:

- Remote main fetched/merged: already current.
- Both applications `npx tsc --noEmit` and frontend production build passed.
- Build log: `%TEMP%\athena-discovery-layout-deploy-build.log`.
- Fixture typecheck and Discovery browser checks passed at 1440/390.
- Screenshots inspected at both widths: desktop title directly below metadata,
  independent rank column, mobile title full-width with no squeezed text.
- Existing article/email/dialog workflows passed; weighted rank unchanged.
- Azure target reads confirm production SWA and backend v180.
- Provisioning/IaC/RBAC checks N/A: existing static release only.

Deployed 2026-10-12 following the 11:44 BST request:

- Production SWA deployment succeeded for `de5d0a1` (application `75a5fbc`).
- Both production hosts serve matching release HTML at `/` and `/discover`;
  `/assets/index-IrMYqW-f.js` SHA-256 matches the local production build.
- Backend v180 and ranking logic unchanged; no infrastructure/config changes.
- Production: https://athena.themicrosoftcloudblog.com/discover

Validated 2026-10-12 following the 11:44 BST deployment request:

- `git fetch origin` and `git merge origin/main`: already current.
- Both applications: `npx tsc --noEmit` passed.
- Frontend production `npm run build` passed; log:
  `%TEMP%\athena-discovery-rank-deploy-build.log`.
- Frontend fixture typecheck and Discovery browser suite passed at 1440/390:
  weighted rank (including values above 100), 28px number, readable label,
  no horizontal overflow, and existing article/email/dialog workflows.
- Azure CLI confirms Alliance Tenant Reporting, production `kh-prod-web`
  and unchanged backend v180. Existing deployment-token authorization only.
- Provisioning, IaC validation and RBAC changes N/A for this static release.

Deployed 2026-10-12 following the 11:17 BST request:

- Production SWA deployment succeeded for `d8551b4` (application `2f49519`).
- Custom/default hosts serve matching release HTML at `/` and `/think`;
  `/assets/index-Bb8wIkhn.js` SHA-256 matches the local production build.
- Backend v180 unchanged; no infrastructure/configuration/secret/role changes.
- Production: https://athena.themicrosoftcloudblog.com/think

Validated 2026-10-12 following the 11:17 BST request:

- Remote main fetched and merged; already current.
- Both app `npx tsc --noEmit` checks and frontend production build passed.
- Application `2f49519`: desktop/mobile diagram browser checks passed,
  fixture typecheck passed, 13 annotation and 5 draw.io tests passed.
- Live subscription/SWA/backend reads confirm established production targets
  in Alliance Tenant Reporting, backend v180 unchanged.
- No IaC, RBAC, migrations, container or environment changes; related checks N/A.
- Build log: `%TEMP%\athena-full-width-divider-build.log`.

Deployed 2026-10-12 following the 11:09 BST request:

- SWA production deployment succeeded for `8d162c1` (application `f27219c`).
- Both production hosts serve exact release HTML at `/` and `/think`;
  `/assets/index-fqk88lHh.js` SHA-256 matches the local build on both hosts.
- Backend v180 unchanged. No infrastructure, secrets, roles or environment changes.
- Production: https://athena.themicrosoftcloudblog.com/think

Validated 2026-10-12 following the 11:09 BST deployment request:

- `git fetch origin` / `git merge origin/main`: already up to date.
- Both app `npx tsc --noEmit` checks passed; frontend production build passed.
- Exact application source `f27219c` already passed diagram browser checks at
  1440px and 390px, fixture typecheck and five draw.io export tests.
- Live Azure target reads passed: existing SWA `kh-prod-web`, backend v180.
- No infrastructure, container or RBAC changes; related validation N/A.
- Frontend build log: `%TEMP%\athena-divider-build.log`.

Deployed 2026-10-12 at 10:34 BST:

- Release `a5bbc51` (application source `2e1af96`) pushed to remote main and
  `richardichogan-link-think-chat-projects`.
- ACR build `ca5p` succeeded; image `kh-prod-api:v180`, digest
  `sha256:6b60f8df7d08147bdcbd3906a1e261ca0657fba26c87308e6f41ce2c1e3bbb63`.
- Backend revision `kh-prod-api-vnet--0000177` Healthy / RunningAtMaxScale,
  active with 100% traffic. `/health` returned HTTP 200 with status ok.
  Startup logs show migration completion and pool readiness without errors.
- SWA CLI production deployment succeeded after backend health verification.
- Custom and default production hosts return matching release HTML at `/`,
  `/think`, `/chat` and `/signin`; `/assets/index-0KswgK3c.js` SHA-256 matches
  the local production build on both hosts.
- No credentials, environment, infrastructure, RBAC or new migration changes.
- Production: https://athena.themicrosoftcloudblog.com/
- Backend: https://kh-prod-api-vnet.proudcoast-0a102078.uksouth.azurecontainerapps.io

Validated 2026-10-12 at 10:29 BST for application source `2e1af96`:

- `git fetch origin` and `git merge origin/main`: already current with `47e559a`.
- Both packages: `npx tsc --noEmit` and `npm run build` passed.
- Frontend fixture `npx tsc --noEmit -p tests/tsconfig.json` passed.
- Backend diagram validation/context tests: 37 passed; callout tests: 4 passed;
  draw.io tests: 5 passed. Isolated mocked data only; no production writes.
- Diagram browser regression passed at 1440px and 390px, including all six
  callout icons/categories, plain-text removal, save/reopen, duplication,
  undo/redo, export geometry and no page overflow.
- Azure CLI authentication and live ACA/ACR/SWA reads passed. Current backend
  v179, latest ready revision `kh-prod-api-vnet--0000176`; ACR state Succeeded.
- Dockerfile and lockfile verified; Dockerfile copies all existing migrations.
  ACR remote build must succeed before the production image is updated.
- No IaC/RBAC changes: template/what-if/provisioning/static role checks N/A.
  Existing registry uses its configured credentials, not a new managed identity.
- `git diff --check` passed. Frontend build log:
  `%TEMP%\athena-callout-deploy-build.log`.

Deployed 2026-10-10: popup login correction `e154d32`.

- SWA production deployment succeeded; backend v176 unchanged.
- Both production hosts serve exact release HTML at `/`, `/chat` and
  `/signin`; `/assets/index-CoiT-Upu.js` SHA-256 matches the local build.
- Isolated browser checks against the deployed callback passed at 1440px
  and 390px: success/error responses relayed, popup closes and the original
  page with unsent work stays mounted. No live Entra credentials were used.
- Production endpoint: https://athena.themicrosoftcloudblog.com/

Validated 2026-10-10 following the 09:13 BST correction request:

- Frontend and backend `npx tsc --noEmit` passed; fixture typecheck passed.
- `node --test tests/auth-session.test.mjs`: silent renewal, shared popup,
  cancellation/retry, account restoration, API resumption, initial popup
  sign-in, no interactive redirects and network-error handling passed.
- Real MSAL callback browser checks passed at 1440px and 390px: callback
  broadcast, popup closure, no secondary app/sign-in bootstrap, original
  page and unsent work remain mounted.
- Session-expiration UI passed at 1440px and 390px: cancellation/retry,
  popup explanation, unsaved work retained and no page navigation.
- Existing chat/navigation checks passed at 1440px, 1024px and 390px,
  including session/draft continuity and no automatic duplicate sends.
- `npm run build` and `git diff --check` passed; remote main has no new changes.
- Frontend ESLint could not run because the repository has no frontend
  ESLint configuration; no new lint configuration was introduced.
- Existing SWA and unchanged backend v176 verified with Azure CLI.
  No IaC, policy, RBAC, Docker or provisioning changes are required.
- Build log: session artifact `files/popup-login-build.log`.
- Live credentialed Entra sign-in is not automated by these fixtures.

Deployed 2026-10-10 after the 09:02 BST request:

- Latest main application/test source `93079cd`, validation record `d07c4e9`.
- SWA CLI production deployment succeeded; backend remains v176.
- Both custom and default production hosts serve exact release HTML at `/`,
  `/chat` and `/signin`; `/assets/index-BCDTckK_.js` SHA-256 matches the local build.
- No infrastructure, roles, secrets or environment changes.
- Production endpoint: https://athena.themicrosoftcloudblog.com/

Validated 2026-10-10 after the 09:02 BST deployment request:

- `git fetch origin` and `git merge origin/main`: source `93079cd` is current.
- Both packages: `npx tsc --noEmit` passed.
- Frontend: `node --test tests/auth-session.test.mjs` and `npm run build` passed.
- Isolated callback browser checks previously passed for this exact source at
  1440px and 390px, including return to `/chat` with the session and draft intact.
- Azure CLI authentication and reads verified subscription
  `Alliance Tenant Reporting`, SWA `kh-prod-web` and unchanged backend v176.
- Frontend-only asset upload: Docker builds, IaC compilation, what-if, policy
  and RBAC changes are not applicable. No provisioning is required.
- Build log: session artifact `files/login-redeploy-build.log`.

Deployed 2026-10-10 at 08:51 BST:

- Frontend-only hotfix `8312e12`; backend v176 unchanged.
- Static Web App production deployment succeeded to
  https://athena.themicrosoftcloudblog.com/
- Custom and default hosts serve exact release HTML and SHA-256-matching
  `/assets/index-BCDTckK_.js`; `/signin` callback route serves the app entry.
- Isolated headless tests of the deployed callback succeeded at desktop and
  mobile sizes: callback success/error relay, popup closure and original page
  remaining mounted. No real Entra credentials were used.

Validated 2026-10-10 at 08:50 BST:

- `knowledge-hub-web`: `npx tsc --noEmit`, fixture `npx tsc --noEmit -p tests/tsconfig.json`,
  and `npm run build` passed.
- `node tests/auth-session.test.mjs` passed; verifies signed-in renewal uses
  `acquireTokenRedirect` (same tab), missing-account recovery uses `loginRedirect`,
  and token renewal does not create a popup or navigate without user action.
- Isolated Edge browser callback suite passed at 1440px and 390px:
  MSAL success/error broadcast, redirect callback return/cache, malformed
  callback recovery, and direct `/signin` route.
- Existing production SWA and v176 backend targets verified; no backend change.
- No IaC or role changes; Bicep/what-if/policy checks are not applicable to
  this frontend-only static asset release. `git diff --check` passed.

Deployed 2026-10-09 at 22:41 BST:

- Release `a39cb68` (application code `877c4d8`), ACR run `ca5j` succeeded.
- Backend v176 revision `kh-prod-api-vnet--0000173` is the sole active
  revision, Healthy / RunningAtMaxScale. Migrations completed; API health 200.
- Matching SWA production deployment succeeded. Custom and default hosts
  serve exact release HTML and SHA-256 matching `/assets/index-BhI-nETI.js`.
- No secrets, environments, infrastructure or roles changed; existing
  registry password secret remained in place and image pull succeeded.
- Endpoint: https://athena.themicrosoftcloudblog.com/

Validated 2026-10-09 at 22:36 BST for `877c4d8`:

- Both apps `npx tsc --noEmit` and `npm run build` passed.
- Backend project-context/diagram-context/diagram/Socials selection: 44 tests passed.
- Frontend terminal diagram metadata and linked-chat grounding checks passed.
- Read-only live replay discovered and read the IMAGINE diagram from the IKEA chat.
- Azure CLI 2.79.0 authenticated to the established production subscription.
- Existing ACA v175, ACR Succeeded and SWA hostname verified; v176 unused.
- Dockerfile and lockfiles reviewed; ACR remote Docker build gates image update.
- No IaC/RBAC changes: template validation, what-if, policy provisioning and
  static role changes are N/A for this existing-resource image/content update.
  Existing registry password secret reference retained; no managed-identity change.
- Pushed remote branch matches exact code commit; `git diff --check` passed.

Deployed 2026-10-09 at 21:13 BST:

- Backend v175 revision `kh-prod-api-vnet--0000172` is the only active
  revision, Healthy / RunningAtMaxScale; startup migrations completed.
- SWA production deployment succeeded. Custom/default hosts serve exact
  release HTML and SHA-256 matching entry scripts; API health returned 200.
- Endpoint: https://athena.themicrosoftcloudblog.com/

Validated 2026-10-09 at 21:10 BST for `5225de7`:

- Both apps `npx tsc --noEmit` and `npm run build` passed.
- Backend diagram/discovery/turn-job/publishing/history selection: 44 tests passed.
- Latest desktop/mobile diagram browser fixture passed at 1440/390px, including
  artefacts, standalone lines, style persistence, exports and chat panel behavior.
- Worktree servers verified with health, projects, notes and discovery source
  reads through the frontend proxy. Startup migrations completed without errors.
- Azure authentication/subscription verified; production is v174; v175 unused.
- `git diff --check` passed. No IaC/RBAC change: template/what-if/role provisioning
  not applicable. Existing registry secret retained; ACR Docker build gated
  before updating the production image.

Deployed 2026-10-09, combined release:

- Both implementation commits are included in remote main by fast-forward.
- ACR run `ca5g` built and pushed v174 successfully.
- Revision `kh-prod-api-vnet--0000171` is the only active revision,
  Healthy / RunningAtMaxScale.
- Matching SWA production deployment completed. Both production hostnames
  serve exact release HTML and SHA-256 matching `index-_e7D8LHC.js`,
  `signinCallback-bh-pVR6x.js` and `appBootstrap-Bz_2h1yG.js`.
- Live authenticated API checks passed: 16 writable project-configured
  destinations; unconfigured repository denied; configured folders browse.
- Release includes readable title-based filenames and dark diagram shapes.
  Existing publication paths and saved legacy export artwork stay unchanged.
- Production endpoint: https://athena.themicrosoftcloudblog.com/
- No production note writes were performed for deployment verification.

Validated 2026-10-09 (08:25 BST), combined release:

- Both apps: `npx tsc --noEmit` and `npm run build` passed.
- Frontend fixture typecheck passed. Backend combined test selection passed
  9 tests plus 30 geometry assertions: project-only allowlist, pagination,
  duplicate/renamed repositories, readable Unicode filenames, publishing,
  history, dark legacy/new shape surfaces and unchanged legacy exports.
- Desktop/mobile publishing and diagram browser fixtures passed during
  implementation at 1440/390px; actual SVG fills and label contrast checked.
- Real project database and production GitHub account checks passed:
  16 writable configured destinations, folder browsing, unconfigured rejection.
- Azure authenticated to established Alliance Tenant Reporting subscription;
  backend currently v173, v174 absent. Remote main is ancestor of release.
- No changed IaC/RBAC: template/what-if/provisioning/new-role checks N/A.
  Existing registry secret authentication retained. ACR Node 20 build is
  mandatory before image update. `git diff --check` passed.

Deployed 2026-10-08 (21:50 BST), correction `6950018`:

- ACR run `ca5f` built and pushed backend v173 successfully on Node 20.
- Revision `kh-prod-api-vnet--0000170` Healthy / RunningAtMaxScale,
  the only active revision. Startup migrations completed.
- SWA production deployment succeeded. Both production hostnames serve
  byte-matching release HTML, `index-hBiedstu.js`, callback/bootstrap chunks,
  versioned Athena SVG favicon, 192/512px PNG icons and app manifest.
- Live authenticated API checks passed: screenshot destination returns
  actionable 403 instead of 502; writable list excludes it; client-demo
  root and docs folder browsing succeeds on master.
- New and prior revision environment values and secret references match
  after normalization; no credentials, roles or infrastructure changed.
- Production endpoint: https://athena.themicrosoftcloudblog.com/
- No production note writes were performed during verification.

Validated 2026-10-08 (21:43 BST), correction `6950018`:

- Both apps: `npx tsc --noEmit` and `npm run build` passed on exact release.
- Frontend: `npx tsc --noEmit -p tests/tsconfig.json` passed.
- Backend publishing/history tests passed: 4 tests, including inaccessible
  project repository, conflict handling, retries and canonical identity.
- Existing browser fixture passed at 1440/390px before commit: unavailable
  default excluded, failed folder browse blocks Push, paginated default
  verification, complete publish/conflict flow, favicon URL/artwork and
  192/512px app icon dimensions and teal pixel checks.
- Corrected service passed real production GitHub account reads: inaccessible
  screenshot destination gives actionable 403; client-demo root/docs browse
  on master; content-store root on main; writable list excludes missing repo.
- Azure CLI authentication and existing ACA/ACR/SWA reads passed; current
  image v172, v173 absent. Existing registry secret authentication retained.
- Dockerfile and lockfile verified; successful ACR Node 20 build required
  before image update. No changed IaC/RBAC: compilation/what-if/provisioning
  and new-role verification not applicable to image/static-asset update.
- `git diff --check` passed and remote main is an ancestor of release.

### GitHub note publication release — 2026-10-08

Deployed from `e8d01e9` at 21:19 BST:
- ACR run `ca5e` built and pushed `kh-prod-api:v172` successfully on Node 20.
- New revision `kh-prod-api-vnet--0000169` is `Healthy` / `RunningAtMaxScale`;
  it is the only active revision.
- Startup applied `061_note_github_publications.sql` and completed migration.
- Startup publication and content-store sync completed with zero errors.
- SWA production deployment succeeded. Live `index-Dj0NWIqd.js`,
  `signinCallback-bh-pVR6x.js` and `appBootstrap-GzWjllnT.js` match local
  release files by SHA-256.
- Container environment hash is unchanged from the baseline below.
- Production endpoint: https://athena.themicrosoftcloudblog.com/
- Existing GitLab sync reports 401 Unauthorized; unrelated credentials were
  not changed by this deployment.

Both apps passed `npx tsc --noEmit` and production builds on the exact release
tree. Backend publishing/history tests, safe Markdown and project-context
regressions passed (13 tests). Existing backend ESLint passed for publishing
files. Browser publishing, history and navigation fixtures passed across their
desktop/mobile widths. Repository picker, folder browser, error retention,
outside-edit review, stale revision checks, durable retries, vector cleanup
failure/retry and one canonical indexed identity are covered.
The configured GitHub HTTP transport was exercised against deterministic
responses; no test created or overwrote a real GitHub note.
Azure CLI confirmed the existing production targets and v171 baseline.
Container environment baseline hash:
`e6711ced8216f8c3f78d1be68b7753f66f815b28e1df7a069aad927f190ed878`.
Migration 061 is included by the unchanged Dockerfile. No infrastructure or
role changes; Bicep, provisioning and new-role checks are not applicable.
ACR remotely builds the actual Docker image before the Container App update.

Deployed 2026-10-08 (12:39 BST), full application release `a7d8cfd`:

- Full source branch pushed, including previously undeployed history and
  Markdown conversion. No isolated/cherry-picked application release.
- Local-context packaging encountered an old untracked `node_modules_backup`
  directory. Rebuilt from a clean `git archive` of exact committed backend
  source instead; ACR run `ca5d` succeeded for v171, digest
  `sha256:85176ae6b35af80db51facbd0e1fdf4781939b96102635a5eced7815181ab854`.
- Backend revision `kh-prod-api-vnet--0000168` is Healthy/RunningAtMaxScale
  and receives 100% traffic. Startup logs confirm migration 060 applied and
  migration completion; existing notes were not rewritten or reindexed.
- Backend environment fingerprint unchanged; no secret, role or configuration
  changes. Existing secret-reference registry pull configuration retained.
- Full frontend SWA production deployment succeeded. Custom/default host HTML
  at `/`, `/signin` and `/think` matches the local build; all five
  entry/bootstrap/callback asset SHA-256 hashes match.
- Production entry `/assets/index-CpoiEcZ7.js` includes the full application
  release. Live synthetic auth popup success/error checks passed at 1440/390px
  with popup closing and original page retained.
- No production note writes were performed during verification. Real-account
  acceptance remains user-owned; existing malformed notes remain untouched.

Validated 2026-10-08 (full pending release):

- Azure account and ACA/ACR/SWA read checks passed for the existing production
  subscription/resources; current image is v170.
- Both application `npx tsc --noEmit` and `npm run build` passed.
- Frontend fixture `npx tsc --noEmit --project tests/tsconfig.json` passed.
- Backend offline tests: history, Markdown conversion, full Think export and
  IMAGINE brief all passed (12 tests, including isolated PostgreSQL migration 060).
- Browser checks at 1440/390px passed for notes refresh (new items, search and
  selection preservation, duplicate blocking, error retention/retry, collapsed
  rail), history/restore/conflicts, Markdown editor roundtrip, IMAGINE export,
  whole-note copy and the official MSAL callback bridge.
- Failed list refresh previously triggered the initial-load error screen;
  now cached-list errors retain the mounted page/editor, verified by the fixture.
- Dockerfile includes migration 060 and production dependency lockfile.
  Remote ACR build is required to pass before updating the image.
- No IaC or RBAC changes; template/what-if/static-role checks are not applicable.
  Existing registry secret-reference authentication is retained.
- No production note writes or user-data repair were performed by validation.

Deployed 2026-10-08 (12:10 BST), isolated IMAGINE brief release `412ba5c`:

- Release tag `imagine-demo-brief-2026-10-08` published to origin.
- Remote Git-context ACR run `ca5b` could not download source. Retried with the
  exact validated local release context after removing the dependency junction;
  ACR run `ca5c` succeeded for v170 (digest
  `sha256:1942459c0b3b8c8d4679b71b8fc0091b6d9d5cd0ae72677d835f38277a68a62e`).
- Backend revision `kh-prod-api-vnet--0000167` is Healthy/RunningAtMaxScale,
  active with 100% traffic. Startup migrations complete through 059; no 060.
- Backend environment exactly matches its pre-deployment fingerprint. Registry
  credentials, secrets, roles and resource configuration were not changed.
- SWA production deployment succeeded from the exact isolated frontend build.
  Custom and default host HTML at `/` and `/signin` matches local release HTML;
  all five entry/bootstrap/callback JS/CSS SHA-256 hashes match.
- Production entry: `/assets/index-CM7-ja_a.js`.
- Real production-library popup callback checks passed at 1440/390px for
  success/error relay, popup closing and original page preservation. These
  synthetic callback checks do not claim real-account browser acceptance.
- Think history remains unreleased. No production notes were written during
  verification. Release-specific skill/source/export checks ran offline.

Validated 2026-10-08 (12:08 BST), isolated IMAGINE brief release `412ba5c`:

- Exact-release backend and frontend `npx tsc --noEmit` and production builds passed.
- Offline PostgreSQL brief persistence tests passed: exact Markdown, same-output
  revisions, required sections/tables and unchanged downstream Build instruction.
- Exact-release browser checks at 1440/390px passed: full unsaved source, no
  automatic send or note replacement, persona selection, confirmation/cancel,
  error preservation, clipboard/export and Use case-only shortcut.
- Existing whole-note Copy browser regressions passed at 1440/390px.
- Azure CLI authenticated to established Alliance Tenant Reporting subscription;
  existing ACA/ACR/SWA reads passed. Current image v169; v170 not already present.
- Fetched origin/main (`616f895`); production baseline includes it and auth hotfix.
- Dockerfile and committed lockfile verified; ACR container build is the deployment
  gate before updating the image. Registry uses the existing secret reference,
  not managed identity; no AcrPull/provisioning gate applies.
- No infrastructure/template/policy/RBAC changes: compilation, what-if and new
  region selection do not apply to this existing-resource image/assets update.
- Existing backend environment captured privately for post-deployment comparison.
- Frontend ESLint remains unavailable because no frontend configuration exists;
  TypeScript, production build and browser checks passed.

Deployed 2026-10-08 (11:37 BST), auth-only hotfix:

- SWA production deployment succeeded from isolated release `aa4f208`.
- Custom domain and default SWA host both serve matching release HTML at `/`
  and `/signin`; entry, app bootstrap and callback JS/CSS SHA-256 hashes match
  the auth-only local build.
- Entry `/assets/index-Dsn5b7Fp.js`; callback
  `/assets/signinCallback-bh-pVR6x.js`; app bootstrap
  `/assets/appBootstrap-Ch-2pX_h.js`.
- Live custom-domain browser checks at 1440/390px passed: synthetic success/error
  callback payloads returned via the actual deployed MSAL bridge, popup closed,
  original page and unsaved-state sentinel remained mounted. No real account
  credentials or authentication codes were used in these isolated checks.
- Backend remains v169; no database migration or Think history deployment.

Validated 2026-10-08 (11:33 BST), auth-only hotfix:

- Isolated release `aa4f208` built from deployed baseline `616f895`; git diff
  contains only six callback/bootstrap frontend file changes, no history code.
- Release frontend `npx tsc --noEmit`, `node tests/auth-session.test.mjs` and
  `npm run build -- --logLevel error` passed using existing production environment.
- Both current-app typechecks passed during hotfix verification.
- Real MSAL 5.23 redirect-bridge browser checks passed at 1440/390px: popup
  broadcast and closure, OAuth errors, query/hash callbacks, malformed-response
  recovery, no app/sign-in bootstrap in callback, full-page redirect return.
- Existing session dialog checks passed at 1440/390px: retained unsaved writing,
  cancellation/retry, explicit renewal, no automatic navigation.
- Azure authenticated subscription and existing SWA kh-prod-web confirmed.
  Backend remains cad79107555facr.azurecr.io/kh-prod-api:v169.
- No IaC, resource, RBAC, credentials, API or database changes; template checks,
  container build, provisioning and managed-identity role changes not applicable.
- Rollback: redeploy frontend build from prior deployed baseline 616f895.

Deployed 2026-10-08 (09:32 BST):

- Release `9195b45` pushed to main and feature branch.
- ACR run `ca5a` succeeded from exact release SHA; backend v169 digest
  `sha256:886b25061d86ce229379edd770fa069261462d4eb61d06e7c95a84790cf9d950`.
- Revision `kh-prod-api-vnet--0000166` Healthy / RunningAtMaxScale,
  latest ready matches and latest revision receives 100% traffic.
- Migration 059 applied successfully; migration complete, DB pool warmed 8/8.
  Startup confirms 15-minute incremental connection schedule. All 88 notes
  already plain-text indexed: existing startup reindex had nothing to do.
- SWA production deployment succeeded. Custom-domain root and release assets
  `/assets/index-KZixD-TS.js`, `/assets/index-BK4Aue92.css` returned HTTP 200;
  JS/CSS SHA-256 hashes matched the local production build.
- No credentials, infrastructure, environment or RBAC changes. Registry retains
  existing secret authentication; backend rollback image v168.

Validated 2026-10-08 (09:29 BST):

- Both app `npx tsc --noEmit` and production builds passed.
- Frontend `npx tsc --noEmit -p tests\tsconfig.json` passed.
- Eight mocked connection/Spark regressions and auth token-flow regression passed.
- Desktop/mobile auth and whole-note-copy browser fixtures passed at 1440/390px:
  explicit renewal, cancellation/retry, retained draft, whole current note,
  title fallback, paragraph/list preservation and clipboard error feedback.
- Migration 059 and actual incremental job SQL previously passed isolated PGlite
  PostgreSQL execution: baseline, body-only changes, concurrent edits, timestamp-only
  changes, new nodes, candidates and checkpoints. No production test writes.
- Dockerfile copies all migrations into dist; package-lock/build context retained.
- Fetched origin/main; it matches HEAD before release. `git diff --check` passed.
- Azure account and existing ACA/SWA targets confirmed in Alliance Tenant Reporting.
  Current backend v168; next v169. Rollback image v168.
- No IaC/provisioning/policy/RBAC changes: template compilation/what-if not applicable.
  Registry uses existing secret authentication, identity None; no managed-identity
  AcrPull provisioning applies. Existing source-sync/backfill schedules unchanged.
- Actual ACR container build must succeed before image update.

Deployed 2026-10-07 (17:02 BST):

- Release `4873801` pushed to main and feature branch.
- ACR run `ca59` succeeded from the exact release SHA; image v168 digest
  `sha256:720d2c0f2505ed5e6b0f1902bbf9e7fecd45ff937ebaf41df182402d96dcd0af`.
- Revision `kh-prod-api-vnet--0000165`: Healthy / RunningAtMaxScale;
  latest ready revision matches, with 100% latest-revision traffic.
- Startup migrations completed and DB pool warmed 8/8; all 86 notes already
  indexed. No migration/configuration failure in new revision startup logs.
- SWA production deployment succeeded. Custom-domain root returned HTTP 200 and
  references `/assets/index-78cijhmb.js` and `/assets/index-CeYa3q1U.css`.
  Both assets returned HTTP 200 and SHA-256 matched the local production build.
- Existing registry uses its configured secret, not managed identity;
  no AcrPull/RBAC provisioning applies. No infrastructure, secrets or environment
  settings changed. Rollback image remains v167.
- Expanded GitHub nodes populate on the next regular sync; thematic suggestions
  use the existing scheduled inference job, not an immediate production backfill.

Connections / Spark release validated 2026-10-07 (17:00 BST):

- Both apps: `npx tsc --noEmit` and `npm run build` passed.
- `node --import tsx --test scripts\connections.test.ts`: all five isolated
  mocked tests passed without production data writes.
- Web `npx tsc --noEmit -p tests\tsconfig.json` passed. Desktop/mobile
  connections browser checks passed at 1440/390px before this deploy request:
  mixed types, visible reasons, selected-text provenance, mapping, retry and navigation.
- Backend targeted ESLint and `git diff --check` passed. Frontend has no ESLint
  configuration; production typecheck/build and browser assertions used instead.
- `git fetch origin`: HEAD and origin/main match before release commit.
- Azure account/ACA/ACR/SWA reads passed; current image v167, deploy v168.
  Rollback: `cad79107555facr.azurecr.io/kh-prod-api:v167`.
- Existing Dockerfile and package-lock verified. No provisioning, IaC, migrations,
  credentials, environment or RBAC changes; retain deployed security configuration.

Preparation 2026-10-07 (16:55 BST): existing AZCLI recipe and production targets
retained. User explicitly approved deployment. No infrastructure, migrations,
credentials or environment changes. Existing local builds, five mocked graph /
Spark tests and desktop/mobile browser checks passed; fresh deployment
validation pending. Broken-image detector on the context-menu preview is a false
positive: the image renders only when its actual runtime URL is present.

Deployed 2026-10-07 (16:30 BST):

- Release `4980622` merged/pushed to main and feature branch.
- ACR run `ca58` succeeded. Backend v167 revision
  `kh-prod-api-vnet--0000164` is Healthy / RunningAtMaxScale with 100% traffic.
- Startup migrations completed; note reindex rebuilt 4/86 notes with 0 failures.
  New revision logs contain neither invalid image UUID lookups nor the
  forwarded-header/trust-proxy warning, including after live requests.
- SWA deployment succeeded. Custom-domain release JS/CSS both return HTTP 200
  and SHA-256 hashes match the local production build.
- No infrastructure, credentials, environment or RBAC changed.
  Backend rollback image: `cad79107555facr.azurecr.io/kh-prod-api:v166`.

Discover/workflow/startup release validated 2026-10-07 (16:26 BST):

- Both app `npx tsc --noEmit` checks and `npm run build` passed; frontend
  `npx tsc --noEmit -p tests\tsconfig.json` passed.
- Six mocked backend tests passed, including UUID-only enrichment and client
  rate-limit separation with spoofed earlier forwarded IP entries.
- Discover browser checks at 1440/390px passed before this deployment request:
  actions visible without hover, successful copy to Published, workflow failure
  and retry, clipboard denial, email-copy isolation and modal focus.
- `git diff --check` passed; source env/service lint passed. Existing app/utils
  lint findings were verified against HEAD and are unchanged by this release.
- Azure account, ACR, Container App and SWA reads confirm the existing production
  targets. Current image v166; deploy v167, retain v166 for rollback.
- No provisioning, template/RBAC, migration, secrets or environment changes.
  Existing Dockerfile/lockfile retained; ACR build must succeed before update.
- Fetched origin/main; no missing remote commits.

Deployed 2026-10-07 (15:06 BST):

- Release `e837358` merged/pushed to main and feature branch.
- ACR run `ca57` succeeded; v166 revision `kh-prod-api-vnet--0000163`
  reports Healthy / RunningAtMaxScale; latest revision receives 100% traffic.
- Startup migrations completed and DB pool warmed. Logs also show existing
  note-image UUID lookup warnings and the Express forwarded-header/trust-proxy
  warning; no new migration failure occurred. Those unrelated issues are not
  changed by this release.
- SWA production deployment succeeded. Custom-domain HTML and published JS/CSS
  return HTTP 200; both asset SHA-256 hashes exactly match the release build.
- Rollback backend image: `cad79107555facr.azurecr.io/kh-prod-api:v165`.
- No environment variables, credentials, infrastructure or RBAC were changed.
- Diagram SCSS detector's side-border finding is the pre-existing conflict/error
  banner accent, not a new card treatment; preserved outside this theme change.

Dark diagram / Discover / dialogs / Think release validation:

- Both application `npx tsc --noEmit` checks and production builds passed.
- Frontend fixture typecheck, diagram geometry/theme, dialog queue and LinkedIn
  parser/route tests passed. Mocked tests do not write production data.
- Desktop/mobile browser checks passed for diagrams (editing, pointer geometry,
  saving, conflicts, exports), Discover drafts/dialog focus and Think clear.
  Existing diagram colours remain saved unchanged; only editor contrast changes.
- Azure CLI authentication and existing ACR, Container App and SWA targets
  confirmed. Current rollback image is v165; release image will be v166.
- Dockerfile and package lock verified; actual container build is performed by
  ACR before the image update. No Bicep/templates, provisioning, policy/RBAC,
  secrets, migrations or environment changes are part of this existing-resource
  application-only release.
- Fetched origin/main; no remote commits missing from this branch.

Chat recovery and project grounding deployed on 2026-10-06 (20:27 BST):

- Release `088b0bc` pushed to feature branch and remote main.
- ACR build succeeded; backend v165 revision `kh-prod-api-vnet--0000162`
  is active, Healthy and RunningAtMaxScale with 100% traffic.
- Startup logs confirm migrations completed.
- SWA production deployment succeeded; custom-domain release JS/CSS returned
  HTTP 200 and their SHA-256 hashes exactly match the local build.
- Backend environment fingerprint is unchanged, including Copilot secret
  references. No credentials, infrastructure or configuration were modified.

Chat recovery and project grounding validated on 2026-10-06 (20:23 BST):

- Fetched origin/main and confirmed it is an ancestor of the release.
- Both `npx tsc --noEmit` checks, fixture typecheck and production builds passed.
- Browser checks at 1440/1024/390px cover actual reload, draft/session recovery,
  rejected pre-auth send, acceptance-only draft clearing and history retry.
- Ten backend tests passed, including saved project edits reflected in the same
  session's next model prompt, full outputs, catalog lookup and assigned scope.
- Backend project helper lint and `git diff --check` passed. Frontend ESLint
  cannot run because the repository has no frontend ESLint configuration.
- Existing Azure targets confirmed. Backend currently v164; deploy v165,
  retain v164 for rollback. No provisioning/RBAC/template changes apply.
- Backend environment fingerprint recorded before deploy; only image/assets change.

Projects layout deployed and verified on 2026-10-06:

- Release `2e42f64` pushed to the feature branch and remote main.
- SWA CLI successfully deployed the existing production frontend.
- Production custom-domain HTML references the release JS/CSS; both returned
  HTTP 200 with SHA-256 hashes identical to the local production build.
- Backend remains `kh-prod-api:v164`; no configuration or credentials changed.

Projects layout release validated on 2026-10-06 (20:04 BST):

- Fetched remote main and confirmed it is an ancestor of the release branch.
- Frontend `npx tsc --noEmit`, fixture typecheck and `npm run build` passed;
  backend `npx tsc --noEmit` and `git diff --check` passed.
- Navigation browser checks passed at 1440/1024/390px, including shared spacing,
  filters, empty state, complete long outputs, responsive cards and edit-modal
  overflow. Build navigation and embedded Think Athena remain intact.
- Authenticated Azure reads confirmed the established production subscription,
  existing `kh-prod-web` target and backend v164.
- Frontend assets only: provisioning, RBAC/template validation, container builds,
  migrations and credential/environment updates do not apply.

Expected-output corrective release validated on 2026-10-06 (19:42 BST):

- Both TypeScript checks, fixture typecheck and production builds passed.
- Five regression tests passed, including API create/edit of 40 outputs over
  3,000 characters each with exact content preservation, rejection of blank
  and non-string entries, date round-trips and readable validation messages.
- Frontend parsing preserves full descriptions and validates existing goal,
  role and ownership limits before sending, without truncation.
- Backend request body remains limited to 1 MiB; no infrastructure, database,
  environment or credential changes.
- Current backend v163; deploy v164 and retain v163 for rollback.

Project-save fix validated on 2026-10-06 (19:30 BST):

- Synced latest remote main before building; existing Build and Project Context
  features retained.
- Both TypeScript checks and production builds passed.
- Three regression tests passed, covering list/create/edit date round-trips,
  null dates, invalid dates/ranges and readable server validation errors.
- `git diff --check` passed.
- Azure authenticated reads confirmed existing targets and backend v162,
  revision `--0000159`; use v163, retain v162 for rollback.
- No infrastructure, environment, secrets, RBAC or migration changes.

Project Context release validated on 2026-10-06 (16:37 BST):

- Backend `npm run build`, `npm run typecheck`, and ESLint for
  `src/routes/projects.ts` passed.
- Frontend `npm run build` and `npm run typecheck` passed.
- `git diff --check` passed.
- Project Context migration 058 is included by the Dockerfile's existing
  `src/db/migrations/*.sql` copy and will apply through the existing startup
  migration runner.
- Azure CLI authentication confirmed for `Alliance Tenant Reporting`
  (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`); existing Container App, ACR and
  Static Web App were confirmed accessible.
- Current backend image confirmed as `kh-prod-api:v161`; deploy `v162` and
  retain `v161` as the rollback target.
- Source is based directly on `origin/main`; no infra, environment, secret,
  RBAC or resource configuration changes are included.

Project Context release deployed and verified on 2026-10-06 (15:44-15:47 UTC):

- Commit `eeba084` pushed to the feature branch and `main`.
- ACR build `ca53` succeeded for `kh-prod-api:v162`.
- Container App revision `kh-prod-api-vnet--0000159` reports Healthy,
  RunningAtMaxScale, with 100% traffic.
- Startup logs confirm `058_project_context.sql` applied and migrations
  completed successfully.
- Static Web Apps CLI reported successful production deployment.
- Production HTML references `/assets/index-CYhNBEaH.js` and
  `/assets/index-DiHA3HWK.css`; both assets returned HTTP 200 from the custom
  production hostname.
- Existing unrelated log noise observed: GitLab sync returns 401; rate-limit
  middleware reports an X-Forwarded-For/trust-proxy warning.

Recovery release validated on 2026-10-06 (12:25 BST):

- Merged latest main `c2513f0`, retaining the GitHub Copilot Build pipeline,
  diagrams, note/output handoffs and migrations 055/056.
- Both `npx tsc --noEmit` checks, frontend fixture typecheck and both production
  builds passed.
- 59 tests passed across Build runner, diagram validation/geometry, Spark
  creation, recent activity, Today and navigation.
- Navigation browser checks passed at 1440/1024/390px with Build present in
  desktop/mobile navigation; Today checks passed at 1440/390px.
- Azure authenticated read confirmed current backend v158, ready revision
  `--0000155`. Use v159; retain v158 for rollback.
- Existing GitHub token secret reference is retained. Deployment only changes
  the container image and frontend assets; no environment, secret, RBAC or
  infrastructure settings will be modified.
- Build implementation files are unchanged from latest main. The recovered
  shell exposes Build through shared navigation and the command palette.

Frontend-only launcher cleanup validated on 2026-10-04 (22:13 BST):

- Frontend and backend `npx tsc --noEmit` passed.
- Frontend `npm run build` and `git diff --check` passed.
- Navigation browser checks passed at 1440px, 1024px and 390px, including no
  floating control and a disabled Think toolbar launcher in every mode.
- Today browser checks passed at 1440px and 390px, including removal of the
  redundant prompt area and preservation of item-specific context handoffs.
- Azure authenticated reads confirmed subscription `Alliance Tenant Reporting`
  and the existing `kh-prod-web` Static Web App in West Europe.
- No provisioning, Container App update, RBAC changes or migrations apply.

Deployment completed on 2026-10-04 (21:53 BST):

- Application commit `66a4d32` pushed to `richardichogan-athena-spark-creation`.
- ACR run `ca4v` successfully built backend image `kh-prod-api:v155`.
- Container App revision `kh-prod-api-vnet--0000152` is active, `Healthy`,
  `RunningAtMaxScale`, and receives 100% of production traffic.
- Startup logs confirm migrations completed and the database pool connected.
  Existing note-image UUID lookup failures and a proxy/rate-limit configuration
  warning were observed in unchanged code; they did not prevent startup.
- Static Web Apps CLI successfully deployed the frontend to production.
- `https://athena.themicrosoftcloudblog.com/` returned the current build;
  published JavaScript and CSS SHA-256 hashes match the local build exactly.
- No resource, RBAC, secret, region or schema changes were made.

Validated on 2026-10-04 (21:49 BST) for the current full deployment:

- Backend `npx tsc --noEmit` and `npm run build` passed.
- Frontend `npx tsc --noEmit` and `npm run build` passed.
- Spark, recent activity, Today model and navigation unit tests: 21 passed.
- Navigation browser checks passed at 1440px, 1024px and 390px; Today browser
  checks passed at 1440px and 390px before deployment.
- `git diff --check` passed.
- Azure CLI authenticated reads confirmed the existing production subscription,
  resource group, Container App, ACR and Static Web App.
- Current backend image is `cad79107555facr.azurecr.io/kh-prod-api:v154`;
  deploy `v155` and retain `v154` as the rollback target.
- Dockerfile and lockfile verified: ACR will build the pushed branch with locked
  dependencies, compiled TypeScript and existing migrations.
- No templates, provisioning, policy changes, region changes, RBAC changes or
  schema migrations are involved. Existing registry authentication uses a
  Container App secret reference, not a managed identity; the new-identity
  AcrPull propagation gate is not applicable.
Properties and note-link deployment validated on 2026-10-06 (06:00 BST):

- Backend `npx tsc --noEmit` and `npm run build` passed.
- Frontend `npx tsc --noEmit` and `npm run build` passed.
- Latest fixture typecheck and desktop/mobile browser checks passed, covering
  properties, persistence/undo/duplication, linking/opening/unlinking notes,
  Connections return links and saving pending note edits before diagram creation.
- Backend document validation tests passed (22).
- Authenticated reads confirmed the production subscription is Enabled and both
  existing deployment targets are accessible.
- Previous backend image is `kh-prod-api:v156`; this deployment uses `v157`.
- Dockerfile and locked dependency build reviewed. ACR builds the exact pushed
  commit before the Container App is updated.
- No infrastructure, RBAC, policy, credentials, environment variables or schema
  changes: template compilation/what-if/provisioning checks are not applicable.

Two-canvas deployment validated on 2026-10-06 (05:14-05:18 BST):

- Backend `npx tsc --noEmit` and `npm run build` passed.
- Frontend `npx tsc --noEmit` and `npm run build` passed.
- Completed implementation verification includes 30 geometry checks, 21 backend
  validation/conflict checks, 10 Today regression checks and actual editor
  browser interactions at 1440px/390px (including icon paste/library,
  save/reopen/conflicts, export and desktop pointer/nesting/resize/connect).
- Existing resource reads confirmed subscription
  `c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`, resource group `rg-knowledge-hub-prod`
  in `uksouth`, Container App `kh-prod-api-vnet` and Static Web App `kh-prod-web`.
- Previous backend image is `kh-prod-api:v155`, ready revision `--0000152`;
  this deployment uses `v156`.
- Dockerfile reviewed: locked dependencies, TypeScript build and migration 055
  copied through `src/db/migrations/*.sql` into the runtime image.
- No new environment variables or resources are required. Existing registry
  secret authentication is unchanged; managed-identity AcrPull propagation
  checks are not applicable. No infrastructure/RBAC/policy templates change,
  so Bicep/ARM/what-if/provisioning checks are not applicable.
- ACR will build and verify the exact pushed source before the image update.

Frontend-only correction validated on 2026-10-04 (13:37 BST):

- Frontend `npx tsc --noEmit`, fixture typecheck and `npm run build` passed.
- Backend `npx tsc --noEmit` passed; no backend changes or deployment required.
- Actual Discover/Think component comparisons and Today interactions passed at
  1440px and 390px, using isolated test data.
- Azure CLI authenticated resource read confirmed the existing `kh-prod-web`
  target in subscription `c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`.
- Infrastructure, container builds, migrations and RBAC changes are not applicable:
  only the existing Static Web App's frontend content is being replaced.

Validated on 2026-10-04 (11:10-11:15 BST):

- `knowledge-hub-backend`: `npx tsc --noEmit` passed.
- `knowledge-hub-backend`: `npm run build` passed.
- `knowledge-hub-web`: `npx tsc --noEmit` passed.
- `knowledge-hub-web`: `npm run build` passed.
- Azure CLI authentication confirmed for `Alliance Tenant Reporting`
  (`c1547b0a-dbbe-4dfe-a9ff-26c6eb9f7a28`).
- Existing resource group confirmed: `rg-knowledge-hub-prod` in `uksouth`.
- Existing Container App confirmed:
  `kh-prod-api-vnet`, ready revision `--0000150`, current image `v153`.
- Existing Static Web App confirmed:
  `kh-prod-web`, hostname `nice-mud-0f780fb03.7.azurestaticapps.net`,
  custom domain `athena.themicrosoftcloudblog.com`.
- Production frontend build confirmed to reference the existing Container App API.
- Today model regression tests (9), export regression tests (4), and isolated
  browser interaction checks at 1440px and 390px passed before deployment.
- Dockerfile reviewed: locked dependencies, TypeScript build, schema and
  migrations copied into the production image. ACR performs the container build.
- No infrastructure templates are involved in this application-only deployment,
  so Bicep compilation, ARM validation, what-if, and RBAC template checks are not applicable.

### Login regression fix — frontend only (backend v165 unchanged)

- Cause: the popup-based "Sign in again" (commit `088b0bc`) needed an MSAL 5 `/signin` redirect bridge that was never added, so login was broken.
- Fix: `auth.ts`, `SignInGate.tsx` and `main.tsx` are restored to their exact pre-`088b0bc` versions; `git diff --stat 088b0bc~1` for these files is empty. The banner CSS and `SignInRequiredError` handling were removed. Saving chat drafts in session storage is unchanged.
- `npx tsc --noEmit` passed for the web app, test fixtures and backend.
- Browser suite passed at 1440, 1024 and 390, including the real reload test that preserves the draft and session.
- `npm run build` passed.
- Deployed to SWA `kh-prod-web` from `c064710`. Production `index-r_DrYltu.js` and `index-Dg_rYtuc.css` match the local build by SHA-256. The live bundle contains `acquireTokenRedirect` and none of the popup code.

## Release v250 — Athena Blueprint review and card alignment

- Scope: authored Blueprint renderer and sanitiser, click-to-comment review
  queue, full-screen diagrams, Athena job notices, and per-card style and
  alignment fixes. Adds backend dependency `htmlparser2`.
- Validation: both type checks and lint baselines pass. The full suites ran once.
  Then only the failed or affected checks were rerun: backend `designs.test.ts`
  passes 5/5, and UI `design-artifact` and `document-review` pass.
  The UI hang was an open BroadcastChannel, now unref'd under Node.
- Deployment completed at 2026-10-25T22:11Z:
  - Source `d9de395` pushed to main and the feature branch. ACR run `ca7v`
    built `kh-prod-api:v250`.
  - Revision `kh-prod-api-vnet--0000247` is Healthy / RunningAtMaxScale and
    serving live design and collaboration requests with HTTP 200 responses.
  - Frontend production deployment succeeded and serves
    `/assets/index-DJrYJiPt.js`, which matches the local build.
  - `.impeccable/hook.cache.json` was preserved and not committed.
