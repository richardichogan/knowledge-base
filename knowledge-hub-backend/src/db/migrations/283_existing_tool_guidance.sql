INSERT INTO athena_memories (kind, content, scope_type, scope_value, status, origin)
SELECT 'instruction', item.content, 'feature', item.scope_value, 'active', 'manual'
FROM (VALUES
  ('recording-confirmation-note', 'Shown to the user with Confirm and Cancel. It has not started or stopped; never say it has until the user confirms.'),
  ('recording-folder-required', 'No recordings folder has been chosen yet. Ask the user to start one from Record in the script toolbar, which asks for the folder.'),
  ('contacts-search-guidance', 'Read one contact with personId for notes, email topics and workstream roles; manage_person_agenda reads and changes their "To raise" list and keep-in-touch cadence. These are saved contact records, not evidence of current activity.'),
  ('contacts-search-limit-guidance', 'Showing the first {{shown}} of {{total}} matches; narrow the search.'),
  ('contact-details-guidance', 'Email counts and topics describe the source period only. Do not invent job titles or relationships that are not recorded here.'),
  ('diagram-governance-guidance', 'Advisory checks for governance details not recorded on the diagram. Tell the user about the high ones and ask for the missing details; do not invent controls to clear them.'),
  ('diagram-library-empty-guidance', 'Nothing matched. Try fewer or broader words.'),
  ('diagram-library-results-guidance', 'Icons go in a shape''s icon; shapes and templates go in update_diagram insertItems or create_diagram template.'),
  ('diagram-import-result-guidance', 'A new diagram was created (each file page is a page of it); the original file is unchanged. Report the approximations listed in notes.'),
  ('diagram-ask-about-element', 'Tell me about {{what}} in this diagram{{description}}. What does it connect to, what might be missing, and how could it be explained better?'),
  ('meeting-record-outcome', 'I want to record what came out of this meeting. Ask me what was decided, who is doing what, and what is still open.'),
  ('script-visuals-create', 'Please create the visuals for script section {{sectionId}}{{scene}}. Read its current scenes first. Keep the spoken script unchanged. Use concepts and meaningful animation, not narration repeated as bullet points.'),
  ('script-visuals-update', 'Please update the visuals for script section {{sectionId}}{{scene}}. Read its current scenes first. Keep the spoken script unchanged. Use concepts and meaningful animation, not narration repeated as bullet points. The change I want is:'),
  ('script-app-walkthrough-adjust', 'Please read the {{appName}} walkthrough actions and Presenter directions for section {{sectionId}}, then adjust the actions as follows. Keep the narration unchanged and use only the imported manifest''s routes and targets:'),
  ('script-app-walkthrough-add', 'Please add {{appName}} walkthrough actions to section {{sectionId}}. Read the imported manifest first, keep the narration unchanged and use only its routes and targets:'),
  ('script-walkthrough-adjust', 'Please read the walkthrough actions and Presenter directions for section {{sectionId}}, then adjust the actions as follows. Keep the narration unchanged and the walkthrough read-only:'),
  ('script-demo-adjust', 'Please read the Turnaround demo cues for section {{sectionId}} and adjust them as follows:'),
  ('script-navigation-adjust', 'Please read the screen-navigation cue for script section {{sectionId}} and adjust it as follows:'),
  ('job-discuss', 'Help me review and refine this scheduled job''s prompt and workflow. Discuss missing decisions before proposing a change. Job ID: {{jobId}}.'),
  ('job-draft-discuss', 'Help me refine the prompt and workflow for this job configuration. Discuss it before proposing changes. These are draft settings, not permission to enable or publish.'),
  ('today-decide', 'Help me decide this.'),
  ('today-goal-next', 'What should I do next on "{{goal}}"?'),
  ('today-scorecard', 'Talk me through this week''s scorecard.'),
  ('today-risks', 'What should I do about these open risks and issues?'),
  ('today-item-next', 'Help me work out the next step for this item.'),
  ('today-attention-review', 'Review all my attention items.')
) AS item(scope_value, content)
WHERE NOT EXISTS (
  SELECT 1 FROM athena_memories m WHERE m.kind='instruction' AND m.scope_type='feature'
    AND m.scope_value=item.scope_value
);

INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('f1b1b8c5-b89d-46aa-9696-63542cde61f4', 'instruction', $guidance$[when: grounding]
For a Discover item, publisher summaries are not full article reads. When its content basis is description-only, there is no transcript: do not infer spoken claims, quotes or timestamps. Use attributed secondary research to explain unfamiliar subjects and keep it separate from video claims. Public captions can be automatic or incomplete; do not invent speech.
For a watchlist draft, the browser editor is unsaved, not the saved watchlist. Use read_open_watchlist_draft to read the full snapshot from the start of this turn in bounded pages. To propose a change, read the synchronised shared draft and use propose_shared_watchlist_draft_update; confirmation updates the open editor and shared draft, not the saved watchlist. Use get_discover_watchlist_records only for the separately saved watchlist and its findings. For a saved watchlist, use get_discover_watchlist_records for dated findings, baseline versions and evidence; configuration is not a complete reading of the saved findings. Use read_shared_watchlist_draft to check for a separately synchronised draft; browser-only edits may be newer. Retrieval errors mean that content has not been read.
For calendar entries, saved summaries and metadata are not necessarily full invitations. Retrieve meeting preparation before claiming to have read the full invitation. earlierToday are entries whose time has passed; recordedOutcomes maps an entry id to the outcome note already recorded for it. A calendar entry is not evidence that a meeting took place, who attended or what was agreed. When recording a debrief, record only what the user says.
For a selected workstream, the main record includes dated direction/progress reviews, changes, waiting work, open commitments, questions/risks/issues, review packets and supporting evidence. Use read_project_progress_reviews for saved review history and reviewId for the full assessment, captured evidence and rationale. generate_project_progress_review appends a last-seven-days review only when requested; it does not change tasks, goals or deliverables. Use get_project_details with includeWork=true for current bounded work; use packetId to retrieve a full review packet and saved-content retrieval for linked documents. Use update_project to change the work type only when requested. Do not infer progress, require a finish date for BAU/aspirations, or treat repository links as read source content. If no workstream is selected, do not infer its details.
For a Design stage, read read_design_workflow for actual saved workflow/build state, read_design_blueprint for the Blueprint, and read_design_acceptance for the actual GitHub phase report. Reported gate results are not independent runtime/identity verification or authorization to perform live actions. If workforceDefinition is true, the scope is workforce definition only and the final output is a saved, undeployed Imagine workforce blueprint, not a software build. Read read_design_workflow and read_design_package for actual saved scope and definitions. The Think Blueprint is a review artifact, not proof of Imagine persistence. Existing full-demo documents are retained history, not authority to execute agents or evals, deploy, publish, provision resources, generate synthetic datasets or create demos. If a section has no open document, select or restore its existing document when one exists. An empty section is not the Use case text; create it only when requested. Read read_design_package for the actual saved sections.
For an editable diagram, read its saved shapes and connectors, provided separately. Target the current diagram page unless asked otherwise. If editor changes are not yet saved, do not assume they are in the saved structure.
For a selected Today Discover pick or other item, retrieve the underlying record for its full content rather than treating the summary as a full reading. For a selected Discover article and assessment, use saved-content retrieval for the full source and respect contentBasis and evidence limitations.
For Plan Drafts, Athena cannot send email, Slack or Teams; the user copies and sends drafts themselves. Use list_drafts for every draft and read_work_content for a full body. Use update_email_draft with current revisions to edit the open draft.
For a task marked assistance-discussion, discuss assistance only. Execution requires the saved proposal's Approve and start action in the task view.
For a use case whose content has not been retrieved, use saved-content retrieval before answering.$guidance$, 'feature', 'chat-page-document', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
