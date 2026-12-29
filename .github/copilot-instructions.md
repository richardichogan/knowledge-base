# GitHub Copilot Instructions

These rules apply to every change made in this repository. Follow them without exception.

Path-specific rules live in `.github/instructions/*.instructions.md` (each scoped via an `applyTo` glob) and load automatically when you touch matching files:
- `frontend.instructions.md` — `knowledge-hub-web/**` (styling, AppShell structure, compact-widget CSS)
- `backend.instructions.md` — `knowledge-hub-backend/**` (server, migrations)
- `athena-persona.instructions.md` — Athena AI persona files in both frontend and backend

---

## Clarification Before Decisions — MANDATORY

- **Ask the user for clarification before making any design or implementation decision. Wait for the answer before implementing that decision.** Use the question tool, ask one focused question at a time, and do not treat silence as approval.
- A request to implement or fix something is not permission to invent its placement, layout, controls, editing behaviour, data model, workflow or scope. Follow decisions the user has already specified; ask about anything unresolved rather than choosing an interpretation.
- Explain the proposed change and its effect on the existing experience before asking for approval. Do not substitute an announcement of what you are about to build for a question.
- Do not respond to a correction by immediately building another interpretation. Stop, identify the unresolved decision, ask, and wait.
- Preserve existing editors, action locations, properties panels and established interactions unless the user explicitly approves a change. Reusing an editor inside a different wrapper does not justify moving its controls or losing its properties/context.
- **Think is where content is created and developed. Plan manages work in progress.** Use cases, specifications, architecture documents and diagram canvases belong in Think.
- **Design is a note content type**, selected through the existing content-type control, not a separate creation button or workspace. Its four tabs point to the linked Use Case, Spec, Architecture document and Diagram canvas. Preserve the existing Think shell and properties panel across tabs.
- If any repository guidance encourages making assumptions, taking autonomous design decisions or expanding scope without clarification, this clarification requirement takes precedence. Do not add such guidance.

---

## Athena Design Guide — MUST FOLLOW

- **You MUST always follow the Athena design guide in `DESIGN.md` for every UI change. This is mandatory, not optional guidance or a final polishing step.**
- Read `DESIGN.md` and the relevant frontend instructions before creating or changing any interface, including pages, modals, panels, chat widgets, controls and their states.
- Use the guide's existing Athena/Carbon tokens, typography, spacing, hierarchy, components and interaction patterns from the first implementation. Do not introduce generic dashboard styling, raw unstyled controls or a competing visual identity.
- A UI change is not complete until it conforms to the guide, including relevant loading, empty, error, disabled, hover and keyboard-focus states. Preserve the guide's desktop and compact-chat distinctions.
- If the requested design conflicts with the guide, ask the user before deviating. Do not silently override or rewrite the guide to justify an implementation.

---

## Athena Access and Editing — MANDATORY

- **Every new or changed screen, content type and feature must be accessible to Athena as part of the implementation, not as a later enhancement.** Athena must be able to see the actual content, understand its structure and state, reason over it and, in most cases, directly edit it through supported application tools. A visible UI, title-only context or generated prose in chat is not sufficient.
- Wire the active item, tab, selection, stable identifiers and relevant structured content into the existing Athena context and server-side retrieval mechanisms. Include content held outside the note body, linked assets and relevant background-job state. Support bounded retrieval of full content when it cannot fit in page context; do not silently omit content or depend on the user pasting it into chat.
- Provide typed read and appropriate write tools using the same domain services, validation, permissions, revision/conflict checks and persistence as the normal editor. Respect existing confirmation and approval boundaries. Do not bypass these safeguards, overwrite unsaved user work or treat chat text as a successful edit.
- Keep Athena, the editor and background workers synchronised: save or reconcile pending edits before an Athena mutation, propagate saved changes back to the relevant views and refresh Athena's context when content, selection or job state changes.
- Preserve existing editors, properties panels and action locations. If an edit capability or read-only exception needs a design decision, ask the user; do not silently ship a feature Athena cannot operate.
- Verify the actual integration before declaring a feature complete: Athena can retrieve the current content, answer a content-specific question and, where editing is supported, persist an edit that appears in the normal editor without losing unrelated content. Follow the repository's existing restrictions on test execution and browser permission; identify any unverified behaviour explicitly.
- Athena must distinguish content it has actually retrieved from titles or partial excerpts, state access failures accurately and never claim to have read or changed content without evidence.

---

## No Hard-Coded Prompts — MANDATORY

- **No model prompts, instructions, skills, routines, review criteria, playbooks or writing rules may be hard-coded.** All of them must be exposed and managed through the application's existing configuration and settings functions (feature guidance in `athena_memories`, registered in `operationalGuidance.ts` and edited on the Agents page / via Athena's guidance tools).
- All prompt wording must be read from there at run time, every time. Code holds only mechanics (tool schemas, JSON output contracts, safety wrappers, control flow), never the wording itself, and no built-in copy of the text.
- New or changed prompts are seeded by migration into those settings, not added as code constants. When touching existing code that holds prompt text, move it into settings.

---

## Terminal Commands — STRICT RULES

- **Never use `head` or `tail` to truncate command output.** Run the full command or use `grep` to filter specifically.
- **Never use `curl` to test endpoints.** If an endpoint needs testing, use the existing API client or logs.
- **NEVER run test suites mid-development, including targeted or single-feature suites.** Do not run test runners while implementing, debugging or iterating. Suite execution is allowed only after the requested work is complete, immediately before an explicitly requested push or deployment. A request to implement, fix, commit or merge is not permission to run suites.
- **Full test suites (full unit, full browser, CI-equivalent runs) remain deployment-only.** Before an explicitly requested push, use only directly affected tests; before a deployment, run required full suites once. Rerun only failed or affected checks unless new evidence requires broader coverage. During development, use the required `tsc --noEmit` checks and direct inspection of the actual running application, not suites, synthetic evaluations or repeated verification loops.
- **Mobile browser testing is for the chat interface only.** All other browser journeys (including navigation, Today, Discover, notes and diagrams) must be desktop-only. Do not launch a local browser without explicit user permission.
- **Finish the requested feature before testing broadly or verifying in the browser.** Do not get sidetracked into extra checks while the feature is incomplete.
- **Never pipe to `| cat`** just to disable a pager — use `--no-pager` flags where available (e.g. `git --no-pager`).

---

## Server Management

- Before starting servers, always check if they are already running to avoid EADDRINUSE errors.
- Backend: `knowledge-hub-backend` runs on port **3000** via `node --import tsx/esm src/server.ts`
- Frontend: `knowledge-hub-web` runs on port **5173** via `npm run dev` (strictPort: true — will not drift)
- Both must be running for the app to function. If the frontend shows empty data, check the backend first.

---

## Code Changes

- **Reuse existing controls and editors whenever they already serve the need.** Do not create a separate control without a good reason; explain the reason and obtain the user's approval before diverging.
- **Every long-running job must have a background task visible in the notifications panel**, including Podcast Prep. Show its running, completed and failed states so the user can see what is happening without remaining on the originating screen.
- Design a testable proof for every behaviour change: specify the input, the observable result and what must remain unchanged on failure. For a regression, capture the failing case. Distinguish proofs written from proofs actually run; the test-execution rules above still apply.
- Follow the user's specification, including data source and workflow, without substituting a different implementation. Athena content in local development uses the production database: real drafts and approvals must work against shared production data, not an isolated snapshot or synthetic preview. Keep local automatic delivery disabled; do not disable requested editing or scheduling just because the application is running in development.
- Development against production data uses the same real Microsoft sign-in and owner identity as production, never `dev-user` or an auth bypass. Preserve production behaviour except for the explicitly requested feature; keep automatic local scheduling/delivery disabled.
- Always run `tsc --noEmit` after changes to both `knowledge-hub-web` and `knowledge-hub-backend` before declaring work done.
- Never deploy to production without an explicit instruction from the user to do so.

---

## Token and Execution Budget — STRICT RULES

- Treat tokens, tool calls and execution time as the user's money. Use the smallest scope that fully delivers the requested outcome.
- Do not launch agents or parallel work speculatively. Prefer direct, focused work; delegate only when explicitly requested or required.
- Read only relevant files and ranges. Reuse evidence already gathered; do not repeat scans, checks or builds without a concrete reason.
- Do not run production builds outside an explicitly requested deployment unless the requested task specifically requires build verification.
- Avoid open-ended review, browser verification and polishing loops. Stop once the requested outcome is implemented and sufficiently verified.
- Keep responses concise. Report the result, material uncertainty or blocker; omit repetitive narration and unsolicited extras.
- If substantial extra work is needed beyond the request, ask before spending resources on it.

---

## Azure Deployment Runbook

Production is deployed to Azure Container Apps (backend) + Azure Static Web Apps (frontend). There is no CI/CD pipeline — deploys are manual, run from a local/session shell via the Azure CLI. Always `tsc --noEmit` and build locally first (see Code Changes above) before deploying.

### Deployment scope and stopping rule

- A request to deploy existing changes is deployment-only, not permission for another review, feature iteration, refactor or unrelated fix. Follow this runbook against the existing production targets; do not reopen settled infrastructure decisions.
- Reuse completed validation for unchanged code. Run each required full release suite at most once; after a failure or necessary code fix, rerun only failed or directly affected checks. An interrupted or locally aborted suite is not a reason to restart every suite.
- Fix genuine release blockers narrowly. If resolving a blocker requires substantial extra work, explain it and ask before expanding the task; never silently ignore a known failure.
- Keep release bookkeeping consolidated. Do not make repeated documentation-only commits for intermediate check results.
- Stop after the intended release is pushed, deployed, and confirmed healthy with startup/migration logs and the served frontend checked. Do not append an unsolicited audit or polishing pass.

### Resources

Athena's hosting runs in `rg-imagine-demo-sandbox` (UK South) in subscription `sub-ibmc-projImagine-sandbox` (`a0e87231-62ce-41da-aaad-0fea0e4af991`). It was rebuilt there on 2026-12-29; open items and local-development setup are in `docs/handoff/hosting-move.md`. The former estate in `rg-knowledge-hub-prod` (Alliance Tenant Reporting) is stopped and kept only for rollback; do not deploy to it.

| Purpose | Resource | Resource Group | Subscription |
|---|---|---|---|
| Backend container app | `imagine-demo-sandbox-api` (`https://imagine-demo-sandbox-api.proudmeadow-76d6c402.uksouth.azurecontainerapps.io`) | `rg-imagine-demo-sandbox` | `sub-ibmc-projImagine-sandbox` |
| Screenshot service (internal) | `imagine-demo-sandbox-shot` | `rg-imagine-demo-sandbox` | `sub-ibmc-projImagine-sandbox` |
| Container apps environment, VNet, NAT, logs | `imagine-demo-sandbox-env`, `-vnet`, `-nat`, `-logs` | `rg-imagine-demo-sandbox` | `sub-ibmc-projImagine-sandbox` |
| PostgreSQL flexible server (private endpoint `imagine-demo-sandbox-pg-pe`) | `imagine-demo-sandbox-pg` | `rg-imagine-demo-sandbox` | `sub-ibmc-projImagine-sandbox` |
| Athena file storage | `imaginedemosandboxst` | `rg-imagine-demo-sandbox` | `sub-ibmc-projImagine-sandbox` |
| Foundry IQ search | `imagine-demo-sandbox-search` | `rg-imagine-demo-sandbox` | `sub-ibmc-projImagine-sandbox` |
| Container registry | `imaginedemosandboxacr` (images `imagine-demo-sandbox-api`, `imagine-demo-sandbox-shot`) | `rg-imagine-demo-sandbox` | `sub-ibmc-projImagine-sandbox` |
| Frontend static web app serving `athena.themicrosoftcloudblog.com` | `kh-prod-web-v2` (Standard, West Europe) — the custom domain stays here until the Cloudflare CNAME moves | `rg-knowledge-hub-prod` | `Alliance Tenant Reporting` |
| Frontend static web app (new, same build) | `imagine-demo-sandbox-web` (`https://victorious-bay-0b32aa303.6.azurestaticapps.net`) | `rg-imagine-demo-sandbox` | `sub-ibmc-projImagine-sandbox` |
| Athena AI models and embeddings (chat, standard and GPT-5.4 slots, `text-embedding-3-small`, and the Foundry IQ knowledge base's `gpt-4o` query planner) | `fdy-imagine-demo` (Foundry, `https://fdy-imagine-demo.services.ai.azure.com`, secret `foundry-imagine-api-key`) | `rg-imagine-claims-demo` | `sub-ibmc-projImagine-dev` |
| GPT-5.5 Azure OpenAI (brainstorming persona only) | `imagine-dev-temp-resource` | `rg-imagine-claims-dev-temp` | the separate Imagine development subscription (different subscription — find it with `az account list`, then `az account set` before touching it) |

### Pre-deploy sync (always first)

Build-pipeline agents merge straight into `main` on GitHub, so a local worktree can be behind. The backend image is built from GitHub but the frontend is built from the local worktree. Deploying a stale frontend silently reverts agent changes. Before every deploy:

```
git fetch origin
git merge origin/main      # stop and ask the user if this conflicts
npx tsc --noEmit           # in both knowledge-hub-web and knowledge-hub-backend
git push origin HEAD:<branch>
git push origin HEAD:main
```

Then build the backend from `#main:knowledge-hub-backend` and the frontend from this synced worktree.

### Backend deploy

```
git push origin <branch>
az account set --subscription "sub-ibmc-projImagine-sandbox"
az acr build --registry imaginedemosandboxacr --image imagine-demo-sandbox-api:v<NN> --file Dockerfile "https://github.com/richardichogan/knowledge-base.git#<branch>:knowledge-hub-backend"
az containerapp update --name imagine-demo-sandbox-api --resource-group rg-imagine-demo-sandbox --image imaginedemosandboxacr.azurecr.io/imagine-demo-sandbox-api:v<NN>
```

- `<NN>` must increment from whatever's currently deployed — check first with:
  `az containerapp show --name imagine-demo-sandbox-api --resource-group rg-imagine-demo-sandbox --query "properties.template.containers[0].image" -o tsv`
- After updating, verify the new revision before considering the deploy done:
  `az containerapp revision list --name imagine-demo-sandbox-api --resource-group rg-imagine-demo-sandbox --query "[].{name:name,active:properties.active,health:properties.healthState,running:properties.runningState}" -o table`
  — look for the new revision showing `Healthy` / `RunningAtMaxScale`.
- Check startup logs for migration/config errors: `az containerapp logs show --name imagine-demo-sandbox-api --resource-group rg-imagine-demo-sandbox --tail 30`
- New secrets (API keys etc.) go through `az containerapp secret set --name imagine-demo-sandbox-api --resource-group rg-imagine-demo-sandbox --secrets <name>=<value>`, then referenced from env vars as `--set-env-vars SOME_VAR=secretref:<name>` — never as a plain env var value.

### Frontend deploy

Build once, then deploy the same `dist` to both static web apps: `kh-prod-web-v2` serves the production custom domain `athena.themicrosoftcloudblog.com` (Azure hostname `delightful-river-0077e0b03.3.azurestaticapps.net`), and `imagine-demo-sandbox-web` is its replacement once the Cloudflare CNAME moves. Never deploy to the former `kh-prod-web` resource.

```
cd knowledge-hub-web
npm run build
$token = az staticwebapp secrets list --name kh-prod-web-v2 --resource-group rg-knowledge-hub-prod --subscription "Alliance Tenant Reporting" --query "properties.apiKey" -o tsv
npx --yes @azure/static-web-apps-cli deploy ./dist --deployment-token $token --env production
$token = az staticwebapp secrets list --name imagine-demo-sandbox-web --resource-group rg-imagine-demo-sandbox --subscription "sub-ibmc-projImagine-sandbox" --query "properties.apiKey" -o tsv
npx --yes @azure/static-web-apps-cli deploy ./dist --deployment-token $token --env production
```

### Athena Desktop release (Electron, `athena-desktop/`)

The desktop app loads the hosted site, so web/backend changes reach it through the normal deploys above. Only rebuild it when `athena-desktop/` changes. Bump `version` in `athena-desktop/package.json` first; installed copies auto-update from the GitHub release.

```
cd athena-desktop
npm test
powershell -File scripts\install-signing-cert.ps1   # once per PC; puts the Key Vault cert in CurrentUser\My
npm run dist                                         # installer in release\ (signExecutable is false, so unsigned)
$env:GH_TOKEN = gh auth token; npm run release       # publishes the GitHub release for auto-update
```

`npm run release` fails with a 422 ("Published releases must have a valid tag") after creating the release with partial assets, and it leaves `release\latest.yml` describing an earlier build. Run `npm run dist` again **after** it, then `gh release upload v<version> --clobber` the exe, blockmap and `latest.yml` renamed to `Athena-Setup-<version>.exe` / `.exe.blockmap`. Confirm the uploaded `latest.yml` SHA-512 and size match the uploaded exe (see `athena-desktop/README.md`).

Never commit the certificate or anything under `athena-desktop/release/`.
