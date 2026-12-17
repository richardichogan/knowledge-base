import { getFoundryClient, type FoundryClient, type LlmJsonSchema } from '../ai/foundryClient.js';
import { graphicsRoute } from '../ai/modelChoices.js';
import { promptGuidance } from '../ai/operationalGuidance.js';
import { ValidationError } from '../types/errors.js';
import { parseScriptVisuals, SCRIPT_VISUAL_LIMITS as limits, VISUAL_TEMPLATES, type ScriptVisuals,
  type VisualCue, type VisualScriptBlock, type visualSourceBlocks } from '../utils/scriptVisuals.js';
import { FREEFORM_HTML_LIMIT, parseImagineHtml } from '../utils/freeformHtml.js';
import type { ScriptVisualNeighbours } from './scriptVisualDesigner.js';
import { slideFaults } from './freeformDesign.js';

const PLAN_TIMEOUT_MS = 360_000;
const PLAN_MAX_TOKENS = 64_000;
const PLAN_ATTEMPTS = 2;
const KEEP = 'keep';
const CUE_INTERVAL = 4;
const CUE_CONTEXT_WORDS = 4;
const CONTENT_BOUNDS = { left: 96, top: 300, right: 1824, bottom: 1010 };
const PRESENTER_EXCLUSION = { left: 1306, top: 668, right: 1824, bottom: 960 };

export interface ImagineHtmlDesignRequest {
  section: VisualScriptBlock;
  source: string;
  instruction: string;
  blocks: ReturnType<typeof visualSourceBlocks>;
  spokenBlocks: unknown;
  supportingContext: unknown;
  existing: ScriptVisuals | null;
  targetedSceneEdit: boolean;
  opening: boolean;
  closing: boolean;
  outline: string[];
  neighbours: ScriptVisualNeighbours;
  priorScenes: string[];
  renderedIssues?: Array<{ sceneId: string; issue: string }>;
}

/** Only the original script (not expanded links or neighbouring narration) can supply playback positions. */
export function imagineCueSheet(blocks: ImagineHtmlDesignRequest['blocks']): {
  cues: VisualCue[]; script: Array<{ blockId: string; textWithCueIndices: string }>;
} {
  const cues: VisualCue[] = [];
  const script = blocks.map(({ id, text }) => {
    const words = [...text.matchAll(/\S+/g)];
    let textWithCueIndices = '';
    let cursor = 0;
    for (let index = 0; index < words.length; index += CUE_INTERVAL) {
      const word = words[index]!;
      let quote = '';
      if (index) {
        let end = Math.min(index + CUE_CONTEXT_WORDS, words.length);
        do {
          const last = words[end - 1]!;
          quote = text.slice(word.index, last.index + last[0].length);
          if (quote.length <= limits.quote && text.indexOf(quote) === text.lastIndexOf(quote)) break;
          end++;
        } while (end <= words.length);
        if (quote.length > limits.quote || text.indexOf(quote) !== text.lastIndexOf(quote)) continue;
      }
      const cueIndex = cues.length;
      cues.push({ blockId: id, quote });
      textWithCueIndices += `${text.slice(cursor, word.index)}[${cueIndex}]`;
      cursor = word.index;
    }
    return { blockId: id, textWithCueIndices: textWithCueIndices + text.slice(cursor) };
  });
  if (!cues.length) throw new ValidationError('Add spoken text to this section before generating visuals.');
  return { cues, script };
}

type SchemaField = { type: string; [key: string]: unknown };

export function imaginePlanSchema(cueCount: number, allowKeep: boolean): LlmJsonSchema {
  const object = (properties: Record<string, SchemaField>): SchemaField => ({
    type: 'object', additionalProperties: false, required: Object.keys(properties), properties,
  });
  const string = (maxLength?: number): SchemaField => ({
    type: 'string', ...(maxLength === undefined ? {} : { maxLength }),
  });
  const id = string(limits.id);
  const cueIndex = { type: 'integer', minimum: 0, maximum: cueCount - 1 };
  const scene = object({
    id, template: { type: 'string', enum: VISUAL_TEMPLATES },
    title: string(limits.title), subtitle: string(limits.subtitle), cueIndex,
    items: { type: 'array', maxItems: limits.items, items: object({
      label: string(limits.nodeLabel), detail: string(limits.itemDetail), cueIndex,
    }) },
    visualSummary: string(), html: string(FREEFORM_HTML_LIMIT),
  });
  const keep = object({ html: { type: 'string', enum: [KEEP] }, id });
  return { name: 'imagine_slides', schema: object({
    scenes: { type: 'array', minItems: 1, maxItems: limits.scenes, items: allowKeep ? { anyOf: [scene, keep] } : scene },
  }) };
}

// Exact equivalents of the host's Imagine colours. Never substitute a guessed colour or rewrite script/text.
const palette = new Map([
  ['#fff', '--surface'], ['#ffffff', '--surface'], ['#161616', '--text'], ['#525252', '--muted'],
  ['#c9d7f2', '--line'], ['#0f62fe', '--accent'],
]);
function themePaint(html: string): string {
  const paint = (hex: string): string => {
    const token = palette.get(hex.toLowerCase());
    return token ? `var(${token})` : hex;
  };
  const css = (style: string): string => style.replace(/#[\da-f]{3,8}\b/gi, paint);
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>([\s\S]*?)<\/style\s*>|<[a-z][^>]*>/gi,
    (tag: string, style: string | undefined) => {
      if (style !== undefined) return tag.replace(style, () => css(style));
      if (/^<script\b/i.test(tag)) return tag;
      return tag.replace(/(\s(style|fill|stroke|stop-color|color)\s*=\s*)(["'])(.*?)\3/gis,
        (_, prefix: string, name: string, quote: string, value: string) =>
          prefix + quote + (name.toLowerCase() === 'style' ? css(value) : paint(value)) + quote);
    });
}

export function readImaginePlan(value: unknown, request: ImagineHtmlDesignRequest, cues: VisualCue[]): ScriptVisuals {
  const drafted = value && typeof value === 'object' && 'scenes' in value ? value.scenes : undefined;
  if (!Array.isArray(drafted) || !drafted.length || drafted.length > limits.scenes) {
    throw new Error(`Return 1 to ${limits.scenes} scenes.`);
  }
  const problems: string[] = [];
  const reported = new Set(request.renderedIssues?.map(issue => issue.sceneId));
  const expected = request.targetedSceneEdit ? request.existing?.scenes : undefined;
  const ids = new Set<string>();
  let previous = -1;
  const cue = (index: unknown, field: string): VisualCue | undefined => {
    if (typeof index !== 'number' || !Number.isInteger(index) || !cues[index]) {
      problems.push(`${field}: invalid cueIndex (0..${cues.length - 1}).`);
      return undefined;
    }
    if (index < previous) problems.push(`${field}: cueIndex ${index} precedes ${previous}.`);
    else previous = index;
    return cues[index];
  };
  const checkText = (text: unknown, field: string, max: number, empty = false): void => {
    if (typeof text !== 'string' || (!empty && !text.trim()) || text.length > max) {
      problems.push(`${field}: expected ${empty ? 0 : 1}..${max} characters.`);
    }
  };
  const record = (raw: unknown): Record<string, unknown> => raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const scenes = drafted.map((raw: unknown, index) => {
    const draft = record(raw);
    const id = typeof draft.id === 'string' ? draft.id : '';
    const label = `Scene "${id || index + 1}"`;
    checkText(id, `${label} id`, limits.id);
    if (ids.has(id)) problems.push(`${label}: duplicate id.`);
    ids.add(id);
    if (expected && expected[index]?.id !== id) problems.push(`${label}: expected "${expected[index]?.id}" in the existing order.`);
    const keep = draft.html === KEEP;
    const current = expected?.[index];
    const template = keep ? current?.template : draft.template;
    if (index === 0 && request.opening && template !== 'title') problems.push(`${label}: opening template must be title.`);
    if (index === drafted.length - 1 && request.closing && template !== 'close') problems.push(`${label}: final template must be close.`);
    if (!request.closing && template === 'close') problems.push(`${label}: close is only valid in the final section.`);
    if (keep) {
      if (reported.has(id)) problems.push(`${label}: missing repaired HTML.`);
      if (!current?.html || current.theme !== 'imagine' || current.id !== id) problems.push(`${label}: no matching Imagine HTML scene to keep.`);
      return current;
    }
    if (reported.size && !reported.has(id)) problems.push(`${label}: must use html:"keep".`);
    const forbidden = ['composition', 'artwork', 'layout', 'svg', 'imageUrl', 'imageAlt'].find(key => Object.hasOwn(draft, key));
    if (forbidden) problems.push(`${label}: HTML scenes cannot include "${forbidden}".`);
    checkText(draft.title, `${label} title`, limits.title);
    checkText(draft.subtitle, `${label} subtitle`, limits.subtitle, true);
    const start = cue(draft.cueIndex, label);
    const items = Array.isArray(draft.items) ? draft.items.map((item: unknown, i) => {
      const { label: name, detail, cueIndex } = record(item);
      const field = `${label} item ${i + 1}`;
      checkText(name, `${field} label`, limits.nodeLabel);
      checkText(detail, `${field} detail`, limits.itemDetail, true);
      return { label: name, detail, cue: cue(cueIndex, field) };
    }) : undefined;
    const html = typeof draft.html === 'string' ? themePaint(draft.html) : draft.html;
    try { parseImagineHtml(html); }
    catch (error) { problems.push(`${label}: ${error instanceof Error ? error.message : 'Invalid HTML.'}`); }
    const summary = typeof draft.visualSummary === 'string' ? draft.visualSummary.trim() : '';
    if (!summary) problems.push(`${label}: missing visualSummary.`);
    const visualSummary = summary.slice(0, limits.visualSummary).trimEnd();
    if (!VISUAL_TEMPLATES.some(option => option === template)) problems.push(`${label}: invalid template.`);
    if (!items || items.length > limits.items) problems.push(`${label}: items must be an array of up to ${limits.items} reveals.`);
    const presenterLayout = current?.presenterLayout ?? request.existing?.scenes[0]?.presenterLayout ?? false;
    return { id, template, title: draft.title, subtitle: draft.subtitle, cue: start, items,
      presenterLayout, visualSummary, html, imageUrl: '', imageAlt: draft.title, theme: 'imagine' };
  });
  if (expected && scenes.length !== expected.length) problems.push('A targeted repair must preserve every scene and its order.');
  if (problems.length) throw new Error(problems.join('\n'));
  const plan = parseScriptVisuals({ version: 1, source: request.source, scenes }, request.section);
  for (const [index, scene] of plan.scenes.entries()) {
    if (scenes[index] === expected?.[index]) continue;
    for (const fault of slideFaults(scene, false)) problems.push(`Scene "${scene.id}": ${fault}.`);
  }
  if (problems.length) throw new Error(problems.join('\n'));
  return plan;
}

export async function designImagineHtmlScriptVisuals(request: ImagineHtmlDesignRequest, signal?: AbortSignal): Promise<ScriptVisuals> {
  const direction = await promptGuidance('imagine-html-slide-direction');
  const { cues, script } = imagineCueSheet(request.blocks);
  const schema = imaginePlanSchema(cues.length, request.targetedSceneEdit && !!request.existing);
  const messages: Parameters<FoundryClient['chat']>[1] = [
    { role: 'system', content: direction },
    { role: 'system', content: JSON.stringify({
      cueIndex: '[n] in textWithCueIndices; non-decreasing across all scenes and items; brackets are not visible text',
      maxCharacters: { id: limits.id, title: limits.title, subtitle: limits.subtitle, label: limits.nodeLabel,
        detail: limits.itemDetail, visualSummary: limits.visualSummary, html: FREEFORM_HTML_LIMIT },
      firstTemplate: request.opening ? 'title' : undefined, lastTemplate: request.closing ? 'close' : undefined,
      closeAllowed: request.closing, host: '1920x1080 Imagine stage, title, brand lockup, copyright, footer and progress',
      html: { format: 'self-contained transparent HTML/CSS/JavaScript document', contentBounds: CONTENT_BOUNDS,
        presenterLayoutExclusion: PRESENTER_EXCLUSION, requiredScript: 'window.reveal = function(step) {...}',
        step: '0 = opening state; n = complete state through item n, forward or backward',
        allowedColoursOnly: ['var(--ground)', 'var(--surface)', 'var(--text)', 'var(--muted)', 'var(--line)', 'var(--accent)', 'var(--glow)'],
        tints: ['opacity', 'color-mix()'], fonts: ['var(--display)', 'var(--body)', 'var(--mono)'],
        forbidden: ['literal colours including hex', 'network', 'links', 'embeds', 'forms', 'loaded media', 'inline event handlers', 'navigation', 'storage', 'eval', 'workers'] },
      preservedSceneIdsInOrder: request.targetedSceneEdit ? request.existing?.scenes.map(scene => scene.id) : undefined,
      renderedRepair: request.renderedIssues?.length ? 'Full HTML for reported scenes only; all others {id,html:"keep"}' : undefined,
    }) },
    { role: 'user', content: JSON.stringify({
      instruction: request.instruction, sectionId: request.section.id, title: request.section.content,
      source: request.source, scriptOutline: request.outline, neighbouringSections: request.neighbours,
      priorScenes: request.priorScenes, script, spokenBlocks: request.spokenBlocks,
      supportingContext: request.supportingContext, renderedIssues: request.renderedIssues ?? [],
      currentScenes: request.targetedSceneEdit ? request.existing?.scenes ?? [] : [],
      opening: request.opening, closing: request.closing, presenterLayout: request.existing?.scenes[0]?.presenterLayout ?? false,
    }) },
  ];
  const route = graphicsRoute('high');
  for (let attempt = 0; attempt < PLAN_ATTEMPTS; attempt++) {
    const reply = await getFoundryClient('script-visual-designer').scoped({ persona: 'ariadne' })
      .chat('reasoning', messages, PLAN_MAX_TOKENS, PLAN_TIMEOUT_MS, signal, schema, route);
    try {
      const parsed: unknown = JSON.parse(reply.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
      return readImaginePlan(parsed, request, cues);
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Invalid visual data';
      console.warn(`[Script visuals] Imagine HTML plan validation failed (attempt ${attempt + 1}): ${reason}`);
      if (attempt === PLAN_ATTEMPTS - 1) throw new ValidationError(`Ariadne's Imagine slides could not be used: ${reason}. No visuals were changed.`);
      messages.push({ role: 'assistant', content: reply }, { role: 'user',
        content: JSON.stringify({ validationError: reason, requiredOutput: 'complete corrected JSON plan' }) });
    }
  }
  throw new ValidationError('Ariadne could not produce a valid Imagine slide plan. No visuals were changed.');
}
