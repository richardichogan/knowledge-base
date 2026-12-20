export interface PodcastPrepRun {
  recordingDate: string;
  status: 'running' | 'ready' | 'failed';
  sessionId: string;
  outputId: string | null;
  generatedAt: string | null;
  warnings: string[];
  error: string | null;
  attempts: number;
}
export interface PodcastPrepStatus {
  scheduledRecording: string | null;
  nextRecording: string | null;
  researchFrom: string | null;
  researchThrough: string | null;
  oneOffOverride: boolean;
  settingsRevision: number;
  scheduleWarning: string | null;
  run: PodcastPrepRun | null;
  latestBrief: PodcastPrepRun | null;
}
export interface PodcastPrepSettings {
  scheduledRecording: string;
  recordingDate: string;
  researchFrom: string;
  researchThrough: string;
  expectedRevision: number;
}
export function podcastBriefUrl(run: PodcastPrepRun): string {
  return `/chat?session=${encodeURIComponent(run.sessionId)}${run.outputId ? `&output=${encodeURIComponent(run.outputId)}` : ''}`;
}
