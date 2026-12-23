# Athena Desktop

A Windows app (Electron) that opens the hosted Athena site and gives it access to folders you choose on this PC.

## Athena chat

The installer adds an **Athena** shortcut to Start and, when desktop shortcuts are enabled, your desktop.
It opens the full workspace. Chat is the floating Athena chat inside that window; there is no
separate chat window. `Ctrl+Shift+C` opens the floating chat over the current page and
`Ctrl+Shift+H` brings Athena to the front. Athena chat links (for example **Open podcast brief**
on Today), chat notifications and old **Athena Chat** shortcuts (`--chat`) also open the floating
chat in the existing window without reloading it, so unsent drafts are kept.
The standalone `/chat` app remains for phones (the PWA at 640px or narrower).
The existing browser/PWA sign-in and local draft storage remain separate from Electron's.

Version 0.1.2 added a standalone chat shortcut and window. Later versions remove them and
delete the **Athena Chat** shortcuts that older versions created.

- **Index**: files in your chosen folders (PDF, Word, PowerPoint, Excel, CSV, Markdown, text) are uploaded to your Athena library and kept in sync while the app is open. Files that can't be indexed are listed under "N files not indexed" in Documents → Folders on this PC, with the reason.
- **Read**: in chat, Athena can read files in those folders (`read_local_file`).
- **Write**: Athena can propose a change to a file (`propose_local_file_write`). It appears in chat as a diff; nothing is written until you click Apply. If the file changed on disk since the diff was shown, Apply stops and shows the new diff.

Only the folders you add are reachable. Paths are checked after resolving symlinks and junctions, so a link can't reach outside a folder.

## Paste sources

When a paste creates a source caption in a note, Athena records the paste time.
While Desktop is open, it checks the Windows clipboard owner to identify supported
apps and, when provided, a Word document name or HTML source URL. Clipboard-owner
details are held in memory; the editable caption is saved with the note. Some apps
do not provide source details, and browser/PWA pastes cannot use the Desktop
clipboard owner. In those cases the caption says it was pasted from an external
source. This requires an updated Desktop app as well as the updated web app.

## M365 Daily Insights

In Library → **Folders on this PC**, choose **Add Daily Insights** and select the
folder M365 Copilot writes into. This explicitly enables structured capture for
that folder; ordinary folder indexing still never creates tasks. No folder named
“Daily Insights” is implicitly enabled.

Keep reports named `Daily-Briefing-YYYY-MM-DD.md`. Athena reads each briefing
for meaning using the existing Azure AI bulk model: work the user needs to do,
today's diary and relevant learning. This is not a fixed-format data import.
Structure, headings, labels and available information may change daily; tasks
can be expressed in prose without a project, owner label, deadline or citation.
Missing optional information remains absent, never invented. Direct requests
addressed to the user in their personal briefing can identify their work; another
person's task merely mentioning them does not assign it to them.

Source passages support recognised facts. Unsupported optional metadata produces
a review warning, not rejection of otherwise supported work. Summary counts and
model completeness flags do not gate processing. Repeated meetings, private
appointments and overlaps are legitimate diary context, preserved as separate
listed occurrences, not treated as errors. Unknown times are not invented.
The complete original briefing is retained in the receipt. An identifiable
learning passage is copied verbatim; without a separate passage, the whole
briefing is retained as context. Unavailable AI, malformed output, contradictory
report dates or unsupported essential facts still fail explicitly, with one AI
correction attempt; there is no regex-parser fallback.

- All new reports are processed oldest first, so an offline gap is caught up
  and the latest report is not missed. Same-day corrections replace that day's
  imported diary entries and yesterday's knowledge document.
- Only explicit tasks owned by the user are added to Plan's inbox. Exact deadlines
  become dates; “this week”, “overdue”, “before the meeting” and other vague
  deadlines remain verbatim in the task with a review warning, never guessed.
- Tasks deduplicate across reports. Completed, archived, deleted, manually
  created and user-edited tasks are preserved; removing an action from a report
  does not delete a task.
- Metis compares proposed actions with the complete saved task history across
  all columns, statuses and projects, including archived/rejected Inbox items.
  Reworded copies of the same action link to the original without reopening or
  overwriting it; genuinely different follow-ups remain separate. Matching uses
  the action and source context, not title equality alone. A changed task history
  during review fails explicitly for retry, rather than saving a stale match.
- Meeting times use Europe/London (BST/GMT); free-time rows aren't meetings.
  Yesterday's knowledge is saved as a dated Library Markdown document, retaining
  source provenance. The original local files are **never deleted**.
- The capture endpoint (`POST /api/capture/daily-insights`) has its own durable
  transaction/receipt, separate from upload indexing. Failed captures retry on
  the next eligible attempt even if the original file is already indexed.
  Library indexing still runs on startup, filesystem changes, **Sync now**, and
  every minute while Desktop is open.
  Unchanged/stale reports reuse the receipt without another model call; identical
  simultaneous requests share extraction within the backend process. AI runs
  before the write transaction; the transaction rechecks receipts for races.
- Library shows processed report dates, task/diary counts and deadline/project
  review warnings. Failure details are under **sync issues**.

The backend needs migration `088_daily_insights.sql`, applied by the existing
startup migration runner when an approved deployment occurs. Do not manually
run it against production for validation. The named source picker requires a
rebuilt/reinstalled desktop executable (`npm run dist`); the exact authorised
path fallback works with the existing executable after the web/backend changes
are deployed. A browser/PWA or cloud backend cannot read this PC's files.
The Alliance OneDrive configuration is not involved or changed.

### Scheduled imports and file outputs

Use **Tools → Jobs** or discuss the job with Athena in any chat to configure
its days, times, timezone and source device/folder. Desktop registers its
already-authorised folders while open; adding a path in chat does not grant
filesystem access. Jobs uses the existing desktop file bridge, so these controls
do not require a new Electron build.

Daily Insights starts as an incomplete paused job. Legacy automatic capture
continues until the configured job is first enabled for this device. After that
transition the managed schedule governs capture, including while paused; it
does not fall back to the old minute-by-minute importer. The selected dated
report is imported once, waiting for late OneDrive delivery until the next
occurrence. On reopening the app, only the latest eligible scheduled occurrence
catches up; older missed occurrences are audited, not replayed as a backlog.
This does not configure M365 Copilot's own report-generation schedule.

Scheduled Markdown outputs use a unique `athena-<run-id>.md` filename in an
authorised output folder. Existing different content is never overwritten.
Run results and import warnings are available in Jobs; desktop transport and
permission failures also appear in Library's sync issues.

## Develop

```
npm install
npm start          # against production (https://athena.themicrosoftcloudblog.com)
npm run start:local  # against the local web dev server on :5173
npm test
npm run test:navigation  # actual Electron sign-in POST and callback regression
```

## Build the installer

```
npm run dist       # release\Athena Setup <version>.exe
```

The installer is unsigned. Windows SmartScreen shows "Windows protected your PC": choose **More info → Run anyway**.

Version 0.1.1 fixes Microsoft security-registration sign-in: submissions to
`mysignins.microsoft.com` stay inside the sign-in window so their POST data and
session are preserved. Microsoft pages cannot use Athena's local-file bridge.
To upgrade, close Athena and run the newer installer; existing settings are retained.

## Release (auto-update)

Bump `version` in `package.json`, then `$env:GH_TOKEN = gh auth token; npm run release`. Installed copies pick up the GitHub release on next start.

`npm run release` currently fails with `422 Published releases must have a valid tag`
after creating the `v<version>` release with only some assets. It also rebuilds the
installer without rewriting `release\latest.yml`, so that file no longer matches the
new exe. To finish the release, run `npm run dist` **after** the failed release, then upload the three
files under their dashed asset names:

```
npm run dist
# copy to a temporary folder as Athena-Setup-<version>.exe, Athena-Setup-<version>.exe.blockmap and latest.yml
gh release upload v<version> --clobber <exe> <blockmap> <latest.yml>
```

Check that the SHA-512 and size in the uploaded `latest.yml` match the uploaded
exe; a mismatch breaks auto-update. To install locally without the update prompt,
run `release\Athena Setup <version>.exe /S` while Athena is closed.

Version 0.1.18 packages the updated presentation renderer: connectors align with
their visible subjects, branching connections stay symmetrical, and the final
slide carries the brand pack's closing mark regardless of its template.
