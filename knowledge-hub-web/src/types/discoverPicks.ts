import type { DiscoverPublishingDestination } from '../services/api';

export interface DiscoverPick {
  id: string; title: string; url: string | null; source: string;
  workflowState: 'to-review' | 'saved' | 'published'; publishedAt: string | null; angle: string;
  availableDestinations: DiscoverPublishingDestination[];
}
export interface DiscoverPicks {
  generatedAt: string; trigger: 'job' | 'manual' | 'athena';
  picks: DiscoverPick[]; removed: number; note: string | null;
}
export interface DiscoverPicksResponse { picks: DiscoverPicks | null; running: boolean }
