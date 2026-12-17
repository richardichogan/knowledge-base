import type { ContentItemSummary } from './contentItem.js';

export type ActivityGroup = 'Content' | 'GitHub' | 'GitLab' | 'Microsoft 365' | 'Notes' | 'Athena';
export interface ApplicationActivity {
  id: string;
  title: string;
  summary: string;
  occurredAt: string;
  source: string;
  targetType: string;
  targetId: string;
  projectId: string;
  status: string;
  details: Record<string, unknown>;
}
export type ActivityEntry =
  | { kind: 'content'; group: ActivityGroup; item: ContentItemSummary }
  | { kind: 'application'; group: ActivityGroup; event: ApplicationActivity };
