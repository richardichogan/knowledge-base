import { runWeeklyMemoryReview } from '../ai/memorySuggestions.js';
import { runAgentLessonReview } from '../ai/agentLessons.js';
import { runDueWatchlists } from '../services/discoverWatchlists.js';
import { MS_PER_HOUR, MS_PER_MINUTE, INITIAL_SYNC_DELAY_MS } from '../config/constants.js';
import { getDb } from '../db/db.js';
import { env } from '../config/env.js';
import { isSyncInProgress } from './syncOrchestrator.js';
import { tickManagedJobs } from '../jobs/runner.js';
import { tickPublishing } from '../publishing/worker.js';
import { tickPodcastCampaigns } from '../publishing/podcastCampaignWorker.js';
import { runInferredEdgeJob } from '../jobs/inferredEdgeJob.js';
import { runFoundryIqBackfillJob } from '../jobs/foundryIqBackfillJob.js';
import { runTaggingSweepJob } from '../jobs/taggingSweepJob.js';
import { runTraceEvaluationSweepJob } from '../jobs/traceEvaluationSweepJob.js';
import { runKnowledgeNightlyReviewJob } from '../jobs/knowledgeNightlyReviewJob.js';
import { runNoteReindexJob } from '../jobs/noteReindexJob.js';
import { collectBlueskyEngagement } from '../publishing/blueskyEngagement.js';
import { discoverAndFollowBluesky } from '../publishing/blueskyDiscovery.js';
import { activateBlueskyReplies, assertAutomaticBlueskyRepliesSucceeded, collectBlueskyReplies, hasAutomaticBlueskyReplyWork, prepareBlueskyReplies, queueAutomaticBlueskyReplies, sendApprovedBlueskyReplies } from '../publishing/blueskyReplies.js';
import { reviewBlueskyReplyTics } from '../publishing/blueskyReplyReview.js';
import { briefingDue, generateMorningBriefing, workHour } from '../ai/morningBriefing.js';
import { tickBuildRunner } from '../build/buildRunner.js';
import { archiveCompletedTasks } from '../services/taskArchiveService.js';
import { reconcileTaskSearch } from '../services/taskRecords.js';
import { isConnectionCheckInProgress } from './connectionWork.js';
import { runClaimedJob } from './runStore.js';
import { ISO_DATE_LENGTH, ukClock } from './ukClock.js';
import { generatePodcastPrep } from '../ai/podcastPrep.js';
import { prepareDueLearning } from '../learning/schedule.js';
import { authorizeBuiltinRoutineStart, listBuiltinRoutines, type BuiltinRoutine } from '../jobs/builtinRoutines.js';

/**
 * Scheduler for sync jobs.
 *
 * User-facing content sync and digest schedules live in managed_jobs.
 *
 * In development mode, AI-backed jobs (inferred edges, article scoring) are
 * skipped to avoid burning Foundry credits locally.
 */

const SYNC_CHECK_INTERVAL = 5 * MS_PER_MINUTE; // Check every 5 min if it's time to run
const CONNECTION_CHECK_MINUTES = 15;
export const CONNECTION_CHECK_INTERVAL_MS = CONNECTION_CHECK_MINUTES * MS_PER_MINUTE;

const timers: ReturnType<typeof setInterval>[] = [];
let initialTimer: ReturnType<typeof setTimeout> | undefined;
let started = false;
let lastConnectionCheckAt = Date.now();
let lastArchiveDay = ''; // Date string of the last completed-task archive sweep
const lastReviewWeeks = new Map<string, string>();
const routineRevisions = new Map<string, number>();
let maintenanceChecking = false;
let buildChecking = false;
let lastBuildCheckAt = Date.now();
let briefingRunning = false;
let podcastPrepRunning = false;
let watchlistsRunning = false;
let taskSearchRunning = false;
let learningRunning = false;
let lastFoundryBackfillAt = 0; // Track the last time we ran the Foundry IQ backfill sweep
let lastTaggingSweepAt = 0;
let lastTraceEvalSweepAt = 0;
let lastKnowledgeReviewDay = ''; // UTC date of the last nightly knowledge review attempt
let lastEngagementDay = ''; // UTC date of the last Bluesky engagement snapshot attempt
let lastBlueskyDiscoveryDay = '';
let lastBlueskyReplyScanAt = 0;
let blueskyRepliesChecking = false;
let blueskyRepliesWorking = false;
let lastAutomaticRepliesAt = 0;

export function connectionCheckDue(now: number, lastRun: number): boolean {
  return now - lastRun >= CONNECTION_CHECK_INTERVAL_MS;
}

export function startSyncScheduler(): void {
  if (started) return;
  if (env.NODE_ENV !== 'production') throw new Error('Scheduled jobs require production mode.');
  started = true;
  console.warn('[Scheduler] Starting managed jobs and internal maintenance...');

  const db = getDb();
  const repliesStartedAt = new Date();
  if (!env.isDevelopment) {
    void activateBlueskyReplies(db, repliesStartedAt).catch((error: unknown) =>
      console.error('[Bluesky replies] Activation failed:', error));
  }
  function prepareLearningIfDue(setting: BuiltinRoutine): void {
    if (setting.schedule.kind !== 'weekdays') throw new Error('Invalid learning schedule.');
    if (!setting.enabled || learningRunning) return;
    const schedule = setting.schedule;
    learningRunning = true;
    void authorizeBuiltinRoutineStart(db, setting.id, setting.revision).then(allowed =>
      allowed && started ? prepareDueLearning(db, new Date(), schedule) : undefined).catch((error: unknown) => {
      console.error('[Scheduler] Learning preparation failed:', error);
    }).finally(() => { learningRunning = false; });
  }
  function preparePodcastIfDue(setting: BuiltinRoutine): void {
    if (setting.schedule.kind !== 'window') throw new Error('Invalid podcast preparation schedule.');
    const clock = ukClock();
    if (!setting.enabled || clock.weekday !== 'Thu' || clock.hour < setting.schedule.startHour
      || clock.hour >= setting.schedule.endHour || podcastPrepRunning) return;
    const schedule = setting.schedule;
    podcastPrepRunning = true;
    void authorizeBuiltinRoutineStart(db, setting.id, setting.revision).then(allowed =>
      allowed && started ? generatePodcastPrep(db, false, new Date(), false, undefined, undefined, schedule) : undefined).catch((error: unknown) => {
      console.error('[Scheduler] Podcast preparation failed:', error);
    }).finally(() => { podcastPrepRunning = false; });
  }

  // Rebuild any note bodies still stored as raw BlockNote JSON in
  // content_items. Idempotent and a no-op once every note is plain text, so
  // it's safe to run on every boot. Must run before the hourly Foundry IQ
  // sweep gets a chance to re-embed, and deliberately runs independently of
  // working hours because a note indexed as raw JSON is effectively invisible
  // to search until it's fixed.
  void listBuiltinRoutines(db, false).then(async settings => {
    const reindex = settings.find(item => item.id === 'note-reindex');
    if (!reindex) throw new Error('Missing note re-index settings.');
    if (started && reindex.enabled && await authorizeBuiltinRoutineStart(db, reindex.id, reindex.revision) && started) return runNoteReindexJob(db);
    return undefined;
  }).catch((err: unknown) => {
    console.error('[Scheduler] Note re-index job or its settings failed:', err instanceof Error ? err.message : String(err));
  });

  initialTimer = setTimeout(() => {
    initialTimer = undefined;
    if (!started) return;
    void listBuiltinRoutines(db, false).then(settings => {
      if (!started) return;
      const podcast = settings.find(item => item.id === 'podcast-preparation');
      const learning = settings.find(item => item.id === 'learning-preparation');
      if (!podcast || !learning) throw new Error('Missing preparation routine settings.');
      preparePodcastIfDue(podcast);
      prepareLearningIfDue(learning);
    }).catch((error: unknown) => { console.error('[Scheduler] Preparation settings unavailable:', error); });
    void tickManagedJobs(db).catch((error: unknown) => console.error('[Jobs] Startup check failed:', error));
  }, INITIAL_SYNC_DELAY_MS);
  timers.push(setInterval(() => {
    if (started) void tickManagedJobs(db).catch((error: unknown) => console.error('[Jobs] Scheduler failed:', error));
    if (started && !env.isDevelopment) void tickPublishing(db).catch((error: unknown) => console.error('[Publishing] Scheduler failed:', error));
    if (started && !env.isDevelopment) void tickPodcastCampaigns(db).catch((error: unknown) => console.error('[Podcast] Scheduler failed:', error));
    if (started && !env.isDevelopment && !blueskyRepliesWorking) {
      blueskyRepliesWorking = true;
      void (async (): Promise<void> => {
        const setting = (await listBuiltinRoutines(db, false)).find(item => item.id === 'bluesky-auto-replies');
        if (!setting || setting.schedule.kind !== 'interval') throw new Error('Automatic reply settings are unavailable.');
        const due = setting.enabled && Date.now() - lastAutomaticRepliesAt >= setting.schedule.minutes * MS_PER_MINUTE;
        let ranAutomatic = false;
        if (due) {
          lastAutomaticRepliesAt = Date.now();
          if (await hasAutomaticBlueskyReplyWork(db)) {
            const startedAt = new Date();
            const period = String(Math.floor(startedAt.getTime() / (setting.schedule.minutes * MS_PER_MINUTE)));
            ranAutomatic = await runClaimedJob(db, setting.id, period, async () => {
              await queueAutomaticBlueskyReplies(db);
              await prepareBlueskyReplies(db);
              await sendApprovedBlueskyReplies(db, true);
              await assertAutomaticBlueskyRepliesSucceeded(db, startedAt);
            }, setting.revision);
          }
        }
        if (!ranAutomatic) {
          await prepareBlueskyReplies(db);
          await sendApprovedBlueskyReplies(db);
        }
      })()
        .catch((error: unknown) => console.error('[Bluesky replies] Worker failed:', error))
        .finally(() => { blueskyRepliesWorking = false; });
    }
  }, MS_PER_MINUTE));

  // Check every 5 minutes if it's time to run the scheduled sync
  timers.push(
    setInterval(() => {
      if (!started) return;
      if (!watchlistsRunning && !isSyncInProgress() && !isConnectionCheckInProgress() && !env.isDevelopment) {
        watchlistsRunning = true;
        void runDueWatchlists(db)
          .catch(() => { console.warn('[Scheduler] Watchlist monitoring unavailable.'); })
          .finally(() => { watchlistsRunning = false; });
      }
      if (!taskSearchRunning && !env.isDevelopment) {
        taskSearchRunning = true;
        void reconcileTaskSearch(db)
          .catch((err: unknown) => { console.error('[Scheduler] Task search reconcile failed:', err instanceof Error ? err.message : String(err)); })
          .finally(() => { taskSearchRunning = false; });
      }
      if (maintenanceChecking) return;
      maintenanceChecking = true;
      void (async (): Promise<void> => {
      const settings = await listBuiltinRoutines(db, false);
      if (!started) return;
      for (const setting of settings) {
        const previous = routineRevisions.get(setting.id);
        if (previous !== undefined && previous !== setting.revision) {
          if (setting.id === 'archive-tasks') lastArchiveDay = '';
          if (setting.id === 'memory-review' || setting.id === 'agent-lesson-review' || setting.id === 'bluesky-reply-tic-review') lastReviewWeeks.delete(setting.id);
          if (setting.id === 'bluesky-auto-replies') lastAutomaticRepliesAt = 0;
          if (setting.id === 'knowledge-nightly-review') lastKnowledgeReviewDay = '';
          if (setting.id === 'bluesky-engagement') lastEngagementDay = '';
          if (setting.id === 'bluesky-discovery') lastBlueskyDiscoveryDay = '';
          if (setting.id === 'connections') lastConnectionCheckAt = 0;
          if (setting.id === 'foundry-backfill') lastFoundryBackfillAt = 0;
          if (setting.id === 'tagging-sweep') lastTaggingSweepAt = 0;
          if (setting.id === 'trace-eval-sweep') lastTraceEvalSweepAt = 0;
        }
        routineRevisions.set(setting.id, setting.revision);
      }
      function routine(id: string): BuiltinRoutine {
        const found = settings.find(item => item.id === id);
        if (!found) throw new Error(`Missing built-in routine ${id}.`);
        return found;
      }
      function claimBuiltin(id: string, period: string, run: () => Promise<unknown>): Promise<boolean> {
        return runClaimedJob(db, id, period, run, routine(id).revision);
      }
      function interval(id: string): number {
        const current = routine(id);
        if (current.schedule.kind !== 'interval') throw new Error(`Invalid interval for ${id}.`);
        return current.schedule.minutes * MS_PER_MINUTE;
      }
      function dailyHour(id: string): number {
        const current = routine(id);
        if (current.schedule.kind !== 'daily') throw new Error(`Invalid daily schedule for ${id}.`);
        return current.schedule.hour;
      }
      preparePodcastIfDue(routine('podcast-preparation'));
      prepareLearningIfDue(routine('learning-preparation'));

      // Archive completed tasks older than 14 days — production only (the dev
      // .env points at the production DB), once per day. Cheap single UPDATE,
      // so it doesn't need to wait for a sync to finish.
      const archiveDay = ukClock().day;
      if (!env.isDevelopment && routine('archive-tasks').enabled && ukClock().hour >= dailyHour('archive-tasks') && lastArchiveDay !== archiveDay) {
        lastArchiveDay = archiveDay;
        void claimBuiltin('archive-tasks', archiveDay, () => archiveCompletedTasks(db)).catch((err: unknown) => {
          if (lastArchiveDay === archiveDay) lastArchiveDay = '';
          console.error('[Scheduler] Task archive failed:', err instanceof Error ? err.message : String(err));
        });
      }

      // Weekly memory review — production only, Mondays 08:00. Suggests
      // standing instructions from preferences the user kept repeating;
      // suggestions only, never applied until approved on the Memory page.
      const nowForReview = ukClock();
      const reviewWeek = nowForReview.week;
      for (const [id, run] of [
        ['memory-review', (): Promise<number> => runWeeklyMemoryReview(db)],
        ['agent-lesson-review', (): Promise<number> => runAgentLessonReview(db)],
        ['bluesky-reply-tic-review', (): Promise<number> => reviewBlueskyReplyTics(db)],
      ] as const) {
        const setting = routine(id);
        const schedule = setting.schedule;
        if (schedule.kind !== 'weekly') throw new Error(`Invalid weekly schedule for ${id}.`);
        const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][schedule.day];
        if (!env.isDevelopment && setting.enabled && nowForReview.weekday === weekday && nowForReview.hour === schedule.hour
          && lastReviewWeeks.get(id) !== reviewWeek && !isSyncInProgress()) {
          lastReviewWeeks.set(id, reviewWeek);
          void claimBuiltin(id, reviewWeek, run)
            .then(ran => { console.warn(`[Scheduler] ${id} claimed: ${ran.toString()}`); })
            .catch((err: unknown) => {
              if (lastReviewWeeks.get(id) === reviewWeek) lastReviewWeeks.delete(id);
              console.error(`[Scheduler] ${id} failed:`, err instanceof Error ? err.message : String(err));
            });
        }
      }

      // Connection-only pass: never starts source sync or search indexing.
      const connectionInterval = interval('connections');
      if (!env.isDevelopment && routine('connections').enabled && Date.now() - lastConnectionCheckAt >= connectionInterval && !isSyncInProgress() && !isConnectionCheckInProgress()) {
        lastConnectionCheckAt = Date.now();
        console.warn('[Scheduler] Checking new/updated connections...');
        void claimBuiltin('connections', String(Math.floor(Date.now() / connectionInterval)), () => runInferredEdgeJob(db)).catch((err: unknown) => {
          console.error('[Scheduler] Inferred edge job failed:', err instanceof Error ? err.message : String(err));
        });
      }

      // Morning briefing — production only, from 09:00 UK time once the
      // morning sync has finished (so overnight GitHub activity is in).
      const briefing = routine('morning-briefing');
      if (briefing.schedule.kind !== 'window') throw new Error('Invalid morning briefing schedule.');
      const briefingSchedule = briefing.schedule;
      if (!env.isDevelopment && briefing.enabled && !briefingRunning && !isSyncInProgress() && workHour() < briefingSchedule.endHour) {
        void briefingDue(db, new Date(), briefingSchedule.startHour).then((due) => {
          if (!started || !due || briefingRunning) return;
          briefingRunning = true;
          console.warn('[Scheduler] Generating morning briefing...');
          return claimBuiltin('morning-briefing', ukClock().day, () => generateMorningBriefing(db))
            .then(ran => { if (ran) console.warn('[Scheduler] Morning briefing ready.'); })
            .finally(() => { briefingRunning = false; });
        }).catch((err: unknown) => {
          console.error('[Scheduler] Morning briefing failed:', err instanceof Error ? err.message : String(err));
        });
      }

      // Foundry IQ backfill — production only, sweeps content_items for rows
      // never pushed (or since edited) into the semantic search index, so
      // every source type (commits, PRs, issues, emails, calendar, GitLab
      // items, etc.) is eventually queryable via search_knowledge_base, not
      // just documents/notes which are indexed live on write. Runs hourly,
      // bounded per run, deferred while a sync is in progress for the same
      // pool-contention reason as the edge job.
      const backfillInterval = interval('foundry-backfill');
      if (!env.isDevelopment && routine('foundry-backfill').enabled && Date.now() - lastFoundryBackfillAt >= backfillInterval && !isSyncInProgress() && !isConnectionCheckInProgress()) {
        lastFoundryBackfillAt = Date.now();
        console.warn('[Scheduler] Running Foundry IQ backfill sweep...');
        void claimBuiltin('foundry-backfill', String(Math.floor(Date.now() / backfillInterval)), () => runFoundryIqBackfillJob(db)).catch((err: unknown) => {
          console.error('[Scheduler] Foundry IQ backfill job failed:', err instanceof Error ? err.message : String(err));
        });
      }
      // Tagging sweep — production only, hourly, bounded batch: tags items whose insert-time
      // tagging never ran and retries failed attempts. Deferred while a sync is running.
      const taggingInterval = interval('tagging-sweep');
      if (!env.isDevelopment && routine('tagging-sweep').enabled && Date.now() - lastTaggingSweepAt >= taggingInterval && !isSyncInProgress()) {
        lastTaggingSweepAt = Date.now();
        void claimBuiltin('tagging-sweep', String(Math.floor(Date.now() / taggingInterval)), () => runTaggingSweepJob(db)).catch((err: unknown) => {
          console.error('[Scheduler] Tagging sweep failed:', err instanceof Error ? err.message : String(err));
        });
      }
      // Deterministic trace-evaluation sweep — production only, hourly, bounded batch, model-free:
      // grades new finished turn traces (capture, persistence, action evidence, Decision-1 shadow
      // agreement) so health verdicts accumulate without manual Evaluate requests.
      const traceInterval = interval('trace-eval-sweep');
      if (!env.isDevelopment && routine('trace-eval-sweep').enabled && Date.now() - lastTraceEvalSweepAt >= traceInterval) {
        lastTraceEvalSweepAt = Date.now();
        void claimBuiltin('trace-eval-sweep', String(Math.floor(Date.now() / traceInterval)), () => runTraceEvaluationSweepJob(db)).catch((err: unknown) => {
          console.error('[Scheduler] Trace evaluation sweep failed:', err instanceof Error ? err.message : String(err));
        });
      }
      // Nightly knowledge-turn review — production only, from 02:00 UTC, once per day (claimed). Model-free aggregation.
      const reviewNow = new Date();
      if (!env.isDevelopment && !blueskyRepliesChecking && Date.now() - lastBlueskyReplyScanAt >= MS_PER_HOUR) {
        blueskyRepliesChecking = true;
        void activateBlueskyReplies(db, repliesStartedAt).then(() => collectBlueskyReplies(db))
          .then(() => { lastBlueskyReplyScanAt = Date.now(); })
          .catch((error: unknown) => console.error('[Bluesky replies] Collection failed:', error))
          .finally(() => { blueskyRepliesChecking = false; });
      }
      const reviewDay = reviewNow.toISOString().slice(0, ISO_DATE_LENGTH);
      if (!env.isDevelopment && routine('knowledge-nightly-review').enabled && reviewNow.getUTCHours() >= dailyHour('knowledge-nightly-review') && lastKnowledgeReviewDay !== reviewDay) {
        lastKnowledgeReviewDay = reviewDay;
        void claimBuiltin('knowledge-nightly-review', reviewDay, () => runKnowledgeNightlyReviewJob(db, reviewNow)).catch((err: unknown) => {
          if (lastKnowledgeReviewDay === reviewDay) lastKnowledgeReviewDay = '';
          console.error('[Scheduler] Knowledge nightly review failed:', err instanceof Error ? err.message : String(err));
        });
      }
      // Daily Bluesky engagement snapshots — production only, once per UTC day (claimed). Public API, model-free.
      if (!env.isDevelopment && routine('bluesky-engagement').enabled && reviewNow.getUTCHours() >= dailyHour('bluesky-engagement') && lastEngagementDay !== reviewDay) {
        lastEngagementDay = reviewDay;
        void claimBuiltin('bluesky-engagement', reviewDay, async () => { await collectBlueskyEngagement(db); }).catch((err: unknown) => {
          if (lastEngagementDay === reviewDay) lastEngagementDay = '';
          console.error('[Scheduler] Bluesky engagement collection failed:', err instanceof Error ? err.message : String(err));
        });
      }
      if (!env.isDevelopment && routine('bluesky-discovery').enabled && reviewNow.getUTCHours() >= dailyHour('bluesky-discovery') && lastBlueskyDiscoveryDay !== reviewDay) {
        lastBlueskyDiscoveryDay = reviewDay;
        const revision = routine('bluesky-discovery').revision;
        void claimBuiltin('bluesky-discovery', reviewDay, () => discoverAndFollowBluesky(db, revision)).catch((error: unknown) => {
          console.error('[Scheduler] Bluesky discovery failed:', error instanceof Error ? error.message : String(error));
        });
      }
      })().catch((err: unknown) => {
        console.error('[Scheduler] Built-in routine settings unavailable:', err instanceof Error ? err.message : String(err));
      }).finally(() => { maintenanceChecking = false; });
    }, SYNC_CHECK_INTERVAL),
  );

  if (env.isDevelopment) {
    console.warn('[Scheduler] Development mode — inferred edge job and Foundry IQ backfill DISABLED.');
  } else {
    console.warn('[Scheduler] Incremental connections and Foundry IQ backfill use their saved routine settings.');
  }

  // Build pipeline runner — follows cloud-agent PRs for running build specs.
  // Cheap no-op (one indexed query) when nothing is running.
  timers.push(
    setInterval(() => {
      if (!started || buildChecking) return;
      buildChecking = true;
      void listBuiltinRoutines(db, false).then(async settings => {
        const build = settings.find(item => item.id === 'build-poll');
        if (!build || build.schedule.kind !== 'interval') throw new Error('Invalid build monitoring settings.');
        if (!started || !build.enabled || Date.now() - lastBuildCheckAt < build.schedule.minutes * MS_PER_MINUTE) return;
        if (!await authorizeBuiltinRoutineStart(db, build.id, build.revision) || !started) return;
        lastBuildCheckAt = Date.now();
        await tickBuildRunner();
      }).catch((err: unknown) => {
        console.error('[Scheduler] Build runner or its settings failed:', err instanceof Error ? err.message : String(err));
      }).finally(() => { buildChecking = false; });
    }, MS_PER_MINUTE),
  );
}

/** Clears all scheduled timers. Call on graceful shutdown. */
export function stopSyncScheduler(): void {
  started = false;
  if (initialTimer !== undefined) clearTimeout(initialTimer);
  initialTimer = undefined;
  for (const timer of timers) clearInterval(timer);
  timers.length = 0;
  console.warn('[Scheduler] Sync scheduler stopped.');
}
