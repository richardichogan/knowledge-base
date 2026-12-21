import type { QueryClient } from '@tanstack/react-query';
import { api } from '../services/api';
import { noteDraftIdentity } from '../services/auth';
import { requireApiData } from '../services/apiError';
import { ENTITY_LINK_TYPES, type EntityLinkType } from './entityLinks';

const titles = new Map<string, string>();
let labelSession: string | undefined;
function key(type: EntityLinkType, id: string): string {
  const session = noteDraftIdentity.snapshot();
  if (labelSession !== session) { titles.clear(); labelSession = session; }
  return `${type}:${id}`;
}

export function setLinkLabel(type: EntityLinkType, id: string, title: string | undefined): void {
  const ref = key(type, id);
  if (title) titles.set(ref, title);
  else titles.delete(ref);
}

export function linkLabel(type: EntityLinkType, id: string): string {
  return titles.get(key(type, id)) ?? `Unavailable ${type}`;
}

/** Athena's view of a link chip: its title plus the reference she can follow. */
export function athenaLinkText(type: string, id: string): string {
  const title = ENTITY_LINK_TYPES.some(t => t === type) ? titles.get(key(type as EntityLinkType, id)) : undefined;
  return title ? `[Linked ${type}: ${title} (${type} id ${id})]` : `[Linked ${type} (${type} id ${id})]`;
}

export function resolveMentionText(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const item = value as { type?: string; props?: { noteId?: string; entityType?: string; entityId?: string; originalText?: string } };
  if (item.type === 'noteMention' && item.props?.noteId) {
    return titles.get(key('note', item.props.noteId)) ?? item.props.originalText;
  }
  if (item.type === 'entityMention' && item.props?.entityType && item.props.entityId
    && ENTITY_LINK_TYPES.some(type => type === item.props?.entityType)) {
    if (item.props.entityType === 'person' && item.props.originalText) return item.props.originalText;
    return titles.get(key(item.props.entityType as EntityLinkType, item.props.entityId)) ?? item.props.originalText;
  }
  return item.props?.originalText;
}

export function inlineText(value: unknown): string {
  if (Array.isArray(value)) return value.map(inlineText).join('');
  if (!value || typeof value !== 'object') return typeof value === 'string' ? value : '';
  const item = value as { type?: string; text?: string; props?: { noteId?: string; entityType?: EntityLinkType; entityId?: string; cue?: string; originalText?: string }; content?: unknown };
  if (item.type === 'scriptCue') return `[${item.props?.cue === 'beat' ? 'beat' : 'pause'}]`;
  if (item.type === 'noteMention' || item.type === 'entityMention') return resolveMentionText(item) ?? '';
  return item.text ?? inlineText(item.content);
}

export function entityLinkQuery(type: EntityLinkType, id: string) {
  const session = noteDraftIdentity.snapshot();
  return {
    queryKey: ['entity-link', type, id, session],
    queryFn: async () => {
      const target = requireApiData(await api.getLinkTargets('', type, id))[0] ?? null;
      if (session !== noteDraftIdentity.snapshot()) throw new Error('The link lookup session changed.');
      setLinkLabel(type, id, target?.title);
      return target;
    },
    staleTime: 15_000,
    retry: 1,
  };
}

/** Athena context can share the editor's queries. Explicit exports and edits always read fresh labels. */
export async function prepareEntityLinkExport(blocks: unknown, client?: QueryClient): Promise<void> {
  const refs = new Map<string, { type: EntityLinkType; id: string }>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (!value || typeof value !== 'object') return;
    const item = value as Record<string, unknown>;
    const props = item['props'] as Record<string, unknown> | undefined;
    const type = item['type'] === 'noteMention' ? 'note' : item['type'] === 'entityMention' ? props?.['entityType'] : undefined;
    const id = item['type'] === 'noteMention' ? props?.['noteId'] : props?.['entityId'];
    if (typeof type === 'string' && ENTITY_LINK_TYPES.some(t => t === type) && typeof id === 'string') {
      refs.set(`${type}:${id}`, { type: type as EntityLinkType, id });
    }
    Object.values(item).forEach(walk);
  };
  walk(blocks);
  await Promise.all([...refs.values()].map(async ({ type, id }) => {
    const query = entityLinkQuery(type, id);
    if (client) await client.fetchQuery(query);
    else await query.queryFn();
  }));
}
