/**
 * designs/designSpec.ts — Athena writes (or rewrites) a Design's spec from its use case.
 * An existing spec is updated in place with its previous text kept in note history;
 * a missing spec is created and linked to the Design.
 */
import type { Pool } from 'pg';
import { currentAgent, recordAiAuthoredNote } from '../ai/aiLedger.js';
import { currentAgentAttempt, lockAgentAttempt } from '../agents/attempt.js';
import { createHash, randomUUID } from 'node:crypto';
import { getDesign } from './designStore.js';
import { lockSources, sourceSnapshot, MAX_DESIGN_MODEL_CONTEXT } from './designArtifacts.js';
import { LINK_TYPES, linkHref, linkNamedReferences, type LinkType } from '../services/noteLinks.js';
import { parseWriting, writeNoteInTransaction } from '../services/noteVersionService.js';
import { textToBlocks } from '../ai/markdownToNoteBlocks.js';
import { getFoundryClient } from '../ai/foundryClient.js';
import { withAiWorkflow, withAiStage } from '../ai/aiWorkflow.js';
import { diagramEvidence } from '../services/diagramContext.js';
import type { DiagramDocument } from '../types/diagram.js';
import { productSpecSystem, cleanDraft } from '../useCases/specDraft.js';
import { AiError, ConflictError, NotFoundError, ValidationError } from '../types/errors.js';
import { promptGuidance } from '../ai/operationalGuidance.js';
import type { Note } from '../types/index.js';
import { demoSpecificationForm, demoSpecificationResponseSchema, renderDemoSpecification, validateDemoSpecificationPart, DEMO_SPECIFICATION_VERSION, MAX_DEMO_SPECIFICATION_CHARS, type DemoSpecificationPart } from '../ai/demoSpecification.js';
import { loadProjectGenerationContext, lockProjectGenerationContext } from '../ai/projectContext.js';
import { ARCHITECTURE_BUDGET, ARCHITECTURE_CONTRACT_VERSION, WORKFORCE_ARCHITECTURE_CONTRACT_VERSION, readImagineArchitectureBaseline, recommendImagineArchitecture } from './imagineArchitecture.js';
import { reconcileWorkforceDrafts } from './workforceConsistency.js';
import {
  generateWorkforceSpecification, validateConfirmedDecisions, validateWorkforceSpecificationMarkdown, WORKFORCE_SPECIFICATION_STYLE_VERSION,
} from './workforceSpecification.js';
import { workforceDefinitionBoundary, WORKFORCE_DEFINITION_MARKER, WORKFORCE_DEFINITION_VERSION } from './workforceDefinitionScope.js';
import { readDesignSaveReceipt, saveDesignReceipt } from './designSaveReceipt.js';
import { readNoteRecord } from '../services/noteRecords.js';
import { requiredDesignGuidance } from './designGuidance.js';

const MAX_TOKENS = 16_000;
const IMAGINE_SECTION_TOKENS = 16_000;
const IMAGINE_SECTION_COUNT = 10;
const IMAGINE_GROUP_SIZE = 2;
const IMAGINE_SECTION_ATTEMPTS = 2;
const IMAGINE_SECTION_GROUPS = Array.from({ length: IMAGINE_SECTION_COUNT / IMAGINE_GROUP_SIZE },
  (_, index) => [index * IMAGINE_GROUP_SIZE + 1, (index + 1) * IMAGINE_GROUP_SIZE] as const);
const TIMEOUT_MS = 270_000;
const SOURCE_CHARS = MAX_DEMO_SPECIFICATION_CHARS;
const ARCHITECTURE_CHARS = MAX_DEMO_SPECIFICATION_CHARS;
const DIAGRAM_CHARS = 10_000;
const SCOPED_ARCHITECTURE_LINK_FOOTER = /\n\nWorkforce Specification: \[[^\n]*\]\(\/think\?noteId=[^)]+\)\n\nSource Use Case: \[[^\n]*\]\(\/think\?noteId=[^)]+\)\s*$/;

async function specSystem(imagine: boolean, rewrite: boolean): Promise<string> {
  const completeness = [await promptGuidance('design-spec-completeness'), await requiredDesignGuidance('design-spec-safety')].filter(Boolean).join('\n');
  const workstreamContext = await promptGuidance('workstream-context');
  if (imagine) {
    return [await promptGuidance('imagine-spec-task'), await requiredDesignGuidance('imagine-spec-section-contract'), await promptGuidance('imagine-spec-writing'),
      await promptGuidance('imagine-spec-field-use'), await requiredDesignGuidance('imagine-spec-scope-safety'), completeness, workstreamContext].filter(Boolean).join('\n');
  }
  const rewriting = rewrite ? [await promptGuidance('design-spec-rewrite-task'), await promptGuidance('design-spec-rewrite'), await requiredDesignGuidance('design-spec-rewrite-heading')].filter(Boolean).join('\n') : '';
  return [await productSpecSystem(), completeness, workstreamContext, rewriting].filter(Boolean).join('\n\n');
}

interface SpecCheckpoint { db: Pool; jobId: string; designId: string; fingerprint: string }

function mergePart(target: DemoSpecificationPart, part: DemoSpecificationPart): void {
  if (!target.name) target.name = part.name;
  Object.assign(target.values, part.values);
  Object.assign(target.additionalRows, part.additionalRows);
  Object.assign(target.sectionDetails, part.sectionDetails);
}

async function requestImagineSection(system: string, user: string, completed: DemoSpecificationPart, section: number, progress: (message: string) => void, signal?: AbortSignal): Promise<DemoSpecificationPart> {
  const label = `IMAGINE section ${section}/10`;
  for (let attempt = 0; attempt < IMAGINE_SECTION_ATTEMPTS; attempt++) {
    signal?.throwIfAborted();
    progress(`${attempt ? 'Retrying' : 'Writing'} ${label}`);
    let raw: string;
    try {
      const instruction = await requiredDesignGuidance('imagine-spec-section-continuity');
      raw = await withAiStage(`spec-section-${section}-attempt-${attempt + 1}`, () => getFoundryClient('use-case-spec').chatBulk([
        { role: 'system', content: system },
        { role: 'user', content: JSON.stringify({ sources: user, sections: [section], form: demoSpecificationForm([section]),
          completedSections: completed, instruction }) },
      ], IMAGINE_SECTION_TOKENS, TIMEOUT_MS, 'medium', demoSpecificationResponseSchema([section]), signal));
    } catch (error) {
      signal?.throwIfAborted();
      if (attempt === 0 && error instanceof AiError && error.message.includes('Bulk request timed out')) {
        progress(`${label} timed out; retrying this section only. Completed sections are retained.`);
        continue;
      }
      if (error instanceof AiError) throw new AiError(`${label} could not finish. The existing spec was not replaced. ${error.message}`);
      throw error;
    }
    signal?.throwIfAborted();
    try { return validateDemoSpecificationPart(JSON.parse(raw) as unknown, [section]); }
    catch (error) {
      throw new ValidationError(`${label} returned an incomplete or invalid response. The existing spec was not replaced. ${error instanceof Error ? error.message : 'Invalid section data.'}`);
    }
  }
  throw new ValidationError(`${label} did not complete. Nothing was saved.`);
}

async function imagineDraft(system: string, user: string, progress: (message: string) => void, signal?: AbortSignal, checkpoint?: SpecCheckpoint, checkpointOnly = false): Promise<DemoSpecificationPart> {
  const completed: DemoSpecificationPart = { name: '', values: {}, additionalRows: {}, sectionDetails: {} };
  const parts: DemoSpecificationPart[] = [];
  const sectionParts: Record<string, DemoSpecificationPart> = {};
  const persist = async (): Promise<void> => {
    if (!checkpoint) return;
    const attempt = currentAgentAttempt();
    if (!attempt || attempt.jobId !== checkpoint.jobId) throw new ConflictError('The specification checkpoint has no current worker owner.', 'AGENT_ATTEMPT_CONFLICT');
    signal?.throwIfAborted();
    const saved = await checkpoint.db.query(
      `UPDATE agent_jobs SET result=jsonb_set(COALESCE(result,'{}'),'{specificationCheckpoint}',$2::jsonb),updated_at=NOW()
        WHERE id=$1 AND subject_id=$3 AND specialist='spec-writer' AND status='running'
          AND attempts=$4 AND lease_owner=$5 AND lease_until>clock_timestamp() RETURNING id`,
      [checkpoint.jobId, JSON.stringify({ fingerprint: checkpoint.fingerprint, parts, sections: sectionParts }), checkpoint.designId, attempt.attempt, attempt.owner]);
    if (!saved.rows.length) throw new ConflictError('The Spec writer job stopped before its progress could be saved. The existing spec was not replaced.', 'DESIGN_CONFLICT');
  };
  if (checkpoint) {
    const row = (await checkpoint.db.query<{ checkpoint: unknown }>(
      `SELECT result->'specificationCheckpoint' AS checkpoint FROM agent_jobs
        WHERE specialist='spec-writer' AND subject_id=$1 AND result->'specificationCheckpoint'->>'fingerprint'=$2
        ORDER BY updated_at DESC LIMIT 1`, [checkpoint.designId, checkpoint.fingerprint])).rows[0];
    if (row) {
      const saved = row.checkpoint;
      if (!isObj(saved) || !Array.isArray(saved['parts']) || saved['parts'].length > IMAGINE_SECTION_GROUPS.length) {
        throw new ValidationError('The saved specification checkpoint is invalid. The existing spec was not replaced.');
      }
      for (const [index, part] of saved['parts'].entries()) {
        try { parts.push(validateDemoSpecificationPart(part, IMAGINE_SECTION_GROUPS[index]!)); }
        catch (error) { throw new ValidationError(`The saved specification checkpoint did not validate: ${error instanceof Error ? error.message : 'Invalid section data.'}`); }
      }
      if (saved['sections'] !== undefined) {
        if (!isObj(saved['sections'])) throw new ValidationError('The saved specification sections are invalid.');
        for (const [number, sectionPart] of Object.entries(saved['sections'])) {
          if (!/^(?:[1-9]|10)$/.test(number)) throw new ValidationError('The saved specification contains an unknown section.');
          try { sectionParts[number] = validateDemoSpecificationPart(sectionPart, [Number(number)]); }
          catch (error) { throw new ValidationError(`The saved specification section did not validate: ${error instanceof Error ? error.message : 'Invalid section data.'}`); }
        }
      }
    }
  }
  for (const [index, sections] of IMAGINE_SECTION_GROUPS.entries()) {
    signal?.throwIfAborted();
    const label = `IMAGINE sections ${sections.join('-')} (${index + 1}/${IMAGINE_SECTION_GROUPS.length})`;
    let part = parts[index];
    progress(`${part ? 'Reusing validated' : 'Writing'} ${label}`);
    if (!part) {
      if (checkpointOnly) throw new ValidationError('The complete saved specification no longer matches the current sources. No generation was started and nothing was saved.');
      part = { name: '', values: {}, additionalRows: {}, sectionDetails: {} };
      for (const section of sections) {
        const prior = { ...completed, values: { ...completed.values, ...part.values },
          additionalRows: { ...completed.additionalRows, ...part.additionalRows }, sectionDetails: { ...completed.sectionDetails, ...part.sectionDetails } };
        const sectionPart = sectionParts[String(section)] ?? await requestImagineSection(system, user, prior, section, progress, signal);
        sectionParts[String(section)] = sectionPart;
        mergePart(part, sectionPart);
        await persist();
        progress(`Validated IMAGINE section ${section}/10`);
      }
    }
    mergePart(completed, part);
    parts[index] = part;
    await persist();
    progress(`Validated ${label}`);
  }
  return completed;
}

type Inline = Record<string, unknown>;
const MEDIA = new Set(['image', 'video', 'audio', 'file']);
const isObj = (value: unknown): value is Inline => !!value && typeof value === 'object' && !Array.isArray(value);
const hasMedia = (value: unknown): boolean => Array.isArray(value) ? value.some(hasMedia)
  : isObj(value) && (MEDIA.has(String(value['type'])) || Object.values(value).some(hasMedia));

/** Note and record mentions in the current spec, keyed by the in-app link they export as. */
function mentionsOf(value: unknown, found = new Map<string, Inline>()): Map<string, Inline> {
  if (Array.isArray(value)) { for (const item of value) mentionsOf(item, found); return found; }
  if (!isObj(value)) return found;
  const props = isObj(value['props']) ? value['props'] : {};
  const type = value['type'] === 'noteMention' ? 'note' : value['type'] === 'entityMention' ? props['entityType'] : null;
  const id = value['type'] === 'noteMention' ? props['noteId'] : props['entityId'];
  if (typeof type === 'string' && LINK_TYPES.includes(type as LinkType) && typeof id === 'string') found.set(linkHref(type as LinkType, id), value);
  else for (const child of Object.values(value)) mentionsOf(child, found);
  return found;
}
const localHref = (href: string): string => { try { const url = new URL(href, 'http://athena.local'); return `${url.pathname}${url.search}`; } catch { return href; } };

/** Turns exported links back into native mentions; any mention Athena dropped is kept in a closing paragraph. */
function restoreMentions(blocks: unknown[], mentions: Map<string, Inline>): unknown[] {
  if (!mentions.size) return blocks;
  const used = new Set<string>();
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (!isObj(value)) return value;
    if (value['type'] === 'link' && typeof value['href'] === 'string') {
      const key = localHref(value['href']);
      const mention = mentions.get(key);
      if (mention) { used.add(key); return mention; }
    }
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, walk(child)]));
  };
  const restored = walk(blocks) as unknown[];
  const missing = [...mentions].filter(([key]) => !used.has(key)).map(([, mention]) => mention);
  if (!missing.length) return restored;
  const content: unknown[] = [{ type: 'text', text: 'Related: ', styles: { bold: true } }];
  missing.forEach((mention, index) => { if (index) content.push({ type: 'text', text: ', ', styles: {} }); content.push(mention); });
  return [...restored, { type: 'paragraph', content }];
}

const sourceText = (text: string, limit: number): string => {
  if (text.length > limit) throw new ValidationError('A linked source exceeds the specification context limit. Nothing was truncated or saved; split the source before retrying.');
  return text;
};

function isWorkforceContractBlock(block: unknown): boolean {
  if (!isObj(block)) return false;
  return block['type'] === 'heading' || (block['type'] === 'paragraph' && Array.isArray(block['content'])
    && block['content'].length === 1 && isObj(block['content'][0])
    && block['content'][0]['text'] === WORKFORCE_DEFINITION_MARKER);
}

async function linkWorkforceSpecWriting(db: Pick<Pool, 'query'>, title: string, blocks: unknown[], noteId: string): Promise<string> {
  // Named links must not rewrite the literal contract consumed by readiness.
  const linked = await linkNamedReferences(db, JSON.stringify({
    title, contentType: 'spec', contentJson: JSON.stringify(blocks.filter(block => !isWorkforceContractBlock(block))),
  }), noteId);
  const body: unknown[] = JSON.parse(parseWriting(linked).contentJson) as unknown[];
  let index = 0;
  return JSON.stringify({ ...JSON.parse(linked) as object,
    contentJson: JSON.stringify(blocks.map(block => isWorkforceContractBlock(block) ? block : body[index++])) });
}

interface SpecResult { noteId: string; title: string; created: boolean; architectureNoteId: string | null; notes: Note[]; publish: string[]; recoveredChanged?: boolean }
export async function writeDesignSpec(
  db: Pool, designId: string, replace = false, signal?: AbortSignal, progress: (message: string) => void = () => {},
  jobId?: string, checkpointOnly = false, confirmedDecisions?: readonly string[],
): Promise<SpecResult> {
  return withAiWorkflow(db, { feature: 'use-case-spec', ...(signal ? { signal } : {}) },
    () => writeDesignSpecInner(db, designId, replace, signal, progress, jobId, checkpointOnly, confirmedDecisions));
}
async function writeDesignSpecInner(
  db: Pool, designId: string, replace: boolean, signal: AbortSignal | undefined, progress: (message: string) => void,
  jobId: string | undefined, checkpointOnly: boolean, confirmedDecisions: readonly string[] | undefined,
): Promise<SpecResult> {
  const receipt = await readDesignSaveReceipt(db, designId, 'spec');
  if (receipt?.kind === 'spec') {
    const design = await getDesign(db, designId);
    let notes: Note[];
    try { notes = await Promise.all(receipt.notes.map(note => readNoteRecord(db, note.id, 'active'))); }
    catch (error) {
      if (error instanceof NotFoundError) throw new ConflictError('This job saved the Spec, but a saved document is now unavailable. Nothing was regenerated.', 'DESIGN_RECEIPT_MISSING');
      throw error;
    }
    const sources = await sourceSnapshot(db, design);
    const changed = design.revision !== receipt.designRevision
      || notes.some(note => note.revision !== receipt.notes.find(saved => saved.id === note.id)?.revision)
      || receipt.sources.some(saved => !sources.some(source => source.id === saved.id
        && source.role === saved.role && source.revision === saved.revision));
    progress(changed ? 'The saved specification or Design changed after this job saved it; preserving the current version'
      : 'Recovered the specification and Architecture saved by this job');
    return { noteId: receipt.noteId, title: receipt.title, created: receipt.created, architectureNoteId: receipt.architectureNoteId,
      notes, publish: changed ? [] : receipt.publish, recoveredChanged: changed };
  }
  const design = await getDesign(db, designId);
  if (!design.specificationType) throw new ValidationError('Choose Standard or IMAGINE beside Generate spec in the Design before continuing.');
  if (design.imagineDemo && design.specificationType !== 'imagine') throw new ValidationError('An Imagine demo harness requires the IMAGINE specification type. Choose it in Design properties before generating.');
  const imagine = design.specificationType === 'imagine';
  const definitionOnly = imagine && design.imagineScope === 'workforce-definition';
  const scopedDecisions = definitionOnly ? validateConfirmedDecisions(confirmedDecisions) : undefined;
  if (design.imagineScope === 'workforce-definition' && !imagine) {
    throw new ValidationError('The workforce-definition scope requires the IMAGINE specification type.');
  }
  const sources = await sourceSnapshot(db, design);
  const useCase = sources.find(source => source.role === 'use_case');
  if (!useCase?.markdown.trim() || design.assets.find(asset => asset.role === 'use_case' && asset.sourceId === useCase.id)?.hasContent === false) {
    throw new ValidationError('Write the use case in the Use case tab before asking Athena for the spec.');
  }
  const selectedSpec = sources.find(source => source.role === 'spec');
  const selectedArchitecture = sources.find(source => source.role === 'architecture');
  const spec = definitionOnly ? undefined : selectedSpec;
  const architecture = definitionOnly ? undefined : selectedArchitecture;
  if (spec && !replace && hasMedia(spec.blocks)) throw new ValidationError('The spec contains embedded images or files that a full rewrite would lose. Ask Athena in the chat for targeted changes instead.');
  const mentions = mentionsOf(spec?.blocks ?? []);
  if (imagine && architecture && !replace
    && design.assets.find(asset => asset.role === 'architecture' && asset.sourceId === architecture.id)?.hasContent !== false) {
    throw new ValidationError('The IMAGINE action regenerates both Spec and Architecture. Confirm replacement first; existing documents were not changed.');
  }
  if (imagine) progress('Retrieving the actual IMAGINE base architecture at one immutable GitHub revision');
  const baseline = imagine ? await readImagineArchitectureBaseline(db, design.projectId, signal, undefined, definitionOnly) : null;
  const projectContext = await loadProjectGenerationContext(db, design.projectId);
  const context = definitionOnly ? [] : sources.filter(source => source.role === 'architecture' || source.role === 'diagram' || (source.role === 'design' && source.markdown.trim())).map(source => {
    if (source.role !== 'diagram') return `### ${source.role === 'design' ? 'Design' : 'Architecture'}: ${source.title}\n${sourceText(source.markdown, source.role === 'design' ? SOURCE_CHARS : ARCHITECTURE_CHARS)}`;
    try { return `### Diagram: ${source.title}\n${diagramEvidence(source.document as DiagramDocument, DIAGRAM_CHARS)}`; } catch { return ''; }
  }).filter(Boolean);
  const title = definitionOnly ? `Workforce Specification: ${design.title}` : spec?.title ?? `Spec: ${design.title}`;
  const system = await specSystem(design.specificationType === 'imagine', !!spec);
  const user = definitionOnly ? '' : [`Design: ${design.title}`, design.summary.trim() ? `Summary: ${design.summary.trim()}` : '',
    projectContext ? `## Saved workstream background (not a replacement for the source requirements)\n${projectContext}` : '',
    `## Use case (authoritative): ${useCase.title}\n${sourceText(useCase.markdown, SOURCE_CHARS)}`,
    spec ? `## Current spec: ${spec.title} (revision ${String(spec.revision)})\n${sourceText(spec.markdown, SOURCE_CHARS)}` : '',
    context.length ? `## Supporting context\n${context.join('\n\n')}` : ''].filter(Boolean).join('\n\n');
  if (!definitionOnly && user.length > MAX_DESIGN_MODEL_CONTEXT) {
    throw new ValidationError(`The combined workstream and specification sources exceed the ${MAX_DESIGN_MODEL_CONTEXT.toLocaleString('en-US')}-character Design context limit. Nothing was truncated or saved.`);
  }
  let markdown: string;
  if (definitionOnly) {
    const fingerprint = createHash('sha256').update(JSON.stringify({
      scope: design.imagineScope, profileVersion: WORKFORCE_DEFINITION_VERSION, styleVersion: WORKFORCE_SPECIFICATION_STYLE_VERSION, designRevision: design.revision,
      sources, projectContext, confirmedDecisions: scopedDecisions ?? [],
    })).digest('hex');
    const checkpoint = jobId ? (await db.query<{ checkpoint: unknown }>(
      `SELECT result->'scopedSpecCheckpoint' AS checkpoint FROM agent_jobs
        WHERE specialist='spec-writer' AND subject_id=$1
          AND result->'scopedSpecCheckpoint'->>'fingerprint'=$2
        ORDER BY updated_at DESC LIMIT 1`, [design.id, fingerprint])).rows[0]?.checkpoint : undefined;
    if (checkpoint !== undefined) {
      if (!isObj(checkpoint) || checkpoint['fingerprint'] !== fingerprint
        || checkpoint['scope'] !== 'workforce-definition' || checkpoint['profileVersion'] !== WORKFORCE_DEFINITION_VERSION) {
        throw new ValidationError('The retained workforce specification checkpoint is not bound to the current scope and sources.');
      }
      progress('Reusing the complete workforce specification checkpoint for these exact sources and confirmed decisions');
      markdown = validateWorkforceSpecificationMarkdown(checkpoint['markdown']);
    } else {
      if (checkpointOnly) throw new ValidationError('A complete matching workforce specification checkpoint is unavailable. No generation was started and nothing was saved.');
      progress('Writing a bounded workforce specification from the authoritative Use Case only');
      markdown = await generateWorkforceSpecification({
        title: design.title, designId: design.id, useCaseId: useCase.id, useCaseTitle: useCase.title, useCase: useCase.markdown,
        ...(scopedDecisions ? { confirmedDecisions: scopedDecisions } : {}),
      }, signal);
      if (jobId) {
        const attempt = currentAgentAttempt();
        if (!attempt || attempt.jobId !== jobId) throw new ConflictError('The workforce specification checkpoint has no current worker owner.', 'AGENT_ATTEMPT_CONFLICT');
        signal?.throwIfAborted();
        const retained = await db.query(`UPDATE agent_jobs SET result=jsonb_set(COALESCE(result,'{}'),'{scopedSpecCheckpoint}',$2::jsonb),updated_at=NOW()
          WHERE id=$1 AND subject_id=$3 AND specialist='spec-writer' AND status='running'
            AND attempts=$4 AND lease_owner=$5 AND lease_until>clock_timestamp() RETURNING id`,
          [jobId, JSON.stringify({ fingerprint, scope: 'workforce-definition', profileVersion: WORKFORCE_DEFINITION_VERSION, markdown }),
            design.id, attempt.attempt, attempt.owner]);
        if (!retained.rows.length) throw new ConflictError('The Spec writer stopped before its workforce specification checkpoint was retained. No documents were saved.', 'DESIGN_CONFLICT');
      }
    }
  } else if (imagine) {
    const fingerprint = createHash('sha256').update(JSON.stringify({ version: DEMO_SPECIFICATION_VERSION,
      groups: IMAGINE_SECTION_GROUPS, designRevision: design.revision, sources, ...(projectContext ? { projectContext } : {}) })).digest('hex');
    const input = await imagineDraft(system, user, progress, signal, jobId ? { db, jobId, designId: design.id, fingerprint } : undefined, checkpointOnly);
    progress('Validating the complete IMAGINE specification');
    try {
      markdown = renderDemoSpecification({ ...input, templateVersion: DEMO_SPECIFICATION_VERSION }, {
        noteUrl: `/think?noteId=${useCase.id}`, designUrl: `/think?design=${design.id}`,
      }).markdown;
    } catch (error) {
      throw new ValidationError(`The complete IMAGINE specification did not validate. Nothing was saved. ${error instanceof Error ? error.message : 'Invalid specification.'}`);
    }
  } else {
    if (checkpointOnly) throw new ValidationError('Only an unchanged, complete IMAGINE checkpoint can be finalized without generation.');
    progress('Writing the Standard product specification');
    markdown = cleanDraft(await getFoundryClient('use-case-spec').chatBulk(
      [{ role: 'system', content: system }, { role: 'user', content: user }], MAX_TOKENS, TIMEOUT_MS, 'medium', undefined, signal));
  }
  let blocks = restoreMentions(textToBlocks(markdown), mentions);
  if (!blocks.length) throw new ValidationError('Athena returned an empty spec. Nothing was saved; retry.');
  const noteId = definitionOnly ? randomUUID() : spec?.id ?? randomUUID();
  const architectureNoteId = baseline ? (definitionOnly ? randomUUID() : architecture?.id ?? randomUUID()) : null;
  const architectureTitle = definitionOnly
    ? `Recommended Architecture: ${design.title}`
    : architecture?.title ?? `Architecture: ${design.title}`;
  let architectureBlocks: unknown[] | null = null;
  if (baseline) {
    const checkpointIdentity = definitionOnly
      ? { version: WORKFORCE_ARCHITECTURE_CONTRACT_VERSION, consistency: 1, scope: design.imagineScope, profileVersion: WORKFORCE_DEFINITION_VERSION,
        confirmedDecisions: scopedDecisions ?? [], baseline, markdown, sources, projectContext }
      : { version: ARCHITECTURE_CONTRACT_VERSION, baseline, markdown, sources, projectContext };
    const fingerprint = createHash('sha256').update(JSON.stringify(checkpointIdentity)).digest('hex');
    const checkpoint = jobId ? (await db.query<{ checkpoint: unknown }>(
      `SELECT result->'architectureCheckpoint' AS checkpoint FROM agent_jobs WHERE subject_id=$1 AND specialist='spec-writer'
       AND result->'architectureCheckpoint'->>'fingerprint'=$2 ORDER BY updated_at DESC LIMIT 1`, [design.id, fingerprint])).rows[0]?.checkpoint : undefined;
    let architectureMarkdown: string;
    if (checkpoint !== undefined) {
      if (!isObj(checkpoint) || typeof checkpoint['markdown'] !== 'string' || !checkpoint['markdown'].trim()) {
        throw new ValidationError('The retained architecture checkpoint is invalid. Neither document was saved.');
      }
      progress('Reusing the validated recommended architecture for these exact sources');
      architectureMarkdown = definitionOnly
        ? checkpoint['markdown'].replace(SCOPED_ARCHITECTURE_LINK_FOOTER, '').trim()
        : checkpoint['markdown'];
      if (definitionOnly) blocks = restoreMentions(textToBlocks(validateWorkforceSpecificationMarkdown(checkpoint['consistentSpec'])), mentions);
    } else {
      if (checkpointOnly) throw new ValidationError('A matching recommended architecture checkpoint is not available. Neither document was saved; generation is required to complete both documents.');
      progress('Writing the recommended architecture from the new spec and actual IMAGINE base contracts');
      const budget = definitionOnly ? ARCHITECTURE_BUDGET.definition : ARCHITECTURE_BUDGET.standard;
      const architectureReasoning = definitionOnly ? 'low' : 'medium';
      architectureMarkdown = await recommendImagineArchitecture({ title: architectureTitle, useCase: useCase.markdown,
        specification: markdown, currentArchitecture: architecture?.markdown ?? null, projectContext, baseline,
        ...(definitionOnly ? { scope: 'workforce-definition' as const, scopeBoundary: await workforceDefinitionBoundary() } : {}) },
      signal, { ...budget, reasoningEffort: architectureReasoning });
      if (definitionOnly) {
        progress('Checking both drafts and correcting contradictions against the Use Case');
        const checked = await reconcileWorkforceDrafts({ spec: markdown, architecture: architectureMarkdown }, useCase.markdown, scopedDecisions ?? [], signal);
        markdown = checked.spec;
        blocks = restoreMentions(textToBlocks(markdown), mentions);
        architectureMarkdown = checked.architecture;
      }
      if (jobId) {
        const attempt = currentAgentAttempt();
        if (!attempt || attempt.jobId !== jobId) throw new ConflictError('The architecture checkpoint has no current worker owner.', 'AGENT_ATTEMPT_CONFLICT');
        signal?.throwIfAborted();
        const retained = await db.query(`UPDATE agent_jobs SET result=jsonb_set(COALESCE(result,'{}'),'{architectureCheckpoint}',$2::jsonb),updated_at=NOW()
          WHERE id=$1 AND subject_id=$3 AND specialist='spec-writer' AND status='running'
            AND attempts=$4 AND lease_owner=$5 AND lease_until>clock_timestamp() RETURNING id`,
          [jobId, JSON.stringify({ fingerprint, markdown: architectureMarkdown, ...(definitionOnly && { consistentSpec: markdown }) }), design.id, attempt.attempt, attempt.owner]);
        if (!retained.rows.length) throw new ConflictError('The Spec writer stopped before its architecture checkpoint was retained. Neither document was saved.', 'DESIGN_CONFLICT');
      }
    }
    if (definitionOnly) {
      architectureMarkdown = `${architectureMarkdown.replace(SCOPED_ARCHITECTURE_LINK_FOOTER, '').trim()}\n\nWorkforce Specification: [${title}](/think?noteId=${encodeURIComponent(noteId)})\n\nSource Use Case: [${useCase.title}](/think?noteId=${encodeURIComponent(useCase.id)})`;
    }
    architectureBlocks = restoreMentions(textToBlocks(architectureMarkdown), mentionsOf(architecture?.blocks ?? []));
    if (!architectureBlocks.length) throw new ValidationError('The recommended architecture is empty. Neither document was saved.');
  }
  signal?.throwIfAborted();
  progress(definitionOnly ? 'Saving new Workforce Specification and recommended Architecture together; prior documents remain separate'
    : baseline ? 'Saving Spec and recommended Architecture together, preserving their previous versions'
      : 'Saving the validated specification and preserving the previous version');

  const client = await db.connect();
  const notes: Note[] = [];
  const publish: string[] = [];
  try {
    await client.query('BEGIN');
    await lockAgentAttempt(client);
    const locked = (await client.query<{ revision: number }>('SELECT revision FROM designs WHERE id=$1 FOR UPDATE', [design.id])).rows[0];
    if (locked?.revision !== design.revision) throw new ConflictError('The Design links changed while Athena was writing. Nothing was saved; retry.', 'DESIGN_CONFLICT');
    await lockProjectGenerationContext(client, design.projectId, projectContext);
    await lockSources(client, sources);
    if (definitionOnly) {
      await client.query('INSERT INTO notes(id,content,project_id) VALUES($1,$2,$3)',
        [noteId, await linkWorkforceSpecWriting(client, title, blocks, noteId), design.projectId]);
      notes.push((await writeNoteInTransaction(client, noteId, { expectedRevision: 0 })).note);
      await client.query(`INSERT INTO design_assets(design_id,source_type,source_id,role,excluded) VALUES($1,'note',$2,'spec',false)
        ON CONFLICT(design_id,source_type,source_id) DO UPDATE SET role=EXCLUDED.role,excluded=false`, [design.id, noteId]);
      await client.query(`UPDATE designs SET selections=jsonb_set(selections,'{spec}',to_jsonb($2::text)),revision=revision+1,updated_at=NOW() WHERE id=$1`,
        [design.id, noteId]);
    } else if (spec) {
      const row = (await client.query<{ content: string; revision: number }>("SELECT content,revision FROM notes WHERE id=$1 AND status='active' FOR UPDATE", [spec.id])).rows[0];
      if (row?.revision !== spec.revision) throw new ConflictError('The spec was edited while Athena was writing. Nothing was saved; retry.', 'DESIGN_CONFLICT');
      const result = await writeNoteInTransaction(client, spec.id, { expectedRevision: spec.revision, protectBefore: true,
        content: JSON.stringify({ ...JSON.parse(row.content) as object, title: parseWriting(row.content).title, contentJson: JSON.stringify(blocks) }) });
      notes.push(result.note); if (result.publish) publish.push(spec.id);
    } else {
      await client.query('INSERT INTO notes(id,content,project_id) VALUES($1,$2,$3)',
        [noteId, await linkNamedReferences(client,
          JSON.stringify({ title, contentType: 'spec', contentJson: JSON.stringify(blocks) }), noteId), design.projectId]);
      notes.push((await writeNoteInTransaction(client, noteId, { expectedRevision: 0 })).note);
      await client.query(`INSERT INTO design_assets(design_id,source_type,source_id,role,excluded) VALUES($1,'note',$2,'spec',false)
        ON CONFLICT(design_id,source_type,source_id) DO UPDATE SET role=EXCLUDED.role,excluded=false`, [design.id, noteId]);
      await client.query(`UPDATE designs SET selections=jsonb_set(selections,'{spec}',to_jsonb($2::text)),revision=revision+1,updated_at=NOW() WHERE id=$1`, [design.id, noteId]);
    }
    if (architectureNoteId && architectureBlocks) {
      if (architecture) {
        const row = (await client.query<{ content: string; revision: number }>("SELECT content,revision FROM notes WHERE id=$1 AND status='active' FOR UPDATE", [architecture.id])).rows[0];
        if (row?.revision !== architecture.revision) throw new ConflictError('The Architecture was edited while Athena was writing. Neither document was saved.', 'DESIGN_CONFLICT');
        const updated = await writeNoteInTransaction(client, architecture.id, { expectedRevision: architecture.revision, protectBefore: true,
          content: JSON.stringify({ ...JSON.parse(row.content) as object, contentJson: JSON.stringify(architectureBlocks) }) });
        notes.push(updated.note); if (updated.publish) publish.push(architecture.id);
      } else {
        await client.query('INSERT INTO notes(id,content,project_id) VALUES($1,$2,$3)', [architectureNoteId,
          await linkNamedReferences(client, JSON.stringify({ title: architectureTitle, contentType: 'architecture',
            contentJson: JSON.stringify(architectureBlocks) }), architectureNoteId), design.projectId]);
        notes.push((await writeNoteInTransaction(client, architectureNoteId, { expectedRevision: 0 })).note);
        await client.query(`INSERT INTO design_assets(design_id,source_type,source_id,role,excluded) VALUES($1,'note',$2,'architecture',false)
          ON CONFLICT(design_id,source_type,source_id) DO UPDATE SET role=EXCLUDED.role,excluded=false`, [design.id, architectureNoteId]);
        await client.query(`UPDATE designs SET selections=jsonb_set(selections,'{architecture}',to_jsonb($2::text)),revision=revision+1,updated_at=NOW() WHERE id=$1`,
          [design.id, architectureNoteId]);
      }
    }
    const savedDesign = (await client.query<{ revision: number }>('SELECT revision FROM designs WHERE id=$1', [design.id])).rows[0];
    if (!savedDesign || notes.some(note => !Number.isSafeInteger(note.revision))) throw new Error('The saved Design revisions could not be recorded.');
    await saveDesignReceipt(client, { kind: 'spec', designId: design.id, noteId, title, created: !spec, architectureNoteId,
      designRevision: savedDesign.revision, notes: notes.map(note => ({ id: note.id, revision: note.revision! })),
      sources: sources.filter(source => source.role !== 'spec' && source.role !== 'architecture')
        .map(source => ({ id: source.id, role: source.role, revision: source.revision })), publish });
    await lockAgentAttempt(client);
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  for (const note of notes) recordAiAuthoredNote(db, note.id, note.content, currentAgent() ?? 'design');
  return { noteId, title, created: !spec, architectureNoteId, notes, publish };
}
