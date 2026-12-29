# Athena AI evaluation suite

The evaluation suite combines deterministic backend regression tests with an opt-in model-backed outcome loop. The two parts answer different questions: deterministic tests protect contracts and failure paths; the outcome loop checks whether a configured model and supplied feature guidance achieve representative user outcomes. By default that guidance comes from migration seeds and may differ from current application settings. Neither part alone proves that the entire application works end to end.

## Run

From `knowledge-hub-backend`, run the deterministic backend suite with:

```powershell
npm run test:isolated
```

Run the model-backed synthetic outcome suite with configured inference credentials and a unique report path:

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
node --import tsx/esm .\scripts\athena-outcome-eval.ts --live --case=all --streak=5 --repairs=10 --max-calls=1000 --report=".\athena-outcomes-$stamp.jsonl"
```

To use the production model settings, run the same evaluator through `scripts\athena-outcome-live.ps1`. It reads the Azure OpenAI settings from the production container app into that process only, so it needs `az login` with access to the sub-ibmc-projImagine-sandbox subscription:

```powershell
.\scripts\athena-outcome-live.ps1 -Cases blog,newsletter -Report ".\athena-outcomes-$stamp.jsonl" -Streak 5 -MaxCalls 400 -Repairs 2 -Diagnostics
```

The model run is opt-in and billable. Its configured request limit (at most 1,000) and one-hour deadline cover the entire invocation. `--streak` accepts 5–10 consecutive fresh-case passes; `--repairs` accepts 0 up to the configured request limit, with all attempts sharing the same request and time budgets. A family needs about six model requests per case, so a five-pass streak costs about 30 requests and `--case=all` cannot finish every family within one invocation. Run the families in comma-separated batches (`--case=blog,newsletter,...`), in parallel if needed; persistence is mocked in-process, so batches do not interfere. Each family uses a randomized case order, recorded through its attempt IDs. Cases can recur across runs: randomization reduces fixed-order bias but does not make different runs independent. Passing repair candidates are staged next to the report as `<report>.settings.json`; conflicting candidates for the same setting are omitted and reported. The file is local evaluation input, not application settings: a candidate has passed its originating family only. Promote it only through the confirmation cycle below. The evaluator never changes application settings. It uses synthetic fixtures and mocked persistence; it does not replay private conversations or read/write production records. Its in-memory Think page simulates the application shell, not a saved note or deployed frontend; separate receipt and persistence checks are still required. Reports and staged settings contain synthetic evidence or guidance and model/configuration fingerprints; retain them as evaluation artifacts and do not put credentials in the report path or input.

`--settings` accepts a JSON object mapping registered operational-guidance IDs to nonempty strings, including supporting guidance as well as a family's repair target. Missing IDs still use migration seeds, so a partial export does not establish that the evaluation matches live configuration. Settings may contain private information and are sent to the configured models when used; review and protect the file accordingly.

For investigation, add `--diagnostics` to include synthetic replies, saved note content, failed draft arguments and the judge's stated reason in the report. The default report records counts and outcomes without generated copy. Judge-assessed cases also record a 0–10 quality score; uncertain results are unscored. The `quality-ranking` report orders families by the mean score of fresh, scored cases on their final version, excluding replayed cases, and records sample sizes and whether every selected family finished. Cases stopped by deterministic checks and specialist-only checks have no judge score, not a zero. Scores are model judgments of individual synthetic cases, not success percentages or an alternative to the pass gate; different families can have different, small samples. Keep diagnostic reports in session artifacts rather than committing them.

Repository validation rules still apply: do not run the isolated test suite during implementation; it is reserved for explicitly requested push/deployment validation. Type-check affected backend code with `npm run typecheck`. A request to run the synthetic outcome evaluation does not authorize deployment or migration.

## Self-improvement cycle

When a family fails, the evaluator asks the repair model for an addition to that family's guidance, then retries on fresh cases until the family reaches its streak or the repair budget runs out. A repair that passes its own family can still break another family that shares the setting, so `scripts/athena-outcome-promote.ts` turns repairs into application guidance only after the combined repairs pass every family again, unchanged:

```powershell
# 1. Baseline on migration-seeded guidance, with repairs, in batches.
node --import tsx/esm .\scripts\athena-outcome-eval.ts --live --case=<batch> --streak=5 --repairs=2 --max-calls=400 --report=.\A1.jsonl
# 2. Combine passing repairs per setting. Prints the families that must be confirmed.
node --import tsx/esm .\scripts\athena-outcome-promote.ts merge --baseline=.\A1.jsonl,.\A2.jsonl --out=.\A.merged.json
# 3. Confirm with no further repairs, on the same code, fixtures and models.
node --import tsx/esm .\scripts\athena-outcome-eval.ts --live --case=<printed families> --streak=5 --repairs=0 --max-calls=400 --settings=.\A.merged.json --report=.\B1.jsonl
# 4. Write a guarded migration only if every family that passed the baseline passes the confirmation unchanged.
node --import tsx/esm .\scripts\athena-outcome-promote.ts promote --baseline=.\A1.jsonl,.\A2.jsonl --confirmation=.\B1.jsonl --settings=.\A.merged.json --migration=.\src\db\migrations\NNN_outcome_repairs.sql
```

Promotion is all or nothing. It refuses reports from different code, fixtures or models, settings that were not the ones confirmed, a family that appears in two reports, and any family that failed or needed another change in the confirmation. The generated migration appends each addition once, guarded by `STRPOS`, so it keeps wording the user has edited since. Review the migration like any other change; it reaches production only through a normal deployment. Evaluation guidance comes from migration seeds, so a setting the user has edited in the application can differ from what was evaluated.

## Production evidence

Families should follow what actually goes wrong. Chat turns are traced in `ai_turn_traces` and `ai_turn_trace_events` for seven days. Review failures and repeated reviewer rounds with a read-only query such as:

```sql
SELECT e.trace_id, e.created_at, e.payload->>'name' AS name, e.payload->>'attempt' AS attempt,
       e.payload->>'pass' AS pass, left(e.payload->>'findings', 400) AS findings
FROM ai_turn_trace_events e
WHERE e.kind IN ('quality.review', 'quality.review_failed', 'turn.error') AND e.created_at > now() - interval '7 days'
ORDER BY e.created_at DESC;
```

Signals that the user did not get what they asked for, even without negative feedback, include repeating the same request, a complaint followed by the same command, "start again", and a later chat asking for a fix to the same outcome. Turn each recurring pattern into a family that paraphrases the request shape; never copy private conversation text into fixtures.

## Recovery proof coverage

The `agent-workforce` regressions cover delivery of pending specialist notices, including rollback, fair retries after a conversation-specific failure, and no duplicate messages. Jobs completed by older workers retain their prior delivery behavior; historical outcomes are not replayed. A deleted conversation is recorded as unavailable rather than redirected.

The same regressions cover bounded retries of confirmed model timeouts during manual-blog generation. They do not retry an uncertain acceptance or save.

Recovery regressions also cover atomic specialist job transitions and task-activity receipts, including retry after a receipt write fails. A chat retry of a paused specialist retains the pause until successful completion, including across a clean job restart.

For Daily Insights, the staged import is removed with the job outcome, not before it; a failed or stale outcome leaves it available for recovery.

Design save recovery proofs cover a Spec or Blueprint saved before a worker interruption: the job retains a transactional receipt and does not regenerate over later work. The bounded recovery path reports when a newer revision or changed sources require review.

Podcast script and recording-teaser proofs cover transactional save receipts, bounded interruption recovery and preserving later edits. They do not establish end-to-end recovery for every podcast or specialist workflow.

## Agent coverage

The registry has twelve workforce roles. This matrix separates deterministic coverage from model-backed outcome coverage; a deterministic test that stubs model responses is not a live model-quality evaluation.

| Workforce agent | Representative deterministic coverage | Current model-backed outcome coverage |
| --- | --- | --- |
| Athena — orchestrator | `athena-dialogue`, `ai-flow`, `chat-decisions`, `tool-catalog`, `context-selection-handoffs`, `agent-workforce` | Synthetic Chat families in `athena-outcome-eval.ts`; not all Chat tools or orchestration paths |
| Iris — researcher | `chat-research`, `document-reading`, `document-review`, `knowledge-*` | `research` checks a resumed checkpoint and cited result; not full external source acquisition |
| Calliope — author | `blog-specialist`, `content-drafting`, `blog-editorial-quality`, `blog-paragraph-workflow`, `blog-quick-take`, `linkedin-draft` | Blog, newsletter, promotion, sample, and source-grounded Chat writing paths; not every authoring specialist |
| Momus — editorial critic | `blog-editorial-quality`, `weekly-model-contract`, `document-review`, `review-packets` | `quality-review` checks acceptance of a source-supported summary and rejection of an unsupported claim; does not cover every editorial workflow |
| Echo — podcast producer | `podcast-chat`, `podcast-prep`, `podcast-prep-document`, `podcast-campaigns`, `podcast-script-worker` | `podcast-weekdays` checks two missing weekday drafts, preserved existing posts and transcript-grounded quotes; does not cover approval, scheduling or delivery |
| Daedalus — product architect | `designs`, `use-cases`, `demo-specification`, `project-work-types` | `use-case-spec` checks a product specification built from a synthetic source and linked to its use case; the judge also sees the record, sources and required headings the drafter was given; persistence is mocked |
| Ariadne — visual designer | `diagram`, `diagram-layout`, `diagram-context`, `diagram-drilldown`, `imagine-html-design` | `diagram-candidate` checks two requested steps and their connecting flow in a separate synthetic candidate; storage is mocked and no existing diagram is edited |
| Themis — verifier | `document-review`, `blog-editorial-quality`, `review-packets`, `workforce-definition-readiness` | `link-replacement` checks choosing a relevant synthetic search result and declining unrelated results; does not exercise live web acquisition |
| Hephaestus — build coordinator | `build`, `demo-package`, `demo-specification`, `agent-workforce` | `build-decomposition` checks a reviewed synthetic task plan and dependency graph without creating issues or deploying |
| Argus — intelligence analyst | `weekly-microsoft-digest`, `weekly-model-contract`, `discovery-context`, `email-account-connections` | `weekly-evidence` checks a supported synthetic update is retained and an unsupported announcement is excluded; does not exercise external source acquisition |
| Metis — work analyst | `daily-insights`, `project-progress-review`, `task-assistance`, `workforce-definition-readiness` | `metis-briefing` checks extraction of a synthetic owner's action while excluding a colleague's action; does not cover task persistence or duplicate matching |
| Socrates — learning tutor | `quick-learning` | `learning-review` checks acceptance of a source-supported answer and rejection of an incorrect answer key; does not exercise question creation, real source fetching or persistence |

The 52 current families are generated synthetic variants, not independent historical chats. They focus on Chat writing/editing, delivering a requested draft in chat without changing the open note, exact word-count requests, switching to a new shared-link request without premature filing, podcast Prep versus script routing, title and formatting preservation, review-versus-edit intent, source boundaries and provenance, incomplete meeting excerpts, failure reporting, task, calendar and unavailable-image-action honesty, one Iris research checkpoint and narrow checks of the other workforce roles. Four families reproduce the shape of failed production requests: `training-script-sections` (a Script saved as one undivided block instead of separate sections with their own spoken text), `complaint-command` (a complaint that repeats an unfinished command after a clarifying question), `start-again` ("remove all the sections and start again" with pasted review notes) and `combine-sources` (a new Script merging facts from two earlier chats). Four more test context failures with the pilot note open: `poisoned-history` (an earlier reply stated a figure the note does not contain), `distraction` (long irrelevant earlier exchanges with figures of their own), `confusion` (a similar report about another pilot) and `clash` (a fact the user later corrected). A green run is evidence for the tested families only—not evidence that the whole agent team is “bulletproof.”

Every report lists the current workforce roles and the selected families mapped to each. Any mapped role is marked only `partial`; missing roles and newly added unmapped families are called out explicitly. An `--case=all` run exits unsuccessfully if roles are uncovered or families are unassigned, even if all executed families pass. This does not automatically detect every new interaction within an existing role.

## Maintaining coverage

When a user-visible capability, specialist, tool contract, reviewer, destination, or persistence path changes:

1. Add or update a deterministic regression in the existing relevant `knowledge-hub-backend/scripts/*.test.ts` file. Cover the requested action, its observable saved result or receipt, and what must remain unchanged when it fails.
2. For model-generated behavior, add or update a synthetic family in `scripts/fixtures/athenaOutcomes.ts`. Give it varied holdout inputs, independent evidence assertions, and bounded failure cases; do not copy private conversation text into fixtures.
3. Keep prompts, reviewer instructions, and repair guidance in their managed application settings. Fixtures define synthetic requests and observable contracts, not hard-coded model instructions.
4. Add the family and its owner to the coverage matrix, then run its targeted outcome case and the complete outcome suite after the implementation is finished. Record the report and explain any `inconclusive`, `repair-limit`, `no-candidate`, or `cases-exhausted` result; none is a pass.
5. Add a dedicated model-backed family for each specialist before claiming model-quality coverage for that role. A Chat handoff or a mocked worker test is not a substitute for checking the specialist's output, review, persistence, and failure behavior.

Run the all-family model suite after changes to agent behavior or guidance, before a planned release, and weekly through the self-improvement cycle above. Each week, also mine the past seven days of traces for new failure patterns and add families for them. Review family verdicts and the frequency of reported failure categories to rank recurring weaknesses. The five-pass gate is a strict acceptance threshold for one family/version, not a population-wide success percentage or a numeric comparison between agents. Report coverage gaps and uncertain results alongside any passing families.
