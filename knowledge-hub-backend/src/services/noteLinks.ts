import type { Pool, PoolClient } from 'pg';
import { CANONICAL_UUID_PARAM_SQL } from '../db/uuidSql.js';
import { NotFoundError, ValidationError } from '../types/errors.js';
import { parseNoteContent } from '../utils/noteContent.js';
import { parseWriting } from '../utils/noteWriting.js';
import { meetingRoster } from './meetingRoster.js';
import { ownerProfile } from '../config/ownerProfile.js';

export const LINK_TYPES = ['note', 'spark', 'diagram', 'project', 'task', 'usecase', 'article', 'person', 'company'] as const;
export type LinkType = typeof LINK_TYPES[number];
export interface LinkTarget { type: LinkType; id: string; title: string; href: string; requiresClarification?: boolean }
type TargetRow = { type: LinkType; id: string; title: string; url: string | null };
const BACKLINK_PAGE_SIZE = 20;

const TARGETS = `
  SELECT 'note'::text AS type, id::text, note_list_metadata(content)->>'title' AS title, NULL::text AS url, updated_at AS touched
    FROM notes WHERE status = 'active'
  UNION ALL SELECT 'spark', id::text, LEFT(body, 160), NULL, created_at FROM sparks
  UNION ALL SELECT 'diagram', id::text, title, NULL, updated_at FROM canvases
    WHERE canvas_type = 'diagram' AND deleted_at IS NULL
  UNION ALL SELECT 'project', id, name, NULL, updated_at FROM projects WHERE lifecycle_state <> 'archived'
  UNION ALL SELECT 'task', id::text, title, NULL, updated_at FROM tasks WHERE archived = false AND title IS NOT NULL
  UNION ALL SELECT 'usecase', id::text, title, NULL, updated_at FROM use_cases WHERE stage <> 'dropped'
  UNION ALL SELECT 'person', id::text, name, NULL, updated_at FROM people
  UNION ALL SELECT 'company', id::text, name, NULL, updated_at FROM companies
  UNION ALL SELECT 'article', id::text, title, url, COALESCE(published_at, indexed_at) FROM content_items
    WHERE source = 'discovered-article' AND title IS NOT NULL AND url ~ '^https?://'`;

export function linkHref(type: LinkType, id: string, url?: string | null): string {
  const encoded = encodeURIComponent(id);
  switch (type) {
    case 'note': return `/think?noteId=${encoded}`;
    case 'spark': return `/think?view=sparks&sparkId=${encoded}`;
    case 'diagram': return `/think?mapId=${encoded}`;
    case 'project': return `/projects?projectId=${encoded}`;
    case 'task': return `/plan?taskId=${encoded}`;
    case 'usecase': return `/plan?view=use-cases&useCase=${encoded}`;
    case 'article': return url ?? `/discover?tab=saved`;
    case 'person': return `/people?personId=${encoded}`;
    case 'company': return `/companies?companyId=${encoded}`;
  }
}

export async function findLinkTargets(db: Pool | PoolClient, query: string, type?: LinkType, id?: string, exclude?: string): Promise<LinkTarget[]> {
  const literal = query.replace(/[\\%_]/g, '\\$&');
  const result = await db.query<TargetRow>(
    `WITH targets AS (${TARGETS}),
     matched AS (
       SELECT type,id,title,url,touched,
         ROW_NUMBER() OVER (PARTITION BY type ORDER BY
           CASE WHEN LOWER(title) = LOWER($3) THEN 0 WHEN title ILIKE $6 THEN 1 ELSE 2 END, touched DESC NULLS LAST, id) AS type_rank
       FROM targets
       WHERE ($1::text IS NULL OR type = $1) AND ($2::text IS NULL OR id = $2)
         AND ($3 = '' OR title ILIKE $4 OR (type='person' AND id IN
           (SELECT id::text FROM people WHERE concat_ws(' ',organisation,array_to_string(emails,' ')) ILIKE $4)))
         AND NOT (type = 'note' AND id = COALESCE($5, ''))
     )
     SELECT type,id,title,url FROM matched
     WHERE $1::text IS NOT NULL OR type_rank <= 4
     ORDER BY type_rank, CASE type WHEN 'note' THEN 0 WHEN 'project' THEN 1 WHEN 'spark' THEN 2 WHEN 'diagram' THEN 3 WHEN 'task' THEN 4 WHEN 'usecase' THEN 5 ELSE 6 END
     LIMIT 24`,
    [type ?? null, id ?? null, query, `%${literal}%`, exclude ?? null, `${literal}%`],
  );
  return result.rows.map(row => ({ type: row.type, id: row.id, title: row.title, href: linkHref(row.type, row.id, row.url) }));
}

const MAX_AUTOMATIC_LINKS = 8;
const MIN_DISTINCTIVE_TITLE_LENGTH = 5;
const MIN_IDENTITY_LENGTH = 2;

export async function suggestLinkTargets(db: Pool, writing: string, exclude?: string): Promise<LinkTarget[]> {
  const note = exclude ? (await db.query<{ content: string }>('SELECT content FROM notes WHERE id::text=$1', [exclude])).rows[0] : undefined;
  const mode = note && namedLinkMode(note.content);
  const targets = await namedTargets(db, writing, exclude, mode === 'live');
  if (mode === 'live') return targets;
  return targets.filter(target => Boolean(target.requiresClarification) === (mode === 'creation')).slice(0, MAX_AUTOMATIC_LINKS);
}

export async function namedTargets(db: Pick<Pool, 'query'>, writing: string, exclude?: string, live = true): Promise<LinkTarget[]> {
  if (!writing.trim()) return [];
  const { rows } = await db.query<TargetRow & { title_count: string | number }>(
    `WITH targets AS (${TARGETS})
     SELECT type,id,title,url,COUNT(*) OVER (PARTITION BY lower(trim(title))) AS title_count FROM targets
     WHERE length(trim(title)) >= 2 AND strpos(lower($1), lower(trim(title))) > 0
       AND NOT (type='note' AND id=COALESCE($2,''))
     ORDER BY length(title) DESC, type, id`, [writing, exclude ?? null]);
  return rows.flatMap(row => {
    const title = row.title.trim();
    if (!isDistinctiveLinkTitle(title, live && (row.type === 'person' || row.type === 'company')) || !namePattern(title).test(writing)) return [];
    return [{ type: row.type, id: row.id, title, href: linkHref(row.type, row.id, row.url),
      ...(Number(row.title_count) > 1 && { requiresClarification: true }) }];
  });
}

export function namedLinkMode(content: string): 'live' | 'creation' | 'manual' {
  if (!content.trim().startsWith('{') || (!content.includes('"automaticNamedLinks"') && !content.includes('"namedLinkVersion"'))) return 'manual';
  const value: unknown = JSON.parse(content);
  if (!value || typeof value !== 'object') return 'manual';
  if ('namedLinkVersion' in value && value.namedLinkVersion === 1) return 'live';
  return 'automaticNamedLinks' in value && value.automaticNamedLinks === true ? 'creation' : 'manual';
}

export function namePattern(title: string): RegExp {
  const escaped = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\[\\[${escaped}\\]\\]|(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'giu');
}

export async function exactNamedTargets(db: Pick<Pool, 'query'>, noteId: string, names: string[]): Promise<LinkTarget[]> {
  if (!names.length) return [];
  const { rows } = await db.query<TargetRow>(
    `WITH targets AS (${TARGETS}) SELECT type,id,title,url FROM targets
     WHERE lower(trim(title)) = ANY($1::text[]) AND NOT (type='note' AND id=$2)`,
    [names.map(name => name.toLowerCase()), noteId]);
  return rows.map(row => ({ type: row.type, id: row.id, title: row.title.trim(), href: linkHref(row.type, row.id, row.url) }));
}

function eligibleSpan(item: unknown): item is Record<string, unknown> & { text: string } {
  if (!item || typeof item !== 'object' || !('type' in item) || item.type !== 'text' || !('text' in item) || typeof item.text !== 'string') return false;
  const styles = 'styles' in item ? item.styles : null;
  return !styles || typeof styles !== 'object' || !Object.entries(styles).some(([key, value]) =>
    value && ['code', 'important', 'followUp', 'question', 'risk', 'issue'].includes(key));
}

/** Only plain inline writing is linked: existing links, code and embedded assets remain intact. */
export function applyNamedReferences(value: unknown, targets: (LinkTarget | { title: string; requiresClarification: true })[]): unknown {
  if (!targets.length) return value;
  if (Array.isArray(value)) {
    const output: unknown[] = [];
    let run: Record<string, unknown>[] = [];
    const flush = (): void => {
      if (!run.length) return;
      const text = run.map(span => String(span['text'])).join('');
      const matches: { start: number; end: number; target: LinkTarget }[] = [];
      const reserved = [...text.matchAll(/(?:https?:\/\/|www\.)\S+|(?<!\S)\S+@\S+/gi)].map(m => ({ start: m.index, end: m.index + m[0].length }));
      for (const target of [...targets].sort((a, b) => b.title.length - a.title.length)) {
        for (const match of text.matchAll(namePattern(target.title))) {
          const start = match.index;
          const end = start + match[0].length;
          if (reserved.some(other => start < other.end && end > other.start)) continue;
          reserved.push({ start, end });
          if (!target.requiresClarification) matches.push({ start, end, target });
        }
      }
      if (!matches.length) {
        output.push(...run);
        run = [];
        return;
      }
      matches.sort((a, b) => a.start - b.start);
      const copy = (from: number, to: number): void => {
        let offset = 0;
        for (const span of run) {
          const writing = String(span['text']);
          const start = Math.max(0, from - offset);
          const end = Math.min(writing.length, to - offset);
          if (end > start) output.push({ ...span, text: writing.slice(start, end) });
          offset += writing.length;
        }
      };
      let cursor = 0;
      for (const match of matches) {
        copy(cursor, match.start);
        const originalText = text.slice(match.start, match.end).replace(/^\[\[(.*)\]\]$/, '$1');
        output.push(match.target.type === 'note'
          ? { type: 'noteMention', props: { noteId: match.target.id, originalText } }
          : { type: 'entityMention', props: { entityType: match.target.type, entityId: match.target.id, originalText } });
        cursor = match.end;
      }
      copy(cursor, text.length);
      run = [];
    };
    for (const item of value as unknown[]) {
      if (eligibleSpan(item)) {
        run.push(item);
      } else { flush(); output.push(applyNamedReferences(item, targets)); }
    }
    flush();
    return output;
  }
  if (!value || typeof value !== 'object') return value;
  const item = value as Record<string, unknown>;
  if (['codeBlock', 'link', 'noteMention', 'entityMention'].includes(String(item['type']))) return value;
  return Object.fromEntries(Object.entries(item).map(([key, child]) => {
    if (key === 'content' && typeof child === 'string') {
      const spans = applyNamedReferences([{ type: 'text', text: child, styles: {} }], targets) as { type: string }[];
      return [key, spans.some(span => span.type !== 'text') ? spans : child];
    }
    return [key, ['content', 'children', 'rows', 'cells'].includes(key) ? applyNamedReferences(child, targets) : child];
  }));
}

/** The items `writing` names, with the meeting and owner first-name rules applied. */
async function referenceTargets(db: Pick<Pool, 'query'>, contentType: string, blocks: unknown[], writing: string, exclude?: string): Promise<LinkTarget[]> {
  const targets = await namedTargets(db, writing, exclude);
  if (contentType === 'meeting') {
    for (const target of targets) {
      if (target.type === 'person' && !/\s/.test(target.title)) target.requiresClarification = true;
    }
  }
  const owner = ownerProfile();
  const first = owner.firstName || owner.name.trim().split(/\s+/)[0] || '';
  if (contentType !== 'meeting' && owner.name.trim() && first
    && isDistinctiveLinkTitle(first, true) && namePattern(first).test(writing)
    && !targets.some(target => target.type !== 'person' && target.title.toLowerCase() === first.toLowerCase())) {
    const matches = await db.query<{ id: string }>(
      'SELECT id::text FROM people WHERE lower(trim(name))=lower(trim($1)) LIMIT 2', [owner.name]);
    for (let i = targets.length - 1; i >= 0; i--) {
      if (targets[i]?.type === 'person' && targets[i]?.title.toLowerCase() === first.toLowerCase()) targets.splice(i, 1);
    }
    if (matches.rows.length === 1) {
      const ownerId = matches.rows[0]!.id;
      targets.push({ type: 'person', id: ownerId, title: first, href: linkHref('person', ownerId) });
    } else targets.push({ type: 'person', id: '', title: first, href: '', requiresClarification: true });
  }
  const attendees = (await meetingRoster(db, contentType, blocks))?.attendees ?? [];
  // A Teams display name belongs to this meeting only. Never auto-link a bare first name as an alias.
  for (const attendee of attendees) {
    const title = attendee.name;
    const id = attendee.contacts[0]?.id;
    if (!id || attendee.via !== 'email' || !/\S\s+\S/.test(title) || !isDistinctiveLinkTitle(title, true)) continue;
    const ambiguous = attendees.some(other => other.name.toLowerCase() === title.toLowerCase()
      && (other.contacts.length !== 1 || other.contacts[0]?.id !== id));
    targets.unshift({ type: 'person', title, id, href: linkHref('person', id), requiresClarification: ambiguous });
  }
  return targets;
}

export async function linkNamedReferences(db: Pick<Pool, 'query'>, content: string, exclude?: string): Promise<string> {
  const writingContent = parseWriting(content);
  const outer: unknown = content.trim().startsWith('{') ? JSON.parse(content) as unknown : null;
  const wrapped = outer && typeof outer === 'object' && !Array.isArray(outer) ? outer as Record<string, unknown> : null;
  const blocks: unknown = JSON.parse(writingContent.contentJson) as unknown;
  if (!Array.isArray(blocks)) throw new ValidationError('Named-reference linking requires valid note blocks.');
  const targets = await referenceTargets(db, writingContent.contentType, blocks, plainMentionText(blocks).join('\n'), exclude);
  return JSON.stringify({ ...writingContent, ...(wrapped ?? {}), automaticNamedLinks: true, namedLinkVersion: 1,
    contentJson: JSON.stringify(applyNamedReferences(blocks, targets)) });
}

type LinkBlock = Record<string, unknown>;

function blocksById(blocks: unknown, found = new Map<string, LinkBlock>()): Map<string, LinkBlock> {
  if (!Array.isArray(blocks)) return found;
  for (const value of blocks as unknown[]) {
    if (!value || typeof value !== 'object') continue;
    const { children, ...own } = value as LinkBlock;
    if (typeof own['id'] === 'string') found.set(own['id'], own);
    blocksById(children, found);
  }
  return found;
}

function mentionKeys(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) { for (const item of value as unknown[]) mentionKeys(item, found); return found; }
  if (!value || typeof value !== 'object') return found;
  const item = value as LinkBlock;
  const props = item['props'] as LinkBlock | undefined;
  if (item['type'] === 'noteMention') found.add(`note:${String(props?.['noteId'])}`);
  else if (item['type'] === 'entityMention') found.add(`${String(props?.['entityType'])}:${String(props?.['entityId'])}`);
  else for (const child of Object.values(item)) mentionKeys(child, found);
  return found;
}

/**
 * Links the names in blocks an edit wrote, as the live editor does while someone types. Untouched blocks stay as they
 * are, and so does a name the earlier wording left unlinked.
 */
export async function relinkChangedBlocks(db: Pick<Pool, 'query'>, note: {
  contentType: string; before: unknown[]; after: unknown[]; exclude?: string;
}): Promise<unknown[]> {
  const before = blocksById(note.before);
  const after = blocksById(note.after);
  const changed = [...after].filter(([id, block]) => JSON.stringify(before.get(id)?.['content']) !== JSON.stringify(block['content']));
  if (changed.length === 0) return note.after;
  const targets = await referenceTargets(db, note.contentType, note.after, plainMentionText(changed.map(([, block]) => block)).join('\n'), note.exclude);
  if (targets.length === 0) return note.after;
  const removed = [...before].filter(([id]) => !after.has(id)).map(([, block]) => block);
  const changedIds = new Set(changed.map(([id]) => id));
  const link = (blocks: unknown[]): unknown[] => blocks.map(value => {
    if (!value || typeof value !== 'object') return value;
    const { children, ...own } = value as LinkBlock;
    const id = String(own['id']);
    let linked: LinkBlock = own;
    if (changedIds.has(id)) {
      const earlier = before.get(id) ?? removed;
      const plain = plainMentionText(earlier).join('\n');
      const mentioned = mentionKeys(earlier);
      linked = applyNamedReferences(own, targets.map(target => namePattern(target.title).test(plain) && !mentioned.has(`${target.type}:${target.id}`)
        ? { ...target, requiresClarification: true } : target)) as LinkBlock;
    }
    return children === undefined ? linked : { ...linked, children: Array.isArray(children) ? link(children as unknown[]) : children };
  });
  return link(note.after);
}

const GENERIC_LINK_TITLES = new Set([
  'review', 'reviews', 'note', 'notes', 'new note', 'untitled', 'untitled note',
  'task', 'tasks', 'new task', 'meeting', 'meetings', 'project', 'projects',
  'summary', 'overview', 'update', 'updates', 'draft', 'test', 'testing',
  'plan', 'planning', 'research', 'spec', 'specification', 'description',
  'action', 'actions', 'follow up', 'follow-up', 'todo', 'to do', 'done', 'general',
  'status', 'progress', 'discussion', 'agenda', 'minutes', 'decision', 'decisions',
  'email', 'document', 'documents', 'specs',
]);

/** Manual linking remains unrestricted; unsolicited matches must be distinctive. */
export function isDistinctiveLinkTitle(title: string, identity = false): boolean {
  const cleaned = title.trim().replace(/\s+/g, ' ');
  return !GENERIC_LINK_TITLES.has(cleaned.toLocaleLowerCase())
    && (cleaned.length >= (identity ? MIN_IDENTITY_LENGTH : MIN_DISTINCTIVE_TITLE_LENGTH) || /^[A-Z][A-Z0-9]{2,}$/.test(cleaned));
}

export async function entityBacklinks(db: Pool, type: LinkType, id: string, offset: number): Promise<{ items: LinkTarget[]; hasMore: boolean }> {
  if (type === 'note') return noteBacklinks(db, id, offset);
  if (!(await findLinkTargets(db, '', type, id)).length) throw new NotFoundError('Linked item not found');
  const { rows } = await db.query<{ id: string; title: string }>(
    `SELECT n.id,note_list_metadata(n.content)->>'title' AS title FROM notes n
     WHERE n.status='active' AND jsonb_path_exists(note_link_document(n.content),
       'lax $.** ? (@.type == "entityMention" && @.props.entityType == $type && @.props.entityId == $id)',
       jsonb_build_object('type',$1::text,'id',$2::text))
     ORDER BY n.updated_at DESC,n.id LIMIT 21 OFFSET $3`, [type, id, offset]);
  return { items: rows.slice(0, BACKLINK_PAGE_SIZE).map(row => ({ type: 'note', ...row, href: linkHref('note', row.id) })),
    hasMore: rows.length > BACKLINK_PAGE_SIZE };
}

export function plainMentionText(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) {
    const runs: string[] = [];
    let text = '';
    for (const item of value as unknown[]) {
      if (eligibleSpan(item)) {
        text += item.text;
      } else {
        if (text) { runs.push(text); text = ''; }
        runs.push(...plainMentionText(item));
      }
    }
    if (text) runs.push(text);
    return runs;
  }
  if (!value || typeof value !== 'object') return [];
  const item = value as Record<string, unknown>;
  if (['codeBlock', 'link', 'noteMention', 'entityMention'].includes(String(item['type']))) return [];
  return [...plainMentionText(item['content']), ...plainMentionText(item['children']), ...plainMentionText(item['rows']), ...plainMentionText(item['cells'])];
}

export async function unlinkedNoteMentions(db: Pool, id: string, offset: number): Promise<{ items: LinkTarget[]; hasMore: boolean }> {
  const target = (await findLinkTargets(db, '', 'note', id))[0];
  if (!target) throw new NotFoundError('Note not found');
  const escaped = target.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu');
  const { rows } = await db.query<{ id: string; title: string; content: string }>(
    `SELECT n.id,note_list_metadata(n.content)->>'title' AS title,n.content FROM notes n
     WHERE n.status='active' AND n.id<>$1
       AND NOT EXISTS(SELECT 1 FROM note_links l WHERE l.source_note_id=n.id AND l.target_note_id=$1)
     ORDER BY n.updated_at DESC,n.id`, [id]);
  const matches = rows.filter(row => plainMentionText(parseNoteContent(row.content).blocks).some(run => pattern.test(run)));
  return { items: matches.slice(offset, offset + BACKLINK_PAGE_SIZE).map(row => ({ type: 'note', id: row.id, title: row.title, href: linkHref('note', row.id) })),
    hasMore: matches.length > offset + BACKLINK_PAGE_SIZE };
}

export interface LinkPreview { summary: string; details: { label: string; value: string }[] }
const PREVIEW_QUERIES: Record<Exclude<LinkType, 'note'>, string> = {
  spark: "SELECT body AS summary, to_char(created_at,'YYYY-MM-DD') AS d1 FROM sparks WHERE id::text=$1",
  diagram: "SELECT description AS summary, to_char(updated_at,'YYYY-MM-DD') AS d1 FROM canvases WHERE id::text=$1 AND deleted_at IS NULL",
  project: "SELECT concat_ws(E'\\n\\n', description, 'Goal: ' || NULLIF(goal,'')) AS summary, lifecycle_state AS d1, category AS d2, priority::text AS d3 FROM projects WHERE id=$1",
  task: "SELECT body AS summary, status AS d1, priority::text AS d2, due_date::text AS d3 FROM tasks WHERE id::text=$1",
  usecase: "SELECT summary, stage AS d1, product_kind AS d2 FROM use_cases WHERE id::text=$1",
  article: `SELECT COALESCE(NULLIF(summary,''), LEFT(body, 1200)) AS summary, to_char(published_at,'YYYY-MM-DD') AS d1, url AS d2 FROM content_items WHERE id = ${CANONICAL_UUID_PARAM_SQL}`,
  person: "SELECT concat_ws(E'\\n\\n',NULLIF(threads,''),NULLIF(notes,'')) AS summary, organisation AS d1,role AS d2,array_to_string(emails,', ') AS d3 FROM people WHERE id::text=$1",
  company: "SELECT description AS summary,website AS d1 FROM companies WHERE id::text=$1",
};
const PREVIEW_LABELS: Record<Exclude<LinkType, 'note'>, string[]> = {
  spark: ['Created'], diagram: ['Updated'], project: ['Stage', 'Category', 'Priority'], task: ['Status', 'Priority', 'Due'],
  usecase: ['Stage', 'Kind'], article: ['Published', 'Source'],
  person: ['Organisation', 'Role / relationship', 'Email'],
  company: ['Website'],
};
const MAX_SUMMARY = 1500;

export async function linkPreview(db: Pool, type: Exclude<LinkType, 'note'>, id: string): Promise<LinkPreview> {
  const result = await db.query<Record<string, string | null>>(PREVIEW_QUERIES[type], [id]);
  const row = result.rows[0];
  if (!row) throw new NotFoundError('Linked item not found');
  const details = PREVIEW_LABELS[type].flatMap((label, index) => {
    const value = row[`d${index + 1}`];
    return value ? [{ label, value }] : [];
  });
  return { summary: (row['summary'] ?? '').trim().slice(0, MAX_SUMMARY), details };
}

export async function noteBacklinks(db: Pool, id: string, offset: number): Promise<{ items: LinkTarget[]; hasMore: boolean }> {
  const existing = await db.query("SELECT id FROM notes WHERE id=$1 AND status='active'", [id]);
  if (!existing.rows[0]) throw new NotFoundError('Note not found or archived');
  const result = await db.query<{ id: string; title: string }>(
    `SELECT n.id, note_list_metadata(n.content)->>'title' AS title FROM note_links l
     JOIN notes n ON n.id=l.source_note_id WHERE l.target_note_id=$1 AND n.status='active'
     ORDER BY n.updated_at DESC, n.id LIMIT 21 OFFSET $2`, [id, offset]);
  return { items: result.rows.slice(0, BACKLINK_PAGE_SIZE).map(row => ({ type: 'note', ...row, href: linkHref('note', row.id) })), hasMore: result.rows.length > BACKLINK_PAGE_SIZE };
}

/** Resolve ID references before exports/indexing, preserving the author's person-name wording. */
export async function resolveNoteLinks(db: Pool, content: string, literalWriting = false, excludedIds?: ReadonlySet<string>): Promise<unknown[]> {
  const { blocks } = parseNoteContent(content);
  return resolveBlockLinks(db, blocks, literalWriting ? 'literal' : 'export', excludedIds);
}

/** Review copies keep mentions atomic, unlike exported links whose text is editable. */
export async function resolveBlockLinks(db: Pool, blocks: unknown[], mode: 'literal' | 'export' | 'review', excludedIds?: ReadonlySet<string>): Promise<unknown[]> {
  const refs = new Map<string, Promise<LinkTarget | undefined>>();
  const excluded = excludedIds ? new Set([...excludedIds].map(id => id.toLowerCase())) : undefined;
  async function walk(value: unknown): Promise<unknown> {
    if (Array.isArray(value)) return Promise.all(value.map(walk));
    if (value === null || typeof value !== 'object') return value;
    const item = value as Record<string, unknown>;
    if (item['type'] === 'noteMention' || item['type'] === 'entityMention') {
      const props = item['props'] as Record<string, unknown> | undefined;
      if (mode === 'literal' && typeof props?.['originalText'] === 'string' && props.originalText) {
        return { type: 'text', text: props.originalText, styles: {} };
      }
      const type = item['type'] === 'noteMention' ? 'note' : props?.['entityType'];
      const id = item['type'] === 'noteMention' ? props?.['noteId'] : props?.['entityId'];
      if (typeof type !== 'string' || !LINK_TYPES.some(t => t === type) || typeof id !== 'string') {
        return { type: 'text', text: 'Unavailable link', styles: {} };
      }
      if (excluded?.has(id.toLowerCase())) {
        return { type: 'text', text: 'Unavailable linked item', styles: {} };
      }
      const key = `${type}:${id}`;
      if (!refs.has(key)) refs.set(key, findLinkTargets(db, '', type as LinkType, id).then(targets => targets[0]));
      const target = await refs.get(key);
      const original = type === 'person' && typeof props?.['originalText'] === 'string' && props.originalText
        ? props.originalText : undefined;
      if (mode === 'review') return { ...item, props: { ...props, originalText: original ?? target?.title ?? props?.['originalText'] ?? `Unavailable ${type}` } };
      return target ? { type: 'link', href: target.href, content: [{ type: 'text', text: original ?? target.title, styles: {} }] }
        : { type: 'text', text: original ?? `Unavailable ${type}`, styles: {} };
    }
    const entries = await Promise.all(Object.entries(item).map(async ([key, child]): Promise<[string, unknown]> => [key, await walk(child)]));
    const resolved: Record<string, unknown> = Object.fromEntries(entries);
    return resolved;
  }
  return await walk(blocks) as unknown[];
}

/** Resolve mention labels for text matching without replacing the editor's linked nodes. */
export async function resolveMentionLabels(
  db: Pool | PoolClient,
  blocks: unknown,
  excludedIds?: ReadonlySet<string>,
): Promise<(mention: unknown) => string | undefined> {
  const refs = new Map<string, { type: LinkType; id: string }>();
  const excluded = new Set([...(excludedIds ?? [])].map(id => id.toLowerCase()));
  const readRef = (value: unknown): { type: LinkType; id: string } | undefined => {
    if (!value || typeof value !== 'object') return undefined;
    const item = value as Record<string, unknown>;
    const props = item['props'] as Record<string, unknown> | undefined;
    const type = item['type'] === 'noteMention' ? 'note' : props?.['entityType'];
    const id = item['type'] === 'noteMention' ? props?.['noteId'] : props?.['entityId'];
    return (item['type'] === 'noteMention' || item['type'] === 'entityMention')
      && typeof type === 'string' && LINK_TYPES.some(candidate => candidate === type)
      && typeof id === 'string' && !excluded.has(id.toLowerCase())
      ? { type: type as LinkType, id }
      : undefined;
  };
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) { value.forEach(walk); return; }
    if (!value || typeof value !== 'object') return;
    const ref = readRef(value);
    if (ref) refs.set(`${ref.type}:${ref.id}`, ref);
    Object.values(value).forEach(walk);
  };
  walk(blocks);
  const labels = new Map<string, string>();
  await Promise.all([...refs.entries()].map(async ([key, ref]) => {
    const target = (await findLinkTargets(db, '', ref.type, ref.id))[0];
    if (target) labels.set(key, target.title);
  }));
  return mention => {
    const ref = readRef(mention);
    if (ref?.type === 'person' && labels.has(`${ref.type}:${ref.id}`) && mention && typeof mention === 'object' && 'props' in mention
      && mention.props && typeof mention.props === 'object' && 'originalText' in mention.props
      && typeof mention.props.originalText === 'string' && mention.props.originalText) return mention.props.originalText;
    return ref ? labels.get(`${ref.type}:${ref.id}`) : undefined;
  };
}
