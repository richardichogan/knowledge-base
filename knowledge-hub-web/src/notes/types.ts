/**
 * notes/types.ts — domain types for the Notes feature.
 */

import type { ContentType } from './constants';
import type { DemoManifest } from '../../../knowledge-hub-backend/src/utils/scriptDemoPackage';

export interface NoteDocument {
  namedLinkVersion?: 1;
  revision?: number;
  /** UUID — matches `notes.id` in PostgreSQL */
  id: string;
  title: string;
  contentType: ContentType;
  /** Raw BlockNote JSON (serialised Block[]) stored as string */
  contentJson: string;
  /** Path in GitHub content repo once synced; null until first push */
  githubPath?: string;
  /** Project this Think item belongs to, if assigned. */
  projectId?: string;
  /** Read-only application manifest imported with a demo package Script; changes only by re-import. */
  demoManifest?: DemoManifest;
  createdAt: string;
  updatedAt: string;
}

export interface NoteListItem {
  id: string;
  title: string;
  contentType: ContentType;
  updatedAt: string;
  /** Creation timestamp, for the list's "Created" sort order. */
  createdAt?: string;
  /** Plain-text preview extracted from the note body, for list-view snippets. */
  body?: string;
  /** Taxonomy tag UUIDs — populated from note_tags join in list response */
  tagIds?: string[];
  /** Project UUID this note belongs to, if set */
  projectId?: string;
}

export type ThinkListItem = NoteListItem;

export interface GitHubPushPayload {
  repo: string;
  noteId: string;
  expectedRevision: number;
  filePath: string;
  commitMessage: string;
}

export interface GitHubPublication {
  noteId: string;
  repo: string;
  branch: string;
  path: string;
  url: string;
  commitUrl: string | null;
  status: 'pending' | 'synced' | 'conflict' | 'error';
  error: string | null;
}
