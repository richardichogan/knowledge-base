import type { Pool } from 'pg';
import type { ChatPageContext } from '../../types/aiContext.js';
import { isExcluded } from './exclusions.js';
import { resolveCanonical } from './reader.js';

/** Match both the open record and its known note or library aliases. */
export async function pageHasExcludedSource(
  db: Pool, page: ChatPageContext | undefined, noteId: string | undefined, excluded: ReadonlySet<string>,
): Promise<boolean> {
  if (!excluded.size) return false;
  // The Sparks panel summarises multiple records from different origins in one unlabelled text block.
  if (page?.type === 'spark' || page?.type === 'company' || page?.type === 'companies' ||
      page?.type === 'person' || page?.type === 'people') return true;
  const rawIds = [page?.id, page?.designId, page?.workContentId, page?.podcastEpisodeId,
    page?.buildSpecId, page?.useCaseId, noteId].filter((id): id is string => !!id);
  const ids = rawIds.flatMap(id => [id, id.replace(/^(?:doc:|map:)/i, '')]);
  if (isExcluded(ids, excluded)) return true;
  const noteIds = [noteId, page?.designId, page?.workContentId, page?.podcastEpisodeId,
    page?.type === 'note' ? page.id : undefined].filter((id): id is string => !!id && !id.includes(':'));
  for (const id of new Set(noteIds)) {
    const canonical = await resolveCanonical(db, 'note', id);
    if (canonical && isExcluded(canonical.aliases, excluded)) return true;
  }
  if (page?.type === 'document' && page.id) {
    const canonical = await resolveCanonical(db, 'content-item', page.id.replace(/^doc:/i, ''));
    if (canonical && isExcluded(canonical.aliases, excluded)) return true;
  }
  return false;
}
