import type { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { transaction, transactionWithEffects, type PendingWrite } from '../db/transaction.js';
import { createNoteRecord } from '../services/noteRecords.js';
import { ConflictError, NotFoundError, ValidationError } from '../types/errors.js';
import type { Note } from '../types/index.js';
import { initDiagram } from '../services/diagramService.js';
import { writeNoteInTransaction } from '../services/noteVersionService.js';
import { linkNamedReferences } from '../services/noteLinks.js';
import { getUseCase, type UseCaseDetail } from '../useCases/useCaseStore.js';
import { hasNoteWriting, parseNoteContent } from '../utils/noteContent.js';

export const DESIGN_ROLES = ['use_case', 'spec', 'architecture', 'diagram', 'reference', 'workforce'] as const;
export const DESIGN_STATUSES = ['draft', 'in_review', 'ready', 'archived'] as const;
export const IMAGINE_SCOPES = ['full-demo', 'workforce-definition'] as const;
export type DesignRole = typeof DESIGN_ROLES[number];
export type SpecificationType = 'standard' | 'imagine';
export type ImagineScope = typeof IMAGINE_SCOPES[number];
export type AssetType = 'note' | 'canvas' | 'usecase' | 'link';
export interface Design {
  id: string; parentNoteId: string; title: string; summary: string; projectId: string | null; sourceUseCaseId: string | null; sourceNoteId: string | null;
  status: typeof DESIGN_STATUSES[number]; revision: number; mapped: boolean; updatedAt: string; specificationType: SpecificationType | null; imagineDemo: boolean; imagineScope: ImagineScope;
}
export interface DesignAsset {
  sourceType: AssetType; sourceId: string; title: string; role: DesignRole; href: string;
  origin: 'explicit' | 'manual'; available: boolean; hasContent?: boolean;
}
export interface DesignDetail extends Design { assets: DesignAsset[]; selections: Partial<Record<DesignRole, string>> }
interface Row {
  id: string; parent_note_id: string; title: string; summary: string; project_id: string | null; source_use_case_id: string | null; source_note_id: string | null;
  status: Design['status']; revision: number; mapped: boolean; updated_at: Date; specification_type: SpecificationType | null; imagine_demo: boolean; imagine_scope: ImagineScope;
}
const view = (row: Row): Design => ({
  id: row.id, parentNoteId: row.parent_note_id, title: row.title, summary: row.summary, projectId: row.project_id, sourceUseCaseId: row.source_use_case_id, sourceNoteId: row.source_note_id,
  status: row.status, revision: row.revision, mapped: row.mapped, updatedAt: row.updated_at.toISOString(), specificationType: row.specification_type, imagineDemo: row.imagine_demo, imagineScope: row.imagine_scope,
});
const ALL_DESIGNS = `
  SELECT d.id,d.parent_note_id,note_list_metadata(n.content)->>'title' AS title,d.summary,n.project_id,
    d.source_use_case_id,d.source_note_id,d.status,d.revision,false AS mapped,n.updated_at,d.specification_type,d.imagine_demo,d.imagine_scope
  FROM designs d JOIN notes n ON n.id=d.parent_note_id
  WHERE n.status='active' AND note_list_metadata(n.content)->>'contentType'='design'`;
export const MAX_DESIGN_ASSETS = 200;
const MAX_DESIGNS = 500;
const MAX_LINK_LENGTH = 2048;
const MAX_ASSET_ID_LENGTH = 100;

/** Document membership for Think grouping; reference links remain independently browsable. */
export const DESIGN_NOTE_MEMBERSHIPS_SQL = `
  SELECT DISTINCT d.id AS design_id,d.parent_note_id,candidate.note_id,
    COALESCE(override.role,candidate.role,
      CASE note_list_metadata(original.content)->>'contentType'
        WHEN 'use-case' THEN 'use_case'
        WHEN 'spec' THEN 'spec'
        WHEN 'architecture' THEN 'architecture'
        ELSE 'reference'
      END) AS role
  FROM designs d
  JOIN notes parent ON parent.id=d.parent_note_id AND parent.status='active'
    AND note_list_metadata(parent.content)->>'contentType'='design'
  CROSS JOIN LATERAL (
    SELECT d.source_note_id::text AS note_id, NULL::text AS role
    UNION SELECT l.target_note_id::text,NULL::text FROM note_links l WHERE l.source_note_id=d.source_note_id
    UNION SELECT u.spec_note_id::text,'spec' FROM use_cases u WHERE u.id=d.source_use_case_id
    UNION SELECT s.source_id::text,NULL::text FROM use_case_sources s WHERE s.use_case_id=d.source_use_case_id AND s.source_type='note'
    UNION SELECT a.source_id,a.role FROM design_assets a WHERE a.design_id=d.id AND a.source_type='note' AND NOT a.excluded
  ) candidate
  LEFT JOIN notes original ON original.id::text=candidate.note_id
  LEFT JOIN design_assets override ON override.design_id=d.id AND override.source_type='note'
    AND override.source_id=candidate.note_id
  WHERE candidate.note_id IS NOT NULL AND candidate.note_id<>d.parent_note_id::text
    AND NOT COALESCE(override.excluded,false)
    AND COALESCE(override.role,candidate.role,
      CASE note_list_metadata(original.content)->>'contentType'
        WHEN 'use-case' THEN 'use_case'
        WHEN 'spec' THEN 'spec'
        WHEN 'architecture' THEN 'architecture'
        ELSE 'reference'
      END) IN ('use_case','spec','architecture','workforce')`;

export function requiredText(value: unknown, field: string, max: number, empty = false): string {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim())) throw new ValidationError(`${field} must contain ${empty ? '0' : '1'}-${max} characters.`);
  return value.trim();
}
export function assetRole(type: string | null): DesignRole {
  return type === 'spec' ? 'spec' : type === 'architecture' ? 'architecture' : type === 'use-case' ? 'use_case' : 'reference';
}
export function parseAsset(input: Record<string, unknown>): { sourceType: AssetType; sourceId: string; role: DesignRole } {
  const { sourceType, role } = input;
  if (sourceType !== 'note' && sourceType !== 'canvas' && sourceType !== 'usecase' && sourceType !== 'link') throw new ValidationError('Choose a note, diagram, use case or reference link.');
  if (!DESIGN_ROLES.some(value => value === role)) throw new ValidationError('Choose a valid Design section.');
  if ((sourceType === 'canvas' && role !== 'diagram') || (sourceType === 'usecase' && role !== 'use_case')
    || (sourceType === 'link' && role !== 'reference') || (sourceType === 'note' && role === 'diagram')) {
    throw new ValidationError('This asset type does not belong in that section.');
  }
  const sourceId = requiredText(input['sourceId'], 'Asset', sourceType === 'link' ? MAX_LINK_LENGTH : MAX_ASSET_ID_LENGTH);
  if (sourceType === 'link') {
    let url: URL;
    try { url = new URL(sourceId); } catch { throw new ValidationError('Choose a valid HTTP(S) reference URL.'); }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new ValidationError('Reference URLs must use HTTP(S) without credentials.');
  }
  return { sourceType, sourceId, role: role as DesignRole };
}

export async function listDesigns(db: Pool): Promise<{ items: Design[]; hasMore: boolean }> {
  const { rows } = await db.query<Row>(`SELECT * FROM (${ALL_DESIGNS}) d ORDER BY updated_at DESC,id LIMIT $1`, [MAX_DESIGNS + 1]);
  return { items: rows.slice(0, MAX_DESIGNS).map(view), hasMore: rows.length > MAX_DESIGNS };
}
async function parent(db: Pool, id: string): Promise<Design> {
  const { rows } = await db.query<Row>(`SELECT * FROM (${ALL_DESIGNS}) d WHERE id::text=$1 OR parent_note_id::text=$1 OR source_note_id::text=$1`, [id]);
  if (!rows[0]) throw new NotFoundError('Design');
  return view(rows[0]);
}
async function resolveAsset(db: Pool, sourceType: AssetType, sourceId: string, role: DesignRole, origin: DesignAsset['origin']): Promise<DesignAsset> {
  const base = { sourceType, sourceId, role, origin };
  if (sourceType === 'link') return { ...base, title: sourceId, href: sourceId, available: true };
  if (sourceType === 'note') {
    const { rows } = await db.query<{ content: string }>("SELECT content FROM notes WHERE id::text=$1 AND status='active'", [sourceId]);
    return { ...base, title: rows[0] ? parseNoteContent(rows[0].content).title ?? 'Untitled note' : 'Unavailable note',
      href: `/think?noteId=${encodeURIComponent(sourceId)}`, available: !!rows[0],
      ...(rows[0] ? { hasContent: hasNoteWriting(rows[0].content) } : {}) };
  }
  if (sourceType === 'canvas') {
    const { rows } = await db.query<{ title: string }>("SELECT title FROM canvases WHERE id::text=$1 AND canvas_type='diagram' AND deleted_at IS NULL", [sourceId]);
    return { ...base, title: rows[0]?.title ?? 'Unavailable diagram', href: `/think?mapId=${encodeURIComponent(sourceId)}`, available: !!rows[0] };
  }
  const { rows } = await db.query<{ title: string }>('SELECT title FROM use_cases WHERE id::text=$1', [sourceId]);
  return { ...base, title: rows[0]?.title ?? 'Unavailable use case', href: `/plan?view=use-cases&useCase=${encodeURIComponent(sourceId)}`, available: !!rows[0] };
}
async function explicitAssets(db: Pool, uc: UseCaseDetail): Promise<DesignAsset[]> {
  const assets: DesignAsset[] = [await resolveAsset(db, 'usecase', uc.id, 'use_case', 'explicit')];
  if (uc.specNoteId) assets.push(await resolveAsset(db, 'note', uc.specNoteId, 'spec', 'explicit'));
  const notes = uc.sources.filter(source => source.sourceType === 'note' && source.sourceId !== uc.specNoteId);
  if (notes.length) {
    const { rows } = await db.query<{ id: string; content: string }>("SELECT id::text,content FROM notes WHERE id::text=ANY($1::text[]) AND status='active'", [notes.map(source => source.sourceId)]);
    for (const source of notes) assets.push(await resolveAsset(db, 'note', source.sourceId,
      assetRole(parseNoteContent(rows.find(row => row.id === source.sourceId)?.content ?? '').contentType), 'explicit'));
  }
  const canvases = uc.sources.filter(source => source.sourceType === 'canvas');
  if (canvases.length) {
    const { rows } = await db.query<{ id: string }>("SELECT id::text FROM canvases WHERE id::text=ANY($1::text[]) AND canvas_type='diagram' AND deleted_at IS NULL", [canvases.map(source => source.sourceId)]);
    for (const row of rows) assets.push(await resolveAsset(db, 'canvas', row.id, 'diagram', 'explicit'));
  }
  for (const link of uc.links) assets.push({ sourceType: 'link', sourceId: link.url, title: link.title, role: 'reference', href: link.url, origin: 'explicit', available: true });
  return assets;
}
export async function getDesign(db: Pool, id: string): Promise<DesignDetail> {
  const design = await parent(db, id);
  id = design.id;
  const assets = new Map<string, DesignAsset>();
  if (design.sourceUseCaseId) {
    for (const asset of await explicitAssets(db, await getUseCase(db, design.sourceUseCaseId))) assets.set(`${asset.sourceType}:${asset.sourceId}`, asset);
  }
  if (design.sourceNoteId) {
    const source = await db.query<{ content: string }>('SELECT content FROM notes WHERE id::text=$1', [design.sourceNoteId]);
    const root = await resolveAsset(db, 'note', design.sourceNoteId,
      assetRole(parseNoteContent(source.rows[0]?.content ?? '').contentType), 'explicit');
    assets.set(`note:${design.sourceNoteId}`, root);
    const { rows: references } = await db.query<{ source_type: 'note' | 'canvas'; source_id: string; content_type: string | null }>(`
      SELECT 'note' AS source_type,l.target_note_id::text AS source_id,note_list_metadata(n.content)->>'contentType' AS content_type
      FROM note_links l JOIN notes n ON n.id=l.target_note_id WHERE l.source_note_id::text=$1
      UNION ALL
      SELECT 'canvas',target_id,NULL FROM note_entity_links WHERE source_note_id::text=$1 AND target_type='diagram'`, [design.sourceNoteId]);
    for (const ref of references) {
      if (ref.source_id === design.sourceNoteId) continue;
      assets.set(`${ref.source_type}:${ref.source_id}`, await resolveAsset(db, ref.source_type, ref.source_id,
        ref.source_type === 'canvas' ? 'diagram' : assetRole(ref.content_type), 'explicit'));
    }
  }
  const { rows } = await db.query<{ source_type: AssetType; source_id: string; role: DesignRole; excluded: boolean }>('SELECT source_type,source_id,role,excluded FROM design_assets WHERE design_id::text=$1 ORDER BY added_at', [id]);
  for (const row of rows) {
    const key = `${row.source_type}:${row.source_id}`;
    if (row.excluded) assets.delete(key);
    else assets.set(key, await resolveAsset(db, row.source_type, row.source_id, row.role, 'manual'));
  }
  const noteIds = [...assets.values()].filter(asset => asset.sourceType === 'note').map(asset => asset.sourceId);
  if (noteIds.length) {
    const diagrams = await db.query<{ id: string }>(`SELECT c.id::text FROM canvases c WHERE c.canvas_type='diagram' AND c.deleted_at IS NULL
      AND (EXISTS(SELECT 1 FROM canvas_notes cn WHERE cn.canvas_id=c.id AND cn.note_id=ANY($1::text[]))
        OR EXISTS(SELECT 1 FROM diagram_element_notes en WHERE en.canvas_id=c.id AND en.note_id=ANY($1::text[])))`, [noteIds]);
    for (const row of diagrams.rows) {
      if (!assets.has(`canvas:${row.id}`)) assets.set(`canvas:${row.id}`, await resolveAsset(db, 'canvas', row.id, 'diagram', 'explicit'));
    }
  }
  for (const row of rows) {
    if (row.excluded) assets.delete(`${row.source_type}:${row.source_id}`);
  }
  if (![...assets.values()].some(asset => asset.role === 'use_case') && !assets.has(`note:${design.parentNoteId}`)) {
    assets.set(`note:${design.parentNoteId}`, await resolveAsset(db, 'note', design.parentNoteId, 'use_case', 'explicit'));
  }
  const selection = await db.query<{ selections: DesignDetail['selections'] }>('SELECT selections FROM designs WHERE id=$1', [design.id]);
  return { ...design, assets: [...assets.values()], selections: selection.rows[0]!.selections };
}
/** The note trigger creates the Design parent. Its use case must be linked before either note becomes visible. */
export async function createDesignFromNote(db: Pool, sourceId: string, title: string, blocks: readonly unknown[],
  strictProjectId?: string | null, signal?: AbortSignal): Promise<{ designId: string; useCaseId: string } | { error: string }> {
  return transactionWithEffects(db, pending => insertLinkedDesign(db, pending, sourceId, title, blocks, strictProjectId, signal));
}

export async function insertLinkedDesign(db: Pool, pending: PendingWrite, sourceId: string, title: string, blocks: readonly unknown[],
  strictProjectId?: string | null, signal?: AbortSignal): Promise<{ designId: string; useCaseId: string } | { error: string }> {
  const source = (await pending.client.query<{ project_id: string | null }>(
    `SELECT project_id FROM notes WHERE id=$1 AND status='active' FOR SHARE`, [sourceId])).rows[0];
  if (!source) return { error: 'Source Think note was not found or is not active. No design created.' };
  if (strictProjectId && source.project_id !== strictProjectId) {
    return { error: 'Source Think note is outside this conversation\'s strict workstream scope. No design created.' };
  }
  signal?.throwIfAborted();
  const scope = source.project_id ? { projectId: source.project_id } : {};
  const useCase = await createNoteRecord(db, {
    content: JSON.stringify({ title, contentType: 'use-case', contentJson: JSON.stringify(blocks) }), ...scope,
  }, pending);
  const design = await createNoteRecord(db, {
    content: JSON.stringify({ title, contentType: 'design', contentJson: '[]' }), ...scope,
  }, pending);
  const linked = await pending.client.query<{ id: string }>(
    'UPDATE designs SET source_note_id=$1 WHERE parent_note_id=$2 AND source_note_id IS NULL RETURNING id', [useCase.id, design.id]);
  if (linked.rows.length !== 1 || linked.rows[0]?.id !== design.id) {
    throw new ConflictError('The Use case could not be linked. No design created.', 'DESIGN_CONFLICT');
  }
  signal?.throwIfAborted();
  return { designId: design.id, useCaseId: useCase.id };
}

export async function createDesignSection(db: Pool, id: string, input: Record<string, unknown>): Promise<{ design: DesignDetail; notes: Note[] }> {
  const role = input['role'];
  if (role !== 'use_case' && role !== 'spec' && role !== 'architecture' && role !== 'diagram') throw new ValidationError('Choose Use case, Spec, Architecture or Diagram. Use the approved workforce generation action for Workforce.');
  const design = await getDesign(db, id);
  if (!Number.isInteger(input['expectedRevision']) || input['expectedRevision'] !== design.revision) {
    throw new ConflictError('The Design changed. Reload before starting a section.', 'DESIGN_CONFLICT');
  }
  if (design.assets.some(asset => asset.role === role)) throw new ConflictError('This section already has content. Open its existing document instead.', 'DESIGN_CONFLICT');
  const notes: Note[] = [];
  await transaction(db, async client => {
    const locked = (await client.query<{ revision: number }>('SELECT revision FROM designs WHERE id=$1 FOR UPDATE', [design.id])).rows[0];
    if (locked?.revision !== design.revision) throw new ConflictError('The Design changed. Reload before starting a section.', 'DESIGN_CONFLICT');
    const parent = (await client.query<{ project_id: string | null }>("SELECT project_id FROM notes WHERE id=$1 AND status='active' FOR SHARE", [design.parentNoteId])).rows[0];
    if (!parent) throw new NotFoundError('Design');
    const sourceId = randomUUID();
    const title = `${role === 'use_case' ? 'Use case' : role === 'spec' ? 'Spec' : role === 'architecture' ? 'Architecture' : 'Diagram'}: ${design.title}`;
    if (role === 'diagram') {
      await client.query("INSERT INTO canvases(id,title,project,canvas_type) VALUES($1,$2,$3,'diagram')", [sourceId, title, parent.project_id]);
      await initDiagram(client, sourceId);
    } else {
      await client.query('INSERT INTO notes(id,content,project_id) VALUES($1,$2,$3)', [sourceId,
        await linkNamedReferences(client, JSON.stringify({ title, contentType: role === 'use_case' ? 'use-case' : role,
          contentJson: JSON.stringify([{ type: 'paragraph', content: [] }]) }), sourceId), parent.project_id]);
      notes.push((await writeNoteInTransaction(client, sourceId, { expectedRevision: 0 })).note);
    }
    await client.query('INSERT INTO design_assets(design_id,source_type,source_id,role,excluded) VALUES($1,$2,$3,$4,false)',
      [design.id, role === 'diagram' ? 'canvas' : 'note', sourceId, role]);
    await client.query(`UPDATE designs SET selections=jsonb_set(selections,ARRAY[$2::text],to_jsonb($3::text)),
      revision=revision+1,updated_at=NOW() WHERE id=$1`, [design.id, role, sourceId]);
  });
  return { design: await getDesign(db, design.id), notes };
}
export async function selectDesignAsset(db: Pool, id: string, input: Record<string, unknown>): Promise<DesignDetail> {
  const design = await getDesign(db, id);
  const role = input['role'];
  const sourceId = input['sourceId'];
  if (!design.assets.some(asset => asset.role === role && asset.sourceId === sourceId && asset.available)) throw new ValidationError('Choose an available linked asset.');
  const result = await db.query(`UPDATE designs SET selections=jsonb_set(selections,ARRAY[$2::text],to_jsonb($3::text)),
    revision=revision+1,updated_at=NOW() WHERE id=$1 AND revision=$4 RETURNING id`,
  [design.id, role, sourceId, input['expectedRevision']]);
  if (!result.rows.length) throw new ConflictError('Design links changed. Reload before selecting a version.', 'DESIGN_CONFLICT');
  return getDesign(db, design.id);
}
export async function setSpecificationType(db: Pool, id: string, input: Record<string, unknown>): Promise<DesignDetail> {
  const type = input['specificationType'];
  if (type !== 'standard' && type !== 'imagine') throw new ValidationError('Choose Standard or IMAGINE as the specification type.');
  const revision = input['expectedRevision'];
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) throw new ValidationError('A valid Design revision is required.');
  const design = await getDesign(db, id);
  const result = await db.query(`UPDATE designs SET specification_type=$2,imagine_harness='{}',revision=revision+1,updated_at=NOW()
    WHERE id=$1 AND revision=$3 RETURNING id`, [design.id, type, revision]);
  if (!result.rows.length) throw new ConflictError('The Design changed. Reload before choosing the specification type.', 'DESIGN_CONFLICT');
  return getDesign(db, design.id);
}
export async function setImagineDemo(db: Pool, id: string, input: Record<string, unknown>): Promise<DesignDetail> {
  if (typeof input['imagineDemo'] !== 'boolean') throw new ValidationError('Choose whether this Design is an Imagine demo.');
  const revision = input['expectedRevision'];
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) throw new ValidationError('A valid Design revision is required.');
  const design = await getDesign(db, id);
  const result = await db.query(`UPDATE designs SET imagine_demo=$2,imagine_harness='{}',revision=revision+1,updated_at=NOW()
    WHERE id=$1 AND revision=$3 RETURNING id`, [design.id, input['imagineDemo'], revision]);
  if (!result.rows.length) throw new ConflictError('The Design changed. Reload before changing its Imagine demo flag.', 'DESIGN_CONFLICT');
  return getDesign(db, design.id);
}
export async function setImagineScope(db: Pool, id: string, input: Record<string, unknown>): Promise<DesignDetail> {
  const scope = input['imagineScope'];
  if (scope !== 'full-demo' && scope !== 'workforce-definition') {
    throw new ValidationError('Choose full-demo or workforce-definition as the Imagine scope.');
  }
  const revision = input['expectedRevision'];
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) throw new ValidationError('A valid Design revision is required.');
  const design = await getDesign(db, id);
  const result = await db.query(`UPDATE designs SET imagine_scope=$2,imagine_harness='{}',revision=revision+1,updated_at=NOW()
    WHERE id=$1 AND revision=$3 RETURNING id`, [design.id, scope, revision]);
  if (!result.rows.length) throw new ConflictError('The Design changed. Reload before changing its Imagine scope.', 'DESIGN_CONFLICT');
  return getDesign(db, design.id);
}
export async function attachAsset(db: Pool, id: string, input: Record<string, unknown>): Promise<DesignDetail> {
  const design = await getDesign(db, id);
  id = design.id;
  const asset = parseAsset(input);
  if (asset.role === 'workforce' && !design.imagineDemo) throw new ValidationError('Enable Imagine demo before linking a workforce document.');
  if (asset.sourceType === 'note' && asset.sourceId === design.parentNoteId) throw new ValidationError('The Design parent cannot link itself as a child document.');
  const existing = design.assets.some(value => value.sourceType === asset.sourceType && value.sourceId === asset.sourceId);
  if (!existing && design.assets.length >= MAX_DESIGN_ASSETS) throw new ValidationError(`A Design supports up to ${MAX_DESIGN_ASSETS} linked assets.`);
  if (!(await resolveAsset(db, asset.sourceType, asset.sourceId, asset.role, 'manual')).available) throw new NotFoundError('Asset not found or archived');
  await saveAsset(db, id, asset, false);
  return getDesign(db, id);
}
export async function detachAsset(db: Pool, id: string, input: Record<string, unknown>): Promise<DesignDetail> {
  const design = await getDesign(db, id);
  id = design.id;
  const asset = design.assets.find(value => value.sourceType === input['sourceType'] && value.sourceId === input['sourceId']);
  if (!asset) throw new NotFoundError('Design asset');
  if (asset.sourceType === 'note' && asset.sourceId === design.parentNoteId) throw new ValidationError('The handwritten use case belongs to this Design and cannot be unlinked.');
  if (asset.sourceType === 'usecase' && asset.sourceId === design.sourceUseCaseId) throw new ValidationError('The original use case remains linked to its mapped Design.');
  if (asset.sourceType === 'note' && asset.sourceId === design.sourceNoteId) throw new ValidationError('The original source note remains linked to its mapped Design.');
  await saveAsset(db, id, asset, true);
  return getDesign(db, id);
}
async function saveAsset(db: Pool, id: string, asset: Pick<DesignAsset, 'sourceType' | 'sourceId' | 'role'>, excluded: boolean): Promise<void> {
  await transaction(db, async client => {
    await client.query('SELECT id FROM designs WHERE id=$1 FOR UPDATE', [id]);
    await client.query(`INSERT INTO design_assets(design_id,source_type,source_id,role,excluded) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(design_id,source_type,source_id) DO UPDATE SET role=EXCLUDED.role,excluded=EXCLUDED.excluded`,
    [id, asset.sourceType, asset.sourceId, asset.role, excluded]);
    await client.query('UPDATE designs SET updated_at=NOW(),revision=revision+1 WHERE id=$1', [id]);
  });
}

export async function assetDesigns(db: Pool, sourceType: 'note' | 'canvas', sourceId: string): Promise<Array<{ id: string; parentNoteId: string; title: string; role: DesignRole }>> {
  if (sourceType === 'note') {
    const { rows } = await db.query<{
      id: string; parent_note_id: string; title: string; role: DesignRole;
    }>(`
      SELECT DISTINCT d.id::text AS id,d.parent_note_id::text AS parent_note_id,
        note_list_metadata(parent.content)->>'title' AS title,membership.role
      FROM (${DESIGN_NOTE_MEMBERSHIPS_SQL}) membership
      JOIN designs d ON d.id=membership.design_id
      JOIN notes parent ON parent.id=d.parent_note_id
      WHERE membership.note_id=$1
      ORDER BY id
      LIMIT $2`, [sourceId, MAX_DESIGNS + 1]);
    if (rows.length > MAX_DESIGNS) throw new ValidationError('Design membership exceeds the supported lookup size. Narrow the Design collection before continuing.');
    return rows.map(row => ({ id: row.id, parentNoteId: row.parent_note_id, title: row.title, role: row.role }));
  }

  const list = await listDesigns(db);
  if (list.hasMore) throw new ValidationError('Design membership exceeds the supported lookup size. Narrow the Design collection before continuing.');
  const matches = [];
  for (const item of list.items) {
    const design = await getDesign(db, item.id);
    const asset = design.assets.find(value => value.sourceType === sourceType && value.sourceId === sourceId);
    if (asset && asset.role !== 'reference') matches.push({ id: design.id, parentNoteId: design.parentNoteId, title: design.title, role: asset.role });
  }
  return matches;
}

export async function searchAssets(db: Pool, query: string, sourceType?: 'note' | 'canvas'): Promise<DesignAsset[]> {
  const escaped = query.replace(/[\\%_]/g, '\\$&');
  const { rows } = await db.query<{ source_type: AssetType; source_id: string; title: string; content_type: string | null }>(`
    SELECT * FROM (
      SELECT 'note' AS source_type,id::text AS source_id,note_list_metadata(content)->>'title' AS title,
        note_list_metadata(content)->>'contentType' AS content_type,updated_at FROM notes WHERE status='active'
      UNION ALL SELECT 'canvas',id::text,title,'diagram',updated_at FROM canvases WHERE canvas_type='diagram' AND deleted_at IS NULL
      UNION ALL SELECT 'usecase',id::text,title,'use-case',updated_at FROM use_cases
    ) a WHERE title ILIKE $1 AND ($2::text IS NULL OR source_type=$2)
      ORDER BY updated_at DESC,source_id LIMIT 30`, [`%${escaped}%`, sourceType ?? null]);
  return rows.map(row => ({
    sourceType: row.source_type, sourceId: row.source_id, title: row.title,
    role: row.source_type === 'canvas' ? 'diagram' : assetRole(row.content_type),
    href: row.source_type === 'canvas' ? `/think?mapId=${encodeURIComponent(row.source_id)}`
      : row.source_type === 'usecase' ? `/plan?view=use-cases&useCase=${encodeURIComponent(row.source_id)}` : `/think?noteId=${encodeURIComponent(row.source_id)}`,
    origin: 'manual', available: true,
  }));
}
