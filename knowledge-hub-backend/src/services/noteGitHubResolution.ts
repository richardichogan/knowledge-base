/**
 * services/noteGitHubResolution.ts — settles a GitHub publication conflict with the version the user reviewed.
 */
import type { Pool } from 'pg';
import { GitHubClient } from '../integrations/github/githubClient.js';
import { ConflictError, NotFoundError } from '../types/errors.js';
import { blockContentSpans, parseNoteContent } from '../utils/noteContent.js';
import { publicationRow, publicationView, publishNote, remoteNote, scheduleGitHubPublish, type GitHubPublication } from './noteGitHubService.js';
import { scheduleNoteIndexing } from './noteIndexing.js';
import { githubMarkdownBlocks } from './noteMarkdown.js';
import { parseWriting, writeNote, writingFingerprint } from './noteVersionService.js';

/** Publishes the Think writing over GitHub, or imports the reviewed GitHub file into the note. */
export async function resolveGitHubConflict(
  db: Pool, id: string, choice: 'think' | 'github', remoteSha: string | null, expectedRevision: number,
): Promise<GitHubPublication> {
  const noteResult = await db.query<{ content: string; revision: number }>(
    "SELECT content, revision FROM notes WHERE id = $1 AND status = 'active'", [id]);
  const note = noteResult.rows[0];
  if (!note) throw new NotFoundError('Note');
  if (note.revision !== expectedRevision) throw new ConflictError('This note changed. Review the versions again.', 'NOTE_REVISION_CONFLICT');
  if (choice === 'think') return publishNote(db, id, { expectedRemoteSha: remoteSha });
  const row = await publicationRow(db, id);
  if (!row) throw new NotFoundError('GitHub publication');
  const remote = await remoteNote(new GitHubClient(), row);
  if (!remote || remote.sha !== remoteSha) throw new ConflictError('The GitHub file changed again or was deleted. Review it again.', 'GITHUB_NOTE_CONFLICT');
  const markdown = Buffer.from(remote.content.replace(/\s/g, ''), 'base64').toString('utf8');
  const wrapper: unknown = JSON.parse(note.content);
  const metadata = typeof wrapper === 'object' && wrapper !== null && !Array.isArray(wrapper) ? wrapper : {};
  const contentJson = JSON.stringify(await githubMarkdownBlocks(markdown));
  const heading = parseNoteContent(contentJson).blocks.find(block => block.type === 'heading');
  const title = heading ? blockContentSpans(heading).map(span => span.text ?? '').join('').trim() : '';
  const data = await writeNote(db, id, {
    content: JSON.stringify({ ...metadata, ...(title && { title }), contentJson }),
    expectedRevision: note.revision, importGitHub: true,
  });
  // Keep the pre-import writing as a recovery checkpoint, not the imported writing.
  scheduleNoteIndexing(db, data);
  await db.query(
    `UPDATE note_github_publications SET blob_sha = $2, synced_fingerprint = $3, synced_revision = $4,
       status = CASE WHEN (SELECT revision FROM notes WHERE id = $1) = $4 THEN 'synced' ELSE 'pending' END,
       error = NULL, updated_at = NOW() WHERE note_id = $1`,
    [id, remote.sha, writingFingerprint(parseWriting(data.content)), data.revision]);
  const accepted = await publicationRow(db, id);
  if (!accepted) throw new NotFoundError('GitHub publication');
  if (accepted.status === 'pending') scheduleGitHubPublish(db, id);
  return publicationView(accepted);
}
