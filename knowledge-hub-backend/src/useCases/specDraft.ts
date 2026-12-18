/**
 * useCases/specDraft.ts — drafts a use case's spec from its sources (Discover items,
 * Sparks, notes, canvases) and product context, and saves it as a Think note.
 * Faithful to the sources: it records what they say and marks gaps; it invents nothing.
 */
import type { Pool } from 'pg';
import { CANONICAL_UUID_PARAM_SQL } from '../db/uuidSql.js';
import { ConflictError } from '../types/errors.js';
import { renderNoteAsText } from '../services/noteTextService.js';
import { diagramEvidence } from '../services/diagramContext.js';
import type { DiagramDocument } from '../types/diagram.js';
import { textToBlocks } from '../ai/markdownToNoteBlocks.js';
import { getSkill } from '../ai/skills.js';
import { skillTemplate } from '../ai/skillConfig.js';
import { promptGuidance } from '../ai/operationalGuidance.js';
import { getUseCase, noteTitle, recordAction, type UseCaseDetail, type UseCaseSourceType } from './useCaseStore.js';

/** Below this many characters of budget, a source is omitted rather than shown as a stub. */
const MIN_SOURCE_ROOM = 200;
export const PER_SOURCE_CHARS = 8_000;
export const TOTAL_SOURCE_CHARS = 60_000;
const SPEC_MAX_TOKENS = 14_000;

export interface GatheredSource { sourceType: UseCaseSourceType; title: string; url: string | null; text: string }
export interface ProductContext { projectName: string | null; projectDescription: string; projectGoal: string; repo: string | null }

const SOURCE_LABEL: Record<UseCaseSourceType, string> = { discover: 'Discover item', spark: 'Spark', note: 'Think note', canvas: 'Canvas' };

/** Editable drafting direction for use-case specs; headings, templates and the Markdown contract stay in code. */
export interface SpecDraftGuidance { rules: string; productTask: string; imagineTask: string }

export async function specDraftGuidance(db?: Pool): Promise<SpecDraftGuidance> {
  return {
    rules: await promptGuidance('use-case-spec-rules', {}, db),
    productTask: await promptGuidance('use-case-product-spec-task', {}, db),
    imagineTask: await promptGuidance('use-case-imagine-brief-task', {}, db),
  };
}

const rules = (guidance: Pick<SpecDraftGuidance, 'rules'>): string => `Rules:\n${[guidance.rules, 'Return ONLY the Markdown.'].filter(Boolean).join(' ')}`;

export function productSystem(guidance: Pick<SpecDraftGuidance, 'rules' | 'productTask'>): string {
  return `${[guidance.productTask, 'Write Markdown.'].filter(Boolean).join(' ')}

${rules(guidance)}

Structure (keep these headings, in this order):
# <use case title>: spec
## Summary
Two or three sentences: what this is, and why it matters.
## Why it fits
How it relates to the product and workstream described.
## Users and their needs
## What it does
The capabilities, in plain terms. Add user stories ("As a …, I want …, so that …") only where the sources support them.
## Screens and flow
## Data and integrations
## Governance, risks and dependencies
## Decisions so far
## Open questions
## Next steps
## Sources`;
}

/** The product spec system prompt with its current guidance, for callers outside use-case drafting. */
export async function productSpecSystem(db?: Pool): Promise<string> {
  return productSystem({
    rules: await promptGuidance('use-case-spec-rules', {}, db),
    productTask: await promptGuidance('use-case-product-spec-task', {}, db),
  });
}

function imagineSystem(kind: 'imagine_demo' | 'imagine_platform', template: string, guidance: SpecDraftGuidance): string {
  return `${[guidance.imagineTask, 'Write Markdown.'].filter(Boolean).join(' ')}

${rules(guidance)}
- The first line after the title must be exactly one of: "**Type:** New IMAGINE demo" or "**Type:** Update to the IMAGINE demo platform". This use case is marked as ${kind === 'imagine_demo' ? 'a new demo' : 'a platform update'}; use that unless the sources clearly say otherwise, and if they do, say so under Open questions.
- Follow the section structure of the template below, keeping its numbered headings. Fill tables only with what the sources support. Drop the template's instructions to the reader (such as "Copy this file into …") and replace its prompts with content or _Not discussed yet._
- Finish with "## Open questions" and "## Sources" sections after the template's sections.
- Start with "# <use case title>: spec".

Template:

${template}`;
}

const clip = (t: string, n: number): string => (t.length > n ? `${t.slice(0, n)}\n[… truncated …]` : t);

/** Pure: the system and user messages for the draft. Sources are clipped per item and in total. */
export function buildSpecPrompt(useCase: Pick<UseCaseDetail, 'title' | 'summary' | 'productKind'>, product: ProductContext, sources: GatheredSource[], guidance: SpecDraftGuidance, template?: string): { system: string; user: string } {
  if (useCase.productKind !== 'product' && !template) throw new Error('The configured IMAGINE brief template is required.');
  const system = useCase.productKind === 'product' ? productSystem(guidance) : imagineSystem(useCase.productKind, template!, guidance);
  const context = [
    `Use case: ${useCase.title}`,
    useCase.summary.trim() !== '' ? `The user's summary: ${useCase.summary.trim()}` : '',
    `Kind: ${useCase.productKind === 'product' ? 'a product' : useCase.productKind === 'imagine_demo' ? 'a new IMAGINE demo' : 'an update to the IMAGINE demo platform'}`,
    product.projectName !== null ? `Workstream: ${product.projectName}` : '',
    product.projectDescription.trim() !== '' ? `Workstream description: ${product.projectDescription.trim()}` : '',
    product.projectGoal.trim() !== '' ? `Workstream goal: ${product.projectGoal.trim()}` : '',
    product.repo !== null ? `Repository: ${product.repo}` : '',
  ].filter(Boolean).join('\n');

  const parts: string[] = [];
  let used = 0;
  let omitted = 0;
  for (const s of sources) {
    const header = `### ${SOURCE_LABEL[s.sourceType]}: ${s.title}${s.url !== null ? `\nLink: ${s.url}` : ''}`;
    const room = TOTAL_SOURCE_CHARS - used - header.length;
    if (room < MIN_SOURCE_ROOM) { omitted++; continue; }
    const body = clip(s.text.trim(), Math.min(PER_SOURCE_CHARS, room));
    const part = `${header}\n${body === '' ? '(no text)' : body}`;
    parts.push(part);
    used += part.length;
  }
  if (omitted > 0) parts.push(`[… ${omitted.toString()} more source${omitted === 1 ? '' : 's'} omitted for length …]`);

  const user = `${context}\n\n---\n\nSources (${sources.length.toString()}):\n\n${parts.length > 0 ? parts.join('\n\n') : '(none yet: draft from the use case and product context only, marking the rest _Not discussed yet._)'}`;
  return { system, user };
}

type Row = Record<string, unknown>;

async function canvasText(db: Pool, id: string): Promise<string> {
  const c = (await db.query('SELECT canvas_type FROM canvases WHERE id::text = $1 AND deleted_at IS NULL', [id])).rows[0] as Row | undefined;
  if (c === undefined) return '(this canvas is no longer available)';
  if (c['canvas_type'] === 'diagram') {
    const d = (await db.query('SELECT document FROM canvas_diagrams WHERE canvas_id::text = $1', [id])).rows[0] as Row | undefined;
    if (d === undefined) return '(empty diagram)';
    const doc = d['document'] as DiagramDocument;
    try {
      return `Diagram:\n${diagramEvidence(doc, PER_SOURCE_CHARS)}`;
    } catch {
      const labels = (Array.isArray(doc.nodes) ? doc.nodes : []).map((n) => n.label).filter((l) => typeof l === 'string' && l.trim() !== '');
      return labels.length > 0 ? `Diagram shapes:\n${labels.map((l) => `- ${l}`).join('\n')}` : '(empty diagram)';
    }
  }
  const { rows } = await db.query('SELECT label, body FROM canvas_nodes WHERE canvas_id::text = $1 ORDER BY y, x LIMIT 200', [id]);
  const lines = (rows as Row[]).map((n) => [n['label'], n['body']].filter((v) => typeof v === 'string' && v.trim() !== '').join(': ')).filter(Boolean);
  return lines.length > 0 ? `Brainstorm cards:\n${lines.map((l) => `- ${l}`).join('\n')}` : '(empty canvas)';
}

/** Reads each source's current text. Sources deleted since they were added are kept, marked unavailable. */
export async function gatherSources(db: Pool, useCase: UseCaseDetail): Promise<GatheredSource[]> {
  const out: GatheredSource[] = [];
  for (const s of useCase.sources) {
    let text = '';
    let title = s.title;
    if (s.sourceType === 'discover') {
      const r = (await db.query(`SELECT title, summary, url FROM content_items WHERE id = ${CANONICAL_UUID_PARAM_SQL}`, [s.sourceId])).rows[0] as Row | undefined;
      text = r === undefined ? '(this item is no longer available)' : String(r['summary'] ?? '');
    } else if (s.sourceType === 'spark') {
      const r = (await db.query('SELECT body FROM sparks WHERE id::text = $1', [s.sourceId])).rows[0] as Row | undefined;
      text = r === undefined ? '(this Spark is no longer available)' : String(r['body'] ?? '');
    } else if (s.sourceType === 'note') {
      const r = (await db.query(`SELECT content FROM notes WHERE id::text = $1 AND status = 'active'`, [s.sourceId])).rows[0] as Row | undefined;
      if (r === undefined) text = '(this note is no longer available)';
      else {
        const content = String(r['content'] ?? '');
        title = await noteTitle(db, content);
        text = await renderNoteAsText(db, content);
      }
    } else {
      text = await canvasText(db, s.sourceId);
    }
    out.push({ sourceType: s.sourceType, title, url: s.url, text });
  }
  return out;
}

async function productContext(db: Pool, useCase: UseCaseDetail): Promise<ProductContext> {
  let description = '';
  let goal = '';
  if (useCase.projectId !== null) {
    const r = (await db.query('SELECT description, goal FROM projects WHERE id = $1', [useCase.projectId])).rows[0] as Row | undefined;
    description = String(r?.['description'] ?? '');
    goal = String(r?.['goal'] ?? '');
  }
  return { projectName: useCase.projectName, projectDescription: description, projectGoal: goal, repo: useCase.repo };
}

export interface DraftDeps {
  generate: (system: string, user: string) => Promise<string>;
  createNote: (db: Pool, content: string, projectId: string | null) => Promise<string>;
  replaceNote: (db: Pool, noteId: string, writing: { title: string; contentType: string; contentJson: string }, expectedRevision: number) => Promise<void>;
}

/** Strips code fences and the leading H1 (the note keeps its title separately). */
export function cleanDraft(raw: string): string {
  return raw.trim().replace(/^```(?:markdown|md)?\n/, '').replace(/\n```$/, '').trim().replace(/^#\s+[^\n]*\n+/, '').trim();
}

export async function draftUseCaseSpec(db: Pool, id: string, opts: { replace: boolean }, deps: DraftDeps): Promise<{ useCase: UseCaseDetail; noteId: string; replaced: boolean }> {
  const useCase = await getUseCase(db, id);
  let existing: { id: string; revision: number } | null = null;
  if (useCase.specNoteId !== null) {
    const r = (await db.query(`SELECT id::text AS id, revision FROM notes WHERE id::text = $1 AND status = 'active'`, [useCase.specNoteId])).rows[0] as Row | undefined;
    if (r !== undefined) existing = { id: String(r['id']), revision: Number(r['revision']) };
  }
  if (existing !== null && !opts.replace) {
    throw new ConflictError('This use case already has a spec note. Open it, or redraft to replace it (the current text is kept in its history).', 'SPEC_EXISTS', { specNoteId: existing.id });
  }

  const sources = await gatherSources(db, useCase);
  const contract = useCase.productKind === 'product' ? undefined : (await getSkill(db, 'imagine-demo-brief')).config.contract;
  const template = contract ? skillTemplate(contract) : undefined;
  const { system, user } = buildSpecPrompt(useCase, await productContext(db, useCase), sources, await specDraftGuidance(db), template);
  const markdown = cleanDraft(await deps.generate(system, user));
  const writing = { title: `${useCase.title}: spec`, contentType: 'spec', contentJson: JSON.stringify(textToBlocks(markdown)) };

  let noteId: string;
  if (existing !== null) {
    await deps.replaceNote(db, existing.id, writing, existing.revision);
    noteId = existing.id;
  } else {
    noteId = await deps.createNote(db, JSON.stringify(writing), useCase.projectId);
  }
  const stage = useCase.stage === 'candidate' ? 'refining' : undefined;
  const updated = await recordAction(db, id, { specNoteId: noteId, ...(stage !== undefined ? { stage } : {}) });
  return { useCase: updated, noteId, replaced: existing !== null };
}

export const SPEC_DRAFT_LIMITS = { maxTokens: SPEC_MAX_TOKENS };
