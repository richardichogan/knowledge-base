import { parseScriptVisuals, scriptVisualSource, visualSourceCurrent, SCRIPT_VISUAL_SOURCE_BUDGET, type ScriptVisuals, type VisualScriptBlock } from './scriptVisuals.js';
import { scriptSectionLocked } from './scriptSections.js';

/** True when the script was edited after this result was designed; it still applies. */
export function scriptVisualResultOutdated(result: ScriptVisualJobResult, blocks: VisualScriptBlock[]): boolean {
  return result.sections.some(draft => {
    const section = blocks.find(block => block.id === draft.section.id && block.props?.scriptSection);
    return !!section && !visualSourceCurrent(draft.visuals.source, section);
  });
}

export const SCRIPT_VISUAL_SPECIALIST = 'script-visual-designer';
// Sections are designed one at a time, so this only bounds a single job; training scripts routinely exceed 20 sections.
export const SCRIPT_VISUAL_MAX_SECTIONS = 80;
const MAX_SNAPSHOT_CHARS = 2_000_000;
const MAX_ID = 100;

export interface ScriptVisualDraft {
  section: VisualScriptBlock & { id: string };
  visuals: ScriptVisuals;
  expectedVisuals: string;
  /** Absent on retained results generated before the worker inspected the actual rendered slides. */
  layoutReview?: ScriptLayoutReview;
}
export interface ScriptLayoutReview { version: 1; sceneIds: string[] }
export interface ScriptVisualJobResult { noteId: string; sections: ScriptVisualDraft[]; /** Sections left out because they had no spoken text. */ skipped: string[] }
export interface ScriptVisualJobEdit {
  action: 'set_script_visuals';
  sectionId: string;
  visuals: ScriptVisuals;
  expectedVisuals: string;
  summary: string;
}

export function scriptVisualSnapshot(value: unknown): VisualScriptBlock & { id: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid script section snapshot.');
  const section = value as VisualScriptBlock;
  if (typeof section.id !== 'string' || !section.id || section.id.length > MAX_ID
    || section.type !== 'heading' || section.props?.scriptSection !== true || !Array.isArray(section.children)
    || !section.children.length || JSON.stringify(section).length > MAX_SNAPSHOT_CHARS
    || scriptVisualSource(section).length > SCRIPT_VISUAL_SOURCE_BUDGET
    || JSON.stringify(section.children).length > SCRIPT_VISUAL_SOURCE_BUDGET) {
    throw new Error('Choose a populated script section within the visual-design budget.');
  }
  if (section.props.scriptVisuals !== undefined && typeof section.props.scriptVisuals !== 'string') throw new Error('Invalid saved section visuals.');
  if (section.props.scriptVisuals) parseScriptVisuals(section.props.scriptVisuals);
  return { ...section, id: section.id };
}

export function parseScriptVisualJobResult(value: unknown, noteId: string): ScriptVisualJobResult {
  if (!value || typeof value !== 'object' || !('noteId' in value) || value.noteId !== noteId
    || !('sections' in value) || !Array.isArray(value.sections) || !value.sections.length
    || value.sections.length > SCRIPT_VISUAL_MAX_SECTIONS) throw new Error('This visual result does not belong to the current script.');
  const ids = new Set<string>();
  const sections = value.sections.map((raw: unknown): ScriptVisualDraft => {
    if (!raw || typeof raw !== 'object' || !('section' in raw) || !('visuals' in raw)
      || !('expectedVisuals' in raw) || typeof raw.expectedVisuals !== 'string') throw new Error('Invalid pending visual result.');
    const section = scriptVisualSnapshot(raw.section);
    if (ids.has(section.id)) throw new Error('The pending result repeats a script section.');
    ids.add(section.id);
    const visuals = parseScriptVisuals(raw.visuals, section);
    if (visuals.source !== scriptVisualSource(section) || !visuals.scenes.length
      || raw.expectedVisuals !== (section.props?.scriptVisuals ?? '')) throw new Error('The pending visuals do not match their source snapshot.');
    const draft: ScriptVisualDraft = { section, visuals, expectedVisuals: raw.expectedVisuals };
    if ('layoutReview' in raw) {
      const review = raw.layoutReview;
      const sceneIds = visuals.scenes.map(scene => scene.id);
      if (!review || typeof review !== 'object' || !('version' in review) || review.version !== 1
        || !('sceneIds' in review) || !Array.isArray(review.sceneIds) || review.sceneIds.length !== sceneIds.length
        || review.sceneIds.some((id: unknown, index: number) => id !== sceneIds[index])) throw new Error('The rendered review does not match these slides.');
      draft.layoutReview = { version: 1, sceneIds };
    }
    return draft;
  });
  const skipped = 'skipped' in value && Array.isArray(value.skipped)
    ? value.skipped.filter((name): name is string => typeof name === 'string' && !!name).slice(0, SCRIPT_VISUAL_MAX_SECTIONS) : [];
  return { noteId, sections, skipped };
}

/** Validate the entire batch before the editor applies any section. */
export function scriptVisualJobEdits(result: ScriptVisualJobResult, blocks: VisualScriptBlock[]): ScriptVisualJobEdit[] {
  return result.sections.flatMap(draft => {
    const section = blocks.find(block => block.id === draft.section.id && block.props?.scriptSection);
    if (!section) throw new Error('A source section was removed. The pending result is retained; generate a new result for the current script.');
    // A section locked after the request keeps its approved slides.
    if (scriptSectionLocked(section)) return [];
    const current = section.props?.scriptVisuals ?? '';
    // A result designed before the script was edited still applies; its cues are checked only against the text they were designed for.
    const visuals = parseScriptVisuals(draft.visuals, visualSourceCurrent(draft.visuals.source, section) ? section : undefined);
    if (current === JSON.stringify(visuals)) return [];
    if (current !== draft.expectedVisuals) throw new Error('Section visuals changed after this request. Nothing was overwritten; the pending result is retained.');
    return [{ action: 'set_script_visuals' as const, sectionId: draft.section.id,
      visuals, expectedVisuals: draft.expectedVisuals, summary: draft.layoutReview ? 'Apply render-checked Ariadne visuals' : 'Apply Ariadne visuals' }];
  });
}
