import { readdirSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';

export const backend = resolve(import.meta.dirname, '../knowledge-hub-backend');
export const web = resolve(import.meta.dirname, '../knowledge-hub-web');

// These files use top-level assertions or their own harness, not node:test.
const webAssertions = [
  '../knowledge-hub-web/tests/auth-session.test.mjs',
  '../knowledge-hub-web/src/features/diagram/tests/diagramAnnotations.test.ts',
  '../knowledge-hub-web/src/features/diagram/tests/diagramCallouts.test.ts',
  '../knowledge-hub-web/src/features/diagram/tests/diagramDrawio.test.ts',
  '../knowledge-hub-web/src/features/diagram/tests/diagramGeometry.test.ts',
];
const backendAssertions = ['scripts/imagine-demo-brief.test.ts'];
const bundledAssertions = ['tests/diagram-metadata.test.tsx'];
export const assertionScripts = new Set([...webAssertions, ...backendAssertions, ...bundledAssertions]);

const webFiles = [
  ...webAssertions,
  '../knowledge-hub-web/tests/athenaHtmlSource.test.ts',
  '../knowledge-hub-web/tests/athenaReplies.test.ts',
  '../knowledge-hub-web/tests/brainstorm-title.test.ts',
  '../knowledge-hub-web/tests/canvas-pan.test.ts',
  '../knowledge-hub-web/tests/diagramDescription.test.ts',
  '../knowledge-hub-web/tests/discoverInsights.test.ts',
  '../knowledge-hub-web/tests/liveNoteLinks.test.ts',
  '../knowledge-hub-web/tests/memoryDraftStorage.test.ts',
  '../knowledge-hub-web/tests/specialistLink.test.ts',
  '../knowledge-hub-web/tests/workspaceContinuity.test.ts',
  '../knowledge-hub-web/tests/noteText.test.ts',
  '../knowledge-hub-web/tests/noteEditDelivery.test.ts',
  '../knowledge-hub-web/tests/knowledgeHealthModel.test.ts',
  '../knowledge-hub-web/tests/socialLength.test.ts',
  '../knowledge-hub-web/tests/completionNotification.test.ts',
  '../knowledge-hub-web/tests/jobUpdates.test.ts',
  '../knowledge-hub-web/tests/workforceStatus.test.ts',
  '../knowledge-hub-web/tests/athenaMotion.test.tsx',
  '../knowledge-hub-web/tests/athenaMarkElement.test.ts',
  '../knowledge-hub-web/tests/athenaRibbonElement.test.ts',
  '../knowledge-hub-web/tests/athenaMood.test.tsx',
  '../knowledge-hub-web/tests/replyReferences.test.tsx',
  '../knowledge-hub-web/tests/graphAtlas.test.ts',
  '../knowledge-hub-web/tests/atlasData.test.ts',
  '../knowledge-hub-web/tests/atlasElement.test.ts',
  '../knowledge-hub-web/tests/diagramUsability.test.ts',
  '../knowledge-hub-web/tests/diagram-description.test.ts',
  '../knowledge-hub-web/src/features/diagram/tests/diagramAlignment.test.ts',
  '../knowledge-hub-web/src/features/diagram/tests/diagramPages.test.ts',
  '../knowledge-hub-web/tests/brainstorm-placement.test.ts',
  '../knowledge-hub-web/tests/imageClipboard.test.ts',
  '../knowledge-hub-web/tests/spellingTarget.test.ts',
  '../knowledge-hub-web/tests/scriptBackspace.test.ts',
  '../knowledge-hub-web/tests/composerIntent.test.ts',
  '../knowledge-hub-web/tests/dailyInsightsSource.test.ts',
  '../knowledge-hub-web/tests/localSyncDailyInsights.test.ts',
  '../knowledge-hub-web/tests/desktopJobs.test.ts',
  '../knowledge-hub-web/tests/people.test.ts',
  '../knowledge-hub-web/tests/entityLinks.test.ts',
  '../knowledge-hub-web/tests/commandPaletteItems.test.ts',
  '../knowledge-hub-web/tests/todayViewModel.test.ts',
  '../knowledge-hub-web/tests/navigation.test.ts',
  '../knowledge-hub-web/tests/documentTitle.test.ts',
  '../knowledge-hub-web/tests/appDialogs.test.ts',
  '../knowledge-hub-web/tests/watchlistDraftEditor.test.ts',
  '../knowledge-hub-web/tests/projectFormValidation.test.ts',
  '../knowledge-hub-web/tests/projectIdentity.test.ts',
  '../knowledge-hub-web/tests/apiError.test.ts',
  '../knowledge-hub-web/tests/diagramTheme.test.ts',
  '../knowledge-hub-web/tests/diagramSelectionStyle.test.ts',
  '../knowledge-hub-web/tests/diagramMural.test.ts',
  '../knowledge-hub-web/tests/diagramLineJumps.test.ts',
  '../knowledge-hub-web/tests/diagramAiFlow.test.ts',
  '../knowledge-hub-web/tests/canvasGroups.test.ts',
  '../knowledge-hub-web/tests/note-filename.test.ts',
  '../knowledge-hub-web/tests/planInsights.test.ts',
  '../knowledge-hub-web/tests/syncPolling.test.ts',
  '../knowledge-hub-web/tests/planPreferences.test.ts',
  '../knowledge-hub-web/tests/useCaseView.test.ts',
  '../knowledge-hub-web/tests/savedViews.test.ts',
  '../knowledge-hub-web/tests/noteDraftStorage.test.ts',
  '../knowledge-hub-web/tests/memoryBuildSpec.test.ts',
  '../knowledge-hub-web/tests/diagramDraftStorage.test.ts',
  '../knowledge-hub-web/tests/documentList.test.ts',
  '../knowledge-hub-web/tests/blogPostEditor.test.tsx',
  '../knowledge-hub-web/tests/youtubeEvidence.test.tsx',
  '../knowledge-hub-web/tests/projectOptions.test.ts',
  '../knowledge-hub-web/tests/decisionSemantics.test.tsx',
  '../knowledge-hub-web/tests/thinkLocation.test.ts',
  '../knowledge-hub-web/tests/mockupPreview.test.ts',
];

const bundledFiles = [
  'tests/noteEditApplier.test.ts',
  'tests/presentation.test.ts', 'tests/note-list.test.tsx', 'tests/discoverParking.test.tsx',
  'tests/watchlistFailure.test.tsx', 'tests/knowledgeSources.test.tsx', 'tests/linkedinPublishing.test.tsx',
  'tests/jobsReview.test.tsx', 'tests/publishingFeeds.test.tsx', 'tests/design-artifact.test.tsx',
  'tests/document-review.test.tsx', 'tests/podcast-campaign.test.tsx', 'tests/wordExport.test.ts',
  'tests/blogDraftReview.test.tsx', 'tests/blogSpecialist.test.tsx', ...bundledAssertions,
];

const backendFiles = [
  'scripts/athena-storage-migration.test.mjs',
  'scripts/asset-tools.test.ts',
  'scripts/athena-storage.test.ts',
  'scripts/blog-astra-contract.test.ts',
  'scripts/blog-paragraph-workflow.test.ts',
  'scripts/blog-specialist.test.ts',
  'scripts/connections.test.ts',
  'scripts/context-selection-handoffs.test.ts',
  'scripts/create-spark.test.ts',
  'scripts/demo-package.test.ts',
  'scripts/diagram-context.test.ts',
  'scripts/graph-inference.test.ts',
  ...backendAssertions,
  'scripts/markdown-to-note.test.ts',
  'scripts/message-center-mail.test.ts',
  'scripts/note-github.test.ts',
  'scripts/note-passage-tags.test.ts',
  'scripts/projects.test.ts',
  'scripts/startup-warnings.test.ts',
  'scripts/weekly-evidence.test.ts',
  'scripts/weekly-microsoft-digest.test.ts',
  'scripts/weekly-model-contract.test.ts',
  'scripts/weekly-repairs.test.ts',
  'scripts/task-assistance.test.ts',
  'scripts/task-status-change.test.ts',
  'scripts/work-content.test.ts',
  'scripts/office-export.test.ts',
  'scripts/work-context.test.ts',
  'scripts/blog-editorial-quality.test.ts',
  'scripts/model-call-control.test.ts',
  'scripts/agent-workforce.test.ts',
  'scripts/project-fit.test.ts',
  'scripts/article-social-fit.test.ts',
  'scripts/podcast-prep-document.test.ts',
  'scripts/think-output-export.test.ts',
  'scripts/managed-jobs.test.ts',
  'scripts/imagine-html-design.test.ts',
  'scripts/designs.test.ts',
  'scripts/workforce-definition-readiness.test.ts',
  'scripts/turn-trace.test.ts',
  'scripts/document-review.test.ts',
  'scripts/publishing.test.ts',
  'scripts/publishing-api.test.ts',
  'scripts/managed-jobs-api.test.ts',
  'scripts/memory-drafts.test.ts',
  'scripts/memory-suggestions.test.ts',
  'scripts/graph-atlas.test.ts',
  'scripts/graph-atlas-wiring.test.ts',
  'scripts/demo-specification.test.ts',
  'scripts/diagram-layout.test.ts',
  'scripts/diagram-import.test.ts',
  'scripts/diagram.test.ts',
  'scripts/company-relationships.test.ts',
  'scripts/youtube-discovery.test.ts',
  'scripts/share-email.test.ts',
  'scripts/linkedin.test.ts',
  'scripts/linkedin-draft.test.ts',
  'scripts/content-drafting.test.ts',
  'scripts/bluesky.test.ts',
  'scripts/bluesky-discovery.test.ts',
  'scripts/bluesky-replies.test.ts',
  'scripts/mural.test.ts',
  'scripts/focused-context.test.ts',
  'scripts/tool-catalog.test.ts',
  'scripts/project-context.test.ts',
  'scripts/project-work-types.test.ts',
  'scripts/project-progress-review.test.ts',
  'scripts/content-sync.test.ts',
  'scripts/chat-session-store.test.ts',
  'scripts/unread-claims.test.ts',
  'scripts/chat-decisions.test.ts',
  'scripts/chat-research.test.ts',
  'scripts/brave-search.test.ts',
  'scripts/tavily-fallback.test.ts',
  'scripts/chat-references.test.ts',
  'scripts/content-tagging.test.ts',
  'scripts/daily-insights.test.ts',
  'scripts/knowledge-manifest.test.ts',
  'scripts/knowledge-evidence.test.ts',
  'scripts/document-reading.test.ts',
  'scripts/athena-dialogue.test.ts',
  'scripts/athena-outcome-loop.test.ts',
  'scripts/knowledge-read.test.ts',
  'scripts/knowledge-safety.test.ts',
  'scripts/knowledge-context.test.ts',
  'scripts/knowledge-readonly.test.ts',
  'scripts/knowledge-idx-spec.test.ts',
  'scripts/knowledge-traversal.test.ts',
  'scripts/knowledge-wiring.test.ts',
  'scripts/discover-parking.test.ts',
  'scripts/people.test.ts',
  'scripts/project-parents-migration.test.ts',
  'scripts/chat-guidance-migration.test.ts',
  'scripts/note-links.test.ts',
  'scripts/entity-relationships.test.ts',
  'scripts/discover-watchlists.test.ts',
  'scripts/note-history.test.ts', 'scripts/build.test.ts', 'scripts/turn-jobs.test.ts',
  'scripts/task-calendar.test.ts', 'scripts/today-activity.test.ts',
  'scripts/note-list.test.ts',
  'scripts/note-filing.test.ts',
  'scripts/runtime.test.ts',
  'scripts/discover-views.test.ts',
  'scripts/knowledge-health.test.ts',
  'scripts/knowledge-monitoring.test.ts',
  'scripts/knowledge-search.test.ts',
  'scripts/retrieval-scope.test.ts',
  'scripts/discovery-context.test.ts',
  'scripts/discovery-websites.test.ts',
  'scripts/knowledge-structured.test.ts',
  'scripts/knowledge-indexing.test.ts',
  'scripts/knowledge-indexing-switch.test.ts',
  'scripts/project-cockpit.test.ts',
  'scripts/review-packets.test.ts',
  'scripts/use-cases.test.ts',
  'scripts/plan-review.test.ts',
  'scripts/plan-nudges.test.ts',
  'scripts/blog-quick-take.test.ts',
  'scripts/blog-publishing.test.ts',
  'scripts/podcast-prep.test.ts',
  'scripts/podcast-script-worker.test.ts',
  'scripts/podcast-chat.test.ts',
  'scripts/quick-learning.test.ts',
  'scripts/podcast-campaigns.test.ts',
  'scripts/email-account-connections.test.ts',
  'scripts/alliance-mail.test.ts',
  'scripts/spark-grounding.test.ts',
  'scripts/diagram-drilldown.test.ts',
  'scripts/canvas-recycle-bin.test.ts',
  'scripts/brainstorm-settings.test.ts',
  'scripts/ai-flow.test.ts',
  'scripts/local-documents.test.ts',
  'scripts/knowledge-fixtures.test.ts',
  'scripts/semantic-entities.test.ts',
  'scripts/semantic-rules.test.ts',
  'scripts/semantic-decisions.test.ts',
  'scripts/semantic-routes.test.ts',
  'scripts/link-finder.test.ts',
  'scripts/graph-auth.test.ts',
];

export function isolatedTestSelection(args) {
  const frontend = args.includes('--frontend');
  const selectors = args.filter(arg => arg.startsWith('--test-file='));
  if (selectors.length > 1 || args.length !== selectors.length + Number(frontend)) {
    throw new Error('Usage: run-isolated-tests.mjs [--frontend] [--test-file=<filename or path>]');
  }
  return { frontend, ...isolatedTestFiles(frontend, selectors[0]?.slice('--test-file='.length)) };
}

// Discovery checks the allowlist, never executes unreviewed files.
export function isolatedTestFiles(frontend, only) {
  const root = frontend ? web : backend;
  const direct = frontend ? webFiles : backendFiles;
  const bundled = frontend ? bundledFiles : [];
  const paths = [...direct.map(file => relative(root, resolve(backend, file)).split(sep).join('/')), ...bundled];
  const registered = new Set(paths);
  const found = new Set((frontend ? ['src', 'tests'] : ['src', 'scripts']).flatMap(dir =>
    readdirSync(resolve(root, dir), { recursive: true, withFileTypes: true })
      .filter(file => file.isFile() && /\.test\.(?:[cm]?[jt]s|[jt]sx)$/.test(file.name))
      .map(file => relative(root, resolve(file.parentPath, file.name)).split(sep).join('/'))));
  const unlisted = [...found].filter(file => !registered.has(file));
  const missing = paths.filter(file => !found.has(file));
  const duplicates = paths.filter((file, index) => paths.indexOf(file) !== index);
  if (unlisted.length || missing.length || duplicates.length) {
    throw new Error(`Check isolated test inventory for ${root}: ${JSON.stringify({ unlisted, missing, duplicates })}`);
  }

  const suffix = only?.replaceAll('\\', '/').replace(/^\.\//, '');
  const selected = file => suffix === undefined || file === suffix || file.endsWith(`/${suffix}`);
  const selectedTests = direct.filter(selected);
  const bundledTests = bundled.filter(selected);
  if (only !== undefined && selectedTests.length + bundledTests.length !== 1) {
    throw new Error(`Expected one isolated test matching "${only}". Use a filename or a longer path.`);
  }
  return { selectedTests, bundledTests, registered: registered.size };
}
