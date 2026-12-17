import type { Pool } from 'pg';
import { ValidationError } from '../../types/errors.js';
import { LINK_TYPES, type LinkType } from '../noteLinks.js';
import { isExcluded } from './exclusions.js';
import { resolveCanonical } from './reader.js';

export function linkedNoteReferences(value: unknown): Array<{ type: LinkType; id: string }> {
  const refs = new Map<string, { type: LinkType; id: string }>();
  const walk = (item: unknown): void => {
    if (Array.isArray(item)) { item.forEach(walk); return; }
    if (!item || typeof item !== 'object') return;
    const record = item as Record<string, unknown>;
    const props = record['props'] as Record<string, unknown> | undefined;
    const type = record['type'] === 'noteMention' ? 'note' : record['type'] === 'entityMention' ? props?.['entityType'] : undefined;
    const id = record['type'] === 'noteMention' ? props?.['noteId'] : props?.['entityId'];
    if (typeof type === 'string' && typeof id === 'string' && LINK_TYPES.some(known => known === type)) {
      refs.set(`${type}:${id}`, { type: type as LinkType, id });
    }
    Object.values(record).forEach(walk);
  };
  walk(value);
  return [...refs.values()];
}

export async function hasExcludedLinkedSources(db: Pool, value: unknown, excluded: ReadonlySet<string>): Promise<boolean> {
  if (!excluded.size) return false;
  for (const { type, id } of linkedNoteReferences(value)) {
    const canonical = type === 'note' ? await resolveCanonical(db, 'note', id) : null;
    const nodes = await db.query<{ id: string }>('SELECT id::text FROM nodes WHERE ref_id::text=$1', [id]);
    if (isExcluded([id, ...nodes.rows.map(node => node.id), ...(canonical?.aliases ?? [])], excluded)) {
      return true;
    }
  }
  return false;
}

export async function assertLinkedSourcesAllowed(db: Pool, value: unknown, excluded: ReadonlySet<string>): Promise<void> {
  if (await hasExcludedLinkedSources(db, value, excluded)) {
    throw new ValidationError('This content refers to a source excluded from the conversation. Use it again before reading or generating from it.');
  }
}
