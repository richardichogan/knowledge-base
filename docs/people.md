# People

Open **Tools / People** to search, add, edit or delete contacts. A contact holds
their name, email aliases, organisation, role/relationship, topics and notes.
Email-report imports also retain the source, period, contact group and email
count. Counts are historical snapshots, not a live mailbox connection.

Choose **Import contact report** and select a Markdown report with tables
containing `Name`, `Email` and `Organisation` columns. `Main threads` (or
`Main thread`) and `Emails sent to them` are optional. Review the preview before
saving. Duplicate names within a report are combined; addresses are normalised
and retained as aliases. Existing contacts match by email, or name and
organisation. Reimporting replaces the snapshot count, not adds it. Existing
hand-written notes and roles are kept. Conflicting matches fail the entire
import rather than silently merging different contacts.

Contact reports are imported into the authenticated backend database.
Migration `085_people.sql` creates the table. Migration `086_people_seed.sql` is
a no-op; it once seeded an installation-specific contact list. Contact data lives
only in the backend database, not in the website bundle or the repository.

## Mentions

- In a Think note, type `@` followed by a person's name, email or organisation.
  Select a **Person** result to insert a stable entity mention, with a preview
  and a link to their People record. Renames resolve automatically; deleted
  contacts show as unavailable. Notes mentioning people are indexed for backlinks.
- In meeting transcripts, Think uses the **Attendees** line to match Teams
  display names to saved email addresses. A different display name can point
  to the same person without renaming them or creating a global nickname.
  The suggestions bar favours attendees for short names and lets you choose
  when more than one person matches.
- In Athena chat, type `@` and start the name. Use the arrow keys and Enter/Tab,
  or click a result. The inserted Markdown link stores the person's stable ID.
  On a chat turn the backend resolves up to ten explicitly mentioned contacts
  from the current message and recent user turns, providing current contact
  details and the report period to Athena. Existing project `@mentions` still
  work and do not consume person links.
- Without an `@mention`, Athena can look a contact up with the read-only
  `read_people` tool: a search by name, organisation, role or email (up to ten
  results), or one contact by ID with notes, email topics, company and
  workstream roles. It is unavailable in conversations with source
  restrictions. Athena cannot create contacts or edit their details.
- The People page tells Athena which contact is open (or the current search),
  so "who is this?" works there. Unsaved form edits are not visible to Athena.

The page is also reachable at `/people?personId=<id>`.

## Key contacts and "To raise"

- **Keep in touch.** Edit a person and set **Keep in touch every (working
  days)** to make them a key contact; leave it empty otherwise. When the Daily
  Briefing has not mentioned them for that long, Athena may propose a note under
  Today › Meeting preparation › Keep in touch, but only when there is something
  worth sending. A contact report import never changes this setting.
- **To raise.** A person's record has a **To raise** list: things to bring up
  the next time you talk. Add an item, tick it once raised (it moves to
  **Recently raised**), or remove it. Open items also appear under that
  person's meetings in Today's prep cards and in **Prepare meeting**.
- Athena reads and changes both with `manage_person_agenda`, only when asked
  ("raise the budget with Chad next time", "keep in touch with Anya every 15
  working days").

## Companies and programme representation

Open **Tools / Companies** for dedicated company pages. Record a description,
website and programme/project links. People and Companies pages link to each
other; they are not special kinds of notes.

On a person page, choose **Edit relationships** to link their company and add
programme-specific roles. Each role can explicitly name the company they
represent. For example, a person can be linked to a consultancy and recorded as its
representative on a client account. A person's general role and legacy organisation
text remain separate and unchanged.

In notes or Athena chat, type `@` and a name to select an existing person/company
or choose **Create person** / **Create company**. Creation inserts a stable link
without leaving the editor. Existing exact matches are offered instead of a
duplicate creation action. Edit the new page to record its relationships;
Athena does not infer them from the note or project where it was created.

New Think notes and imports automatically link unique existing names, including
repeated speakers in transcripts. For an unknown name, **Create** in the note's
suggestions bar creates the person or organisation and links its occurrences.
Only you can do this. **Dismiss** remembers that name for this note alone.
Neither recognition nor dismissal creates a record.

Company mentions support previews, note backlinks and exported links. Chat
mentions resolve saved company details and explicitly recorded programme roles
on the server. The company route is `/companies?companyId=<id>`.

Migration `093_company_people_relationships.sql` is additive. It does not
convert organisation text into company links or seed any company/person roles.

## Directory read contract

Keep the existing routes, `api` facade and saved IDs. The following are source
baselines for the [operation register](operations.md#operation-register), not
measured timings. Query counts exclude authentication, telemetry and separate
UI requests.

| Caller | Saved result | SQL calls |
|---|---|---|
| `GET /api/people?q=...` | Full matches across name, organisation, role, email aliases, threads and notes | 1 |
| `GET /api/companies?q=...` | Name matches only. `projectIds` is the sorted union of linked and represented workstreams | 1 |
| `GET /api/people/:id`, `GET /api/companies/:id` | Exact saved record; missing ID is `404 NOT_FOUND` | 1 each |
| `GET /api/people/:id/relationships` | Employer ID and assignments by project ID; represented company may differ or be null | 2 on success |
| `GET /api/companies/:id/people` | People linked by employer or representation, with project role when present | 2 on success |
| `read_people` search | Up to 10 matches in the same order plus total; no notes or threads in this projection | 1 |
| `read_people` by ID | Contact with notes and threads capped separately at 3,000 characters, truncation flags and up to 50 joined relationship rows | 2 on success |

HTTP list queries default to empty and check the raw string length **before**
trimming. Repeated values and more than 200 characters return `422 VALIDATION_ERROR`
before SQL. `%`, `_` and backslash are literal; order by lower-case name, then ID.
Preserve `{success:true,data}` and `{success:false,error:{code,message,fields?}}`.
The tool requires an ID or nonblank search; it does not inherit the HTTP length
check. Do not impose one silently. Explicit workstream restrictions, a retrieval
scope, failed exclusions or any excluded IDs block the directory tool before SQL.

**Application dispatch.** `services/directory.ts` centralises the HTTP
query check in `searchPeople` and `searchCompanies`. For Athena, `findContactMatches`
uses the same literal predicate as `listPeople`, but projects only contact summary
fields and a window count, returning at most ten rows from SQL. `readContactDetail`
loads the person before calling `contactRelationships`; missing IDs skip the join.
The adapter still owns URLs, guidance and access checks. The routers and
`executeToolCall` use these readers by default. Only `scripts/people.test.ts`
retains the previous readers. It injects them before and after exercising the
defaults against the same records and compares response envelopes, complete
tool results and query counts. Restricted turns reach neither reader. No
client flag or tool argument changes dispatch. Writes keep a single owner.

`savePersonRelationships` uses the same `contactTransaction` as person saves,
company saves and imports. The contact service owns the advisory lock;
`db/transaction.ts` owns the connection and transaction. A rollback failure
discards the connection, preserves both errors and does not retry. The
relationship service validates the request before acquiring the
connection and locks the person before checking references. `deletePerson`
owns the existing single delete; the HTTP router returns the original receipt
or not-found response. Neither operation introduces an additional writer.

The isolated write scenarios in `scripts/people.test.ts` require:

- A create and rename keep the same ID, normalised email and owner cadence.
  Reversing the reader must not submit again. A conflicting alias leaves both
  contacts unchanged.
- A company rename retains the client role on a kept project and adds a partner
  link for a new one. A missing project rolls back the rename as well as the links.
  A duplicate name cannot create a second company. Both list readers and the
  detail endpoint must agree after reversal.
- A missing workstream rejects the replacement. A fixture-only uniqueness
  constraint also forces the second role insert to fail **after** replacement
  starts. The original employer, represented company and roles must survive.
- Invalid imports acquire no writer. A single valid batch merges aliases and
  updates snapshot counts without overwriting handwritten notes, role or cadence.
  An ambiguous match later in a batch rolls back its preceding update and insert.
- Deleting one person removes only their agenda and roles, not the other
  contact, their assignment or the original Think note. After reader reversal,
  repeating the delete must return the same 404 as any missing person.

Keep `personId` and `companyId` in the URL. Preserve React Query list keys
`['people', query]`, `['companies', query]` and detail keys `['person', id]`,
`['company', id]`, `['company-people', id]`, `['person-relationships', id]`
and `['person-agenda', id]`. The email recipient picker also calls `getPeople`
under `['share-email-contacts', contactSearch]`. Projects and the relationship
editor share the unfiltered `['companies', '']` lookup. Check that narrowing a
list and refreshing do not switch identity, lose a pending edit, select a
recipient or change a workstream association.

`PeoplePage` supplies the selected ID, loading/error and edit state, saved
notes and threads (1,500 characters each, with original lengths) or the
unselected search and match count to Athena. The separate `read_people` tool
limits above still apply. `CompaniesPage` supplies the selected ID, saved
record and people query status, relationship count and whether a form is open.
`read_open_company` reads that saved company and project IDs, plus 25 people
or representative rows at a time. Follow `nextOffset` until null. Neither
unsaved fields nor an alternative company ID are tool inputs. An unselected
list or new form does not select a company. Follow-ups retain the selection
unless dismissed. Source restrictions apply as for `read_people`; the form
remains the only editor for company details.

For each reader, use the same disposable records with the baseline, candidate,
then baseline dispatch. Compare IDs, order, fields, roles, errors and query
counts, not raw contact data in logs. For the first write, submit **one**
requested agenda change, compare the returned ID and actor with the normal
agenda read, then revert the reader without replaying the write. A read-only
turn or invalid association must leave saved state and pending input intact.
The opt-in desktop `people` browser mode checks an alias search, the selected
URL and Athena context, and an unsaved name through filtering, refetch and
save rejection. It submits from `AIChatPage`, checks the selected contact
on the request, and supplies an in-memory agenda write and a simulated
server-sent completion event. The real chat handler must refresh the agenda
and display one attributed item without a second submission. When the stream
is lost, both an open chat and the launcher use the exact saved turn's
`manage_person_agenda` source to refresh the agenda, contact, Today and
meeting preparation. They do not resubmit the action or use the reply text as
a receipt. An unrelated or ambiguous history result triggers no refresh.
The isolated reader comparisons and reversal are recorded in `operations.md`;
they do not prove Microsoft sign-in, a live Athena answer or an editor refresh.

## Diagram and image controls

Diagrams now offer live edge/centre alignment guides, including during resizing.
New standard Process, Document, Container and Swimlane shapes start with no
background fill instead of a dark neutral background. Coloured defaults and
AI-flow presets are unchanged. Existing shapes retain their saved colours;
use the fill controls to apply a background when needed.
The default grid spacing is 10 units; use the spacing selector for 5, 10, 20
or 40 units. Hold Alt to bypass snapping and guides. The saved spacing is
retained in SVG and draw.io exports. Standard diagrams also offer the existing
Specialist Agent preset directly from their palette.

New diagrams keep a stable URL so refresh does not return to Notes.
The drill-down icon sits at the top-left of a shape, leaving the top-right
available for its footnote marker.
Drill-downs keep the same Athena conversation and draft, carrying parent/project
context while the child diagram is active. Closing restores the parent's
context. Popups use the browser top layer rather than being clipped by the
diagram sheet or drill-down container.

Paste into diagram property text fields uses readable text from rich clipboard
content, rather than HTML or serialized editor blocks. Canvas object paste
continues to use its structured diagram format.

Double-click a note image, or use its context menu's **Open image full screen**.
For a diagram image, select it and use **Open image full screen** in Properties.
The viewer has zoom, fit, Copy image and Escape/Close controls. Stored note images
are copied through the authenticated API, avoiding blob CORS or expired-SAS
failures; copying does not write image or note records.
