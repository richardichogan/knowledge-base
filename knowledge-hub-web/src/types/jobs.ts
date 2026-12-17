export interface JobDefinition {
  name: string; kind: 'content-sync' | 'm365-import' | 'weekly-microsoft' | 'prompt' | 'discover-picks' | 'task-review' | 'publishing-picks'
    | 'goals-brief' | 'goals-scorecard' | 'deal-desk' | 'meeting-prep' | 'cfp-shortlist' | 'goal-review' | 'meeting-transcripts'; prompt: string;
  schedule: { timezone: string; days: number[]; times: string[] };
  approval: 'required' | 'automatic'; deviceId: string; inputFolder: string; outputFolder: string;
  outputs: Array<'think' | 'slack' | 'blog' | 'bluesky' | 'linkedin' | 'file'>;
}
export interface ManagedJob {
  id: string; revision: number; enabled: boolean; archived: boolean; definition: JobDefinition; nextAt: string | null; updatedAt: string;
}
export interface JobRun {
  id: string; jobId: string; revision: number; definition: JobDefinition; scheduledAt: string; deadline: string;
  status: string; preview: boolean; steps: Array<{ key: string; status: string; startedAt?: string; finishedAt?: string; error?: string; result?: unknown }>;
  artifacts: Record<string, unknown>; approvedAt: string | null; createdAt: string; updatedAt: string;
  diagnostics?: {
    sourceWarnings: Array<{ source: string; errors: number; failures: unknown[] }>;
    startedAt: string | null; finishedAt: string | null; startDelayMs: number | null;
    elapsedFromScheduleMs: number | null; deadlineExceeded: boolean; blockingStage: string | null; note: string;
  };
}
export interface JobDevice {
  id: string; name: string; folders: Array<{ id: string; name: string; path: string }>; seenAt: string;
}
export interface JobEvent {
  id: string; jobId: string; runId: string | null; actor: string; event: string; detail: unknown; createdAt: string;
}
export type BuiltinRoutineSchedule =
  | { kind: 'interval'; minutes: number }
  | { kind: 'daily'; hour: number; timezone: 'Europe/London' | 'UTC' }
  | { kind: 'weekly'; day: number; hour: number; timezone: 'Europe/London' }
  | { kind: 'weekdays'; days: number[]; hour: number; timezone: 'Europe/London' }
  | { kind: 'window'; day: number | null; startHour: number; endHour: number; timezone: 'Europe/London' }
  | { kind: 'startup' };
export interface BuiltinRoutine {
  id: string; name: string; description: string; enabled: boolean; schedule: BuiltinRoutineSchedule; revision: number;
  lastRun: { status: string; startedAt: string; finishedAt: string | null } | null;
}
export interface InternalRoutine {
  id: string; name: string; description: string; trigger: string; availability: string; configurationPath?: string;
}
export interface JobProposal {
  id: string; payload: { operation: 'save' | 'run' | 'approve'; definition: JobDefinition; enabled?: boolean; preview?: boolean; artifacts?: Record<string, unknown> }
    | { operation: 'feed-settings'; id: import('./publishing').FeedId; revision: number; enabled: boolean; policy: import('./publishing').FeedPolicy }
    | { operation: 'builtin-settings'; id: string; name: string; revision: number; enabled: boolean; schedule: BuiltinRoutineSchedule }
    | { operation: 'feature-guidance'; id: string; name: string; revision: number; current: string; patch: Record<string, unknown> }
    | { operation: 'feature-guidance-create'; feature: string; name: string; current: string; content: string }
    | { operation: 'memory-update'; id: string; name: string; revision: number; current: string; patch: Record<string, unknown> }
    | { operation: 'memory-create'; kind: 'instruction' | 'rule'; scopeType: string; scopeValue: string | null; content: string }
    | { operation: 'blog-publish'; noteId: string; title: string; excerpt: string; missing: string[] }
    | { operation: 'watchlist-update'; id: string; name: string; revision: number; current: import('./watchlists').WatchlistInput; config: import('./watchlists').WatchlistInput }
    | { operation: 'watchlist-draft-update'; id: string; name: string; revision: number; sequence: number; version: string;
      current: { config: import('./watchlists').WatchlistInput; criteria: string; links: string };
      draft: { config: import('./watchlists').WatchlistInput; criteria: string; links: string } }
    | { operation: 'new-watchlist-draft-update'; name: string; sequence: number; version: string;
      current: { config: import('./watchlists').WatchlistInput; criteria: string; links: string };
      draft: { config: import('./watchlists').WatchlistInput; criteria: string; links: string } };
}
