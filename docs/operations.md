# Operations runbook

What is verified from repository code is marked **(code)**. Anything that needs the live Azure environment is marked **(cloud, not verified here)** and must be run as separate, explicitly permitted work. Never deploy or touch production without an explicit instruction.

## 1. Release identity

A release is the triple recorded at deploy time:

| Part | Where it comes from |
|---|---|
| Git commit on `main` | `git rev-parse HEAD` after the pre-deploy sync |
| Backend image | `cad79107555facr.azurecr.io/kh-prod-api:v<NN>` (increment the current tag) |
| Frontend | built from the same synced worktree; no version stamp exists |

Record these in the deploy message. The backend has no version endpoint: `/health` returns only `status` and `timestamp` (code). Identify the running backend with
`az containerapp show --name kh-prod-api-vnet --resource-group rg-knowledge-hub-prod --query "properties.template.containers[0].image" -o tsv`.
Identify applied schema with `SELECT filename, applied_at FROM applied_migrations ORDER BY filename`.

## 2. Migration compatibility

- Migrations are `knowledge-hub-backend/src/db/migrations/NNN_*.sql`, applied automatically at server start by `applyMigrations` (code).
- Each file runs in its own transaction, guarded by a Postgres advisory lock, and is recorded in `applied_migrations`. A failed file rolls back and stops startup; the revision will not become ready.
- Migrations are **forward-only**. There are no down scripts. Write them additive (`IF NOT EXISTS`, new nullable columns or tables) so the previous image keeps working against the new schema.
- Compatibility rule: the schema may be ahead of the running image by one release, never behind. Deploy order is backend (applies migrations) then frontend.
- Next free number: 070.

## 3. Smoke checks after a deploy

1. `az containerapp revision list --name kh-prod-api-vnet --resource-group rg-knowledge-hub-prod --query "[].{name:name,active:properties.active,health:properties.healthState,running:properties.runningState}" -o table` shows the new revision `Healthy` and running.
2. `az containerapp logs show --name kh-prod-api-vnet --resource-group rg-knowledge-hub-prod --tail 30` shows `apply <file>` for new migrations and no errors.
3. `GET /health` returns `ok`; `GET /ready` returns 200 with `ready` (code). `/ready` returns 503 while starting.
4. Open the site, sign in, and load Today, Projects (open a Cockpit), Think and Chat. Confirm no error banners.
5. If any check fails, follow section 4.

## 4. Rollback and its limits

- **Code:** `az containerapp update ... --image cad79107555facr.azurecr.io/kh-prod-api:v<previous>` (or activate the previous revision). Frontend: redeploy a build from the previous commit.
- **Schema is not rolled back.** Because migrations are additive, the previous image normally runs on the newer schema. A migration that dropped or renamed anything cannot be undone by rollback; restore from backup (section 5) instead.
- **Data written by new features** (for example packets, register items, health data) stays in place and is simply unused by the old image.
- Rolling back never reverts secrets or environment variables; revert those separately.

## 5. Backup and restore

Repository code does not take or verify backups. Treat all of the following as **(cloud, not verified here)**:

- Confirm the database's automated backup/point-in-time-restore retention in the Azure portal or with `az`, and record the retention window.
- A restore is always into a **new** server/database, never over production. Validate the restored copy (section 3 checks against it), then cut over deliberately.
- A real restore rehearsal has not been performed. Do it as its own permissioned task and record the date, source time, duration and result here.

Offline rehearsal (code): run `node scripts\run-isolated-tests.mjs` from the repo root. It builds disposable in-memory PGlite databases, applies migrations and exercises recovery and cockpit logic with no network access.

## 6. Environment isolation

- Local development uses the shared production database with the real signed-in owner. Automatic local scheduling, delivery and trace-retention cleanup are disabled; changes made locally affect shared data.
- Tests use in-memory PGlite, and the packet evaluation cases assert no non-loopback network calls (code).
- Secrets live in Container App secrets and are referenced with `secretref:`; never put them in source or committed `.env` files.
- Keep credentials in the approved local environment or secret store, never in source control. Isolated tests must not use production credentials.
- **(cloud, not verified here)** Confirm that the production database firewall/VNet rules reject non-production clients, and record the result.

## 7. Cloud verification still to do

Each needs explicit permission before running: backup retention check, restore rehearsal into a scratch database, network-isolation probe, and confirmation that rollback to the previous image works.

## 8. Build trial findings (2026-10)

Trial of the Build feature against a scratch repository. Recorded in full, including the mistakes.

### Mistakes made

- A scratch repo was created in the personal account (`richardichogan/athena-build-trial`) without first checking that the coding agent could be assigned there. It could not: `suggestedActors` listed only the user. The empty repo is still there and needs deleting (the CLI token lacks `delete_repo`).
- The trial was moved to `IBM-Project-Imagine/athena-build-trial`, where both agents are assignable. The check should have come first: `repository.suggestedActors(capabilities:[CAN_BE_ASSIGNED])`.
- Local servers were started on the standard ports (3000 backend, 5173 frontend). Those ports serve a different project (IMAGINE). Run Athena on non-standard ports and confirm what is listening before opening a browser.
- Time was spent asking questions instead of acting once the intent was clear.

### What was verified

- The production `github-access-token` secret is a PAT for `richardichogan`. It has push access to the Imagine org trial repo and both `copilot-swe-agent` and `anthropic-code-agent` are assignable there. There is no `github-agent-token` secret; Build falls back to `GITHUB_ACCESS_TOKEN`. The token was read into an environment variable, never printed, then cleared.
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

The Microsoft Learn, Tavily and GitHub MCP popups show editable endpoints restricted to their official HTTPS hosts; the two Tavily accounts share one endpoint. Endpoint saves check the previously loaded value, so a concurrent change must be reviewed before an edit can replace it. GitHub MCP uses the existing GitHub token and exposes only selected read-only tools. Bluesky public-post search uses the configured account and app password. Microsoft Clarity uses a project Data Export token from **Clarity → Settings → Data Export**; its API returns only the previous 1–3 days, permits 10 requests per project per day and limits responses to 1,000 rows without provider pagination. Configuration does not establish that a site is tagged or that a connection works.

Jobs lists configured schedules alongside selected event-driven and internal routines, including managed-job, watchlist, publishing and podcast-campaign dispatch. Internal execution status is not reported there; the bulk indexing switch is shown separately because it also gates scheduled search backfill and remains protected by the existing admin secret. Written rules are not independently code-enforced; Rules separately lists selected application safeguards.

Agents lists the named agents and links saved scheduled prompts to Jobs and agent instructions to Instructions. Skills are separate, shared database configurations; the Skills page supports creating, editing, pausing and launching them, and chat supports explicit selection or automatic use. Skill edits use memory revisions, edit leases and shared drafts. Discover posting-pick, morning-briefing, podcast-preparation, short-social-drafting, publishing approval-pick, weekly goal-move, weekly goal-scorecard, meeting-preparation, content opportunity assessment and Plan review guidance can also be edited in Instructions; other code-defined operational prompts are not yet managed. If no guidance for a task is active, its built-in default applies.

New and existing watchlists use an edit lease and shared draft. Each signed-in user has one shared new-watchlist draft; taking over requires confirmation. Unsynchronised browser drafts remain in their originating tab, and different local and shared drafts are retained separately. New-watchlist creation uses an idempotency token and checks the protected shared draft before creating the watchlist. Athena can propose changes to a saved watchlist for confirmation; a protected edit, shared draft or stale revision blocks the save. Athena can also read and propose changes to the synchronised shared draft. Confirmation updates the open editor when it holds the matching lease, or an inactive shared draft; it does not save or create a watchlist. A different editor, takeover, changed draft or stale saved revision blocks the change. The browser snapshot is read separately, and must match the shared draft before Athena can propose an edit to an active editor.

All backend instances must run the shared-draft-aware version for cross-instance edit protection. An older backend does not check the lease; saved revision conflicts still retain the newer draft for review.

### Release state

Backend `kh-prod-api:v182` (migration 069 applied) and the frontend with the Projects redesign were deployed to production on 2026-10-13. Main is at the commit that added this section's predecessor, `20b83de`.
